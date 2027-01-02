import crypto from 'node:crypto';
import type { Response } from 'express';
import { Queue, Worker, type Job as BullJob } from 'bullmq';
import IORedis from 'ioredis';
import { formatTraceparent, logger, parseTraceparent, startSpan } from './logger';
import { metrics } from './metrics';

export type BioJobKind = 'pydeseq2_deg' | 'scanpy_qc' | 'welch_scipy';
export type BioJobStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
export type BioQueueMode = 'bullmq-redis' | 'in-memory';

export interface StructuredBioEngineError {
  code: string;
  status: number;
  message: string;
  details?: unknown;
}

export class BioEngineHttpError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details?: unknown;
  readonly retryable: boolean;

  constructor(err: StructuredBioEngineError) {
    super(`bio-engine HTTP ${err.status} (${err.code}): ${err.message}`);
    this.name = 'BioEngineHttpError';
    this.statusCode = err.status;
    this.code = err.code;
    this.details = err.details;
    this.retryable = err.status === 408 || err.status === 429 || err.status >= 500;
  }

  toJSON(): StructuredBioEngineError {
    return {
      code: this.code,
      status: this.statusCode,
      message: this.message,
      details: this.details,
    };
  }
}

export class JobQueueCapacityError extends Error {
  readonly statusCode = 429;
  constructor(message: string) {
    super(message);
    this.name = 'JobQueueCapacityError';
  }
}

export interface BioJobRecord {
  id: string;
  projectId: string;
  actorId: string;
  kind: BioJobKind;
  status: BioJobStatus;
  idempotencyKey?: string;
  progress: number;
  message: string;
  attempts: number;
  maxAttempts: number;
  timeoutMs: number;
  createdAt: string;
  updatedAt: string;
  startedAt?: string;
  completedAt?: string;
  result?: unknown;
  error?: string;
  errorDetail?: StructuredBioEngineError;
  traceparent?: string;
}

export interface BioJobExecutorContext {
  signal: AbortSignal;
  reportProgress: (pct: number, message: string) => void;
}

export type BioJobExecutor = (job: BioJobRecord, ctx: BioJobExecutorContext) => Promise<unknown>;

export interface BioEngineJobQueueOptions {
  concurrency?: number;
  defaultTimeoutMs?: number;
  maxJobsPerProject?: number;
  maxActivePerProject?: number;
  redisUrl?: string;
  queueName?: string;
  /**
   * Explicit local-dev fallback flag. IGNORED when NODE_ENV === 'production'
   * (production always requires REDIS_URL).
   */
  allowInMemoryFallback?: boolean;
  env?: NodeJS.ProcessEnv;
}

interface BullQueueJobData {
  jobId: string;
  projectId: string;
  kind: BioJobKind;
  payload: Record<string, unknown>;
  traceparent?: string;
}

export function validateRedisUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`[JOB_QUEUE] Malformed REDIS_URL "${trimmed.slice(0, 32)}". Expected redis:// or rediss://.`);
  }
  if (parsed.protocol !== 'redis:' && parsed.protocol !== 'rediss:') {
    throw new Error(`[JOB_QUEUE] Unsupported REDIS_URL protocol "${parsed.protocol}". Expected redis:// or rediss://.`);
  }
  return trimmed;
}

export function parseBioEngineError(status: number, rawText: string): StructuredBioEngineError {
  const fallbackMessage = rawText.trim().slice(0, 400) || `Upstream returned HTTP ${status}`;
  try {
    const parsed = JSON.parse(rawText) as Record<string, unknown>;
    if (parsed && typeof parsed.error === 'object' && parsed.error !== null) {
      const errObj = parsed.error as Record<string, unknown>;
      return {
        code: typeof errObj.code === 'string' && errObj.code ? errObj.code : `BIO_ENGINE_HTTP_${status}`,
        status: typeof errObj.status === 'number' ? errObj.status : status,
        message:
          typeof errObj.message === 'string' && errObj.message
            ? errObj.message
            : typeof parsed.detail === 'string'
              ? parsed.detail
              : fallbackMessage,
        details: errObj.details,
      };
    }
    if (typeof parsed?.detail === 'string') {
      return {
        code: `BIO_ENGINE_HTTP_${status}`,
        status,
        message: parsed.detail,
      };
    }
    if (Array.isArray(parsed?.detail)) {
      return {
        code: `BIO_ENGINE_VALIDATION_${status}`,
        status,
        message: 'Bio-engine request validation failed.',
        details: parsed.detail,
      };
    }
    if (typeof parsed?.message === 'string') {
      return {
        code: typeof parsed.code === 'string' ? parsed.code : `BIO_ENGINE_HTTP_${status}`,
        status,
        message: parsed.message,
      };
    }
  } catch {
    // Raw non-JSON response
  }
  return {
    code: `BIO_ENGINE_HTTP_${status}`,
    status,
    message: fallbackMessage,
  };
}

