/**
 * Lightweight zero-dependency Prometheus v0.0.4 metrics registry for Bio-Research OS.
 *
 * Tracks REST API latency/errors (SLO: p95 < 300ms, 99.5% availability),
 * BullMQ queue depth & wait time, PyDESeq2 compute durations, LLM tokens/cost per tier,
 * and PostgreSQL pool wait metrics without leaking PII/PHI or high-cardinality IDs.
 */

export interface HistogramSnapshot {
  buckets: number[];
  counts: number[];
  sum: number;
  count: number;
}

const DEFAULT_HTTP_BUCKETS = [0.01, 0.025, 0.05, 0.1, 0.2, 0.3, 0.5, 1, 2.5, 5, 10];
const DEFAULT_QUEUE_WAIT_BUCKETS = [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60];
const DEFAULT_COMPUTE_BUCKETS = [0.1, 0.5, 1, 2.5, 5, 10, 30, 60, 120, 300];
const DEFAULT_PG_WAIT_BUCKETS = [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 5];

/**
 * Indicative USD cost per 1M total tokens per tier (env-overridable for cost telemetry).
 * Thinking tokens bill as output; Gemini 4 cache writes carry a 1.25x base multiplier.
 */
const TIER_COST_PER_1M_USD: Record<string, number> = {
  fast: Number(process.env.LLM_COST_FAST_PER_1M_USD) || 0.25,
  interactive: Number(process.env.LLM_COST_INTERACTIVE_PER_1M_USD) || 1.5,
  deep: Number(process.env.LLM_COST_DEEP_PER_1M_USD) || 7.5,
};

