import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const LEVEL_WEIGHT: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const CONFIGURED_LEVEL: LogLevel = (() => {
  const raw = (process.env.LOG_LEVEL || 'info').toLowerCase();
  return raw === 'debug' || raw === 'info' || raw === 'warn' || raw === 'error' ? raw : 'info';
})();

const SECRET_KEYS = /password|secret|token|apikey|api_key|authorization|cookie|keyhash|salt|privatekey|email/i;

function sanitizeLogValue(value: unknown, depth = 0): unknown {
  if (depth > 4) return '[max-depth]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    return value.length > 500 ? `${value.slice(0, 500)}…` : value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) return value.slice(0, 20).map((v) => sanitizeLogValue(v, depth + 1));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SECRET_KEYS.test(k) ? '[REDACTED]' : sanitizeLogValue(v, depth + 1);
    }
    return out;
  }
  return String(value);
}

export interface LogRecord {
  timestamp: string;
  level: LogLevel;
  service: string;
  msg: string;
  traceId?: string;
  spanId?: string;
  [key: string]: unknown;
}

function writeLog(level: LogLevel, msg: string, fields: Record<string, unknown> = {}): void {
  if (LEVEL_WEIGHT[level] < LEVEL_WEIGHT[CONFIGURED_LEVEL]) return;
  const record: LogRecord = {
    timestamp: new Date().toISOString(),
    level,
    service: process.env.OTEL_SERVICE_NAME || 'bio-research-os-api',
    msg,
    ...(sanitizeLogValue(fields) as Record<string, unknown>),
  };
  const line = JSON.stringify(record);
  if (level === 'error') {
    process.stderr.write(`${line}\n`);
  } else {
    process.stdout.write(`${line}\n`);
  }
}

export const logger = {
  debug: (msg: string, fields?: Record<string, unknown>) => writeLog('debug', msg, fields),
  info: (msg: string, fields?: Record<string, unknown>) => writeLog('info', msg, fields),
  warn: (msg: string, fields?: Record<string, unknown>) => writeLog('warn', msg, fields),
  error: (msg: string, fields?: Record<string, unknown>) => writeLog('error', msg, fields),
};

export interface SpanHandle {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  startTimeMs: number;
  setAttribute(key: string, value: string | number | boolean): void;
  end(status?: 'ok' | 'error', errorMsg?: string): void;
}

export interface SpanExportEvent {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  durationMs: number;
  status: 'ok' | 'error';
  attributes: Record<string, string | number | boolean>;
  timestamp: string;
}

type SpanExporter = (span: SpanExportEvent) => void;

const registeredExporters: SpanExporter[] = [];

/**
 * Registers an OpenTelemetry-compatible span exporter hook (e.g. OTLP HTTP exporter in prod).
 */
export function registerSpanExporter(exporter: SpanExporter): () => void {
  registeredExporters.push(exporter);
  return () => {
    const idx = registeredExporters.indexOf(exporter);
    if (idx >= 0) registeredExporters.splice(idx, 1);
  };
}

export function parseTraceparent(header: string | undefined): { traceId: string; parentSpanId?: string } {
  if (header) {
    const match = /^00-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}$/i.exec(header.trim());
    if (match && match[1] !== '0'.repeat(32)) {
      return { traceId: match[1].toLowerCase(), parentSpanId: match[2].toLowerCase() };
    }
  }
  return { traceId: crypto.randomBytes(16).toString('hex') };
}

export function startSpan(name: string, parent?: { traceId?: string; parentSpanId?: string }): SpanHandle {
  const traceId = parent?.traceId || crypto.randomBytes(16).toString('hex');
  const spanId = crypto.randomBytes(8).toString('hex');
  const startTimeMs = performance.now();
  const attributes: Record<string, string | number | boolean> = {};
  let ended = false;

  return {
    traceId,
    spanId,
    parentSpanId: parent?.parentSpanId,
    name,
    startTimeMs,
    setAttribute(key, value) {
      attributes[key] = value;
    },
    end(status = 'ok', errorMsg) {
      if (ended) return;
      ended = true;
      if (errorMsg) attributes['error.message'] = errorMsg.slice(0, 200);
      const event: SpanExportEvent = {
        traceId,
        spanId,
        parentSpanId: parent?.parentSpanId,
        name,
        durationMs: Number((performance.now() - startTimeMs).toFixed(2)),
        status,
        attributes,
        timestamp: new Date().toISOString(),
      };
      for (const exporter of registeredExporters) {
        try {
          exporter(event);
        } catch {
          // Never let telemetry crash API traffic
        }
      }
      if (process.env.OTEL_EXPORTER_OTLP_ENDPOINT && registeredExporters.length === 0) {
        // Hook placeholder: emit compact trace line when OTLP endpoint is configured without SDK plugin
        logger.debug('otel.span', { ...event });
      }
    },
  };
}

export function formatTraceparent(traceId: string, spanId: string): string {
  return `00-${traceId}-${spanId}-01`;
}

export interface TracedRequest extends Request {
  traceId?: string;
  spanId?: string;
  requestId?: string;
}

export function tracingAndLoggingMiddleware(req: TracedRequest, res: Response, next: NextFunction): void {
  const incoming = typeof req.headers.traceparent === 'string' ? req.headers.traceparent : undefined;
  const parsed = parseTraceparent(incoming);
  const requestId =
    typeof req.headers['x-request-id'] === 'string' && req.headers['x-request-id'].length <= 64
      ? req.headers['x-request-id'].replace(/[^a-zA-Z0-9_-]/g, '')
      : `req_${crypto.randomBytes(6).toString('hex')}`;

  const span = startSpan(`${req.method} ${req.path}`, parsed);
  req.traceId = span.traceId;
  req.spanId = span.spanId;
  req.requestId = requestId;

  res.setHeader('x-request-id', requestId);
  res.setHeader('traceparent', formatTraceparent(span.traceId, span.spanId));

  res.on('finish', () => {
    span.setAttribute('http.method', req.method);
    span.setAttribute('http.route', req.path);
    span.setAttribute('http.status_code', res.statusCode);
    span.end(res.statusCode >= 500 ? 'error' : 'ok');

    if (req.path.startsWith('/api/')) {
      logger.info('http.request', {
        requestId,
        traceId: span.traceId,
        spanId: span.spanId,
        method: req.method,
        path: req.path,
        status: res.statusCode,
        durationMs: Number((performance.now() - span.startTimeMs).toFixed(2)),
      });
    }
  });

  next();
}