function sanitizeBullJobId(jobId: string): string {
  return jobId.replace(/[^a-zA-Z0-9_-]/g, '_');
}

function linkAbortSignals(parent: AbortSignal, timeoutMs: number): {
  signal: AbortSignal;
  didTimeout: () => boolean;
  cleanup: () => void;
} {
  const combined = new AbortController();
  let timedOut = false;

  const onParentAbort = () => {
    combined.abort(parent.reason ?? new Error('Job aborted.'));
  };

  if (parent.aborted) {
    onParentAbort();
  } else {
    parent.addEventListener('abort', onParentAbort, { once: true });
  }

  const timer = setTimeout(() => {
    timedOut = true;
    combined.abort(new Error(`Job timed out after ${timeoutMs}ms.`));
  }, timeoutMs);
  if (typeof timer.unref === 'function') timer.unref();

  return {
    signal: combined.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      parent.removeEventListener('abort', onParentAbort);
    },
  };
}

/**
 * Decoupled background job queue for heavy compute workloads (services/bio-engine FastAPI + PyDESeq2).
 *
 * - Uses real Redis/BullMQ (`bullmq` + `ioredis`) whenever `REDIS_URL` is configured.
 * - Keeps an explicit in-memory dev fallback strictly when `NODE_ENV !== 'production'`.
 * - Enforces idempotent submission, per-project concurrency caps (OWASP API4),
 *   strict job timeouts, bounded exponential retries (skipping non-retryable 4xx),
 *   cancellation, and live SSE progress streaming.
 */
export class BioEngineJobQueue {
  private readonly jobs = new Map<string, BioJobRecord>();
  private readonly idempotencyIndex = new Map<string, string>();
  private readonly abortControllers = new Map<string, AbortController>();
  private readonly subscribers = new Map<string, Set<Response>>();
  private readonly payloads = new Map<string, Record<string, unknown>>();
  private readonly pendingQueue: string[] = [];
  private readonly concurrency: number;
  private readonly defaultTimeoutMs: number;
  private readonly maxJobsPerProject: number;
  private readonly maxActivePerProject: number;
  private readonly executor: BioJobExecutor;
  private readonly mode: BioQueueMode;
  private readonly queueName: string;
  private activeCount = 0;
  private closed = false;

  private redisConnection: IORedis | null = null;
  private workerConnection: IORedis | null = null;
  private bullQueue: Queue<BullQueueJobData> | null = null;
  private bullWorker: Worker<BullQueueJobData> | null = null;

