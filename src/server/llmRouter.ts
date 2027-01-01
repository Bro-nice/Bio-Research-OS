import { GoogleGenAI } from '@google/genai';
import crypto from 'node:crypto';
import type { LlmTier } from '../lib/types';
import { metrics } from './metrics';

export interface LlmModelConfig {
  fast: string;
  interactive: string;
  deep: string;
  geminiTier: 'paid' | 'free';
  timeoutMs: number;
  dailyTokenBudget: number;
  monthlyTokenBudget: number;
  cacheTtlSeconds: number;
}

export function loadLlmConfig(env: NodeJS.ProcessEnv = process.env): LlmModelConfig {
  const rawTier = (env.GEMINI_TIER ?? '').trim().toLowerCase();
  const geminiTier: 'paid' | 'free' = rawTier === 'free' ? 'free' : 'paid';
  const legacyModel = env.GEMINI_MODEL?.trim();
  const parsePosInt = (val: string | undefined, fallback: number): number => {
    const n = Number(val);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
  };
  return {
    fast: env.GEMINI_MODEL_FAST?.trim() || 'gemini-3.5-flash-lite',
    interactive: env.GEMINI_MODEL_INTERACTIVE?.trim() || legacyModel || 'gemini-4-hydrogen',
    deep: env.GEMINI_MODEL_DEEP?.trim() || 'gemini-4-carbon',
    geminiTier,
    timeoutMs: parsePosInt(env.LLM_TIMEOUT_MS, 25_000),
    dailyTokenBudget: parsePosInt(env.LLM_TENANT_DAILY_TOKEN_BUDGET, 200_000),
    monthlyTokenBudget: parsePosInt(env.LLM_TENANT_MONTHLY_TOKEN_BUDGET, 2_000_000),
    cacheTtlSeconds: parsePosInt(env.LLM_CACHE_TTL_SECONDS, 3600),
  };
}

/**
 * Explicit production warning when GEMINI_TIER=free is configured (free-tier content
 * may be used to improve models, whereas paid tier does not train on customer data).
 */
export function warnIfFreeTierInProd(
  env: NodeJS.ProcessEnv = process.env,
  warnFn: (msg: string) => void = console.warn
): boolean {
  const isProd = (env.NODE_ENV ?? '').trim().toLowerCase() === 'production';
  const isFree = (env.GEMINI_TIER ?? '').trim().toLowerCase() === 'free';
  if (isProd && isFree) {
    warnFn(
      '[SECURITY][LLM] GEMINI_TIER=free detected in production. Free-tier prompts/outputs may be used to improve provider models; upgrade to a paid billing tier before processing proprietary or sensitive research data.'
    );
    return true;
  }
  return false;
}

export class TokenBudgetExceededError extends Error {
  readonly status = 429;
  readonly code = 'LLM_TOKEN_BUDGET_EXCEEDED';
  readonly tenantId: string;
  readonly scope: 'daily' | 'monthly';
  readonly used: number;
  readonly limit: number;

  constructor(params: { tenantId: string; scope: 'daily' | 'monthly'; used: number; limit: number }) {
    super(
      `Tenant "${params.tenantId}" exceeded its ${params.scope} LLM token budget (${params.used}/${params.limit} tokens).`
    );
    this.name = 'TokenBudgetExceededError';
    this.tenantId = params.tenantId;
    this.scope = params.scope;
    this.used = params.used;
    this.limit = params.limit;
  }
}

export class DeepTierGuardError extends Error {
  readonly status = 403;
  readonly code = 'DEEP_TIER_EXPLICIT_TRIGGER_REQUIRED';

  constructor(message = 'Deep synthesis tier requires explicit user-triggered confirmation.') {
    super(message);
    this.name = 'DeepTierGuardError';
  }
}

export interface TenantBudgetSnapshot {
  tenantId: string;
  dayKey: string;
  monthKey: string;
  dailyUsed: number;
  dailyLimit: number;
  monthlyUsed: number;
  monthlyLimit: number;
  cacheWrites: number;
}

/**
 * Per-tenant daily & monthly token budget tracker (thinking tokens count as output).
 */
export class TenantTokenBudgetTracker {
  private readonly dailyUsage = new Map<string, number>();
  private readonly monthlyUsage = new Map<string, number>();
  private readonly cacheWrites = new Map<string, number>();
  private readonly dailyLimit: number;
  private readonly monthlyLimit: number;
  private readonly nowFn: () => Date;

