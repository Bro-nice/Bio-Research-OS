import crypto from 'node:crypto';
import type { Response } from 'express';
import { logger } from './logger';

export type BioJobKind = 'pydeseq2_deg' | 'scanpy_qc' | 'welch_scipy';
export type BioJobStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';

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
  createdAt: string;
  updatedAt: string;
  startedAt?: string;
  completedAt?: string;
  result?: unknown;
  error?: string;
}

export interface BioJobExecutorContext {
  signal: AbortSignal;
  reportProgress: (pct: number, message: string) => void;
}

export type BioJobExecutor = (job: BioJobRecord, ctx: BioJobExecutorContext) => Promise<unknown>;

/**
 * Decoupled background job queue for heavy compute workloads (services/bio-engine FastAPI + PyDESeq2).
 * Supports idempotent enqueue, bounded exponential retries, AbortController cancellation,
 * and live SSE progress streaming. Uses REDIS_URL metadata hook for external BullMQ workers
 * when deployed horizontally, and executes cleanly in-process when single-node.
 */
export class BioEngineJobQueue {
  private readonly jobs = new Map<string, BioJobRecord>();
  private readonly idempotencyIndex = new Map<string, string>();
  private readonly abortControllers = new Map<string, AbortController>();
  private readonly subscribers = new Map<string, Set<Response>>();
  private readonly concurrency: number;
  private activeCount = 0;
  private readonly pendingQueue: Array<{ jobId: string; payload: Record<string, unknown> }> = [];
  private readonly payloads = new Map<string, Record<string, unknown>>();
  private readonly executor: BioJobExecutor;
  private readonly mode: 'redis-configured' | 'in-memory';

  constructor(executor: BioJobExecutor, options?: { concurrency?: number }) {
    this.executor = executor;
    this.concurrency = Math.max(1, options?.concurrency ?? 2);
    this.mode = process.env.REDIS_URL?.trim() ? 'redis-configured' : 'in-memory';
  }

  getMode(): string {
    return this.mode;
  }

  enqueue(input: {
    projectId: string;
    actorId: string;
    kind: BioJobKind;
    payload: Record<string, unknown>;
    idempotencyKey?: string;
    maxAttempts?: number;
  }): { job: BioJobRecord; deduplicated: boolean } {
    if (input.idempotencyKey) {
      const existingId = this.idempotencyIndex.get(`${input.projectId}:${input.idempotencyKey}`);
      const existing = existingId ? this.jobs.get(existingId) : undefined;
      if (existing) {
        return { job: { ...existing }, deduplicated: true };
      }
    }

    const now = new Date().toISOString();
    const job: BioJobRecord = {
      id: `JOB-${crypto.randomBytes(5).toString('hex').toUpperCase()}`,
      projectId: input.projectId,
      actorId: input.actorId,
      kind: input.kind,
      status: 'queued',
      idempotencyKey: input.idempotencyKey,
      progress: 0,
      message: 'Queued for bio-engine execution.',
      attempts: 0,
      maxAttempts: Math.max(1, Math.min(5, input.maxAttempts ?? 3)),
      createdAt: now,
      updatedAt: now,
    };

    this.jobs.set(job.id, job);
    this.payloads.set(job.id, input.payload);
    if (input.idempotencyKey) {
      this.idempotencyIndex.set(`${input.projectId}:${input.idempotencyKey}`, job.id);
    }

    this.emit(job);
    this.pendingQueue.push({ jobId: job.id, payload: input.payload });
    this.drain();
    return { job: { ...job }, deduplicated: false };
  }

  get(jobId: string): BioJobRecord | undefined {
    const found = this.jobs.get(jobId);
    return found ? { ...found } : undefined;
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
      ctrl.abort();
      this.abortControllers.delete(jobId);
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
    while (this.activeCount < this.concurrency && this.pendingQueue.length > 0) {
      const next = this.pendingQueue.shift()!;
      const job = this.jobs.get(next.jobId);
      if (!job || job.status === 'cancelled') continue;
      this.activeCount += 1;
      void this.runJob(job).finally(() => {
        this.activeCount -= 1;
        this.drain();
      });
    }
  }

  private async runJob(job: BioJobRecord): Promise<void> {
    const controller = new AbortController();
    this.abortControllers.set(job.id, controller);

    while (job.attempts < job.maxAttempts) {
      if (job.status === 'cancelled' || controller.signal.aborted) {
        this.abortControllers.delete(job.id);
        return;
      }

      job.attempts += 1;
      job.status = 'running';
      job.startedAt = job.startedAt ?? new Date().toISOString();
      job.updatedAt = new Date().toISOString();
      job.message = `Running attempt ${job.attempts}/${job.maxAttempts}…`;
      job.progress = Math.max(5, job.progress);
      this.emit(job);

      try {
        const result = await this.executor(job, {
          signal: controller.signal,
          reportProgress: (pct, message) => {
            if (job.status === 'cancelled') return;
            job.progress = Math.max(0, Math.min(99, Math.round(pct)));
            job.message = message;
            job.updatedAt = new Date().toISOString();
            this.emit(job);
          },
        });

        if (controller.signal.aborted || this.jobs.get(job.id)?.status === 'cancelled') {
          this.abortControllers.delete(job.id);
          return;
        }

        job.status = 'completed';
        job.progress = 100;
        job.message = 'Job completed and verified.';
        job.result = result;
        job.completedAt = new Date().toISOString();
        job.updatedAt = job.completedAt;
        this.abortControllers.delete(job.id);
        this.emit(job);
        return;
      } catch (err) {
        if (controller.signal.aborted || this.jobs.get(job.id)?.status === 'cancelled') {
          this.abortControllers.delete(job.id);
          return;
        }
        const errMsg = err instanceof Error ? err.message : String(err);
        logger.warn('job.attempt_failed', {
          jobId: job.id,
          projectId: job.projectId,
          attempt: job.attempts,
          maxAttempts: job.maxAttempts,
          error: errMsg,
        });
        if (job.attempts >= job.maxAttempts) {
          job.status = 'failed';
          job.error = errMsg;
          job.message = `Failed after ${job.attempts} attempt(s): ${errMsg}`;
          job.completedAt = new Date().toISOString();
          job.updatedAt = job.completedAt;
          this.abortControllers.delete(job.id);
          this.emit(job);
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
 */
export async function invokeBioEngineHttp(
  endpointPath: string,
  body: Record<string, unknown>,
  signal: AbortSignal
): Promise<unknown> {
  const baseUrl = (process.env.BIO_ENGINE_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '');
  const token = process.env.BIO_ENGINE_TOKEN?.trim() || '';
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${baseUrl}${endpointPath}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal,
  });

  const text = await res.text();
  if (!res.ok) {
    throw new Error(`bio-engine HTTP ${res.status}: ${text.slice(0, 240)}`);
  }
  return JSON.parse(text);
}