  constructor(executor: BioJobExecutor, options: BioEngineJobQueueOptions = {}) {
    const env = options.env ?? process.env;
    const isProduction = env.NODE_ENV === 'production';
    const rawRedisUrl = (options.redisUrl ?? env.REDIS_URL ?? '').trim();

    this.executor = executor;
    this.concurrency = Math.max(1, options.concurrency ?? (Number(env.BIO_QUEUE_CONCURRENCY) || 2));
    this.defaultTimeoutMs = Math.max(
      200,
      options.defaultTimeoutMs ?? (Number(env.BIO_JOB_TIMEOUT_MS) || 120_000)
    );
    this.maxJobsPerProject = Math.max(
      1,
      options.maxJobsPerProject ?? (Number(env.BIO_MAX_JOBS_PER_PROJECT) || 50)
    );
    this.maxActivePerProject = Math.max(
      1,
      options.maxActivePerProject ?? (Number(env.BIO_MAX_ACTIVE_JOBS_PER_PROJECT) || 5)
    );
    this.queueName = options.queueName ?? 'bio-engine-jobs';

    if (rawRedisUrl) {
      const redisUrl = validateRedisUrl(rawRedisUrl);
      this.mode = 'bullmq-redis';
      this.initBullMq(redisUrl);
      return;
    }

    if (isProduction) {
      throw new Error(
        '[JOB_QUEUE] REDIS_URL is required when NODE_ENV=production. ' +
          'The in-memory fallback is only permitted when NODE_ENV !== "production".'
      );
    }

    const explicitFallback =
      options.allowInMemoryFallback ?? env.BIO_ALLOW_IN_MEMORY_QUEUE !== 'false';
    if (!explicitFallback) {
      throw new Error(
        '[JOB_QUEUE] REDIS_URL is unset and BIO_ALLOW_IN_MEMORY_QUEUE=false. ' +
          'Configure REDIS_URL or enable the local dev in-memory fallback.'
      );
    }

    this.mode = 'in-memory';
  }

  private initBullMq(redisUrl: string): void {
    const redisOptions = {
      maxRetriesPerRequest: null as null,
      enableReadyCheck: false,
      lazyConnect: true,
    };

    const queueConn = new IORedis(redisUrl, redisOptions);
    const workerConn = new IORedis(redisUrl, redisOptions);

    queueConn.on('error', (err) => {
      logger.warn('job_queue.redis_error', { role: 'queue', error: err.message });
    });
    workerConn.on('error', (err) => {
      logger.warn('job_queue.redis_error', { role: 'worker', error: err.message });
    });

    this.redisConnection = queueConn;
    this.workerConnection = workerConn;

    this.bullQueue = new Queue<BullQueueJobData>(this.queueName, {
      connection: queueConn,
    });

    this.bullWorker = new Worker<BullQueueJobData>(
      this.queueName,
      async (bullJob: BullJob<BullQueueJobData>) => {
        const record = this.jobs.get(bullJob.data.jobId);
        if (!record || record.status === 'cancelled') {
          return { cancelled: true };
        }
        return this.executeSingleAttempt(record, async (pct, message) => {
          await bullJob.updateProgress(pct).catch(() => {});
          this.updateProgress(record, pct, message);
        });
      },
      {
        connection: workerConn,
        concurrency: this.concurrency,
      }
    );

    this.bullWorker.on('error', (err) => {
      logger.warn('job_queue.worker_error', { error: err.message });
    });
  }

  getMode(): BioQueueMode {
    return this.mode;
  }

  getLimits(): {
    concurrency: number;
    defaultTimeoutMs: number;
    maxJobsPerProject: number;
    maxActivePerProject: number;
  } {
    return {
      concurrency: this.concurrency,
      defaultTimeoutMs: this.defaultTimeoutMs,
      maxJobsPerProject: this.maxJobsPerProject,
      maxActivePerProject: this.maxActivePerProject,
    };
  }

  getStatusCounts(): { queued: number; running: number; completed: number; failed: number; cancelled: number } {
    const counts = { queued: 0, running: 0, completed: 0, failed: 0, cancelled: 0 };
    for (const j of this.jobs.values()) {
      counts[j.status] += 1;
    }
    return counts;
  }