  constructor(options: { dailyLimit: number; monthlyLimit: number; nowFn?: () => Date }) {
    this.dailyLimit = Math.max(1, options.dailyLimit);
    this.monthlyLimit = Math.max(this.dailyLimit, options.monthlyLimit);
    this.nowFn = options.nowFn ?? (() => new Date());
  }

  private keys(tenantId: string): { dayKey: string; monthKey: string; dBucket: string; mBucket: string } {
    const iso = this.nowFn().toISOString();
    const dayKey = iso.slice(0, 10);
    const monthKey = iso.slice(0, 7);
    return {
      dayKey,
      monthKey,
      dBucket: `${tenantId}:${dayKey}`,
      mBucket: `${tenantId}:${monthKey}`,
    };
  }

  snapshot(tenantId: string): TenantBudgetSnapshot {
    const { dayKey, monthKey, dBucket, mBucket } = this.keys(tenantId);
    return {
      tenantId,
      dayKey,
      monthKey,
      dailyUsed: this.dailyUsage.get(dBucket) ?? 0,
      dailyLimit: this.dailyLimit,
      monthlyUsed: this.monthlyUsage.get(mBucket) ?? 0,
      monthlyLimit: this.monthlyLimit,
      cacheWrites: this.cacheWrites.get(mBucket) ?? 0,
    };
  }

  assertCanSpend(tenantId: string, estimatedTokens: number): void {
    const { dBucket, mBucket } = this.keys(tenantId);
    const dayUsed = this.dailyUsage.get(dBucket) ?? 0;
    const monthUsed = this.monthlyUsage.get(mBucket) ?? 0;
    if (dayUsed + estimatedTokens > this.dailyLimit) {
      throw new TokenBudgetExceededError({
        tenantId,
        scope: 'daily',
        used: dayUsed,
        limit: this.dailyLimit,
      });
    }
    if (monthUsed + estimatedTokens > this.monthlyLimit) {
      throw new TokenBudgetExceededError({
        tenantId,
        scope: 'monthly',
        used: monthUsed,
        limit: this.monthlyLimit,
      });
    }
  }

  recordUsage(tenantId: string, totalTokens: number, isCacheWrite = false): TenantBudgetSnapshot {
    const { dBucket, mBucket } = this.keys(tenantId);
    const safeTokens = Math.max(0, Math.ceil(totalTokens));
    this.dailyUsage.set(dBucket, (this.dailyUsage.get(dBucket) ?? 0) + safeTokens);
    this.monthlyUsage.set(mBucket, (this.monthlyUsage.get(mBucket) ?? 0) + safeTokens);
    if (isCacheWrite) {
      this.cacheWrites.set(mBucket, (this.cacheWrites.get(mBucket) ?? 0) + 1);
    }
    return this.snapshot(tenantId);
  }
}

export interface LlmTextRequest {
  tier: LlmTier;
  systemInstruction: string;
  input: string;
  tenantId: string;
  schema?: Record<string, unknown>;
  thinkingLevel?: 'minimal' | 'low' | 'medium' | 'high';
  explicitUserTrigger?: boolean;
  cacheContextKey?: string;
  allowFallbackOn429?: boolean;
  timeoutMs?: number;
}

export interface LlmTextResponse {
  text: string;
  tier: LlmTier;
  modelUsed: string;
  fallbackUsed: boolean;
  estimatedInputTokens: number;
  estimatedOutputTokens: number;
  totalTokensBilled: number;
  cacheWriteApplied: boolean;
  requestSha256: string;
}

export interface LlmProvider {
  readonly name: string;
  estimateTokens(text: string): number;
  generateStructured<T = unknown>(params: {
    model: string;
    systemInstruction: string;
    input: string;
    schema?: Record<string, unknown>;
    thinkingLevel?: 'minimal' | 'low' | 'medium' | 'high';
    timeoutMs: number;
    store?: boolean;
  }): Promise<{ text: string; parsed?: T; usageTokens?: number }>;
  streamChat(params: {
    model: string;
    systemInstruction: string;
    input: string;
    thinkingLevel?: 'minimal' | 'low' | 'medium' | 'high';
    timeoutMs: number;
    store?: boolean;
  }): AsyncIterable<string>;
}

export function defaultEstimateTokens(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}

function isResourceExhausted(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  const status = (err as { status?: number; statusCode?: number })?.status ??
    (err as { status?: number; statusCode?: number })?.statusCode;
  return status === 429 || /\b(429|RESOURCE_EXHAUSTED|quota|rate limit)\b/i.test(msg);
}

