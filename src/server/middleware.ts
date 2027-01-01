import type { NextFunction, Request, Response } from 'express';
import { z, type ZodSchema } from 'zod';

/**
 * Sliding-window in-memory rate limiter suitable for stateless single-node instances
 * or fronted by a shared API gateway/Redis limiter in multi-replica deployments.
 */
export class SlidingWindowRateLimiter {
  private readonly buckets = new Map<string, number[]>();
  private readonly windowMs: number;
  private readonly maxRequests: number;
  private lastCleanup = Date.now();

  constructor(maxRequests: number, windowMs: number) {
    this.maxRequests = Math.max(1, maxRequests);
    this.windowMs = Math.max(1000, windowMs);
  }

  check(key: string, now = Date.now()): {
    allowed: boolean;
    remaining: number;
    resetAtMs: number;
    limit: number;
  } {
    if (now - this.lastCleanup > this.windowMs * 2) {
      this.cleanup(now);
    }
    const cutoff = now - this.windowMs;
    const prev = this.buckets.get(key) ?? [];
    const active = prev.filter((ts) => ts > cutoff);
    if (active.length >= this.maxRequests) {
      const oldest = active[0] ?? now;
      this.buckets.set(key, active);
      return {
        allowed: false,
        remaining: 0,
        resetAtMs: oldest + this.windowMs,
        limit: this.maxRequests,
      };
    }
    active.push(now);
    this.buckets.set(key, active);
    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - active.length),
      resetAtMs: (active[0] ?? now) + this.windowMs,
      limit: this.maxRequests,
    };
  }

  private cleanup(now: number): void {
    this.lastCleanup = now;
    const cutoff = now - this.windowMs;
    for (const [k, list] of this.buckets.entries()) {
      const filtered = list.filter((ts) => ts > cutoff);
      if (filtered.length === 0) this.buckets.delete(k);
      else this.buckets.set(k, filtered);
    }
  }
}

export function createRateLimitMiddleware(limiter: SlidingWindowRateLimiter, bucketPrefix: string) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const clientIp =
      (typeof req.headers['x-forwarded-for'] === 'string'
        ? req.headers['x-forwarded-for'].split(',')[0]?.trim()
        : '') ||
      req.socket.remoteAddress ||
      'unknown';
    const result = limiter.check(`${bucketPrefix}:${clientIp}`);
    res.setHeader('X-RateLimit-Limit', String(result.limit));
    res.setHeader('X-RateLimit-Remaining', String(result.remaining));
    res.setHeader('X-RateLimit-Reset', String(Math.ceil(result.resetAtMs / 1000)));
    if (!result.allowed) {
      const retryAfterSec = Math.max(1, Math.ceil((result.resetAtMs - Date.now()) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: 'Rate limit exceeded. Please wait before retrying.',
        retryAfterSeconds: retryAfterSec,
      });
      return;
    }
    next();
  };
}

/**
 * Strict CORS & CSRF Origin check for API routes. Never emits wildcard '*' on authenticated traffic.
 */
export function buildAllowedOrigins(): Set<string> {
  const configured = process.env.ALLOWED_ORIGINS?.trim() || '';
  const origins = new Set<string>(['http://localhost:3000', 'http://127.0.0.1:3000']);
  const appUrl = process.env.APP_URL?.trim();
  if (appUrl) {
    try {
      origins.add(new URL(appUrl).origin);
    } catch {
      // Ignore malformed APP_URL
    }
  }
  if (configured) {
    for (const part of configured.split(',')) {
      const trimmed = part.trim();
      if (!trimmed || trimmed === '*') continue;
      try {
        origins.add(new URL(trimmed).origin);
      } catch {
        // Ignore invalid origin entry
      }
    }
  }
  return origins;
}

export function createCorsAndCsrfMiddleware(allowedOrigins: Set<string>) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
    const host = typeof req.headers['x-forwarded-host'] === 'string'
      ? req.headers['x-forwarded-host'].split(',')[0]?.trim()
      : req.get('host');

    const isSameHost = (() => {
      if (!origin || !host) return false;
      try {
        return new URL(origin).host === host;
      } catch {
        return false;
      }
    })();

    const isAllowed = origin && (allowedOrigins.has(origin) || isSameHost);
    if (isAllowed) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Authorization, Content-Type, X-API-Key, X-Request-Id, Traceparent, Idempotency-Key'
      );
      res.setHeader('Access-Control-Expose-Headers', 'X-Request-Id, Traceparent, X-RateLimit-Remaining');
    }

    if (req.method === 'OPTIONS') {
      res.status(isAllowed || !origin ? 204 : 403).end();
      return;
    }

    // Block cross-origin state-changing requests from unrecognized origins
    if (
      req.path.startsWith('/api/') &&
      origin &&
      !isAllowed &&
      (req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH' || req.method === 'DELETE')
    ) {
      res.status(403).json({ error: 'Cross-origin request rejected by origin policy.' });
      return;
    }

    next();
  };
}