  enqueue(input: {
    projectId: string;
    actorId: string;
    kind: BioJobKind;
    payload: Record<string, unknown>;
    idempotencyKey?: string;
    maxAttempts?: number;
    timeoutMs?: number;
    traceparent?: string;
  }): { job: BioJobRecord; deduplicated: boolean } {
    if (this.closed) {
      throw new Error('Job queue is shutting down.');
    }

    if (input.idempotencyKey) {
      const existingId = this.idempotencyIndex.get(`${input.projectId}:${input.idempotencyKey}`);
      const existing = existingId ? this.jobs.get(existingId) : undefined;
      if (existing) {
        return { job: { ...existing }, deduplicated: true };
      }
    }

    // OWASP API4: cap active (queued + running) jobs per tenant/project
    const projectJobs = this.listByProject(input.projectId);
    const activeForProject = projectJobs.filter(
      (j) => j.status === 'queued' || j.status === 'running'
    ).length;
    if (activeForProject >= this.maxActivePerProject) {
      throw new JobQueueCapacityError(
        `Active job limit (${this.maxActivePerProject}) reached for project ${input.projectId}. Wait for running jobs to finish or cancel an active job.`
      );
    }

    this.pruneTerminalJobs(input.projectId);

    const now = new Date().toISOString();
    const job: BioJobRecord = {
      id: `JOB-${crypto.randomBytes(5).toString('hex').toUpperCase()}`,
      projectId: input.projectId,
      actorId: input.actorId,
      kind: input.kind,
      status: 'queued',
      idempotencyKey: input.idempotencyKey,
      progress: 0,
      message:
        this.mode === 'bullmq-redis'
          ? 'Queued in Redis/BullMQ for bio-engine execution.'
          : 'Queued for local bio-engine execution.',
      attempts: 0,
      maxAttempts: Math.max(1, Math.min(5, input.maxAttempts ?? 3)),
      timeoutMs: Math.max(200, Math.min(600_000, input.timeoutMs ?? this.defaultTimeoutMs)),
      createdAt: now,
      updatedAt: now,
      traceparent: input.traceparent,
    };

    this.jobs.set(job.id, job);
    this.payloads.set(job.id, input.payload);
    if (input.idempotencyKey) {
      this.idempotencyIndex.set(`${input.projectId}:${input.idempotencyKey}`, job.id);
    }

    this.emit(job);

    if (this.mode === 'bullmq-redis' && this.bullQueue) {
      const bullId = sanitizeBullJobId(
        input.idempotencyKey ? `${input.projectId}_${input.idempotencyKey}` : job.id
      );
      void this.bullQueue
        .add(
          job.kind,
          {
            jobId: job.id,
            projectId: job.projectId,
            kind: job.kind,
            payload: input.payload,
            traceparent: input.traceparent,
          },
          {
            jobId: bullId,
            attempts: job.maxAttempts,
            backoff: { type: 'exponential', delay: 250 },
            removeOnComplete: 100,
            removeOnFail: 200,
          }
        )
        .catch((err) => {
          const errMsg = err instanceof Error ? err.message : String(err);
          logger.error('job_queue.bull_enqueue_failed', { jobId: job.id, error: errMsg });
          this.markFailed(job, err);
        });
    } else {
      this.pendingQueue.push(job.id);
      this.drain();
    }

    return { job: { ...job }, deduplicated: false };
  }

  private pruneTerminalJobs(projectId: string): void {
    const projectJobs = this.listByProject(projectId);
    if (projectJobs.length < this.maxJobsPerProject) return;
    const terminalOldest = projectJobs
      .filter((j) => j.status === 'completed' || j.status === 'failed' || j.status === 'cancelled')
      .reverse();
    const toRemove = projectJobs.length - this.maxJobsPerProject + 1;
    for (let i = 0; i < Math.min(toRemove, terminalOldest.length); i += 1) {
      const old = terminalOldest[i];
      this.jobs.delete(old.id);
      this.payloads.delete(old.id);
      if (old.idempotencyKey) {
        const idxKey = `${old.projectId}:${old.idempotencyKey}`;
        if (this.idempotencyIndex.get(idxKey) === old.id) {
          this.idempotencyIndex.delete(idxKey);
        }
      }
    }
  }

  get(jobId: string): BioJobRecord | undefined {
    const found = this.jobs.get(jobId);
    return found ? { ...found } : undefined;
  }

  getForProject(jobId: string, projectId: string): BioJobRecord | undefined {
    const found = this.jobs.get(jobId);
    if (!found || found.projectId !== projectId) return undefined;
    return { ...found };
  }

  getPayload(jobId: string): Record<string, unknown> | undefined {
    return this.payloads.get(jobId);
  }