function isRetryableTransient(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /\b(500|502|503|504|timeout|ECONNRESET|ETIMEDOUT)\b/i.test(msg);
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`LLM request timed out after ${timeoutMs}ms (${label}).`));
    }, timeoutMs);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      }
    );
  });
}

/**
 * Default server-side @google/genai provider using the Interactions API
 * (`ai.interactions.create`) with `store: false` by default and User-Agent telemetry header.
 */
export class GeminiLlmProvider implements LlmProvider {
  readonly name = 'gemini';
  private readonly ai: GoogleGenAI;

  constructor(apiKey?: string) {
    this.ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }

  estimateTokens(text: string): number {
    return defaultEstimateTokens(text);
  }

  async generateStructured<T = unknown>(params: {
    model: string;
    systemInstruction: string;
    input: string;
    schema?: Record<string, unknown>;
    thinkingLevel?: 'minimal' | 'low' | 'medium' | 'high';
    timeoutMs: number;
    store?: boolean;
  }): Promise<{ text: string; parsed?: T; usageTokens?: number }> {
    const interaction = await withTimeout(
      this.ai.interactions.create({
        model: params.model,
        system_instruction: params.systemInstruction,
        input: params.input,
        store: params.store ?? false,
        ...(params.thinkingLevel ? { generation_config: { thinking_level: params.thinkingLevel } } : {}),
        ...(params.schema
          ? {
              response_format: {
                type: 'text' as const,
                mime_type: 'application/json' as const,
                schema: params.schema,
              },
            }
          : {}),
      }),
      params.timeoutMs,
      params.model
    );

    const text = interaction.output_text?.trim() ?? '';
    let parsed: T | undefined;
    if (params.schema && text) {
      parsed = JSON.parse(text) as T;
    }
    const usage = (interaction as unknown as { usage?: { total_tokens?: number } }).usage;
    return {
      text,
      parsed,
      usageTokens: typeof usage?.total_tokens === 'number' ? usage.total_tokens : undefined,
    };
  }

  async *streamChat(params: {
    model: string;
    systemInstruction: string;
    input: string;
    thinkingLevel?: 'minimal' | 'low' | 'medium' | 'high';
    timeoutMs: number;
    store?: boolean;
  }): AsyncIterable<string> {
    const stream = await withTimeout(
      this.ai.interactions.create({
        model: params.model,
        system_instruction: params.systemInstruction,
        input: params.input,
        stream: true,
        store: params.store ?? false,
        ...(params.thinkingLevel ? { generation_config: { thinking_level: params.thinkingLevel } } : {}),
      }),
      params.timeoutMs,
      params.model
    );

    for await (const event of stream) {
      if (event.event_type === 'step.delta' && event.delta.type === 'text' && event.delta.text) {
        yield event.delta.text;
      }
    }
  }
}

export class LlmRouter {
  readonly config: LlmModelConfig;
  readonly budgets: TenantTokenBudgetTracker;
  private readonly provider: LlmProvider;
  private readonly seenCacheKeys = new Map<string, number>();

  constructor(options?: {
    provider?: LlmProvider;
    config?: LlmModelConfig;
    budgets?: TenantTokenBudgetTracker;
    env?: NodeJS.ProcessEnv;
  }) {
    const env = options?.env ?? process.env;
    this.config = options?.config ?? loadLlmConfig(env);
    this.provider = options?.provider ?? new GeminiLlmProvider(env.GEMINI_API_KEY);
    this.budgets =
      options?.budgets ??
      new TenantTokenBudgetTracker({
        dailyLimit: this.config.dailyTokenBudget,
        monthlyLimit: this.config.monthlyTokenBudget,
      });
  }

  resolveModelForTier(tier: LlmTier): string {
    switch (tier) {
      case 'fast':
        return this.config.fast;
      case 'deep':
        return this.config.deep;
      case 'interactive':
      default:
        return this.config.interactive;
    }
  }

  estimateTokens(text: string): number {
    return this.provider.estimateTokens(text);
  }

  private fallbackChain(tier: LlmTier): LlmTier[] {
    if (tier === 'deep') return ['deep', 'interactive', 'fast'];
    if (tier === 'interactive') return ['interactive', 'fast'];
    return ['fast'];
  }

  private isNewCacheWrite(cacheKey?: string): boolean {
    if (!cacheKey) return false;
    const now = Date.now();
    const expiry = this.seenCacheKeys.get(cacheKey) ?? 0;
    if (expiry > now) return false;
    this.seenCacheKeys.set(cacheKey, now + this.config.cacheTtlSeconds * 1000);
    return true;
  }