export function validateBody<T>(schema: ZodSchema<T>) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Request validation failed.',
        issues: parsed.error.issues.slice(0, 8).map((i) => ({
          path: i.path.join('.'),
          message: i.message,
        })),
      });
      return;
    }
    req.body = parsed.data;
    next();
  };
}

export const AuthDemoSchema = z.object({
  profile: z.enum(['elena', 'marcus']).optional(),
});

export const AuthRegisterSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().toLowerCase().email().max(160),
  password: z.string().min(8, 'Password must be at least 8 characters.').max(200),
  role: z.enum(['Lead Investigator', 'Computational Biologist', 'Reviewer']).optional(),
});

export const AuthLoginSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(160),
  password: z.string().min(1).max(200),
});

export const AuthGoogleSchema = z.object({
  accessToken: z.string().trim().min(20).max(4096),
});

export const ApiKeyCreateSchema = z.object({
  name: z.string().trim().min(1).max(80),
  scopes: z.array(z.string()).max(10).optional(),
});

export const CreateProjectSchema = z.object({
  title: z.string().trim().min(3).max(120),
  researchQuestion: z.string().trim().min(10).max(400),
  organism: z.string().trim().max(80).optional(),
  assay: z.string().trim().max(80).optional(),
  tags: z.array(z.string().trim().max(40)).max(12).optional(),
});

export const UploadFileSchema = z.object({
  name: z.string().trim().min(1).max(160),
  content: z.string().min(1).max(5_000_000),
  description: z.string().trim().max(300).optional(),
});

export const PresignUploadSchema = z.object({
  fileName: z.string().trim().min(1).max(160),
  contentType: z.string().trim().min(1).max(120).default('application/octet-stream'),
  sizeBytes: z.number().int().positive().max(100 * 1024 * 1024 * 1024), // 100 GB cap
  sha256: z.string().regex(/^[a-fA-F0-9]{64}$/).optional(),
});

export const PresignDownloadSchema = z.object({
  objectKey: z.string().trim().min(3).max(512),
});

export const ConfirmUploadSchema = z.object({
  objectKey: z.string().trim().min(3).max(512),
  expectedSha256: z.string().trim().regex(/^[a-fA-F0-9]{64}$/),
  sizeBytes: z.number().int().positive().max(100 * 1024 * 1024 * 1024).optional(),
});

export const EnqueueJobSchema = z.object({
  kind: z.enum(['pydeseq2_deg', 'scanpy_qc', 'welch_scipy']),
  idempotencyKey: z
    .string()
    .trim()
    .min(6)
    .max(128)
    .regex(/^[a-zA-Z0-9._:-]+$/, 'idempotencyKey may only contain alphanumeric, dot, underscore, colon, or hyphen.')
    .optional(),
  method: z.enum(['pydeseq2', 'welch_scipy']).optional(),
  lfcThreshold: z.number().finite().min(0.1).max(10).optional(),
  padjThreshold: z.number().finite().gt(0).max(1).optional(),
  maxAttempts: z.number().int().min(1).max(5).optional(),
  timeoutMs: z.number().int().min(500).max(600_000).optional(),
  objectKey: z
    .string()
    .trim()
    .max(512)
    .refine((v) => !v.includes('..') && !v.includes('\0'), 'objectKey must not contain path traversal or null bytes.')
    .optional(),
  rows: z
    .array(
      z.object({
        gene: z.string().trim().min(1).max(64),
        controlCounts: z.array(z.number()).min(2).max(200),
        treatedCounts: z.array(z.number()).min(2).max(200),
      })
    )
    .min(2)
    .max(60_000)
    .optional(),
});

export const CopilotChatSchema = z.object({
  projectId: z.string().trim().min(1).max(80),
  prompt: z.string().trim().min(1).max(8000),
  mode: z.enum(['interpret', 'critique', 'next_experiment', 'compare_literature']).optional(),
  tier: z.enum(['fast', 'interactive', 'deep']).optional(),
  explicitDeepTrigger: z.boolean().optional(),
  untrustedAttachment: z
    .object({
      source: z.enum(['fastq_header', 'csv_excerpt', 'pubmed_abstract', 'pasted_note']),
      content: z.string().max(24_000),
    })
    .optional(),
});

export const HarnessProposeSchema = z.object({
  proposal: z.record(z.string(), z.unknown()),
});

export const CreateShareSnapshotSchema = z.object({
  includeRawReads: z.boolean().optional(),
});

export const NotebookTableSyncSchema = z.object({
  cellId: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[a-zA-Z0-9_-]+$/, 'cellId may only contain alphanumeric, underscore, or hyphen.'),
  title: z.string().trim().min(1).max(120),
  tableData: z.object({
    name: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(/^[a-zA-Z0-9_.-]+$/, 'Table name must be a safe identifier.'),
    columns: z.array(z.string().trim().min(1).max(80)).min(1).max(60),
    rows: z.array(z.array(z.string().max(200)).max(60)).max(2000),
    description: z.string().trim().max(300).optional(),
  }),
});