function escapeLabelValue(val: string): string {
  return String(val)
    .replace(/\\/g, '\\\\')
    .replace(/\n/g, '\\n')
    .replace(/"/g, '\\"');
}

function formatLabels(labels: Record<string, string>): string {
  const entries = Object.entries(labels).sort(([a], [b]) => a.localeCompare(b));
  if (entries.length === 0) return '';
  return `{${entries.map(([k, v]) => `${k}="${escapeLabelValue(v)}"`).join(',')}}`;
}

function labelKey(labels: Record<string, string>): string {
  return Object.entries(labels)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join('\x1f');
}

/**
 * Normalizes dynamic API paths to low-cardinality route templates so Prometheus
 * never ingests project IDs, tokens, emails, or arbitrary query strings.
 */
export function normalizeRouteForMetrics(rawPath: string): string {
  const clean = rawPath.split('?')[0] || '/';
  return clean
    .replace(/\/api\/public\/snapshots\/[^/]+/g, '/api/public/snapshots/:token')
    .replace(/\/api\/projects\/join\/[^/]+/g, '/api/projects/join/:token')
    .replace(/\/api\/projects\/[^/]+\/jobs\/[^/]+/g, '/api/projects/:id/jobs/:jobId')
    .replace(/\/api\/projects\/[^/]+\/share-snapshots\/[^/]+/g, '/api/projects/:id/share-snapshots/:snapshotId')
    .replace(/\/api\/projects\/[^/]+\/pipelines\/[^/]+/g, '/api/projects/:id/pipelines/:pipeId')
    .replace(/\/api\/projects\/[^/]+\/graph\/nodes\/[^/]+/g, '/api/projects/:id/graph/nodes/:nodeId')
    .replace(/\/api\/projects\/[^/]+\/negative-results\/[^/]+/g, '/api/projects/:id/negative-results/:entryId')
    .replace(/\/api\/projects\/[^/]+/g, '/api/projects/:id')
    .replace(/\/api\/auth\/api-keys\/[^/]+/g, '/api/auth/api-keys/:keyId');
}

class CounterMetric {
  private readonly series = new Map<string, { labels: Record<string, string>; value: number }>();

  constructor(readonly name: string, readonly help: string) {}

  inc(labels: Record<string, string> = {}, delta = 1): void {
    if (!Number.isFinite(delta) || delta < 0) return;
    const key = labelKey(labels);
    const existing = this.series.get(key);
    if (existing) existing.value += delta;
    else this.series.set(key, { labels: { ...labels }, value: delta });
  }

  render(): string {
    const lines = [`# HELP ${this.name} ${this.help}`, `# TYPE ${this.name} counter`];
    for (const s of this.series.values()) {
      lines.push(`${this.name}${formatLabels(s.labels)} ${Number(s.value.toFixed(6))}`);
    }
    return lines.join('\n');
  }

  getValue(labels: Record<string, string> = {}): number {
    return this.series.get(labelKey(labels))?.value ?? 0;
  }

  reset(): void {
    this.series.clear();
  }
}

class GaugeMetric {
  private readonly series = new Map<string, { labels: Record<string, string>; value: number }>();

  constructor(readonly name: string, readonly help: string) {}

  set(labels: Record<string, string>, value: number): void {
    if (!Number.isFinite(value)) return;
    this.series.set(labelKey(labels), { labels: { ...labels }, value });
  }

  render(): string {
    const lines = [`# HELP ${this.name} ${this.help}`, `# TYPE ${this.name} gauge`];
    for (const s of this.series.values()) {
      lines.push(`${this.name}${formatLabels(s.labels)} ${s.value}`);
    }
    return lines.join('\n');
  }

  reset(): void {
    this.series.clear();
  }
}

class HistogramMetric {
  private readonly series = new Map<
    string,
    { labels: Record<string, string>; counts: number[]; sum: number; count: number }
  >();

  constructor(readonly name: string, readonly help: string, readonly buckets: number[]) {}

  observe(labels: Record<string, string>, valueSeconds: number): void {
    if (!Number.isFinite(valueSeconds) || valueSeconds < 0) return;
    const key = labelKey(labels);
    let entry = this.series.get(key);
    if (!entry) {
      entry = {
        labels: { ...labels },
        counts: new Array(this.buckets.length).fill(0),
        sum: 0,
        count: 0,
      };
      this.series.set(key, entry);
    }
    for (let i = 0; i < this.buckets.length; i += 1) {
      if (valueSeconds <= this.buckets[i]) entry.counts[i] += 1;
    }
    entry.sum += valueSeconds;
    entry.count += 1;
  }

  render(): string {
    const lines = [`# HELP ${this.name} ${this.help}`, `# TYPE ${this.name} histogram`];
    for (const s of this.series.values()) {
      for (let i = 0; i < this.buckets.length; i += 1) {
        lines.push(
          `${this.name}_bucket${formatLabels({ ...s.labels, le: String(this.buckets[i]) })} ${s.counts[i]}`
        );
      }
      lines.push(`${this.name}_bucket${formatLabels({ ...s.labels, le: '+Inf' })} ${s.count}`);
      lines.push(`${this.name}_sum${formatLabels(s.labels)} ${Number(s.sum.toFixed(6))}`);
      lines.push(`${this.name}_count${formatLabels(s.labels)} ${s.count}`);
    }
    return lines.join('\n');
  }

  snapshot(labels: Record<string, string>): HistogramSnapshot | undefined {
    const s = this.series.get(labelKey(labels));
    if (!s) return undefined;
    return {
      buckets: [...this.buckets],
      counts: [...s.counts],
      sum: s.sum,
      count: s.count,
    };
  }

  reset(): void {
    this.series.clear();
  }
}

export class BioMetricsRegistry {
  readonly httpRequestsTotal = new CounterMetric(
    'bioos_http_requests_total',
    'Total HTTP requests processed by the Express API.'
  );
  readonly httpErrorsTotal = new CounterMetric(
    'bioos_http_errors_total',
    'Total HTTP 4xx/5xx error responses returned by the Express API.'
  );
  readonly httpDurationSeconds = new HistogramMetric(
    'bioos_http_request_duration_seconds',
    'HTTP request latency distribution in seconds.',
    DEFAULT_HTTP_BUCKETS
  );

  readonly queueActiveJobs = new GaugeMetric(
    'bioos_queue_active_jobs',
    'Current count of queued and running jobs in the compute queue.'
  );
  readonly queueWaitSeconds = new HistogramMetric(
    'bioos_queue_wait_seconds',
    'Elapsed wait time from job enqueue until worker execution start (SLO < 10s).',
    DEFAULT_QUEUE_WAIT_BUCKETS
  );
  readonly jobDurationSeconds = new HistogramMetric(
    'bioos_bio_engine_job_duration_seconds',
    'Execution duration of background bio-engine compute jobs (PyDESeq2 / Scanpy / SciPy).',
    DEFAULT_COMPUTE_BUCKETS
  );
  readonly jobsTotal = new CounterMetric(
    'bioos_bio_engine_jobs_total',
    'Total terminal compute jobs by kind and outcome status.'
  );

  readonly llmRequestsTotal = new CounterMetric(
    'bioos_llm_requests_total',
    'Total LLM Router requests by tier, model, and fallback flag.'
  );
  readonly llmTokensTotal = new CounterMetric(
    'bioos_llm_tokens_total',
    'Total billed LLM tokens (including thinking tokens) by tier, model, and direction.'
  );
  readonly llmEstimatedCostUsdTotal = new CounterMetric(
    'bioos_llm_estimated_cost_usd_total',
    'Estimated cumulative LLM spend in USD by tier and model.'
  );

  readonly pgPoolWaitSeconds = new HistogramMetric(
    'bioos_pg_pool_wait_seconds',
    'PostgreSQL pool connection acquisition/query wait time in seconds.',
    DEFAULT_PG_WAIT_BUCKETS
  );
  readonly pgPoolConnections = new GaugeMetric(
    'bioos_pg_pool_connections',
    'PostgreSQL connection pool counts by state (total, idle, waiting).'
  );

  recordHttpRequest(params: {
    method: string;
    path: string;
    statusCode: number;
    durationMs: number;
  }): void {
    const route = normalizeRouteForMetrics(params.path);
    const method = params.method.toUpperCase();
    const statusClass = `${Math.floor(params.statusCode / 100)}xx`;
    const seconds = Math.max(0, params.durationMs / 1000);
    this.httpRequestsTotal.inc({ method, route, status_class: statusClass });
    this.httpDurationSeconds.observe({ method, route, status_class: statusClass }, seconds);
    if (params.statusCode >= 400) {
      this.httpErrorsTotal.inc({ method, route, status_code: String(params.statusCode) });
    }
  }

  recordLlmUsage(params: {
    tier: string;
    model: string;
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    fallbackUsed: boolean;
    cacheWriteApplied: boolean;
  }): void {
    this.llmRequestsTotal.inc({
      tier: params.tier,
      model: params.model,
      fallback: String(params.fallbackUsed),
    });
    this.llmTokensTotal.inc({ tier: params.tier, model: params.model, direction: 'input' }, params.inputTokens);
    this.llmTokensTotal.inc(
      { tier: params.tier, model: params.model, direction: 'output' },
      params.outputTokens
    );
    const ratePer1M = TIER_COST_PER_1M_USD[params.tier] ?? 1.5;
    const multiplier = params.cacheWriteApplied ? 1.25 : 1.0;
    const estimatedUsd = (params.totalTokens / 1_000_000) * ratePer1M * multiplier;
    this.llmEstimatedCostUsdTotal.inc({ tier: params.tier, model: params.model }, estimatedUsd);
  }

  renderPrometheus(): string {
    const mem = process.memoryUsage();
    const blocks = [
      this.httpRequestsTotal.render(),
      this.httpErrorsTotal.render(),
      this.httpDurationSeconds.render(),
      this.queueActiveJobs.render(),
      this.queueWaitSeconds.render(),
      this.jobDurationSeconds.render(),
      this.jobsTotal.render(),
      this.llmRequestsTotal.render(),
      this.llmTokensTotal.render(),
      this.llmEstimatedCostUsdTotal.render(),
      this.pgPoolWaitSeconds.render(),
      this.pgPoolConnections.render(),
      [
        '# HELP bioos_process_uptime_seconds Process uptime in seconds.',
        '# TYPE bioos_process_uptime_seconds gauge',
        `bioos_process_uptime_seconds ${Number(process.uptime().toFixed(2))}`,
        '# HELP bioos_process_resident_memory_bytes Resident set size in bytes.',
        '# TYPE bioos_process_resident_memory_bytes gauge',
        `bioos_process_resident_memory_bytes ${mem.rss}`,
        '# HELP bioos_process_heap_used_bytes V8 heap used in bytes.',
        '# TYPE bioos_process_heap_used_bytes gauge',
        `bioos_process_heap_used_bytes ${mem.heapUsed}`,
      ].join('\n'),
    ];
    return `${blocks.join('\n\n')}\n`;
  }

  resetAll(): void {
    this.httpRequestsTotal.reset();
    this.httpErrorsTotal.reset();
    this.httpDurationSeconds.reset();
    this.queueActiveJobs.reset();
    this.queueWaitSeconds.reset();
    this.jobDurationSeconds.reset();
    this.jobsTotal.reset();
    this.llmRequestsTotal.reset();
    this.llmTokensTotal.reset();
    this.llmEstimatedCostUsdTotal.reset();
    this.pgPoolWaitSeconds.reset();
    this.pgPoolConnections.reset();
  }
}

export const metrics = new BioMetricsRegistry();