  async generate(req: LlmTextRequest): Promise<LlmTextResponse> {
    if (req.tier === 'deep' && req.explicitUserTrigger !== true) {
      throw new DeepTierGuardError(
        'Deep critique/synthesis tier (gemini-4-carbon) may only run when explicitly triggered by the user.'
      );
    }

    const requestSha256 = crypto
      .createHash('sha256')
      .update(`${req.tier}\n${req.systemInstruction}\n${req.input}`)
      .digest('hex');

    const estInput =
      this.provider.estimateTokens(req.systemInstruction) + this.provider.estimateTokens(req.input);
    const cacheWriteApplied = this.isNewCacheWrite(req.cacheContextKey);
    // Account for Gemini 4 cache-write pricing multiplier (1.25x base input starting Jan 12, 2027)
    const effectiveInputReserve = cacheWriteApplied ? Math.ceil(estInput * 1.25) : estInput;
    const estTotalReserve = effectiveInputReserve + 400; // reserve modest output + thinking allowance

    this.budgets.assertCanSpend(req.tenantId, estTotalReserve);

    const chain = req.allowFallbackOn429 === false ? [req.tier] : this.fallbackChain(req.tier);
    const timeoutMs = req.timeoutMs ?? this.config.timeoutMs;
    let lastError: unknown;

    for (let idx = 0; idx < chain.length; idx += 1) {
      const candidateTier = chain[idx];
      const model = this.resolveModelForTier(candidateTier);
      const thinkingLevel =
        req.thinkingLevel ??
        (candidateTier === 'fast'
          ? 'minimal'
          : candidateTier === 'deep'
            ? 'high'
            : 'medium');

      for (let attempt = 0; attempt <= 1; attempt += 1) {
        try {
          const out = await this.provider.generateStructured({
            model,
            systemInstruction: req.systemInstruction,
            input: req.input,
            schema: req.schema,
            thinkingLevel,
            timeoutMs,
            store: false,
          });
          const estOutput = this.provider.estimateTokens(out.text);
          const billed = out.usageTokens ?? effectiveInputReserve + estOutput;
          this.budgets.recordUsage(req.tenantId, billed, cacheWriteApplied);
          metrics.recordLlmUsage({
            tier: candidateTier,
            model,
            inputTokens: effectiveInputReserve,
            outputTokens: Math.max(estOutput, billed - effectiveInputReserve),
            totalTokens: billed,
            fallbackUsed: idx > 0,
            cacheWriteApplied,
          });
          return {
            text: out.text,
            tier: candidateTier,
            modelUsed: model,
            fallbackUsed: idx > 0,
            estimatedInputTokens: estInput,
            estimatedOutputTokens: estOutput,
            totalTokensBilled: billed,
            cacheWriteApplied,
            requestSha256,
          };
        } catch (err) {
          lastError = err;
          if (isResourceExhausted(err)) {
            // Fall through to lower-cost tier on HTTP 429 RESOURCE_EXHAUSTED
            break;
          }
          if (!isRetryableTransient(err) || attempt === 1) {
            throw err;
          }
          await new Promise((r) => setTimeout(r, 250 * Math.pow(2, attempt)));
        }
      }
    }

    throw lastError ?? new Error('All configured LLM tiers failed.');
  }

  streamChat(req: LlmTextRequest): AsyncIterable<string> {
    if (req.tier === 'deep' && req.explicitUserTrigger !== true) {
      throw new DeepTierGuardError();
    }
    const estInput =
      this.provider.estimateTokens(req.systemInstruction) + this.provider.estimateTokens(req.input);
    this.budgets.assertCanSpend(req.tenantId, estInput + 400);
    const model = this.resolveModelForTier(req.tier);
    const thinkingLevel = req.thinkingLevel ?? (req.tier === 'fast' ? 'minimal' : 'medium');
    const timeoutMs = req.timeoutMs ?? this.config.timeoutMs;
    const budgets = this.budgets;
    const provider = this.provider;
    const stream = provider.streamChat({
      model,
      systemInstruction: req.systemInstruction,
      input: req.input,
      thinkingLevel,
      timeoutMs,
      store: false,
    });
    return {
      async *[Symbol.asyncIterator]() {
        let collected = '';
        for await (const chunk of stream) {
          collected += chunk;
          yield chunk;
        }
        budgets.recordUsage(req.tenantId, estInput + provider.estimateTokens(collected), false);
      },
    };
  }
}