  listByProject(projectId: string): BioJobRecord[] {
    return Array.from(this.jobs.values())
      .filter((j) => j.projectId === projectId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((j) => ({ ...j }));
  }

  cancel(jobId: string, projectId: string): BioJobRecord | null {
    const job = this.jobs.get(jobId);
    if (!job || job.projectId !== projectId) return null;
    if (job.status === 'completed' || job.status === 'failed' || job.status === 'cancelled') {
      return { ...job };
    }
    job.status = 'cancelled';
    job.message = 'Cancelled by investigator.';
    job.updatedAt = new Date().toISOString();
    job.completedAt = job.updatedAt;
    const ctrl = this.abortControllers.get(jobId);
    if (ctrl) {
      ctrl.abort(new Error('Cancelled by investigator.'));
      this.abortControllers.delete(jobId);
    }
    if (this.bullQueue) {
      const bullId = sanitizeBullJobId(
        job.idempotencyKey ? `${job.projectId}_${job.idempotencyKey}` : job.id
      );
      void this.bullQueue
        .getJob(bullId)
        .then((bj) => bj?.remove())
        .catch(() => {});
    }
    this.emit(job);
    return { ...job };
  }

  subscribe(jobId: string, res: Response): () => void {
    let set = this.subscribers.get(jobId);
    if (!set) {
      set = new Set<Response>();
      this.subscribers.set(jobId, set);
    }
    set.add(res);
    const current = this.jobs.get(jobId);
    if (current) {
      try {
        res.write(`event: job_status\ndata: ${JSON.stringify(current)}\n\n`);
      } catch {
        set.delete(res);
      }
    }
    return () => {
      set?.delete(res);
      if (set && set.size === 0) this.subscribers.delete(jobId);
    };
  }

  async close(): Promise<void> {
    this.closed = true;
    for (const [, ctrl] of this.abortControllers) {
      ctrl.abort(new Error('Queue shutting down.'));
    }
    this.abortControllers.clear();
    this.pendingQueue.length = 0;

    if (this.bullWorker) {
      await this.bullWorker.close().catch(() => {});
      this.bullWorker = null;
    }
    if (this.bullQueue) {
      await this.bullQueue.close().catch(() => {});
      this.bullQueue = null;
    }
    if (this.workerConnection) {
      this.workerConnection.disconnect();
      this.workerConnection = null;
    }
    if (this.redisConnection) {
      this.redisConnection.disconnect();
      this.redisConnection = null;
    }
  }

  private updateProgress(job: BioJobRecord, pct: number, message: string): void {
    if (job.status === 'cancelled') return;
    job.progress = Math.max(0, Math.min(99, Math.round(pct)));
    job.message = message;
    job.updatedAt = new Date().toISOString();
    this.emit(job);
  }

  private markFailed(job: BioJobRecord, err: unknown): void {
    const errMsg = err instanceof Error ? err.message : String(err);
    job.status = 'failed';
    job.error = errMsg;
    if (err instanceof BioEngineHttpError) {
      job.errorDetail = err.toJSON();
    }
    job.message = `Failed after ${Math.max(1, job.attempts)} attempt(s): ${errMsg}`;
    job.completedAt = new Date().toISOString();
    job.updatedAt = job.completedAt;
    metrics.jobsTotal.inc({ kind: job.kind, status: 'failed' });
    this.abortControllers.delete(job.id);
    this.emit(job);
  }

  private emit(job: BioJobRecord): void {
    const set = this.subscribers.get(job.id);
    if (!set || set.size === 0) return;
    const frame = `event: job_status\ndata: ${JSON.stringify(job)}\n\n`;
    for (const res of set) {
      try {
        res.write(frame);
      } catch {
        set.delete(res);
      }
    }
  }

  private drain(): void {
    while (!this.closed && this.activeCount < this.concurrency && this.pendingQueue.length > 0) {
      const nextJobId = this.pendingQueue.shift()!;
      const job = this.jobs.get(nextJobId);
      if (!job || job.status === 'cancelled') continue;
      this.activeCount += 1;
      void this.runJobLoop(job).finally(() => {
        this.activeCount -= 1;
        this.drain();
      });
    }
  }

  private async executeSingleAttempt(
    job: BioJobRecord,
    onProgress: (pct: number, message: string) => void | Promise<void>
  ): Promise<unknown> {
    const controller = new AbortController();
    this.abortControllers.set(job.id, controller);
    const linked = linkAbortSignals(controller.signal, job.timeoutMs);

    job.attempts += 1;
    job.status = 'running';
    const isFirstStart = !job.startedAt;
    const nowIso = new Date().toISOString();
    job.startedAt = job.startedAt ?? nowIso;
    job.updatedAt = nowIso;
    job.message = `Running attempt ${job.attempts}/${job.maxAttempts}…`;
    job.progress = Math.max(5, job.progress);
    this.emit(job);

    if (isFirstStart) {
      const waitSeconds = Math.max(0, (Date.parse(job.startedAt) - Date.parse(job.createdAt)) / 1000);
      metrics.queueWaitSeconds.observe({ kind: job.kind, mode: this.mode }, waitSeconds);
    }

    const parentCtx = job.traceparent ? parseTraceparent(job.traceparent) : undefined;
    const span = startSpan(`bio_queue.execute ${job.kind}`, parentCtx);
    span.setAttribute('bio.job_id', job.id);
    span.setAttribute('bio.job_kind', job.kind);
    span.setAttribute('bio.queue_mode', this.mode);
    span.setAttribute('bio.attempt', job.attempts);
    const attemptStartMs = performance.now();

    try {
      const result = await this.executor(
        { ...job, traceparent: formatTraceparent(span.traceId, span.spanId) },
        {
          signal: linked.signal,
          reportProgress: (pct, message) => {
            void onProgress(pct, message);
          },
        }
      );

      if (controller.signal.aborted || this.jobs.get(job.id)?.status === 'cancelled') {
        metrics.jobsTotal.inc({ kind: job.kind, status: 'cancelled' });
        span.end('ok', 'cancelled');
        return { cancelled: true };
      }

      const durationSec = Math.max(0, (performance.now() - attemptStartMs) / 1000);
      metrics.jobDurationSeconds.observe({ kind: job.kind, status: 'completed' }, durationSec);
      metrics.jobsTotal.inc({ kind: job.kind, status: 'completed' });
      span.setAttribute('bio.duration_ms', Math.round(durationSec * 1000));
      span.end('ok');

      job.status = 'completed';
      job.progress = 100;
      job.message = 'Job completed and verified.';
      job.result = result;
      job.completedAt = new Date().toISOString();
      job.updatedAt = job.completedAt;
      this.emit(job);
      return result;
    } catch (err) {
      const durationSec = Math.max(0, (performance.now() - attemptStartMs) / 1000);
      metrics.jobDurationSeconds.observe({ kind: job.kind, status: 'failed' }, durationSec);
      span.end('error', err instanceof Error ? err.message : String(err));
      if (controller.signal.aborted || this.jobs.get(job.id)?.status === 'cancelled') {
        return { cancelled: true };
      }
      const wrappedError = linked.didTimeout()
        ? new BioEngineHttpError({
            code: 'BIO_JOB_TIMEOUT',
            status: 504,
            message: `Job timed out after ${job.timeoutMs}ms.`,
          })
        : err;
      logger.warn('job.attempt_failed', {
        jobId: job.id,
        projectId: job.projectId,
        attempt: job.attempts,
        maxAttempts: job.maxAttempts,
        error: wrappedError instanceof Error ? wrappedError.message : String(wrappedError),
      });
      if (
        (wrappedError instanceof BioEngineHttpError && !wrappedError.retryable) ||
        job.attempts >= job.maxAttempts
      ) {
        this.markFailed(job, wrappedError);
        if (this.mode === 'bullmq-redis') throw wrappedError;
        return undefined;
      }
      throw wrappedError;
    } finally {
      linked.cleanup();
      if (this.abortControllers.get(job.id) === controller) {
        this.abortControllers.delete(job.id);
      }
    }
  }

  private async runJobLoop(job: BioJobRecord): Promise<void> {
    while (!this.closed && job.attempts < job.maxAttempts) {
      if (job.status === 'cancelled') return;
      try {
        await this.executeSingleAttempt(job, (pct, message) => {
          this.updateProgress(job, pct, message);
        });
        return;
      } catch {
        const currentStatus = this.jobs.get(job.id)?.status;
        if (currentStatus === 'failed' || currentStatus === 'cancelled' || job.attempts >= job.maxAttempts) {
          return;
        }
        const backoffMs = Math.min(4000, 250 * Math.pow(2, job.attempts - 1));
        await new Promise((r) => setTimeout(r, backoffMs));
      }
    }
  }
}

/**
 * Calls the decoupled FastAPI bio-engine service for PyDESeq2 / SciPy DE or Scanpy QC offload.
 * Enforces optional per-call timeout and throws structured BioEngineHttpError payloads.
 */
export async function invokeBioEngineHttp(
  endpointPath: string,
  body: Record<string, unknown>,
  signal: AbortSignal,
  options?: {
    timeoutMs?: number;
    requestId?: string;
    baseUrl?: string;
    token?: string;
    traceparent?: string;
  }
): Promise<unknown> {
  const baseUrl = (options?.baseUrl || process.env.BIO_ENGINE_URL || 'http://127.0.0.1:8000').replace(
    /\/+$/,
    ''
  );
  const token = (options?.token ?? process.env.BIO_ENGINE_TOKEN ?? '').trim();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (options?.requestId) headers['X-Request-Id'] = options.requestId;
  if (options?.traceparent) headers.traceparent = options.traceparent;

  const linked = options?.timeoutMs
    ? linkAbortSignals(signal, options.timeoutMs)
    : { signal, didTimeout: () => false, cleanup: () => {} };

  try {
    const res = await fetch(`${baseUrl}${endpointPath}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: linked.signal,
    });

    const text = await res.text();
    if (!res.ok) {
      throw new BioEngineHttpError(parseBioEngineError(res.status, text));
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new BioEngineHttpError({
        code: 'BIO_ENGINE_INVALID_JSON',
        status: 502,
        message: 'bio-engine returned non-JSON response payload.',
      });
    }
  } catch (err) {
    if (err instanceof BioEngineHttpError) throw err;
    if (linked.didTimeout()) {
      throw new BioEngineHttpError({
        code: 'BIO_ENGINE_TIMEOUT',
        status: 504,
        message: `bio-engine request to ${endpointPath} timed out after ${options?.timeoutMs}ms.`,
      });
    }
    const msg = err instanceof Error ? err.message : String(err);
    throw new BioEngineHttpError({
      code: 'BIO_ENGINE_UNREACHABLE',
      status: 503,
      message: `Unable to reach bio-engine (${baseUrl}${endpointPath}): ${msg}`,
    });
  } finally {
    linked.cleanup();
  }
}

export async function checkBioEngineHealth(options?: {
  timeoutMs?: number;
  baseUrl?: string;
}): Promise<{ reachable: boolean; status: number; baseUrl: string; payload?: unknown; error?: string }> {
  const baseUrl = (options?.baseUrl || process.env.BIO_ENGINE_URL || 'http://127.0.0.1:8000').replace(
    /\/+$/,
    ''
  );
  const timeoutMs = Math.max(250, options?.timeoutMs ?? 2500);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  if (typeof timer.unref === 'function') timer.unref();
  try {
    const res = await fetch(`${baseUrl}/health`, { method: 'GET', signal: ctrl.signal });
    const text = await res.text();
    let payload: unknown;
    try {
      payload = JSON.parse(text);
    } catch {
      payload = { raw: text.slice(0, 200) };
    }
    const isBioEngine =
      res.ok &&
      typeof payload === 'object' &&
      payload !== null &&
      (payload as Record<string, unknown>).service === 'bio-research-os-engine';
    if (res.ok && !isBioEngine) {
      return {
        reachable: false,
        status: res.status,
        baseUrl,
        payload,
        error: `Unexpected service at ${baseUrl}/health (expected service "bio-research-os-engine").`,
      };
    }
    return { reachable: isBioEngine, status: res.status, baseUrl, payload };
  } catch (err) {
    return {
      reachable: false,
      status: 0,
      baseUrl,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}
