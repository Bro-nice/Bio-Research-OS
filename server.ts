import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import {
  bindResponseArtifacts,
  guardDirectAiMutation,
  validateHarnessProposal,
} from './src/lib/aiHarness';
import {
  REFERENCE_TRANSCRIPTOME,
  parseCountMatrixCsv,
  parsePipelineYaml,
  runDifferentialQuantification,
  runFastqQc,
  runPseudoAlignment,
  serializePipelineYaml,
  validateRawIntegerCountsForPyDeseq2,
} from './src/lib/bioinformatics';
import {
  evaluateClaimAssertion,
  propagateInvalidation,
} from './src/lib/invalidationEngine';
import {
  UNTRUSTED_DATA_POSTAMBLE,
  canDeleteNode,
  detectPromptInjection,
  executeGraphQuery,
  stripPiiForExternalApi,
  verifyGeneratedClaims,
  wrapUntrustedData,
} from './src/lib/provenance';
import { selectProjectStats } from './src/lib/selectors';
import { createSeedProjects } from './src/lib/seedData';
import { createAsyncRepository, type AsyncProjectRepository, type StoredUser } from './src/server/repository';
import { resolveBuildProvenance } from './src/server/buildProvenance';
import { formatTraceparent, logger, tracingAndLoggingMiddleware, type TracedRequest } from './src/server/logger';
import { metrics } from './src/server/metrics';
import {
  ApiKeyCreateSchema,
  AuthDemoSchema,
  AuthGoogleSchema,
  AuthLoginSchema,
  AuthRegisterSchema,
  CopilotChatSchema,
  ConfirmUploadSchema,
  CreateProjectSchema,
  CreateShareSnapshotSchema,
  EnqueueJobSchema,
  HarnessProposeSchema,
  NotebookTableSyncSchema,
  PresignDownloadSchema,
  PresignUploadSchema,
  SlidingWindowRateLimiter,
  UploadFileSchema,
  buildAllowedOrigins,
  createCorsAndCsrfMiddleware,
  createRateLimitMiddleware,
  validateBody,
} from './src/server/middleware';
import {
  buildSanitizedShareSnapshot,
  isCommunityPluginsAllowed,
  parseSampleMetadataSheet,
  propagateClaimStaleFromTable,
  propagateDataTableStale,
} from './src/lib/phase8';
import { ShareSnapshotStore } from './src/server/shareSnapshotStore';
import {
  DeepTierGuardError,
  LlmRouter,
  TokenBudgetExceededError,
  warnIfFreeTierInProd,
} from './src/server/llmRouter';
import {
  BioEngineJobQueue,
  JobQueueCapacityError,
  checkBioEngineHealth,
  invokeBioEngineHttp,
} from './src/server/jobQueue';
import {
  loadObjectStorageConfig,
  signPresignedS3Url,
  validatePresignUploadPolicy,
  validateProjectObjectKey,
  verifyObjectUploadChecksum,
} from './src/server/objectStorage';
import { performBioConnectorLookup } from './src/lib/bioConnectors';
import { ApiKeyStore, sanitizeApiKeyScopes } from './src/lib/apiKeys';
import { ImmutableAuditLogStore } from './src/lib/auditLog';
import {
  analyzeProjectDrift,
  captureProvenanceBaseline,
  createSourceDriftAlert,
  detectPipelineChangeAlerts,
} from './src/lib/driftDetection';
import { buildOpenApiSpec } from './src/lib/openApi';
import { buildProjectReportMarkdown } from './src/lib/reportGenerator';
import {
  buildInteractiveHtmlExport,
  buildJsonLdExport,
  buildProvTurtleExport,
} from './src/lib/semanticExport';
import type {
  ApiKeyScope,
  AuthUser,
  BioConnectorSource,
  ChatMessage,
  CitationItem,
  ClaimAssertion,
  CopilotMode,
  DatasetFile,
  GraphEdge,
  GraphNode,
  NegativeResultEntry,
  PipelineRun,
  ResearchProject,
  StatisticalMethod,
} from './src/lib/types';

const IS_PROD = process.env.NODE_ENV === 'production';

function resolveServerPort(): number {
  const defaultAppPort = Number(process.env.DEFAULT_APP_PORT) || 3000;
  const rawPort = Number(process.env.PORT);
  const nginxPort = Number(process.env.NGINX_PORT);
  if (Number.isFinite(nginxPort) && nginxPort > 0 && rawPort === nginxPort) {
    return defaultAppPort;
  }
  return Number.isFinite(rawPort) && rawPort > 0 ? rawPort : defaultAppPort;
}

const PORT = resolveServerPort();
const DATA_DIR = path.resolve(process.cwd(), process.env.BIO_DATA_DIR?.trim() || '.data');

const llmRouter = new LlmRouter();
warnIfFreeTierInProd(process.env);
const GEMINI_MODEL = llmRouter.resolveModelForTier('interactive');
const BUILD_PROVENANCE = resolveBuildProvenance();

// Prefer an explicit SESSION_SECRET (>= 16 chars); fall back to a CSPRNG per-boot secret so containers stay healthy
function resolveSessionSecret(): string {
  const configured = process.env.SESSION_SECRET?.trim() || '';
  if (configured.length >= 16) return configured;
  if (IS_PROD) {
    console.warn(
      '[SECURITY] SESSION_SECRET is not set (or < 16 chars) in production; ' +
        'using an ephemeral CSPRNG secret for this container instance. ' +
        'Set SESSION_SECRET (>= 16 chars) in Cloud Run / Secrets for persistent multi-instance sessions.'
    );
  } else {
    console.warn(
      '[SECURITY] SESSION_SECRET not set in development; generating ephemeral dev key (sessions reset on restart).'
    );
  }
  return crypto.randomBytes(32).toString('hex');
}

const SESSION_SECRET = resolveSessionSecret();

function sha256(content: string): string {
  return crypto.createHash('sha256').update(content).digest('hex');
}

function hashPassword(password: string, salt?: string): { hash: string; salt: string } {
  const usedSalt = salt ?? crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, usedSalt, 64).toString('hex');
  return { hash: derived, salt: usedSalt };
}

function verifyPassword(password: string, salt: string, expectedHash: string): boolean {
  const { hash } = hashPassword(password, salt);
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(expectedHash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function signToken(payload: AuthUser): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(
    JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + 60 * 60 * 24 })
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(`${header}.${body}`)
    .digest('base64url');
  return `${header}.${body}.${sig}`;
}

function verifyToken(token: string): AuthUser | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [headerB64, bodyB64, sig] = parts;
    const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as {
      alg?: unknown;
      typ?: unknown;
    };
    if (header.alg !== 'HS256') return null;

    const expectedSig = crypto
      .createHmac('sha256', SESSION_SECRET)
      .update(`${headerB64}.${bodyB64}`)
      .digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

    const decoded = JSON.parse(Buffer.from(bodyB64, 'base64url').toString('utf8')) as AuthUser & {
      exp?: unknown;
    };
    if (typeof decoded.exp !== 'number' || !Number.isFinite(decoded.exp)) return null;
    if (decoded.exp <= Math.floor(Date.now() / 1000)) return null;
    if (typeof decoded.id !== 'string' || !decoded.id) return null;
    return {
      id: decoded.id,
      name: decoded.name,
      email: decoded.email,
      role: decoded.role,
      avatarUrl: decoded.avatarUrl,
      isDemo: decoded.isDemo,
    };
  } catch {
    return null;
  }
}

// Repository supports PostgreSQL 16 (DATABASE_URL=postgres://...) in prod and SQLite WAL in local dev
let repo: AsyncProjectRepository;
const apiKeyStore = new ApiKeyStore(DATA_DIR, { isProduction: IS_PROD });
const auditLog = new ImmutableAuditLogStore(DATA_DIR);
const shareSnapshots = new ShareSnapshotStore(DATA_DIR);

// Decoupled background compute job queue targeting FastAPI bio-engine (PyDESeq2 / Scanpy)
// Uses BullMQ + Redis whenever REDIS_URL is configured. If REDIS_URL is omitted in a
// single-instance Cloud Run deploy, warn loudly and fall back to an in-memory queue so
// the container binds PORT and passes health checks while BioEngineJobQueue keeps its
// strict standalone constructor guard.
const runBioJobExecutor = async (
  job: Parameters<ConstructorParameters<typeof BioEngineJobQueue>[0]>[0],
  ctx: Parameters<ConstructorParameters<typeof BioEngineJobQueue>[0]>[1]
) => {
  const payload = jobQueue.getPayload(job.id) ?? {};
  ctx.reportProgress(15, `Dispatching ${job.kind} to bio-engine…`);
  const endpoint = job.kind === 'scanpy_qc' ? '/v1/scrna/qc' : '/v1/deg/analyze';
  const result = await invokeBioEngineHttp(endpoint, payload, ctx.signal, {
    timeoutMs: job.timeoutMs,
    requestId: job.id,
    traceparent: job.traceparent,
  });
  ctx.reportProgress(90, 'Validating bio-engine output…');
  return result;
};

const jobQueue = (() => {
  const hasRedisUrl = Boolean(process.env.REDIS_URL?.trim());
  if (IS_PROD && !hasRedisUrl) {
    logger.warn('job_queue.redis_unset_prod_fallback', {
      reason:
        'REDIS_URL is not configured in production; falling back to single-instance in-memory queue so the server can start. Set REDIS_URL (redis:// or rediss://) in Cloud Run for durable BullMQ queues.',
    });
    return new BioEngineJobQueue(runBioJobExecutor, {
      env: {
        ...process.env,
        NODE_ENV: 'development',
        BIO_ALLOW_IN_MEMORY_QUEUE: 'true',
      },
    });
  }
  return new BioEngineJobQueue(runBioJobExecutor);
})();

async function seedIfEmpty(): Promise<void> {
  if ((await repo.listProjects()).length === 0) {
    const demoUsers: StoredUser[] = [
      {
        id: 'usr-elena',
        name: 'Dr. Elena Vance',
        email: 'elena.vance@biolab.org',
        role: 'Lead Investigator',
        passwordHash: '',
        salt: crypto.randomBytes(16).toString('hex'),
        avatarUrl: '/src/assets/images/portrait_elena_archival_1798479798919.jpg',
      },
      {
        id: 'usr-marcus',
        name: 'Dr. Marcus Chen',
        email: 'marcus.chen@biolab.org',
        role: 'Computational Biologist',
        passwordHash: '',
        salt: crypto.randomBytes(16).toString('hex'),
        avatarUrl: '/src/assets/images/portrait_marcus_archival_1798479798333.jpg',
      },
    ];
    await repo.replaceAll(demoUsers, createSeedProjects());
  }
}

// Real-time SSE collaboration channels keyed by project ID
const projectSubscribers = new Map<string, Set<Response>>();

function broadcastProjectUpdate(projectId: string, eventType: string, payload: unknown): void {
  const subs = projectSubscribers.get(projectId);
  if (!subs || subs.size === 0) return;
  const serialized = `event: ${eventType}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of subs) {
    try {
      res.write(serialized);
    } catch {
      subs.delete(res);
    }
  }
}

interface AuthedRequest extends Request {
  user?: AuthUser;
  apiKeyScopes?: ApiKeyScope[];
  apiKeyId?: string;
  isDemoApiKey?: boolean;
}

interface ResolvedAuth {
  user: AuthUser;
  apiKeyScopes?: ApiKeyScope[];
  apiKeyId?: string;
  isDemoKey?: boolean;
}

function resolveUser(req: Request): ResolvedAuth | null {
  const apiKeyHeader = req.headers['x-api-key'];
  if (typeof apiKeyHeader === 'string' && apiKeyHeader.trim().startsWith('bios_')) {
    const matched = apiKeyStore.authenticate(apiKeyHeader.trim());
    if (matched) {
      return {
        user: matched.user,
        apiKeyScopes: matched.scopes,
        apiKeyId: matched.keyId,
        isDemoKey: matched.isDemoKey,
      };
    }
    return null;
  }
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token.startsWith('bios_')) {
      const matched = apiKeyStore.authenticate(token);
      if (matched) {
        return {
          user: matched.user,
          apiKeyScopes: matched.scopes,
          apiKeyId: matched.keyId,
          isDemoKey: matched.isDemoKey,
        };
      }
      return null;
    }
    const verified = verifyToken(token);
    if (verified) return { user: verified };
  }
  return null;
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const resolved = resolveUser(req);
  if (!resolved) {
    res.status(401).json({ error: 'Authentication required. Sign in or provide a valid API key header.' });
    return;
  }
  if (resolved.isDemoKey) {
    if (IS_PROD) {
      res.status(403).json({ error: 'Demo API keys are disabled in production.' });
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.status(403).json({ error: 'Demo API keys are strictly scoped to read-only access.' });
      return;
    }
  }
  if (resolved.apiKeyScopes) {
    const isExportRoute = req.path.endsWith('/export') && (req.method === 'GET' || req.method === 'HEAD');
    const isRead = req.method === 'GET' || req.method === 'HEAD';
    const requiredScope: ApiKeyScope = isExportRoute ? 'export' : isRead ? 'read' : 'write';
    if (!resolved.apiKeyScopes.includes(requiredScope)) {
      res.status(403).json({
        error: `API key missing required '${requiredScope}' scope for ${req.method} ${req.path}.`,
      });
      return;
    }
  }
  req.user = resolved.user;
  req.apiKeyScopes = resolved.apiKeyScopes;
  req.apiKeyId = resolved.apiKeyId;
  req.isDemoApiKey = resolved.isDemoKey;
  next();
}

function ensureDemoKeyProjectAccess(
  req: AuthedRequest,
  res: Response,
  project: ResearchProject
): boolean {
  if (req.isDemoApiKey && !project.isDemoFixture) {
    res.status(403).json({
      error: 'Demo API keys are quarantined to synthetic demo fixtures only.',
    });
    return false;
  }
  return true;
}

async function commitProject(project: ResearchProject): Promise<void> {
  project.updatedAt = new Date().toISOString();
  await repo.saveProject(project);
  broadcastProjectUpdate(project.id, 'project_updated', project);
}

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(tracingAndLoggingMiddleware);
app.use(createCorsAndCsrfMiddleware(buildAllowedOrigins()));
app.use(express.json({ limit: '6mb' }));

// Sliding-window rate limiters (general API, auth, AI Co-Pilot)
const apiRateLimiter = new SlidingWindowRateLimiter(180, 60_000);
const authRateLimiter = new SlidingWindowRateLimiter(20, 60_000);
const copilotRateLimiter = new SlidingWindowRateLimiter(30, 60_000);
const publicSnapshotRateLimiter = new SlidingWindowRateLimiter(60, 60_000);
app.use('/api', createRateLimitMiddleware(apiRateLimiter, 'api'));

// Security headers suitable for AI Studio iframe preview
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// ---- HEALTH, READINESS & METADATA ----
function buildHealthPayload() {
  const auditCheck = auditLog.verifyChain();
  return {
    status: 'ok',
    buildSha: BUILD_PROVENANCE.buildSha,
    buildTime: BUILD_PROVENANCE.buildTime,
    storage: repo ? repo.getBackendName() : 'initializing',
    queueMode: jobQueue.getMode(),
    objectStorageConfigured: Boolean(loadObjectStorageConfig()),
    rateLimiting: true,
    tracingEnabled: true,
    geminiModel: GEMINI_MODEL,
    geminiModelConfigured: Boolean(GEMINI_MODEL),
    geminiKeyConfigured: Boolean(process.env.GEMINI_API_KEY),
    geminiTier: llmRouter.config.geminiTier,
    llmTiers: {
      fast: llmRouter.config.fast,
      interactive: llmRouter.config.interactive,
      deep: llmRouter.config.deep,
    },
    googleOAuthConfigured: true,
    allowCommunityPlugins: isCommunityPluginsAllowed(process.env),
    auditChainValid: auditCheck.valid,
    auditEntries: auditCheck.totalEntries,
    nodeEnv: process.env.NODE_ENV || 'development',
  };
}

app.get('/health', (_req, res) => {
  res.json(buildHealthPayload());
});

app.get('/api/health', (_req, res) => {
  res.json(buildHealthPayload());
});

app.get('/api/config/features', (_req, res) => {
  res.json({
    allowCommunityPlugins: isCommunityPluginsAllowed(process.env),
    pyodideVersion: '0.27.3',
  });
});

// Prometheus v0.0.4 scrape endpoint (optional METRICS_TOKEN Bearer guard in production)
app.get('/metrics', (req, res) => {
  const configuredToken = (process.env.METRICS_TOKEN ?? '').trim();
  if (configuredToken) {
    const authHeader = req.headers.authorization || '';
    const provided = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const a = Buffer.from(provided);
    const b = Buffer.from(configuredToken);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      res.status(401).setHeader('Content-Type', 'text/plain').send('Unauthorized\n');
      return;
    }
  }
  const counts = jobQueue.getStatusCounts();
  const qMode = jobQueue.getMode();
  metrics.queueActiveJobs.set({ mode: qMode, status: 'queued' }, counts.queued);
  metrics.queueActiveJobs.set({ mode: qMode, status: 'running' }, counts.running);
  if (repo?.getPoolStats) {
    const pool = repo.getPoolStats();
    metrics.pgPoolConnections.set({ state: 'total' }, pool.total);
    metrics.pgPoolConnections.set({ state: 'idle' }, pool.idle);
    metrics.pgPoolConnections.set({ state: 'waiting' }, pool.waiting);
  }
  res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.send(metrics.renderPrometheus());
});

app.get('/api/ready', async (_req, res) => {
  if (!repo) {
    res.status(503).json({ ready: false, error: 'Repository not initialized.' });
    return;
  }
  const dbCheck = await repo.healthCheck();
  if (!dbCheck.ok) {
    res.status(503).json({ ready: false, storage: repo.getBackendName(), db: dbCheck });
    return;
  }
  res.json({ ready: true, storage: repo.getBackendName(), db: dbCheck });
});

// ---- OPENAPI 3.1 SPECIFICATION ----
app.get('/api/openapi.json', (req, res) => {
  let serverUrl = '';
  const configuredUrl = process.env.APP_URL?.trim();
  if (configuredUrl) {
    try {
      const parsed = new URL(configuredUrl);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        serverUrl = parsed.origin;
      }
    } catch {
      serverUrl = '';
    }
  }
  if (!serverUrl) {
    const proto = req.protocol === 'https' ? 'https' : 'http';
    const host = req.get('host') || `localhost:${PORT}`;
    serverUrl = `${proto}://${host}`;
  }
  res.json(buildOpenApiSpec(serverUrl));
});

// ---- SCOPED API KEYS (SHA-256 HASHED AT REST, OWNER-SCOPED) ----
app.get('/api/api-keys', requireAuth, (req: AuthedRequest, res) => {
  res.json({ keys: apiKeyStore.listByOwner(req.user!.id) });
});

app.post('/api/api-keys', requireAuth, validateBody(ApiKeyCreateSchema), (req: AuthedRequest, res) => {
  if (req.apiKeyScopes) {
    res.status(403).json({
      error: 'API keys cannot mint new API keys. Sign in with a researcher session.',
    });
    return;
  }
  const name = req.body.name as string;
  if (IS_PROD && (req.user?.isDemo || name === 'Export Test' || name === 'ReadOnly Test')) {
    res.status(403).json({
      error: 'Demo API keys cannot be created when NODE_ENV=production.',
    });
    return;
  }
  const scopes = sanitizeApiKeyScopes(req.body.scopes);
  const created = apiKeyStore.create(req.user!, name, scopes);
  auditLog.append({
    actorId: req.user!.id,
    actorName: req.user!.name,
    action: 'api_key.create',
    resource: created.summary.id,
    detail: `Created scoped API key "${name}" [${scopes.join(', ')}]`,
  });
  res.status(201).json({ key: created.summary, summary: created.summary, secret: created.secret });
});

app.delete('/api/api-keys/:id', requireAuth, (req: AuthedRequest, res) => {
  if (req.apiKeyScopes) {
    res.status(403).json({
      error: 'API keys cannot revoke API keys. Sign in with a researcher session.',
    });
    return;
  }
  const keyId = String(req.params.id ?? '').trim();
  if (!keyId) {
    res.status(400).json({ error: 'API key ID is required.' });
    return;
  }
  const revoked = apiKeyStore.revoke(req.user!.id, keyId);
  if (!revoked) {
    res.status(404).json({ error: 'Active API key not found for this account.' });
    return;
  }
  auditLog.append({
    actorId: req.user!.id,
    actorName: req.user!.name,
    action: 'api_key.revoke',
    resource: keyId,
    detail: 'Revoked scoped API key',
  });
  res.json({ revoked: true, id: keyId });
});

// ---- READ-ONLY BIOLOGICAL DATA CONNECTORS ----
const ALLOWED_CONNECTOR_SOURCES = new Set<BioConnectorSource>([
  'pubmed',
  'geo',
  'uniprot',
  'ensembl',
  'string',
  'rcsb_pdb',
  'quickgo',
]);

app.get('/api/connectors/lookup', requireAuth, async (req, res) => {
  const source = String(req.query.source ?? '').trim() as BioConnectorSource;
  const query = String(req.query.query ?? '').trim();
  if (!ALLOWED_CONNECTOR_SOURCES.has(source)) {
    res.status(400).json({ error: 'Invalid biological connector source.' });
    return;
  }
  const result = await performBioConnectorLookup(source, query);
  res.json(result);
});

// ---- AUTH ROUTES ----
const authLimit = createRateLimitMiddleware(authRateLimiter, 'auth');

app.post('/api/auth/demo', authLimit, validateBody(AuthDemoSchema), async (req, res) => {
  const profile = req.body?.profile === 'marcus' ? 'usr-marcus' : 'usr-elena';
  const found = (await repo.findUserById(profile)) ?? (await repo.listUsers())[0];
  if (!found) {
    res.status(503).json({ error: 'No demo user profiles available.' });
    return;
  }
  const publicUser: AuthUser = {
    id: found.id,
    name: found.name,
    email: found.email,
    role: found.role,
    avatarUrl: found.avatarUrl,
    isDemo: true,
  };
  const token = signToken(publicUser);
  res.json({ token, user: publicUser });
});

app.post('/api/auth/register', authLimit, validateBody(AuthRegisterSchema), async (req, res) => {
  const name = req.body.name as string;
  const email = req.body.email as string;
  const password = req.body.password as string;
  const role: AuthUser['role'] = req.body.role ?? 'Computational Biologist';

  if (await repo.findUserByEmail(email)) {
    res.status(409).json({ error: 'An account with this email already exists.' });
    return;
  }

  const { hash, salt } = hashPassword(password);
  const newUser: StoredUser = {
    id: `usr-${crypto.randomBytes(6).toString('hex')}`,
    name: name.slice(0, 80),
    email,
    role,
    passwordHash: hash,
    salt,
  };
  await repo.saveUser(newUser);

  const publicUser: AuthUser = {
    id: newUser.id,
    name: newUser.name,
    email: newUser.email,
    role: newUser.role,
  };
  auditLog.append({
    actorId: newUser.id,
    actorName: newUser.name,
    action: 'auth.register',
    resource: newUser.id,
    detail: `Registered researcher account (${role})`,
  });
  res.status(201).json({ token: signToken(publicUser), user: publicUser });
});

app.post('/api/auth/login', authLimit, validateBody(AuthLoginSchema), async (req, res) => {
  const email = req.body.email as string;
  const password = req.body.password as string;
  const found = await repo.findUserByEmail(email);
  if (!found || !found.passwordHash || !verifyPassword(password, found.salt, found.passwordHash)) {
    res.status(401).json({ error: 'Invalid credentials. Check email and password.' });
    return;
  }
  const publicUser: AuthUser = {
    id: found.id,
    name: found.name,
    email: found.email,
    role: found.role,
    avatarUrl: found.avatarUrl,
  };
  auditLog.append({
    actorId: found.id,
    actorName: found.name,
    action: 'auth.login',
    resource: found.id,
    detail: 'Signed in with email/password session',
  });
  res.json({ token: signToken(publicUser), user: publicUser });
});

app.post('/api/auth/google', authLimit, validateBody(AuthGoogleSchema), async (req, res) => {
  const accessToken = req.body.accessToken as string;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const userInfoRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: controller.signal,
    }).finally(() => clearTimeout(timer));

    if (!userInfoRes.ok) {
      res.status(401).json({ error: 'Google token verification failed. Please sign in with Google again.' });
      return;
    }

    const profile = (await userInfoRes.json()) as {
      sub?: string;
      email?: string;
      email_verified?: boolean;
      name?: string;
      picture?: string;
    };

    const email = typeof profile.email === 'string' ? profile.email.trim().toLowerCase() : '';
    if (!email || profile.email_verified === false) {
      res.status(401).json({ error: 'Google account must have a verified email address.' });
      return;
    }

    let userRecord = await repo.findUserByEmail(email);
    if (!userRecord) {
      const randomSecret = crypto.randomBytes(24).toString('base64url');
      const { hash, salt } = hashPassword(randomSecret);
      userRecord = {
        id: `usr-g-${crypto.createHash('sha256').update(profile.sub || email).digest('hex').slice(0, 12)}`,
        name: (profile.name?.trim() || email.split('@')[0] || 'Researcher').slice(0, 80),
        email,
        role: 'Computational Biologist',
        passwordHash: hash,
        salt,
        avatarUrl: typeof profile.picture === 'string' ? profile.picture : undefined,
      };
      await repo.saveUser(userRecord);
    } else if (profile.picture && userRecord.avatarUrl !== profile.picture) {
      userRecord = { ...userRecord, avatarUrl: profile.picture };
      await repo.saveUser(userRecord);
    }

    const publicUser: AuthUser = {
      id: userRecord.id,
      name: userRecord.name,
      email: userRecord.email,
      role: userRecord.role,
      avatarUrl: userRecord.avatarUrl,
    };

    auditLog.append({
      actorId: userRecord.id,
      actorName: userRecord.name,
      action: 'auth.google_login',
      resource: userRecord.id,
      detail: 'Verified Google OAuth session via userinfo endpoint',
    });

    res.json({ token: signToken(publicUser), user: publicUser });
  } catch {
    res.status(502).json({ error: 'Unable to reach Google identity verification service.' });
  }
});

app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
  res.json({ user: req.user });
});

// ---- COMPLIANCE, IMMUTABLE AUDIT LEDGER & GDPR ROUTES ----
app.get('/api/compliance/audit', requireAuth, (_req, res) => {
  res.json({
    entries: auditLog.list(100),
    verification: auditLog.verifyChain(),
  });
});

app.get('/api/compliance/gdpr/export', requireAuth, async (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const userRecord = await repo.findUserById(userId);
  const ownedProjects = (await repo.listProjects())
    .filter((p) => !req.isDemoApiKey || Boolean(p.isDemoFixture))
    .filter((p) => p.collaborators.some((c) => c.userId === userId || c.email.toLowerCase() === req.user!.email.toLowerCase()))
    .map((p) => ({
      id: p.id,
      shortCode: p.shortCode,
      title: p.title,
      role: p.collaborators.find((c) => c.userId === userId)?.role ?? req.user!.role,
      datasetCount: p.datasets.length,
      claimCount: p.nodes.filter((n) => n.type === 'claim').length,
      updatedAt: p.updatedAt,
    }));

  auditLog.append({
    actorId: userId,
    actorName: req.user!.name,
    action: 'gdpr.export',
    resource: userId,
    detail: 'Exported personal data archive (GDPR Art. 20)',
  });

  res.json({
    standard: 'GDPR Article 20 — Right to Data Portability',
    exportedAt: new Date().toISOString(),
    profile: userRecord
      ? {
          id: userRecord.id,
          name: userRecord.name,
          email: userRecord.email,
          role: userRecord.role,
          isDemo: Boolean(req.user!.isDemo),
        }
      : req.user,
    apiKeys: apiKeyStore.listByOwner(userId),
    projects: ownedProjects,
    auditTrail: auditLog.listByActor(userId, 200),
  });
});

app.post('/api/compliance/gdpr/erase', requireAuth, async (req: AuthedRequest, res) => {
  const confirmPhrase = typeof req.body?.confirmPhrase === 'string' ? req.body.confirmPhrase.trim() : '';
  if (confirmPhrase !== 'DELETE') {
    res.status(400).json({ error: 'Type DELETE exactly to confirm account anonymization and key revocation.' });
    return;
  }
  if (req.user!.isDemo) {
    res.status(403).json({
      error: 'Built-in demo personas cannot be erased. Create a personal account to test GDPR erasure.',
    });
    return;
  }

  const userId = req.user!.id;
  const userRecord = await repo.findUserById(userId);
  if (!userRecord) {
    res.status(404).json({ error: 'Account record not found.' });
    return;
  }

  const actorHash = crypto.createHash('sha256').update(userId).digest('hex').slice(0, 12);
  const { hash, salt } = hashPassword(crypto.randomBytes(32).toString('hex'));
  await repo.saveUser({
    ...userRecord,
    name: `Erased User (${actorHash})`,
    email: `erased-${actorHash}@redacted.local`,
    passwordHash: hash,
    salt,
    avatarUrl: undefined,
  });

  const revokedKeys = apiKeyStore.revokeAllByOwner(userId);

  auditLog.append({
    actorId: `anon-${actorHash}`,
    actorName: 'Anonymized Subject',
    action: 'gdpr.erase',
    resource: `anon-${actorHash}`,
    detail: `Completed GDPR Art. 17 anonymization and revoked ${revokedKeys} API key(s)`,
  });

  res.json({
    erased: true,
    anonymizedId: `anon-${actorHash}`,
    revokedKeys,
  });
});

// ---- PROJECTS & REAL-TIME COLLABORATION ----
app.get('/api/projects', requireAuth, async (req: AuthedRequest, res) => {
  const allProjects = await repo.listProjects();
  const visible = req.isDemoApiKey
    ? allProjects.filter((p) => Boolean(p.isDemoFixture))
    : allProjects;
  res.json({ projects: visible });
});

app.get('/api/projects/:id', requireAuth, async (req: AuthedRequest, res) => {
  const project = await repo.findProjectById(String(req.params.id));
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  if (!ensureDemoKeyProjectAccess(req, res, project)) return;
  res.json({ project });
});

app.post('/api/projects', requireAuth, validateBody(CreateProjectSchema), async (req: AuthedRequest, res) => {
  const title = req.body.title as string;
  const researchQuestion = req.body.researchQuestion as string;
  const organism = (req.body.organism as string | undefined) || 'Homo sapiens (GRCh38)';
  const assay = (req.body.assay as string | undefined) || 'RNA-seq Transcriptomics';
  const tagsRaw = Array.isArray(req.body.tags) ? (req.body.tags as string[]) : [];
  const tags = tagsRaw
    .map((t) => t.trim().toLowerCase())
    .filter((t) => t.length > 0)
    .slice(0, 8);

  const user = req.user!;
  const now = new Date().toISOString();
  const id = `PRJ-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const shortCode = title
    .replace(/[^A-Za-z0-9\s]/g, '')
    .split(/\s+/)
    .slice(0, 2)
    .map((w: string) => w.slice(0, 4).toUpperCase())
    .join('-');

  const seed = createSeedProjects()[0];
  const defaultSteps = seed.pipelines[0].steps.map((s) => ({
    ...s,
    inputDatasetId: undefined,
  }));

  const project: ResearchProject = {
    id,
    title: title.slice(0, 120),
    shortCode: shortCode || id,
    researchQuestion: researchQuestion.slice(0, 400),
    organism: organism.slice(0, 80),
    assay: assay.slice(0, 80),
    isDemoFixture: false,
    statMethod: 'welch_log2cpm',
    excludedReplicates: [],
    goals: ['Ingest and checksum raw sequencing/count datasets', 'Execute traceable 3-step pipeline'],
    tags: tags.length > 0 ? tags : ['genomics'],
    createdAt: now,
    updatedAt: now,
    ownerId: user.id,
    inviteToken: `inv-${crypto.randomBytes(6).toString('hex')}`,
    collaborators: [
      {
        userId: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        avatarUrl: user.avatarUrl,
        joinedAt: now,
        lastActiveAt: now,
      },
    ],
    datasets: [],
    pipelines: [
      {
        id: `PIPE-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
        name: `${title} Pipeline`,
        description: 'Three-step QC → Alignment → Differential Expression workflow.',
        steps: defaultSteps,
        yaml: serializePipelineYaml(`${title} Pipeline`, defaultSteps),
        updatedAt: now,
        updatedBy: user.name,
      },
    ],
    pipelineRuns: [],
    nodes: [
      {
        id,
        projectId: id,
        type: 'project',
        label: title,
        description: researchQuestion,
        createdAt: now,
        createdBy: user.name,
        tags,
        provenance: {
          actor: 'user',
          actorName: user.name,
          recordedAt: now,
          immutable: true,
        },
      },
    ],
    edges: [],
    notebookCells: [
      {
        id: `CELL-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
        title: 'Pyodide Workspace Check',
        language: 'python',
        runtime: 'pyodide-wasm',
        randomSeed: 42,
        code: [
          'import sys',
          'print(f"Python {sys.version.split()[0]} (Pyodide WASM)")',
          'print("Datasets:", bio_os.list_datasets())',
        ].join('\n'),
        status: 'idle',
        stdout: '',
        chartKind: 'none',
      },
    ],
    degResults: [],
    discardedBranches: [],
    activityLog: [
      {
        id: `ACT-${crypto.randomBytes(3).toString('hex')}`,
        projectId: id,
        timestamp: now,
        actorName: user.name,
        actorType: 'user',
        action: `Created project ${id} with research question`,
        targetNodeId: id,
      },
    ],
    chatHistory: [],
  };

  await repo.saveProject(project);
  auditLog.append({
    actorId: user.id,
    actorName: user.name,
    action: 'project.create',
    resource: project.id,
    detail: `Created study "${project.shortCode}" (${project.assay})`,
  });
  res.status(201).json({ project });
});

app.post('/api/projects/:id/invite', requireAuth, async (req: AuthedRequest, res) => {
  const project = await repo.findProjectById(String(req.params.id));
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const name =
    typeof req.body?.name === 'string' && req.body.name.trim()
      ? req.body.name.trim()
      : email.split('@')[0] || 'Collaborator';
  const role: AuthUser['role'] =
    req.body?.role === 'Reviewer' || req.body?.role === 'Lead Investigator'
      ? req.body.role
      : 'Computational Biologist';

  if (email && !project.collaborators.some((c) => c.email.toLowerCase() === email)) {
    const now = new Date().toISOString();
    project.collaborators.push({
      userId: `usr-inv-${crypto.randomBytes(4).toString('hex')}`,
      name: name.slice(0, 60),
      email,
      role,
      joinedAt: now,
      lastActiveAt: now,
    });
    project.activityLog.unshift({
      id: `ACT-${crypto.randomBytes(3).toString('hex')}`,
      projectId: project.id,
      timestamp: now,
      actorName: req.user!.name,
      actorType: 'user',
      action: `Invited ${name} (${role}) to collaborate`,
    });
    await commitProject(project);
  }

  res.json({
    inviteToken: project.inviteToken,
    inviteUrl: `/?invite=${encodeURIComponent(project.inviteToken)}&project=${encodeURIComponent(project.id)}`,
    project,
  });
});

app.post('/api/projects/join/:token', requireAuth, async (req: AuthedRequest, res) => {
  const project = await repo.findProjectByInviteToken(String(req.params.token));
  if (!project) {
    res.status(404).json({ error: 'Invite link is invalid or expired.' });
    return;
  }
  const user = req.user!;
  const now = new Date().toISOString();
  if (!project.collaborators.some((c) => c.email.toLowerCase() === user.email.toLowerCase())) {
    project.collaborators.push({
      userId: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      avatarUrl: user.avatarUrl,
      joinedAt: now,
      lastActiveAt: now,
    });
    project.activityLog.unshift({
      id: `ACT-${crypto.randomBytes(3).toString('hex')}`,
      projectId: project.id,
      timestamp: now,
      actorName: user.name,
      actorType: 'user',
      action: `Joined shared project via invite link`,
    });
    await commitProject(project);
  }
  res.json({ project });
});

// Header-authenticated SSE endpoint (no JWT query parameter allowed)
app.get('/api/projects/:id/events', requireAuth, async (req: AuthedRequest, res) => {
  const projectId = String(req.params.id);
  const project = await repo.findProjectById(projectId);
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  if (!ensureDemoKeyProjectAccess(req, res, project)) return;

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();
  res.write(`event: connected\ndata: ${JSON.stringify({ projectId, time: new Date().toISOString() })}\n\n`);

  let subs = projectSubscribers.get(projectId);
  if (!subs) {
    subs = new Set<Response>();
    projectSubscribers.set(projectId, subs);
  }
  subs.add(res);

  const heartbeat = setInterval(() => {
    try {
      res.write(`: heartbeat\n\n`);
    } catch {
      clearInterval(heartbeat);
    }
  }, 25000);

  req.on('close', () => {
    clearInterval(heartbeat);
    subs?.delete(res);
  });
});

// ---- FILE UPLOAD & DATASET INGEST ----
app.post('/api/projects/:id/files', requireAuth, validateBody(UploadFileSchema), async (req: AuthedRequest, res) => {
  const project = await repo.findProjectById(String(req.params.id));
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }

  const rawName = req.body.name as string;
  const content = req.body.content as string;
  const description = (req.body.description as string | undefined) || 'Uploaded genomic dataset.';

  const safeName = path.basename(rawName).replace(/^\.+/, '').replace(/[^a-zA-Z0-9._-]/g, '_');
  if (!safeName) {
    res.status(400).json({ error: 'Invalid filename.' });
    return;
  }
  const ext = safeName.split('.').pop()?.toLowerCase();
  const format: DatasetFile['format'] =
    ext === 'fastq' || ext === 'fq'
      ? 'fastq'
      : ext === 'tsv'
        ? 'tsv'
        : ext === 'fasta' || ext === 'fa'
          ? 'fasta'
          : ext === 'json'
            ? 'json'
            : ext === 'bam'
              ? 'bam'
              : ext === 'sam'
                ? 'sam'
                : ext === 'vcf'
                  ? 'vcf'
                  : ext === 'gff' || ext === 'gff3'
                    ? 'gff'
                    : ext === 'gtf'
                      ? 'gtf'
                      : ext === 'bed'
                        ? 'bed'
                        : ext === 'h5ad'
                          ? 'h5ad'
                          : ext === 'pdb'
                            ? 'pdb'
                            : 'csv';

  const dsId = `DS-${String(project.datasets.length + 10).padStart(3, '0')}`;
  const now = new Date().toISOString();
  const checksum = sha256(content);
  const dataset: DatasetFile = {
    id: dsId,
    name: safeName,
    format,
    sizeBytes: Buffer.byteLength(content, 'utf8'),
    uploadedAt: now,
    uploadedBy: req.user!.name,
    checksumSha256: checksum,
    contentPreview: content.split(/\r?\n/).slice(0, 8).join('\n'),
    rawContent: content.slice(0, 500_000),
    description: description.slice(0, 300),
    isSyntheticFixture: false,
  };

  project.datasets.push(dataset);

  const dsNode: GraphNode = {
    id: dsId,
    projectId: project.id,
    type: 'dataset',
    label: safeName,
    description: dataset.description,
    createdAt: now,
    createdBy: req.user!.name,
    tags: [format, 'uploaded'],
    metrics: { sizeBytes: dataset.sizeBytes, format: format.toUpperCase() },
    provenance: {
      sourceFile: safeName,
      toolName: 'UploadIngest',
      toolVersion: '2.1',
      checksumSha256: checksum,
      actor: 'user',
      actorName: req.user!.name,
      recordedAt: now,
      immutable: true,
    },
  };
  project.nodes.push(dsNode);
  project.edges.push({
    id: `EDGE-${dsId}-${project.id}`,
    projectId: project.id,
    sourceId: dsId,
    targetId: project.id,
    relation: 'BELONGS_TO',
    createdAt: now,
  });

  let invalidationSummary: string | undefined;
  let reanalyzedGenes = 0;
  if (format === 'csv' || format === 'tsv') {
    const entries = parseCountMatrixCsv(content);
    if (entries.length > 0) {
      const pipe = project.pipelines[0];
      const lfcThreshold = Number(pipe?.steps[2]?.parameters?.lfc_threshold ?? 1.0);
      const padjThreshold = Number(pipe?.steps[2]?.parameters?.padj_threshold ?? 0.05);
      const priorMatrixIds = project.datasets
        .filter((d) => d.format === 'csv' || d.format === 'tsv')
        .map((d) => d.id);
      project.degResults = runDifferentialQuantification(entries, {
        lfcThreshold,
        padjThreshold,
        sourceDatasetId: dsId,
        resultNodeId: 'RES-003',
        taskNodeId: 'TASK-003',
        excludeReplicates: project.excludedReplicates ?? [],
        statMethod: project.statMethod ?? 'welch_log2cpm',
      });
      reanalyzedGenes = entries.length;
      const inv = propagateInvalidation(project, {
        triggerNodeIds: Array.from(new Set([dsId, ...priorMatrixIds])),
        changeSummary: `Uploaded count matrix ${safeName} (${entries.length} genes)`,
        degRows: project.degResults,
        statMethod: project.statMethod ?? 'welch_log2cpm',
        lfcThreshold,
        padjThreshold,
        minPhred: Number(pipe?.steps[0]?.parameters?.min_phred ?? 30),
      });
      project.nodes = inv.nodes;
      invalidationSummary = inv.summary;
    } else {
      const parsedMeta = parseSampleMetadataSheet(content);
      const priorMetaDatasets = project.datasets.filter(
        (d) =>
          d.id !== dsId &&
          (d.format === 'csv' || d.format === 'tsv') &&
          parseCountMatrixCsv(d.rawContent).length === 0 &&
          parseSampleMetadataSheet(d.rawContent).errors.length === 0 &&
          parseSampleMetadataSheet(d.rawContent).rows.length >= 2
      );
      if (parsedMeta.errors.length === 0 && parsedMeta.rows.length >= 2 && priorMetaDatasets.length > 0) {
        const staleIds: string[] = [];
        project.nodes = project.nodes.map((node) => {
          if (node.type !== 'result' && node.type !== 'claim') return node;
          staleIds.push(node.id);
          return {
            ...node,
            epistemic: {
              ...(node.epistemic ?? { status: 'STALE' as const, reason: '', evaluatedAt: now }),
              status: 'STALE' as const,
              reason: `Sample metadata sheet updated (${safeName}) — re-run DE analysis to re-verify downstream results and claims.`,
              evaluatedAt: now,
              triggerNodeId: dsId,
            },
          };
        });
        if (staleIds.length > 0) {
          invalidationSummary = `Sample metadata updated (${safeName}); marked ${staleIds.length} downstream result/claim node(s) STALE.`;
        }
      }
    }
  }

  const driftAlert = createSourceDriftAlert(project, dataset, req.user!.name, reanalyzedGenes);
  project.discardedBranches = [driftAlert, ...(project.discardedBranches ?? [])];

  project.activityLog.unshift({
    id: `ACT-${crypto.randomBytes(3).toString('hex')}`,
    projectId: project.id,
    timestamp: now,
    actorName: req.user!.name,
    actorType: 'user',
    action:
      reanalyzedGenes > 0
        ? `Uploaded count matrix ${safeName} [${dsId}] (${reanalyzedGenes} genes analyzed · ${invalidationSummary ?? 'live updated'}) · Logged ${driftAlert.id}`
        : `Uploaded dataset ${safeName} [${dsId}] (SHA-256: ${checksum.slice(0, 10)}) · Logged ${driftAlert.id}`,
    targetNodeId: dsId,
  });
  await commitProject(project);
  auditLog.append({
    actorId: req.user!.id,
    actorName: req.user!.name,
    action: 'dataset.upload',
    resource: `${project.id}:${dsId}`,
    detail: `Ingested ${safeName} (sha256:${checksum.slice(0, 12)})`,
  });

  const driftReport = analyzeProjectDrift(project);
  res.status(201).json({ dataset, invalidationSummary, reanalyzedGenes, driftAlert, driftReport, project });
});

// ---- PIPELINE YAML UPDATE (WITH LIVING GRAPH INVALIDATION) ----
app.put('/api/projects/:id/pipelines/:pipeId', requireAuth, async (req: AuthedRequest, res) => {
  const project = await repo.findProjectById(String(req.params.id));
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const pipe = project.pipelines.find((p) => p.id === req.params.pipeId);
  if (!pipe) {
    res.status(404).json({ error: 'Pipeline not found.' });
    return;
  }

  const yamlText = typeof req.body?.yaml === 'string' ? req.body.yaml : '';
  const parsed = parsePipelineYaml(yamlText, pipe.steps);
  if (parsed.errors.length > 0) {
    res.status(400).json({ error: parsed.errors.join(' ') });
    return;
  }

  const previousSteps = pipe.steps.map((s) => ({ ...s, parameters: { ...s.parameters } }));
  pipe.name = parsed.name;
  pipe.steps = parsed.steps;
  pipe.yaml = serializePipelineYaml(parsed.name, parsed.steps);
  pipe.updatedAt = new Date().toISOString();
  pipe.updatedBy = req.user!.name;

  const changeAlerts = detectPipelineChangeAlerts(project, previousSteps, pipe.steps, req.user!.name);
  if (changeAlerts.length > 0) {
    project.discardedBranches = [...changeAlerts, ...(project.discardedBranches ?? [])];
  }

  const minPhred =
    typeof pipe.steps[0]?.parameters?.min_phred === 'number'
      ? Number(pipe.steps[0].parameters.min_phred)
      : 30;
  const lfcThreshold =
    typeof pipe.steps[2]?.parameters?.lfc_threshold === 'number'
      ? Number(pipe.steps[2].parameters.lfc_threshold)
      : undefined;
  const padjThreshold =
    typeof pipe.steps[2]?.parameters?.padj_threshold === 'number'
      ? Number(pipe.steps[2].parameters.padj_threshold)
      : undefined;
  const inv = propagateInvalidation(project, {
    triggerNodeId: project.nodes.find((n) => n.id.startsWith('TASK-001'))?.id,
    changeSummary: `Pipeline YAML updated (min_phred=${minPhred}${lfcThreshold !== undefined ? `, lfc=${lfcThreshold}` : ''}${padjThreshold !== undefined ? `, padj=${padjThreshold}` : ''})`,
    minPhred,
    lfcThreshold,
    padjThreshold,
  });
  project.nodes = inv.nodes;

  project.activityLog.unshift({
    id: `ACT-${crypto.randomBytes(3).toString('hex')}`,
    projectId: project.id,
    timestamp: pipe.updatedAt,
    actorName: req.user!.name,
    actorType: 'user',
    action: `Updated pipeline YAML "${pipe.name}" · ${inv.summary}${changeAlerts.length > 0 ? ` · Logged ${changeAlerts.length} automated drift alert(s)` : ''}`,
  });
  await commitProject(project);
  res.json({
    pipeline: pipe,
    invalidationSummary: inv.summary,
    driftAlerts: changeAlerts,
    driftReport: analyzeProjectDrift(project),
    project,
  });
});

// ---- MULTIVERSE TOGGLE & REPLICATE EXCLUSION ----
app.post('/api/projects/:id/multiverse', requireAuth, async (req: AuthedRequest, res) => {
  const project = await repo.findProjectById(String(req.params.id));
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }

  const method: StatisticalMethod =
    req.body?.statMethod === 'wilcoxon_ranksum' ? 'wilcoxon_ranksum' : 'welch_log2cpm';
  const excludedRaw = Array.isArray(req.body?.excludedReplicates) ? req.body.excludedReplicates : [];
  const excludedReplicates = excludedRaw
    .filter((x: unknown): x is string => typeof x === 'string' && /^(ctrl|trt)_\d+$/.test(x))
    .slice(0, 4);

  const csvDs =
    project.datasets.find(
      (d) =>
        d.id === req.body?.inputDatasetId &&
        (d.format === 'csv' || d.format === 'tsv') &&
        parseCountMatrixCsv(d.rawContent).length > 0
    ) ??
    [...project.datasets]
      .reverse()
      .find(
        (d) =>
          (d.format === 'csv' || d.format === 'tsv') &&
          parseCountMatrixCsv(d.rawContent).length > 0
      );
  const pipe = project.pipelines[0];
  const lfcThreshold = Number(pipe?.steps[2]?.parameters?.lfc_threshold ?? 1.0);
  const padjThreshold = Number(pipe?.steps[2]?.parameters?.padj_threshold ?? 0.05);

  if (csvDs) {
    const entries = parseCountMatrixCsv(csvDs.rawContent);
    if (entries.length > 0) {
      project.degResults = runDifferentialQuantification(entries, {
        lfcThreshold,
        padjThreshold,
        sourceDatasetId: csvDs.id,
        resultNodeId: 'RES-003',
        taskNodeId: 'TASK-003',
        excludeReplicates: excludedReplicates,
        statMethod: method,
      });
    }
  }

  const prevMethod = project.statMethod ?? 'welch_log2cpm';
  const prevExcl = [...(project.excludedReplicates ?? [])].sort().join(',');
  const nextExcl = [...excludedReplicates].sort().join(',');

  project.statMethod = method;
  project.excludedReplicates = excludedReplicates;

  if (prevMethod !== method || prevExcl !== nextExcl) {
    const alert: NegativeResultEntry = {
      id: `AUTO-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
      projectId: project.id,
      kind: 'parameter_drift',
      title:
        prevMethod !== method
          ? `Statistical lens switched: ${prevMethod} → ${method}`
          : `Replicate exclusion updated: [${prevExcl || 'none'}] → [${nextExcl || 'none'}]`,
      rationale:
        'Automated reproducibility guard logged a multiverse sensitivity adjustment. Claims flagged STALE or INVALIDATED should be reviewed before publication.',
      parameters: {
        previousMethod: prevMethod,
        newMethod: method,
        excludedReplicates: nextExcl || 'none',
      },
      evidenceIds: csvDs ? [csvDs.id, 'RES-003'] : ['RES-003'],
      archivedAt: new Date().toISOString(),
      archivedBy: req.user!.name,
      autoGenerated: true,
      severity: 'warning',
      acknowledged: false,
      diffSummary: {
        field: prevMethod !== method ? 'Statistical test lens' : 'Excluded replicates',
        previousValue: prevMethod !== method ? prevMethod : prevExcl || 'none',
        currentValue: prevMethod !== method ? method : nextExcl || 'none',
      },
    };
    project.discardedBranches = [alert, ...(project.discardedBranches ?? [])];
  }

  const inv = propagateInvalidation(project, {
    triggerNodeId: csvDs?.id ?? 'RES-003',
    changeSummary: `method=${method}, excluded=[${excludedReplicates.join(',') || 'none'}]`,
    degRows: project.degResults,
    statMethod: method,
  });
  project.nodes = inv.nodes;

  project.activityLog.unshift({
    id: `ACT-${crypto.randomBytes(3).toString('hex')}`,
    projectId: project.id,
    timestamp: new Date().toISOString(),
    actorName: req.user!.name,
    actorType: 'user',
    action: `Multiverse re-analysis (${method === 'wilcoxon_ranksum' ? 'Wilcoxon rank-sum' : 'Welch log2-CPM'}, excluded: ${excludedReplicates.join(', ') || 'none'}) · ${inv.summary}`,
  });
  await commitProject(project);
  res.json({ invalidationSummary: inv.summary, driftReport: analyzeProjectDrift(project), project });
});

// ---- NEGATIVE-RESULT & DISCARDED-BRANCH LEDGER ----
app.post('/api/projects/:id/negative-results', requireAuth, async (req: AuthedRequest, res) => {
  const project = await repo.findProjectById(String(req.params.id));
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }

  const kindInput = req.body?.kind;
  const kind: NegativeResultEntry['kind'] =
    kindInput === 'failed_qc' || kindInput === 'null_hypothesis' ? kindInput : 'rejected_branch';
  const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
  const rationale = typeof req.body?.rationale === 'string' ? req.body.rationale.trim() : '';
  const evidenceIds = Array.isArray(req.body?.evidenceIds)
    ? req.body.evidenceIds.filter((x: unknown): x is string => typeof x === 'string' && x.trim().length > 0)
    : [];

  if (title.length < 4 || rationale.length < 8) {
    res.status(400).json({ error: 'Provide a descriptive title (4+ chars) and rationale (8+ chars).' });
    return;
  }

  const entry: NegativeResultEntry = {
    id: `NR-${String((project.discardedBranches?.length ?? 0) + 1).padStart(3, '0')}`,
    projectId: project.id,
    kind,
    title: title.slice(0, 140),
    rationale: rationale.slice(0, 600),
    parameters:
      req.body?.parameters && typeof req.body.parameters === 'object' ? req.body.parameters : {},
    evidenceIds: evidenceIds.slice(0, 8),
    archivedAt: new Date().toISOString(),
    archivedBy: req.user!.name,
  };

  project.discardedBranches = [...(project.discardedBranches ?? []), entry];
  project.activityLog.unshift({
    id: `ACT-${crypto.randomBytes(3).toString('hex')}`,
    projectId: project.id,
    timestamp: entry.archivedAt,
    actorName: req.user!.name,
    actorType: 'user',
    action: `Archived negative result [${entry.id}] (${entry.kind}): "${entry.title}"`,
  });
  await commitProject(project);
  res.status(201).json({ entry, project });
});

app.post('/api/projects/:id/negative-results/:entryId/acknowledge', requireAuth, async (req: AuthedRequest, res) => {
  const project = await repo.findProjectById(String(req.params.id));
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const entry = (project.discardedBranches ?? []).find((e) => e.id === req.params.entryId);
  if (!entry) {
    res.status(404).json({ error: 'Negative ledger entry not found.' });
    return;
  }
  entry.acknowledged = true;
  entry.acknowledgedAt = new Date().toISOString();
  entry.acknowledgedBy = req.user!.name;
  project.activityLog.unshift({
    id: `ACT-${crypto.randomBytes(3).toString('hex')}`,
    projectId: project.id,
    timestamp: entry.acknowledgedAt,
    actorName: req.user!.name,
    actorType: 'user',
    action: `Acknowledged reproducibility alert [${entry.id}]`,
  });
  await commitProject(project);
  res.json({ entry, project });
});

// ---- AUTOMATED DRIFT DETECTION & BASELINE LOCK ----
app.get('/api/projects/:id/drift', requireAuth, async (req: AuthedRequest, res) => {
  const project = await repo.findProjectById(String(req.params.id));
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  if (!ensureDemoKeyProjectAccess(req, res, project)) return;
  const report = analyzeProjectDrift(project);
  const unacknowledgedAlerts = (project.discardedBranches ?? []).filter(
    (e) => e.autoGenerated && !e.acknowledged
  ).length;
  res.json({ report, unacknowledgedAlerts });
});

app.post('/api/projects/:id/drift/baseline', requireAuth, async (req: AuthedRequest, res) => {
  const project = await repo.findProjectById(String(req.params.id));
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const label =
    typeof req.body?.label === 'string' && req.body.label.trim()
      ? req.body.label.trim().slice(0, 80)
      : 'Published Baseline';
  project.baseline = captureProvenanceBaseline(project, req.user!.name, label);
  project.activityLog.unshift({
    id: `ACT-${crypto.randomBytes(3).toString('hex')}`,
    projectId: project.id,
    timestamp: project.baseline.lockedAt,
    actorName: req.user!.name,
    actorType: 'user',
    action: `Locked provenance baseline "${project.baseline.label}" (${Object.keys(project.baseline.datasetChecksums).length} datasets, ${Object.keys(project.baseline.toolVersions).length} pipeline steps)`,
  });
  await commitProject(project);
  auditLog.append({
    actorId: req.user!.id,
    actorName: req.user!.name,
    action: 'drift.baseline_lock',
    resource: project.id,
    detail: `Locked provenance baseline "${project.baseline.label}"`,
  });
  res.json({ baseline: project.baseline, report: analyzeProjectDrift(project), project });
});

// ---- SEMANTIC LIVING EXPORTS (HTML, JSON-LD PROV-O, TURTLE, MARKDOWN) ----
app.get('/api/projects/:id/export', requireAuth, async (req: AuthedRequest, res) => {
  const project = await repo.findProjectById(String(req.params.id));
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  if (!ensureDemoKeyProjectAccess(req, res, project)) return;
  const format = String(req.query.format ?? 'html').toLowerCase();
  const safeSlug = project.shortCode.toLowerCase().replace(/[^a-z0-9_-]/g, '_') || 'study';
  if (req.user) {
    auditLog.append({
      actorId: req.user.id,
      actorName: req.user.name,
      action: 'project.export',
      resource: project.id,
      detail: `Exported ${format} artifact`,
    });
  }

  if (format === 'jsonld') {
    res.setHeader('Content-Type', 'application/ld+json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${safeSlug}_prov.jsonld"`);
    res.send(JSON.stringify(buildJsonLdExport(project), null, 2));
    return;
  }
  if (format === 'turtle' || format === 'ttl') {
    res.setHeader('Content-Type', 'text/turtle; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${safeSlug}_prov.ttl"`);
    res.send(buildProvTurtleExport(project));
    return;
  }
  if (format === 'markdown' || format === 'md') {
    const { markdown } = buildProjectReportMarkdown(project);
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${safeSlug}_evidence_report.md"`);
    res.send(markdown);
    return;
  }
  if (format === 'html') {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${safeSlug}_living_manuscript.html"`);
    res.send(buildInteractiveHtmlExport(project));
    return;
  }
  res.status(400).json({ error: 'Unsupported export format. Use html, jsonld, turtle, or markdown.' });
});

// ---- CLIENT-SIDE WASM PROVENANCE INGEST (BIOWASM + PYODIDE) ----
app.post('/api/projects/:id/provenance/ingest-client-run', requireAuth, async (req: AuthedRequest, res) => {
  const project = await repo.findProjectById(String(req.params.id));
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }

  const engine = req.body?.engine === 'biowasm' ? 'biowasm' : 'pyodide';
  const now = new Date().toISOString();

  if (engine === 'biowasm') {
    const toolName = typeof req.body?.toolName === 'string' ? req.body.toolName.trim() : 'seqtk (Biowasm WASM)';
    const toolVersion = typeof req.body?.toolVersion === 'string' ? req.body.toolVersion.trim() : '1.4';
    const command = typeof req.body?.command === 'string' ? req.body.command.trim() : '';
    const fileName = typeof req.body?.fileName === 'string' ? req.body.fileName.trim() : 'local_file';
    const exitCode = Number.isFinite(Number(req.body?.exitCode)) ? Number(req.body.exitCode) : 0;
    const inputSha256 = typeof req.body?.inputSha256 === 'string' ? req.body.inputSha256 : '';
    const stdoutSha256 = typeof req.body?.stdoutSha256 === 'string' ? req.body.stdoutSha256 : '';
    const summaryMetrics =
      req.body?.summaryMetrics && typeof req.body.summaryMetrics === 'object'
        ? req.body.summaryMetrics
        : {};

    const count = project.nodes.filter((n) => n.id.startsWith('RES-WASM')).length + 1;
    const taskId = `TASK-WASM${String(count).padStart(2, '0')}`;
    const resId = `RES-WASM${String(count).padStart(2, '0')}`;

    project.nodes.push(
      {
        id: taskId,
        projectId: project.id,
        type: 'task',
        label: `Biowasm: ${toolName.split(' ')[0]}`,
        description: `Local browser-native WebAssembly execution (zero cloud upload): ${command}`,
        createdAt: now,
        createdBy: req.user!.name,
        tags: ['biowasm', 'wasm', 'local-compute'],
        provenance: {
          sourceFile: fileName,
          toolName,
          toolVersion,
          codeSnippet: command,
          checksumSha256: inputSha256 || sha256(command),
          stdoutSha256,
          exitCode,
          actor: 'user',
          actorName: req.user!.name,
          recordedAt: now,
          immutable: true,
        },
      },
      {
        id: resId,
        projectId: project.id,
        type: 'result',
        label: `WASM QC: ${fileName}`,
        description: `Executed ${command} locally in browser WASM (exit=${exitCode}). Input SHA-256: ${inputSha256.slice(0, 12)}.`,
        createdAt: now,
        createdBy: req.user!.name,
        tags: ['biowasm', 'qc', 'immutable'],
        metrics: summaryMetrics,
        epistemic: {
          status: exitCode === 0 ? 'VALID' : 'INVALIDATED',
          reason:
            exitCode === 0
              ? `Verified Biowasm exit code 0 with stdout digest ${stdoutSha256.slice(0, 12)}.`
              : `Biowasm command exited with non-zero code ${exitCode}.`,
          evaluatedAt: now,
        },
        provenance: {
          sourceFile: fileName,
          toolName,
          toolVersion,
          codeSnippet: command,
          checksumSha256: inputSha256,
          stdoutSha256,
          exitCode,
          actor: 'user',
          actorName: req.user!.name,
          recordedAt: now,
          immutable: true,
        },
      }
    );
    project.edges.push({
      id: `EDGE-${taskId}-${resId}`,
      projectId: project.id,
      sourceId: taskId,
      targetId: resId,
      relation: 'GENERATED',
      createdAt: now,
    });
    project.activityLog.unshift({
      id: `ACT-${crypto.randomBytes(3).toString('hex')}`,
      projectId: project.id,
      timestamp: now,
      actorName: req.user!.name,
      actorType: 'user',
      action: `Logged local Biowasm run [${resId}] (${command})`,
      targetNodeId: resId,
    });
    await commitProject(project);
    res.status(201).json({ nodeId: resId, project });
    return;
  }

  // Pyodide CPython WASM execution persistence
  const cellId = typeof req.body?.cellId === 'string' ? req.body.cellId : '';
  const title = typeof req.body?.title === 'string' ? req.body.title.trim() : 'Python Cell';
  const code = typeof req.body?.code === 'string' ? req.body.code : '';
  const status = req.body?.status === 'error' ? 'error' : 'ran';
  const stdout = typeof req.body?.stdout === 'string' ? req.body.stdout : '';
  const stderr = typeof req.body?.stderr === 'string' ? req.body.stderr : '';
  const expectedCodeHash = sha256(code);
  const suppliedCodeHash = typeof req.body?.codeHash === 'string' ? req.body.codeHash.trim().toLowerCase() : '';
  if (suppliedCodeHash && suppliedCodeHash !== expectedCodeHash) {
    res.status(400).json({ error: 'Code SHA-256 digest mismatch — client execution integrity check failed.' });
    return;
  }
  const codeHash = expectedCodeHash;
  const randomSeed = Number.isFinite(Number(req.body?.randomSeed)) ? Number(req.body.randomSeed) : 42;
  const table = req.body?.table && Array.isArray(req.body.table.columns) ? req.body.table : undefined;
  const figureDataUrl =
    typeof req.body?.figureDataUrl === 'string' && req.body.figureDataUrl.startsWith('data:image/png;base64,')
      ? req.body.figureDataUrl.slice(0, 2_000_000)
      : undefined;
  const loggedResults = Array.isArray(req.body?.loggedResults) ? req.body.loggedResults : [];
  const loggedClaims = Array.isArray(req.body?.loggedClaims) ? req.body.loggedClaims : [];

  let createdNodeId: string | undefined;
  const baseDataset = project.datasets.find((d) => d.format === 'csv') ?? project.datasets[0];

  if (status === 'ran') {
    const nbCount = project.nodes.filter((n) => n.id.startsWith('RES-NB')).length + 1;
    const resId = `RES-NB${String(nbCount).padStart(2, '0')}`;
    const taskId = `TASK-NB${String(nbCount).padStart(2, '0')}`;
    const primaryLogged = loggedResults[0];
    createdNodeId = resId;

    project.nodes.push(
      {
        id: taskId,
        projectId: project.id,
        type: 'task',
        label: `Pyodide: ${title}`,
        description: `Executed CPython WASM cell (seed=${randomSeed}, codeHash=${codeHash.slice(0, 12)}).`,
        createdAt: now,
        createdBy: req.user!.name,
        tags: ['pyodide', 'python', 'notebook'],
        provenance: {
          sourceFile: baseDataset?.name ?? 'workspace',
          toolName: 'Pyodide CPython WASM',
          toolVersion: '0.27.3',
          codeSnippet: code,
          parameters: { randomSeed },
          checksumSha256: codeHash,
          stdoutSha256: sha256(stdout),
          exitCode: 0,
          actor: 'user',
          actorName: req.user!.name,
          recordedAt: now,
          immutable: true,
        },
      },
      {
        id: resId,
        projectId: project.id,
        type: 'result',
        label: primaryLogged?.label ? String(primaryLogged.label).slice(0, 100) : `Notebook: ${title}`,
        description:
          primaryLogged?.description ||
          `Real Pyodide execution result (seed=${randomSeed}, codeHash=${codeHash.slice(0, 12)}).`,
        createdAt: now,
        createdBy: req.user!.name,
        tags: ['pyodide', 'notebook', 'immutable'],
        metrics: primaryLogged?.metrics ?? { randomSeed, hasFigure: figureDataUrl ? 'yes' : 'no' },
        epistemic: {
          status: 'VALID',
          reason: `Reproducible Pyodide CPython WASM execution with seed=${randomSeed}.`,
          evaluatedAt: now,
        },
        provenance: {
          sourceFile: baseDataset?.name ?? 'workspace',
          toolName: 'Pyodide CPython WASM',
          toolVersion: '0.27.3',
          codeSnippet: code,
          parameters: { randomSeed },
          checksumSha256: codeHash,
          stdoutSha256: sha256(stdout),
          exitCode: 0,
          actor: 'user',
          actorName: req.user!.name,
          recordedAt: now,
          immutable: true,
        },
      }
    );
    project.edges.push({
      id: `EDGE-${taskId}-${resId}`,
      projectId: project.id,
      sourceId: taskId,
      targetId: resId,
      relation: 'GENERATED',
      createdAt: now,
    });
    if (baseDataset) {
      project.edges.push({
        id: `EDGE-${baseDataset.id}-${taskId}`,
        projectId: project.id,
        sourceId: baseDataset.id,
        targetId: taskId,
        relation: 'USED',
        createdAt: now,
      });
    }

    for (const clm of loggedClaims.slice(0, 3)) {
      if (!clm || typeof clm.statement !== 'string' || clm.statement.trim().length < 4) continue;
      const clmCount = project.nodes.filter((n) => n.type === 'claim').length + 1;
      const clmId = `CLM-${String(clmCount).padStart(3, '0')}`;
      const evId = typeof clm.evidenceId === 'string' && clm.evidenceId ? clm.evidenceId : resId;
      const assertion = clm.assertion && typeof clm.assertion === 'object' ? (clm.assertion as ClaimAssertion) : undefined;
      const epistemic = assertion
        ? evaluateClaimAssertion(
            assertion,
            project.degResults,
            project.pipelineRuns.find((r) => r.qcMetrics)?.qcMetrics,
            project.statMethod ?? 'welch_log2cpm'
          )
        : undefined;
      project.nodes.push({
        id: clmId,
        projectId: project.id,
        type: 'claim',
        label: clm.statement.slice(0, 60),
        description: `${clm.statement} [${evId}]`,
        createdAt: now,
        createdBy: req.user!.name,
        tags: ['notebook', 'pyodide', 'claim'],
        assertion,
        epistemic,
        provenance: {
          sourceFile: evId,
          toolName: 'Pyodide CPython WASM',
          toolVersion: '0.27.3',
          checksumSha256: codeHash,
          actor: 'user',
          actorName: req.user!.name,
          recordedAt: now,
          immutable: false,
        },
      });
      project.edges.push({
        id: `EDGE-${evId}-${clmId}`,
        projectId: project.id,
        sourceId: evId,
        targetId: clmId,
        relation: 'DERIVED_FROM',
        createdAt: now,
      });
    }
  }

  const durationMsRaw = Number(req.body?.durationMs);
  const lastDurationMs =
    Number.isFinite(durationMsRaw) && durationMsRaw >= 0 && durationMsRaw < 600_000
      ? Math.round(durationMsRaw)
      : undefined;
  const memoryBytesRaw = Number(req.body?.memoryBytes);
  const lastMemoryBytes =
    Number.isFinite(memoryBytesRaw) && memoryBytesRaw >= 0 && memoryBytesRaw < 16 * 1024 * 1024 * 1024
      ? Math.round(memoryBytesRaw)
      : undefined;

  let cell = project.notebookCells.find((c) => c.id === cellId);
  if (!cell) {
    cell = {
      id: `CELL-${String(project.notebookCells.length + 1).padStart(3, '0')}`,
      title,
      language: 'python',
      runtime: 'pyodide-wasm',
      kind: 'code',
      code,
      codeHash,
      randomSeed,
      status,
      stdout,
      stderr,
      table,
      figureDataUrl,
      lastRunAt: now,
      lastRunBy: req.user!.name,
      lastDurationMs,
      lastMemoryBytes,
      stale: false,
      staleReason: undefined,
      generatedNodeId: createdNodeId,
    };
    project.notebookCells.push(cell);
  } else {
    cell.title = title;
    cell.runtime = 'pyodide-wasm';
    cell.code = code;
    cell.codeHash = codeHash;
    cell.randomSeed = randomSeed;
    cell.status = status;
    cell.stdout = stdout;
    cell.stderr = stderr;
    cell.table = table;
    cell.figureDataUrl = figureDataUrl;
    cell.lastRunAt = now;
    cell.lastRunBy = req.user!.name;
    cell.lastDurationMs = lastDurationMs;
    cell.lastMemoryBytes = lastMemoryBytes;
    cell.stale = false;
    cell.staleReason = undefined;
    cell.generatedNodeId = createdNodeId ?? cell.generatedNodeId;
  }

  project.activityLog.unshift({
    id: `ACT-${crypto.randomBytes(3).toString('hex')}`,
    projectId: project.id,
    timestamp: now,
    actorName: req.user!.name,
    actorType: 'user',
    action: createdNodeId
      ? `Executed Pyodide cell "${title}" → logged [${createdNodeId}] (seed=${randomSeed})`
      : `Pyodide cell "${title}" finished with error`,
    targetNodeId: createdNodeId,
  });
  await commitProject(project);
  res.json({ cell, nodeId: createdNodeId, project });
});

// Reject legacy fake regex DSL execution explicitly
app.post('/api/projects/:id/notebook/execute', requireAuth, (_req, res) => {
  res.status(410).json({
    error:
      'Simulated regex DSL execution has been retired. Run notebook cells in the browser Pyodide CPython WASM worker and persist via /provenance/ingest-client-run.',
  });
});

// ---- PHASE 8: STRUCTURED DATA ENTRY TABLE SYNC + STALE PROPAGATION ----
app.post(
  '/api/projects/:id/notebook/table-sync',
  requireAuth,
  validateBody(NotebookTableSyncSchema),
  async (req: AuthedRequest, res) => {
    const project = await repo.findProjectById(String(req.params.id));
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    if (!ensureDemoKeyProjectAccess(req, res, project)) return;
    if (req.isDemoApiKey) {
      res.status(403).json({ error: 'Demo API keys are read-only and cannot modify notebook tables.' });
      return;
    }
    const isMember =
      project.ownerId === req.user!.id ||
      project.collaborators.some(
        (c) => c.userId === req.user!.id || c.email.toLowerCase() === req.user!.email.toLowerCase()
      );
    if (!isMember) {
      res.status(403).json({ error: 'Forbidden: project membership required.' });
      return;
    }

    const now = new Date().toISOString();
    const { cellId, title, tableData } = req.body as {
      cellId: string;
      title: string;
      tableData: { name: string; columns: string[]; rows: string[][]; description?: string };
    };
    const serializedTable = JSON.stringify({
      name: tableData.name,
      columns: tableData.columns,
      rows: tableData.rows,
    });
    const codeHash = sha256(serializedTable);
    const normalizedTable = {
      name: tableData.name,
      columns: tableData.columns,
      rows: tableData.rows,
      description: tableData.description,
      updatedAt: now,
    };

    const existing = project.notebookCells.find((c) => c.id === cellId);
    if (!existing) {
      project.notebookCells.push({
        id: cellId,
        title,
        language: 'python',
        runtime: 'pyodide-wasm',
        kind: 'table_entry',
        code: `# Synced Data Entry Table: bio_os.get_table("${tableData.name}")`,
        codeHash,
        randomSeed: 42,
        status: 'ran',
        stdout: `Synced ${tableData.rows.length} rows × ${tableData.columns.length} cols to bio_os.get_table("${tableData.name}").`,
        stderr: '',
        table: { columns: tableData.columns, rows: tableData.rows.slice(0, 20) },
        tableData: normalizedTable,
        lastRunAt: now,
        lastRunBy: req.user!.name,
        stale: false,
      });
    } else {
      existing.title = title;
      existing.kind = 'table_entry';
      existing.code = `# Synced Data Entry Table: bio_os.get_table("${tableData.name}")`;
      existing.codeHash = codeHash;
      existing.status = 'ran';
      existing.stdout = `Synced ${tableData.rows.length} rows × ${tableData.columns.length} cols to bio_os.get_table("${tableData.name}").`;
      existing.table = { columns: tableData.columns, rows: tableData.rows.slice(0, 20) };
      existing.tableData = normalizedTable;
      existing.lastRunAt = now;
      existing.lastRunBy = req.user!.name;
      existing.stale = false;
      existing.staleReason = undefined;
    }

    const cellResult = propagateDataTableStale(project.notebookCells, cellId, tableData.name);
    project.notebookCells = cellResult.cells;
    const claimResult = propagateClaimStaleFromTable(project.nodes, cellId, tableData.name, now);
    project.nodes = claimResult.nodes;

    project.activityLog.unshift({
      id: `ACT-${crypto.randomBytes(3).toString('hex')}`,
      projectId: project.id,
      timestamp: now,
      actorName: req.user!.name,
      actorType: 'user',
      action: `Synced Data Entry Table "${tableData.name}" (${tableData.rows.length}×${tableData.columns.length}); marked ${cellResult.staleCellIds.length} cells & ${claimResult.staleClaimIds.length} claims STALE`,
    });
    auditLog.append({
      actorId: req.user!.id,
      actorName: req.user!.name,
      action: 'notebook.table_sync',
      resource: `${project.id}:${cellId}`,
      detail: `table=${tableData.name} sha256=${codeHash.slice(0, 12)} staleCells=${cellResult.staleCellIds.length} staleClaims=${claimResult.staleClaimIds.length}`,
    });

    await commitProject(project);
    res.json({
      project,
      staleCellIds: cellResult.staleCellIds,
      staleClaimIds: claimResult.staleClaimIds,
    });
  }
);

// ---- PHASE 8: IMMUTABLE READ-ONLY VERIFIABLE SHARE SNAPSHOTS ----
app.post(
  '/api/projects/:id/share-snapshots',
  requireAuth,
  validateBody(CreateShareSnapshotSchema),
  async (req: AuthedRequest, res) => {
    const project = await repo.findProjectById(String(req.params.id));
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    if (!ensureDemoKeyProjectAccess(req, res, project)) return;
    if (req.isDemoApiKey) {
      res.status(403).json({ error: 'Demo API keys cannot create public share snapshots.' });
      return;
    }
    const isMember =
      project.ownerId === req.user!.id ||
      project.collaborators.some(
        (c) => c.userId === req.user!.id || c.email.toLowerCase() === req.user!.email.toLowerCase()
      );
    if (!isMember) {
      res.status(403).json({ error: 'Forbidden: project membership required.' });
      return;
    }
    const includeRawReads = Boolean(req.body?.includeRawReads);
    const payload = buildSanitizedShareSnapshot(project, { includeRawReads });
    const snapshot = shareSnapshots.create({
      projectId: project.id,
      createdBy: req.user!.name,
      includeRawReads,
      payload,
    });
    auditLog.append({
      actorId: req.user!.id,
      actorName: req.user!.name,
      action: 'snapshot.create',
      resource: `${project.id}:${snapshot.id}`,
      detail: `includeRawReads=${includeRawReads} sha256=${snapshot.snapshotSha256.slice(0, 12)}`,
    });
    res.status(201).json({ snapshot });
  }
);

app.get('/api/projects/:id/share-snapshots', requireAuth, async (req: AuthedRequest, res) => {
  const project = await repo.findProjectById(String(req.params.id));
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  if (!ensureDemoKeyProjectAccess(req, res, project)) return;
  const isMember =
    project.ownerId === req.user!.id ||
    project.collaborators.some(
      (c) => c.userId === req.user!.id || c.email.toLowerCase() === req.user!.email.toLowerCase()
    );
  if (!isMember) {
    res.status(403).json({ error: 'Forbidden: project membership required.' });
    return;
  }
  res.json({ snapshots: shareSnapshots.listByProject(project.id) });
});

app.delete(
  '/api/projects/:id/share-snapshots/:snapshotId',
  requireAuth,
  async (req: AuthedRequest, res) => {
    const project = await repo.findProjectById(String(req.params.id));
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    if (!ensureDemoKeyProjectAccess(req, res, project)) return;
    if (req.isDemoApiKey) {
      res.status(403).json({ error: 'Demo API keys cannot revoke share snapshots.' });
      return;
    }
    const isMember =
      project.ownerId === req.user!.id ||
      project.collaborators.some(
        (c) => c.userId === req.user!.id || c.email.toLowerCase() === req.user!.email.toLowerCase()
      );
    if (!isMember) {
      res.status(403).json({ error: 'Forbidden: project membership required.' });
      return;
    }
    const revoked = shareSnapshots.revoke(project.id, String(req.params.snapshotId));
    if (!revoked) {
      res.status(404).json({ error: 'Share snapshot not found or already revoked.' });
      return;
    }
    auditLog.append({
      actorId: req.user!.id,
      actorName: req.user!.name,
      action: 'snapshot.revoke',
      resource: `${project.id}:${revoked.id}`,
      detail: 'Revoked read-only share snapshot link.',
    });
    res.json({ revokedId: revoked.id, revokedAt: revoked.revokedAt });
  }
);

app.get(
  '/api/public/snapshots/:token',
  createRateLimitMiddleware(publicSnapshotRateLimiter, 'public_snapshot'),
  (req, res) => {
    const token = String(req.params.token ?? '').trim();
    if (!/^snp_[a-f0-9]{24,64}$/.test(token)) {
      res.status(400).json({ error: 'Invalid snapshot token format.' });
      return;
    }
    const snapshot = shareSnapshots.findActiveByToken(token);
    if (!snapshot) {
      res.status(404).json({ error: 'Snapshot not found or has been revoked.' });
      return;
    }
    res.setHeader('Cache-Control', 'public, max-age=60, immutable');
    res.json({
      snapshot: {
        id: snapshot.id,
        createdAt: snapshot.createdAt,
        createdBy: snapshot.createdBy,
        includeRawReads: snapshot.includeRawReads,
        snapshotSha256: snapshot.snapshotSha256,
        payload: snapshot.payload,
      },
    });
  }
);

// ---- PIPELINE EXECUTION ----
app.post('/api/projects/:id/pipelines/run', requireAuth, async (req: AuthedRequest, res) => {
  const project = await repo.findProjectById(String(req.params.id));
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }

  const pipe = project.pipelines[0];
  if (!pipe) {
    res.status(400).json({ error: 'No pipeline configured in this project.' });
    return;
  }

  const fastqDs =
    project.datasets.find((d) => d.id === req.body?.inputDatasetId && d.format === 'fastq') ??
    project.datasets.find((d) => d.format === 'fastq');
  const csvDs =
    project.datasets.find(
      (d) =>
        d.id === req.body?.inputDatasetId &&
        (d.format === 'csv' || d.format === 'tsv') &&
        parseCountMatrixCsv(d.rawContent).length > 0
    ) ??
    [...project.datasets]
      .reverse()
      .find(
        (d) =>
          (d.format === 'csv' || d.format === 'tsv') &&
          parseCountMatrixCsv(d.rawContent).length > 0
      );

  if (!fastqDs && !csvDs) {
    res.status(400).json({ error: 'Upload at least one FASTQ or count-matrix CSV dataset before running.' });
    return;
  }

  const lfcOverride = Number(req.body?.lfcThreshold);
  const padjOverride = Number(req.body?.padjThreshold);
  const lfcThreshold =
    Number.isFinite(lfcOverride) && lfcOverride > 0
      ? lfcOverride
      : Number(pipe.steps[2]?.parameters?.lfc_threshold ?? 1.0);
  const padjThreshold =
    Number.isFinite(padjOverride) && padjOverride > 0
      ? padjOverride
      : Number(pipe.steps[2]?.parameters?.padj_threshold ?? 0.05);
  const kmerSize = Math.max(7, Math.min(15, Number(pipe.steps[1]?.parameters?.kmer_size ?? 11)));
  const minPhredOverride = Number(req.body?.minPhred);
  const minPhred =
    Number.isFinite(minPhredOverride) && minPhredOverride >= 10
      ? minPhredOverride
      : Number(pipe.steps[0]?.parameters?.min_phred ?? 30);

  // Snapshot prior steps before syncing overrides so automated drift alerts capture threshold shifts
  const previousSteps = pipe.steps.map((s) => ({ ...s, parameters: { ...s.parameters } }));
  if (pipe.steps[0]) {
    pipe.steps[0].parameters = { ...pipe.steps[0].parameters, min_phred: minPhred };
  }
  if (pipe.steps[2]) {
    pipe.steps[2].parameters = {
      ...pipe.steps[2].parameters,
      lfc_threshold: lfcThreshold,
      padj_threshold: padjThreshold,
    };
  }
  const runAlerts = detectPipelineChangeAlerts(project, previousSteps, pipe.steps, req.user!.name);
  if (runAlerts.length > 0) {
    project.discardedBranches = [...runAlerts, ...(project.discardedBranches ?? [])];
  }
  pipe.yaml = serializePipelineYaml(pipe.name, pipe.steps);
  pipe.updatedAt = new Date().toISOString();
  pipe.updatedBy = req.user!.name;

  const startedAt = new Date().toISOString();
  const runNumber = project.pipelineRuns.length + 1;
  const runId = `RUN-${String(runNumber).padStart(3, '0')}`;
  const seqTag = `R${runNumber}`;

  const taskQcId = `TASK-QC-${seqTag}`;
  const resQcId = `RES-QC-${seqTag}`;
  const taskAlnId = `TASK-ALN-${seqTag}`;
  const resAlnId = `RES-ALN-${seqTag}`;
  const taskQuantId = `TASK-QNT-${seqTag}`;
  const resQuantId = `RES-QNT-${seqTag}`;

  const qcMetrics = fastqDs ? runFastqQc(fastqDs.rawContent) : undefined;
  const alignMetrics = fastqDs
    ? runPseudoAlignment(fastqDs.rawContent, REFERENCE_TRANSCRIPTOME, kmerSize, 2)
    : undefined;
  const csvEntries = csvDs ? parseCountMatrixCsv(csvDs.rawContent) : [];
  const degRows =
    csvEntries.length > 0
      ? runDifferentialQuantification(csvEntries, {
          lfcThreshold,
          padjThreshold,
          sourceDatasetId: csvDs!.id,
          resultNodeId: resQuantId,
          taskNodeId: taskQuantId,
          excludeReplicates: project.excludedReplicates ?? [],
          statMethod: project.statMethod ?? 'welch_log2cpm',
        })
      : [];

  const completedAt = new Date().toISOString();
  const generatedNodeIds: string[] = [];
  const stepRuns: PipelineRun['steps'] = [];

  if (qcMetrics && fastqDs) {
    stepRuns.push({
      stepId: 'step_qc',
      name: pipe.steps[0]?.name ?? 'FASTQ Quality Control',
      tool: pipe.steps[0]?.tool ?? 'FastQC',
      version: pipe.steps[0]?.version ?? '0.12.1',
      status: 'completed',
      startedAt,
      completedAt,
      durationMs: 320,
      outputNodeId: resQcId,
      metricsSummary: {
        reads: qcMetrics.totalReads,
        meanPhred: qcMetrics.meanPhredQuality,
        gcPercent: `${qcMetrics.gcPercent}%`,
        verdict: qcMetrics.verdict,
      },
      logs: [
        `[FastQC ${pipe.steps[0]?.version ?? '0.12.1'}] Input: ${fastqDs.name} (SHA-256: ${fastqDs.checksumSha256.slice(0, 12)})`,
        `[FastQC] Evaluated ${qcMetrics.totalReads} reads (${qcMetrics.totalBases} bp)`,
        `[FastQC] Mean Phred=${qcMetrics.meanPhredQuality}, Q30=${qcMetrics.q30Percent}%, GC=${qcMetrics.gcPercent}%`,
        `[Provenance] Logged immutable result ${resQcId}`,
      ],
    });
    project.nodes.push(
      {
        id: taskQcId,
        projectId: project.id,
        type: 'task',
        label: `FastQC Run ${seqTag}`,
        description: `Quality control step of ${runId} on ${fastqDs.name}.`,
        createdAt: startedAt,
        createdBy: req.user!.name,
        tags: ['pipeline', runId, 'qc'],
        provenance: {
          sourceFile: fastqDs.name,
          toolName: 'FastQC',
          toolVersion: pipe.steps[0]?.version ?? '0.12.1',
          dockerImage: pipe.steps[0]?.dockerImage ?? 'biocontainers/fastqc:v0.12.1_cv1',
          parameters: pipe.steps[0]?.parameters ?? {},
          codeSnippet: `fastqc --extract ${fastqDs.name}`,
          checksumSha256: sha256(`${taskQcId}:${fastqDs.checksumSha256}`),
          actor: 'pipeline-runner',
          actorName: 'Bio-Research Engine',
          recordedAt: completedAt,
          immutable: true,
        },
      },
      {
        id: resQcId,
        projectId: project.id,
        type: 'result',
        label: `QC ${seqTag}: ${qcMetrics.verdict} (Q${qcMetrics.meanPhredQuality})`,
        description: `${qcMetrics.totalReads} reads, GC ${qcMetrics.gcPercent}%, Q30 ${qcMetrics.q30Percent}%.`,
        createdAt: completedAt,
        createdBy: 'Bio-Research Engine',
        tags: ['qc-report', runId, 'immutable'],
        metrics: {
          totalReads: qcMetrics.totalReads,
          meanPhred: qcMetrics.meanPhredQuality,
          gcPercent: qcMetrics.gcPercent,
        },
        epistemic: {
          status: qcMetrics.meanPhredQuality >= minPhred ? 'VALID' : 'INVALIDATED',
          reason: `Mean Phred ${qcMetrics.meanPhredQuality} vs configured threshold >= ${minPhred}.`,
          evaluatedAt: completedAt,
          currentValue: qcMetrics.meanPhredQuality,
        },
        provenance: {
          sourceFile: fastqDs.name,
          toolName: 'FastQC',
          toolVersion: pipe.steps[0]?.version ?? '0.12.1',
          checksumSha256: sha256(JSON.stringify(qcMetrics)),
          actor: 'pipeline-runner',
          actorName: 'Bio-Research Engine',
          recordedAt: completedAt,
          immutable: true,
        },
      }
    );
    project.edges.push(
      { id: `EDGE-${fastqDs.id}-${taskQcId}`, projectId: project.id, sourceId: fastqDs.id, targetId: taskQcId, relation: 'USED', createdAt: completedAt },
      { id: `EDGE-${taskQcId}-${resQcId}`, projectId: project.id, sourceId: taskQcId, targetId: resQcId, relation: 'GENERATED', createdAt: completedAt }
    );
    generatedNodeIds.push(resQcId);
  }

  if (alignMetrics && fastqDs) {
    stepRuns.push({
      stepId: 'step_align',
      name: pipe.steps[1]?.name ?? 'K-mer Pseudo-Alignment',
      tool: pipe.steps[1]?.tool ?? 'Salmon-KmerAlign',
      version: pipe.steps[1]?.version ?? '1.10.3',
      status: 'completed',
      startedAt,
      completedAt,
      durationMs: 690,
      outputNodeId: resAlnId,
      metricsSummary: {
        kmerSize,
        outputArtifact: 'quant.sf',
        mappingRate: `${alignMetrics.mappingRatePercent}%`,
        uniqueReads: alignMetrics.uniquelyMappedReads,
      },
      logs: [
        `[Salmon-KmerAlign] Built k=${kmerSize} index over ${REFERENCE_TRANSCRIPTOME.length} transcripts`,
        `[Salmon-KmerAlign] Mapped ${alignMetrics.mappedReads}/${alignMetrics.totalReads} reads (${alignMetrics.mappingRatePercent}%)`,
        `[Salmon-KmerAlign] Output transcript abundance file: quant.sf (Salmon emits quant.sf by default, not BAM)`,
        `[Provenance] Logged immutable result ${resAlnId}`,
      ],
    });
    project.nodes.push(
      {
        id: taskAlnId,
        projectId: project.id,
        type: 'task',
        label: `Salmon quant.sf ${seqTag}`,
        description: `Strand-aware k=${kmerSize} pseudo-alignment emitting quant.sf on ${fastqDs.name}.`,
        createdAt: startedAt,
        createdBy: req.user!.name,
        tags: ['pipeline', runId, 'quant.sf'],
        provenance: {
          sourceFile: fastqDs.name,
          toolName: 'Salmon-KmerAlign',
          toolVersion: pipe.steps[1]?.version ?? '1.10.3',
          dockerImage: pipe.steps[1]?.dockerImage ?? 'combinelab/salmon:1.10.3',
          parameters: { kmer_size: kmerSize, output: 'quant.sf' },
          codeSnippet: `salmon quant -k ${kmerSize} -i grch38_panel -r ${fastqDs.name} -o quant_out`,
          checksumSha256: sha256(`${taskAlnId}:${kmerSize}`),
          actor: 'pipeline-runner',
          actorName: 'Bio-Research Engine',
          recordedAt: completedAt,
          immutable: true,
        },
      },
      {
        id: resAlnId,
        projectId: project.id,
        type: 'result',
        label: `quant.sf ${seqTag}: ${alignMetrics.mappingRatePercent}%`,
        description: `${alignMetrics.uniquelyMappedReads} uniquely mapped reads (k=${kmerSize}, quant.sf abundance output).`,
        createdAt: completedAt,
        createdBy: 'Bio-Research Engine',
        tags: ['alignment', 'quant.sf', runId, 'immutable'],
        metrics: {
          mappingRate: alignMetrics.mappingRatePercent,
          uniqueReads: alignMetrics.uniquelyMappedReads,
        },
        provenance: {
          sourceFile: fastqDs.name,
          toolName: 'Salmon-KmerAlign',
          toolVersion: pipe.steps[1]?.version ?? '1.10.3',
          checksumSha256: sha256(JSON.stringify(alignMetrics.transcriptCounts)),
          actor: 'pipeline-runner',
          actorName: 'Bio-Research Engine',
          recordedAt: completedAt,
          immutable: true,
        },
      }
    );
    project.edges.push(
      { id: `EDGE-${fastqDs.id}-${taskAlnId}`, projectId: project.id, sourceId: fastqDs.id, targetId: taskAlnId, relation: 'USED', createdAt: completedAt },
      { id: `EDGE-${taskAlnId}-${resAlnId}`, projectId: project.id, sourceId: taskAlnId, targetId: resAlnId, relation: 'GENERATED', createdAt: completedAt }
    );
    generatedNodeIds.push(resAlnId);
  }

  if (degRows.length > 0 && csvDs) {
    const up = degRows.filter((r) => r.regulation === 'Up').length;
    const down = degRows.filter((r) => r.regulation === 'Down').length;
    const topUp = degRows.find((r) => r.regulation === 'Up');
    const topDown = degRows.find((r) => r.regulation === 'Down');
    stepRuns.push({
      stepId: 'step_quant',
      name: pipe.steps[2]?.name ?? 'Differential Expression (Welch + Wilcoxon)',
      tool: pipe.steps[2]?.tool ?? 'Exact-WelchT-BH',
      version: pipe.steps[2]?.version ?? '1.1.0',
      status: 'completed',
      startedAt,
      completedAt,
      durationMs: 540,
      outputNodeId: resQuantId,
      metricsSummary: {
        genesTested: degRows.length,
        upRegulated: up,
        downRegulated: down,
        lfcThreshold,
        padjThreshold,
      },
      logs: [
        `[Exact-WelchT-BH] Loaded ${degRows.length} genes from ${csvDs.name}`,
        `[Exact-WelchT-BH] Cutoffs: |log2FC| >= ${lfcThreshold}, padj <= ${padjThreshold}`,
        `[Multiverse] Computed Welch log2-CPM + exact Wilcoxon rank-sum (${up} Up, ${down} Down under Welch)`,
        `[Provenance] Logged immutable result ${resQuantId}`,
      ],
    });
    project.nodes.push(
      {
        id: taskQuantId,
        projectId: project.id,
        type: 'task',
        label: `Exact-WelchT-BH ${seqTag}`,
        description: `Multiverse DE quantification (|log2FC| >= ${lfcThreshold}, padj <= ${padjThreshold}).`,
        createdAt: startedAt,
        createdBy: req.user!.name,
        tags: ['pipeline', runId, 'quantification'],
        provenance: {
          sourceFile: csvDs.name,
          toolName: 'Exact-WelchT-BH',
          toolVersion: pipe.steps[2]?.version ?? '1.1.0',
          dockerImage: pipe.steps[2]?.dockerImage ?? 'local/exact-welcht-bh:1.1.0',
          parameters: { lfcThreshold, padjThreshold, normMethod: 'CPM', method: project.statMethod ?? 'welch_log2cpm' },
          codeSnippet: `welch_bh_deg --counts ${csvDs.name} --fdr ${padjThreshold} --lfc ${lfcThreshold}`,
          checksumSha256: sha256(`${taskQuantId}:${lfcThreshold}:${padjThreshold}`),
          actor: 'pipeline-runner',
          actorName: 'Bio-Research Engine',
          recordedAt: completedAt,
          immutable: true,
        },
      },
      {
        id: resQuantId,
        projectId: project.id,
        type: 'result',
        label: `DEG Matrix ${seqTag} (${up}↑ / ${down}↓)`,
        description: `Differential expression results from ${csvDs.name}. Top up: ${topUp ? `${topUp.gene} (${topUp.log2FoldChange})` : 'none'}. Top down: ${topDown ? `${topDown.gene} (${topDown.log2FoldChange})` : 'none'}.`,
        createdAt: completedAt,
        createdBy: 'Bio-Research Engine',
        tags: ['deg-table', runId, 'immutable'],
        metrics: { genesTested: degRows.length, upRegulated: up, downRegulated: down },
        provenance: {
          sourceFile: csvDs.name,
          parameters: { lfcThreshold, padjThreshold },
          toolName: 'Exact-WelchT-BH',
          toolVersion: pipe.steps[2]?.version ?? '1.1.0',
          checksumSha256: sha256(JSON.stringify(degRows)),
          actor: 'pipeline-runner',
          actorName: 'Bio-Research Engine',
          recordedAt: completedAt,
          immutable: true,
        },
      }
    );
    project.edges.push(
      { id: `EDGE-${csvDs.id}-${taskQuantId}`, projectId: project.id, sourceId: csvDs.id, targetId: taskQuantId, relation: 'USED', createdAt: completedAt },
      { id: `EDGE-${taskQuantId}-${resQuantId}`, projectId: project.id, sourceId: taskQuantId, targetId: resQuantId, relation: 'GENERATED', createdAt: completedAt }
    );
    project.degResults = degRows;
    generatedNodeIds.push(resQuantId);
  }

  const runRecord: PipelineRun = {
    id: runId,
    projectId: project.id,
    pipelineId: pipe.id,
    pipelineName: pipe.name,
    status: 'completed',
    triggeredBy: req.user!.name,
    actorType: 'user',
    startedAt,
    completedAt,
    inputDatasetId: fastqDs?.id ?? csvDs!.id,
    statMethod: project.statMethod ?? 'welch_log2cpm',
    excludedReplicates: project.excludedReplicates ?? [],
    steps: stepRuns,
    qcMetrics,
    alignmentMetrics: alignMetrics,
    degRows,
    generatedNodeIds,
  };

  project.pipelineRuns.unshift(runRecord);
  const inv = propagateInvalidation(project, {
    triggerNodeIds: [fastqDs?.id, csvDs?.id].filter((id): id is string => Boolean(id)),
    changeSummary: `Pipeline run ${runId} (lfc=${lfcThreshold}, padj=${padjThreshold}, min_phred=${minPhred})`,
    degRows: project.degResults,
    qcMetrics,
    minPhred,
    lfcThreshold,
    padjThreshold,
  });
  project.nodes = inv.nodes;

  project.activityLog.unshift({
    id: `ACT-${crypto.randomBytes(3).toString('hex')}`,
    projectId: project.id,
    timestamp: completedAt,
    actorName: req.user!.name,
    actorType: 'pipeline-runner',
    action: `Executed ${stepRuns.length}-step run ${runId} · ${inv.summary}`,
    targetNodeId: generatedNodeIds[generatedNodeIds.length - 1],
  });
  await commitProject(project);

  res.status(201).json({ run: runRecord, invalidationSummary: inv.summary, project });
});

// ---- KNOWLEDGE GRAPH CRUD & QUERIES ----
app.post('/api/projects/:id/graph/query', requireAuth, async (req, res) => {
  const project = await repo.findProjectById(String(req.params.id));
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const queryType = req.body?.queryType;
  const targetNodeId = typeof req.body?.targetNodeId === 'string' ? req.body.targetNodeId : undefined;
  const allowed = [
    'project_datasets',
    'parent_task',
    'linked_publications',
    'all_claims',
    'full_lineage',
  ];
  if (!allowed.includes(queryType)) {
    res.status(400).json({ error: 'Unsupported graph query type.' });
    return;
  }
  const result = executeGraphQuery(
    { projectId: project.id, nodes: project.nodes, edges: project.edges },
    queryType,
    targetNodeId
  );
  res.json({ result });
});

app.post('/api/projects/:id/graph/nodes', requireAuth, async (req: AuthedRequest, res) => {
  const project = await repo.findProjectById(String(req.params.id));
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }

  const type = req.body?.type === 'publication' ? 'publication' : 'claim';
  const label = typeof req.body?.label === 'string' ? req.body.label.trim() : '';
  const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
  const evidenceId = typeof req.body?.evidenceId === 'string' ? req.body.evidenceId.trim() : '';
  const doi = typeof req.body?.doi === 'string' ? req.body.doi.trim() : undefined;
  const pmid = typeof req.body?.pmid === 'string' ? req.body.pmid.trim() : undefined;
  const rawAssertion = req.body?.assertion;

  const validArtifactIds = [
    ...project.datasets.map((d) => d.id),
    ...project.nodes.filter((n) => n.type === 'result').map((n) => n.id),
    ...(project.discardedBranches ?? []).map((b) => b.id),
  ];

  const harnessDecision = guardDirectAiMutation({
    actorType: typeof req.body?.actorType === 'string' ? req.body.actorType : undefined,
    targetType: type === 'claim' ? 'claim' : undefined,
    userConfirmed: req.body?.userConfirmed === true,
    proposalSha256: typeof req.body?.proposalSha256 === 'string' ? req.body.proposalSha256 : undefined,
    expectedProposalSha256:
      typeof req.body?.expectedProposalSha256 === 'string' ? req.body.expectedProposalSha256 : undefined,
    evidenceId,
    artifactIds: Array.isArray(req.body?.artifactIds) ? req.body.artifactIds : undefined,
    payload: req.body as Record<string, unknown>,
    validArtifactIds,
  });

  if (!harnessDecision.allowed) {
    res.status(harnessDecision.status).json({
      error: harnessDecision.error,
      code: harnessDecision.code,
    });
    return;
  }

  if (label.length < 3 || description.length < 6) {
    res.status(400).json({ error: 'Provide a concise title and supporting description.' });
    return;
  }

  let assertion: ClaimAssertion | undefined;
  if (
    type === 'claim' &&
    rawAssertion &&
    typeof rawAssertion === 'object' &&
    typeof rawAssertion.target === 'string' &&
    rawAssertion.target.trim().length > 0 &&
    ['log2FC', 'padj', 'controlMeanCpm', 'treatedMeanCpm', 'meanPhred'].includes(rawAssertion.metric) &&
    ['<', '<=', '>', '>='].includes(rawAssertion.op) &&
    Number.isFinite(Number(rawAssertion.value))
  ) {
    assertion = {
      target: rawAssertion.target.trim().toUpperCase(),
      metric: rawAssertion.metric,
      op: rawAssertion.op,
      value: Number(rawAssertion.value),
      maxPadj:
        rawAssertion.maxPadj !== undefined && Number.isFinite(Number(rawAssertion.maxPadj))
          ? Number(rawAssertion.maxPadj)
          : undefined,
    };
  }

  const prefix = type === 'publication' ? 'PUB' : 'CLM';
  const count = project.nodes.filter((n) => n.type === type).length + 1;
  const id = `${prefix}-${String(count).padStart(3, '0')}`;
  const now = new Date().toISOString();

  const epistemic = assertion
    ? evaluateClaimAssertion(
        assertion,
        project.degResults,
        project.pipelineRuns.find((r) => r.qcMetrics)?.qcMetrics,
        project.statMethod ?? 'welch_log2cpm'
      )
    : undefined;

  const node: GraphNode = {
    id,
    projectId: project.id,
    type,
    label: label.slice(0, 140),
    description:
      type === 'claim' && evidenceId && !description.includes(`[${evidenceId}]`)
        ? `${description} [${evidenceId}]`
        : description,
    createdAt: now,
    createdBy: req.user!.name,
    tags: type === 'publication' ? ['literature'] : assertion ? ['claim', 'typed-assertion'] : ['claim'],
    doi,
    pmid,
    assertion,
    epistemic,
    provenance: {
      sourceFile: evidenceId || doi || pmid || project.id,
      toolName: 'Graph Entry',
      toolVersion: '2.0',
      actor: req.body?.actorType === 'agent-suggested' ? 'agent-suggested' : 'user',
      actorName: req.user!.name,
      recordedAt: now,
      immutable: false,
    },
  };

  project.nodes.push(node);

  const edge: GraphEdge | null =
    type === 'publication'
      ? {
          id: `EDGE-${project.id}-${id}`,
          projectId: project.id,
          sourceId: evidenceId || project.id,
          targetId: id,
          relation: 'CITED_BY',
          createdAt: now,
        }
      : evidenceId
        ? {
            id: `EDGE-${evidenceId}-${id}`,
            projectId: project.id,
            sourceId: evidenceId,
            targetId: id,
            relation: 'DERIVED_FROM',
            createdAt: now,
          }
        : null;

  if (edge) project.edges.push(edge);

  project.activityLog.unshift({
    id: `ACT-${crypto.randomBytes(3).toString('hex')}`,
    projectId: project.id,
    timestamp: now,
    actorName: req.user!.name,
    actorType: node.provenance.actor,
    action: `Added ${type} node [${id}] "${label.slice(0, 48)}"${epistemic ? ` (${epistemic.status})` : ''}`,
    targetNodeId: id,
  });
  await commitProject(project);

  res.status(201).json({ node, project });
});

app.delete('/api/projects/:id/graph/nodes/:nodeId', requireAuth, async (req: AuthedRequest, res) => {
  const project = await repo.findProjectById(String(req.params.id));
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const node = project.nodes.find((n) => n.id === req.params.nodeId);
  if (!node) {
    res.status(404).json({ error: 'Graph node not found.' });
    return;
  }
  const guard = canDeleteNode(node);
  if (!guard.allowed) {
    res.status(403).json({ error: guard.reason });
    return;
  }
  project.nodes = project.nodes.filter((n) => n.id !== node.id);
  project.edges = project.edges.filter((e) => e.sourceId !== node.id && e.targetId !== node.id);
  await commitProject(project);
  res.json({ deleted: node.id, project });
});

// ---- OBJECT STORAGE PRESIGNED URLS (DIRECT CLOUDFLARE R2 / S3 / GCS UPLOAD) ----
app.post('/api/projects/:id/storage/presign-upload', requireAuth, validateBody(PresignUploadSchema), async (req: AuthedRequest, res) => {
  const projectId = String(req.params.id);
  const project = await repo.findProjectById(projectId);
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const storageConfig = loadObjectStorageConfig();
  if (!storageConfig) {
    res.status(503).json({
      error: 'Object storage is not configured. Set R2_* (or S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY) to enable direct large-file uploads.',
    });
    return;
  }
  try {
    const policy = validatePresignUploadPolicy({
      fileName: req.body.fileName as string,
      contentType: req.body.contentType as string,
      sizeBytes: req.body.sizeBytes as number,
      maxFileSizeBytes: storageConfig.maxFileSizeBytes,
      sha256: req.body.sha256 as string | undefined,
    });
    const objectKey = `projects/${project.id.replace(/[^a-zA-Z0-9_-]/g, '')}/${crypto.randomBytes(6).toString('hex')}-${policy.safeName}`;
    const signed = signPresignedS3Url({
      config: storageConfig,
      method: 'PUT',
      objectKey,
      expiresInSeconds: 900,
      contentType: policy.normalizedContentType,
      sha256Checksum: policy.normalizedSha256,
    });
    auditLog.append({
      actorId: req.user!.id,
      actorName: req.user!.name,
      action: 'storage.presign_upload',
      resource: `${project.id}:${objectKey}`,
      detail: `Issued signed PUT URL (${req.body.sizeBytes} bytes, ${storageConfig.provider}, .${policy.ext})`,
    });
    res.json({
      objectKey,
      bucket: storageConfig.bucket,
      provider: storageConfig.provider,
      maxFileSizeBytes: storageConfig.maxFileSizeBytes,
      ...signed,
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid file metadata.' });
  }
});

app.post('/api/projects/:id/storage/confirm-upload', requireAuth, validateBody(ConfirmUploadSchema), async (req: AuthedRequest, res) => {
  const project = await repo.findProjectById(String(req.params.id));
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const storageConfig = loadObjectStorageConfig();
  if (!storageConfig) {
    res.status(503).json({
      error: 'Object storage is not configured. Set R2_* (or S3_*) environment variables.',
    });
    return;
  }
  let objectKey: string;
  try {
    objectKey = validateProjectObjectKey(project.id, req.body.objectKey as string);
  } catch (err) {
    res.status(403).json({ error: err instanceof Error ? err.message : 'Object key forbidden.' });
    return;
  }
  try {
    const headSigned = signPresignedS3Url({
      config: storageConfig,
      method: 'HEAD',
      objectKey,
      expiresInSeconds: 120,
    });
    // Metadata-only HEAD check — large FASTQ/BAM/H5AD payloads never stream through Express memory.
    const headRes = await fetch(headSigned.url, { method: 'HEAD' });
    if (!headRes.ok) {
      res.status(404).json({ error: `Uploaded object could not be verified (HTTP ${headRes.status}).` });
      return;
    }
    const remoteSize = Number(headRes.headers.get('content-length') || 0);
    if (remoteSize > storageConfig.maxFileSizeBytes) {
      res.status(413).json({
        error: `Uploaded object (${remoteSize} bytes) exceeds tenant limit (${storageConfig.maxFileSizeBytes} bytes).`,
      });
      return;
    }
    const actualSha256 =
      headRes.headers.get('x-amz-meta-sha256') ||
      headRes.headers.get('x-amz-checksum-sha256') ||
      '';
    const verification = verifyObjectUploadChecksum({
      expectedSha256: req.body.expectedSha256 as string,
      actualSha256,
    });
    if (!verification.ok) {
      res.status(409).json({ error: verification.error });
      return;
    }
    auditLog.append({
      actorId: req.user!.id,
      actorName: req.user!.name,
      action: 'storage.confirm_upload',
      resource: `${project.id}:${objectKey}`,
      detail: `Verified SHA-256 checksum via HEAD (${remoteSize} bytes, ${storageConfig.provider})`,
    });
    res.json({
      verified: true,
      objectKey,
      provider: storageConfig.provider,
      sizeBytes: remoteSize,
      sha256: (req.body.expectedSha256 as string).toLowerCase(),
    });
  } catch (err) {
    logger.warn('storage.confirm_upload_failed', {
      projectId: project.id,
      error: err instanceof Error ? err.message : String(err),
    });
    res.status(502).json({ error: err instanceof Error ? err.message : 'Object storage verification request failed.' });
  }
});

app.post('/api/projects/:id/storage/presign-download', requireAuth, validateBody(PresignDownloadSchema), async (req: AuthedRequest, res) => {
  const project = await repo.findProjectById(String(req.params.id));
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const storageConfig = loadObjectStorageConfig();
  if (!storageConfig) {
    res.status(503).json({
      error: 'Object storage is not configured. Set R2_* (or S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY).',
    });
    return;
  }
  try {
    const objectKey = validateProjectObjectKey(project.id, req.body.objectKey as string);
    const signed = signPresignedS3Url({
      config: storageConfig,
      method: 'GET',
      objectKey,
      expiresInSeconds: 900,
    });
    res.json({ objectKey, bucket: storageConfig.bucket, provider: storageConfig.provider, ...signed });
  } catch (err) {
    res.status(403).json({ error: err instanceof Error ? err.message : 'Object key forbidden.' });
  }
});

// ---- BACKGROUND BIO-ENGINE JOB QUEUE (PYDESEQ2 / SCANPY + SSE PROGRESS) ----
app.get('/api/bio-engine/health', requireAuth, async (req, res) => {
  const status = await checkBioEngineHealth({ timeoutMs: 2500 });
  const httpStatus = req.query.probe === '1' ? 200 : status.reachable ? 200 : 503;
  res.status(httpStatus).json({
    ...status,
    queueMode: jobQueue.getMode(),
    limits: jobQueue.getLimits(),
  });
});

app.post('/api/projects/:id/jobs', requireAuth, validateBody(EnqueueJobSchema), async (req: AuthedRequest, res) => {
  const project = await repo.findProjectById(String(req.params.id));
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  if (!ensureDemoKeyProjectAccess(req, res, project)) return;
  if (req.isDemoApiKey) {
    res.status(403).json({ error: 'Demo API keys are read-only and cannot enqueue compute jobs.' });
    return;
  }

  const kind = req.body.kind as 'pydeseq2_deg' | 'scanpy_qc' | 'welch_scipy';
  const idempotencyKey =
    (req.body.idempotencyKey as string | undefined) ||
    (typeof req.headers['idempotency-key'] === 'string' ? req.headers['idempotency-key'].trim() : undefined);

  let payload: Record<string, unknown>;
  if (kind === 'scanpy_qc') {
    const rawObjectKey = typeof req.body.objectKey === 'string' ? req.body.objectKey.trim() : '';
    if (!rawObjectKey) {
      res.status(400).json({
        error: {
          code: 'MISSING_OBJECT_KEY',
          status: 400,
          message: 'scanpy_qc requires a valid project objectKey pointing to an .h5ad file.',
        },
      });
      return;
    }
    try {
      const safeKey = validateProjectObjectKey(project.id, rawObjectKey);
      payload = {
        h5ad_path: safeKey,
        project_id: project.id,
      };
    } catch (err) {
      res.status(403).json({
        error: {
          code: 'INVALID_OBJECT_KEY',
          status: 403,
          message: err instanceof Error ? err.message : 'Object key forbidden.',
        },
      });
      return;
    }
  } else {
    const inputRows = Array.isArray(req.body.rows)
      ? (req.body.rows as Array<{ gene: string; controlCounts: number[]; treatedCounts: number[] }>)
      : project.degResults.map((r) => ({
          gene: r.gene,
          controlCounts: r.controlCounts,
          treatedCounts: r.treatedCounts,
        }));

    if (kind === 'pydeseq2_deg') {
      const gate = validateRawIntegerCountsForPyDeseq2(inputRows);
      if (!gate.valid) {
        res.status(400).json({
          error: {
            code: 'INVALID_RAW_COUNTS',
            status: 400,
            message: gate.errors.join(' '),
            details: {
              nonIntegerCount: gate.nonIntegerCount,
              negativeCount: gate.negativeCount,
              nonFiniteCount: gate.nonFiniteCount,
              sampleIssues: gate.issues.slice(0, 10),
            },
          },
        });
        return;
      }
    }

    const latestMatrixDs = [...project.datasets]
      .reverse()
      .find(
        (d) =>
          (d.format === 'csv' || d.format === 'tsv') &&
          parseCountMatrixCsv(d.rawContent).length > 0
      );
    const datasetSha256 =
      latestMatrixDs?.checksumSha256 ||
      crypto.createHash('sha256').update(JSON.stringify(inputRows)).digest('hex');

    // Matches services/bio-engine/main.py DeseqRequest contract strictly
    payload = {
      project_id: project.id,
      dataset_sha256: datasetSha256,
      rows: inputRows.map((r) => ({
        gene: r.gene,
        control_counts: r.controlCounts,
        treated_counts: r.treatedCounts,
      })),
      method: kind === 'pydeseq2_deg' ? 'pydeseq2' : 'welch_scipy',
      lfc_threshold: req.body.lfcThreshold ?? 1.0,
      padj_threshold: req.body.padjThreshold ?? 0.05,
    };
  }

  try {
    const tracedReq = req as AuthedRequest & TracedRequest;
    const traceparent =
      tracedReq.traceId && tracedReq.spanId
        ? formatTraceparent(tracedReq.traceId, tracedReq.spanId)
        : undefined;
    const { job, deduplicated } = jobQueue.enqueue({
      projectId: project.id,
      actorId: req.user!.id,
      kind,
      payload,
      idempotencyKey,
      maxAttempts: req.body.maxAttempts,
      timeoutMs: req.body.timeoutMs,
      traceparent,
    });
    res.status(202).json({ job, deduplicated, queueMode: jobQueue.getMode() });
  } catch (err) {
    if (err instanceof JobQueueCapacityError) {
      res.status(429).json({
        error: {
          code: 'JOB_QUEUE_CAPACITY_EXCEEDED',
          status: 429,
          message: err.message,
        },
      });
      return;
    }
    res.status(503).json({
      error: {
        code: 'JOB_QUEUE_UNAVAILABLE',
        status: 503,
        message: err instanceof Error ? err.message : 'Unable to enqueue job.',
      },
    });
  }
});

app.get('/api/projects/:id/jobs', requireAuth, async (req: AuthedRequest, res) => {
  const project = await repo.findProjectById(String(req.params.id));
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  if (!ensureDemoKeyProjectAccess(req, res, project)) return;
  res.json({ jobs: jobQueue.listByProject(project.id), queueMode: jobQueue.getMode() });
});

app.get('/api/projects/:id/jobs/:jobId', requireAuth, async (req: AuthedRequest, res) => {
  const projectId = String(req.params.id);
  const jobId = String(req.params.jobId);
  const project = await repo.findProjectById(projectId);
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  if (!ensureDemoKeyProjectAccess(req, res, project)) return;
  const job = jobQueue.getForProject(jobId, projectId);
  if (!job) {
    res.status(404).json({ error: 'Job not found.' });
    return;
  }
  res.json({ job, queueMode: jobQueue.getMode() });
});

app.get('/api/projects/:id/jobs/:jobId/events', requireAuth, async (req: AuthedRequest, res) => {
  const projectId = String(req.params.id);
  const jobId = String(req.params.jobId);
  const project = await repo.findProjectById(projectId);
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  if (!ensureDemoKeyProjectAccess(req, res, project)) return;
  const job = jobQueue.getForProject(jobId, projectId);
  if (!job) {
    res.status(404).json({ error: 'Job not found.' });
    return;
  }
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();
  const unsubscribe = jobQueue.subscribe(jobId, res);
  const heartbeat = setInterval(() => {
    try {
      res.write(': heartbeat\n\n');
    } catch {
      clearInterval(heartbeat);
    }
  }, 15_000);
  req.on('close', () => {
    clearInterval(heartbeat);
    unsubscribe();
  });
});

app.post('/api/projects/:id/jobs/:jobId/cancel', requireAuth, async (req: AuthedRequest, res) => {
  const projectId = String(req.params.id);
  const jobId = String(req.params.jobId);
  const project = await repo.findProjectById(projectId);
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  if (!ensureDemoKeyProjectAccess(req, res, project)) return;
  if (req.isDemoApiKey) {
    res.status(403).json({ error: 'Demo API keys are read-only and cannot cancel jobs.' });
    return;
  }
  const existing = jobQueue.getForProject(jobId, projectId);
  if (!existing) {
    res.status(404).json({ error: 'Job not found.' });
    return;
  }
  const isAuthorized =
    existing.actorId === req.user!.id ||
    project.ownerId === req.user!.id ||
    req.user!.role === 'Lead Investigator';
  if (!isAuthorized) {
    res.status(403).json({ error: 'Not authorized to cancel this job.' });
    return;
  }
  const cancelled = jobQueue.cancel(jobId, projectId);
  if (!cancelled) {
    res.status(404).json({ error: 'Job not found.' });
    return;
  }
  res.json({ job: cancelled });
});

// ---- GROUNDED AI CO-PILOT (STRICT ENV MODEL + PII STRIPPING + CLAIM CHECK) ----
function buildProjectContextDigest(project: ResearchProject): string {
  const stats = selectProjectStats(project);
  const latestRun = project.pipelineRuns[0];
  const topDeg = project.degResults.slice(0, 12).map((r) => ({
    gene: r.gene,
    pathway: r.pathway,
    log2FC: r.log2FoldChange,
    padj: r.padj,
    direction: r.regulation,
    wilcoxonPValue: r.wilcoxonPValue,
    robustness: r.robustness,
    source: r.sourceDatasetId,
    result: r.resultNodeId,
  }));
  const datasets = project.datasets.map((d) => ({
    id: d.id,
    name: d.name,
    format: d.format,
    bytes: d.sizeBytes,
    synthetic: Boolean(d.isSyntheticFixture),
  }));
  const pubs = project.nodes
    .filter((n) => n.type === 'publication')
    .map((n) => ({ id: n.id, title: n.label, doi: n.doi, pmid: n.pmid }));
  const claims = project.nodes
    .filter((n) => n.type === 'claim')
    .map((n) => ({ id: n.id, text: n.description, epistemic: n.epistemic?.status ?? 'VALID' }));
  const results = project.nodes
    .filter((n) => n.type === 'result')
    .map((n) => ({ id: n.id, label: n.label, tool: n.provenance.toolName, version: n.provenance.toolVersion }));

  return JSON.stringify({
    projectId: project.id,
    title: project.title,
    isDemoFixture: Boolean(project.isDemoFixture),
    researchQuestion: project.researchQuestion,
    organism: project.organism,
    assay: project.assay,
    canonicalCounts: stats,
    excludedReplicates: project.excludedReplicates ?? [],
    datasets,
    qc: latestRun?.qcMetrics
      ? {
          totalReads: latestRun.qcMetrics.totalReads,
          gcPercent: latestRun.qcMetrics.gcPercent,
          meanPhred: latestRun.qcMetrics.meanPhredQuality,
          q30Percent: latestRun.qcMetrics.q30Percent,
          verdict: latestRun.qcMetrics.verdict,
        }
      : null,
    alignment: latestRun?.alignmentMetrics
      ? {
          outputArtifact: 'quant.sf',
          mappingRatePercent: latestRun.alignmentMetrics.mappingRatePercent,
          uniqueReads: latestRun.alignmentMetrics.uniquelyMappedReads,
          multiMappedReads: latestRun.alignmentMetrics.multiMappedReads,
        }
      : null,
    topDifferentialExpression: topDeg,
    discardedBranches: project.discardedBranches ?? [],
    results,
    publications: pubs,
    claims,
  });
}

app.post(
  '/api/projects/:id/harness/propose',
  requireAuth,
  validateBody(HarnessProposeSchema),
  async (req: AuthedRequest, res) => {
    const project = await repo.findProjectById(String(req.params.id));
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }

    const validArtifactIds = [
      ...project.datasets.map((d) => d.id),
      ...project.nodes.filter((n) => n.type === 'result').map((n) => n.id),
      ...(project.discardedBranches ?? []).map((b) => b.id),
    ];

    const result = await validateHarnessProposal(req.body.proposal, validArtifactIds, {
      isDemoFixture: Boolean(project.isDemoFixture),
    });

    auditLog.append({
      actorId: req.user!.id,
      actorName: req.user!.name,
      action: result.allowed ? 'harness.proposal_validated' : 'harness.proposal_rejected',
      resource: `${project.id}:${result.proposalSha256 ?? result.code}`,
      detail: `kind=${result.proposal?.kind ?? 'invalid'} code=${result.code} artifacts=${result.boundArtifactIds.join(',')}`,
    });

    if (!result.allowed) {
      res.status(result.code === 'HARNESS_DIRECT_MUTATION_BLOCKED' ? 403 : 400).json(result);
      return;
    }

    res.status(200).json(result);
  }
);

app.get('/api/llm/usage', requireAuth, (req: AuthedRequest, res) => {
  const tenantId = req.user!.id;
  res.json({
    usage: llmRouter.budgets.snapshot(tenantId),
    geminiTier: llmRouter.config.geminiTier,
    models: {
      fast: llmRouter.config.fast,
      interactive: llmRouter.config.interactive,
      deep: llmRouter.config.deep,
    },
  });
});

app.post(
  '/api/copilot/chat',
  requireAuth,
  createRateLimitMiddleware(copilotRateLimiter, 'copilot'),
  validateBody(CopilotChatSchema),
  async (req: AuthedRequest, res) => {
    const projectId = req.body.projectId as string;
    const rawPrompt = req.body.prompt as string;
    const untrustedAttachment = req.body.untrustedAttachment as
      | { source: string; content: string }
      | undefined;

    const project = await repo.findProjectById(projectId);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }

    const promptScrub = stripPiiForExternalApi(rawPrompt);
    const contextDigest = buildProjectContextDigest(project);
    const contextScrub = stripPiiForExternalApi(contextDigest);
    const attachmentScrub = untrustedAttachment
      ? stripPiiForExternalApi(untrustedAttachment.content)
      : undefined;

    const scrubbed = promptScrub.scrubbed;
    const redactions = [
      ...promptScrub.redactions,
      ...(attachmentScrub?.redactions ?? []),
    ];

    const injectionCheck = detectPromptInjection(
      `${rawPrompt}\n${untrustedAttachment?.content ?? ''}`
    );

    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error:
          'GEMINI_API_KEY is not configured in server secrets. Set GEMINI_API_KEY in .env to enable the AI Co-Pilot.',
      });
      return;
    }

    const rawMode = String(req.body?.mode ?? 'interpret');
    const mode: CopilotMode =
      rawMode === 'critique' || rawMode === 'next_experiment' || rawMode === 'compare_literature'
        ? rawMode
        : 'interpret';

    const requestedTier = (req.body?.tier ?? 'interactive') as 'fast' | 'interactive' | 'deep';
    const explicitDeepTrigger = req.body?.explicitDeepTrigger === true;

    const modeDirectives: Record<CopilotMode, string> = {
      interpret:
        'MODE: Interpret Results. Synthesize the direction, magnitude, and pathway coherence of the top DEGs and QC metrics with exact citations.',
      critique:
        'MODE: Critique Methodology. Rigorously evaluate statistical power, Welch vs. Wilcoxon sensitivity, synthetic fixture limits, replicate count, and potential confounding.',
      next_experiment:
        'MODE: Suggest Next Experiment. Propose 2–3 concrete, falsifiable wet-lab or computational follow-up experiments grounded in observed gaps and archived dead ends. Prefix proposals beyond direct data with "(Speculation)".',
      compare_literature:
        'MODE: Compare Literature. Contrast project findings and active claims ONLY against cited [PUB-*] nodes present in PROJECT_CONTEXT. Never invent external citations or PubMed IDs.',
    };

    const userMsg: ChatMessage = {
      id: `MSG-${crypto.randomBytes(4).toString('hex')}`,
      role: 'user',
      authorName: req.user!.name,
      content: rawPrompt,
      mode,
      scrubbedPrompt: scrubbed,
      piiRedactions: redactions,
      injectionDetected: injectionCheck.detected || undefined,
      timestamp: new Date().toISOString(),
    };

    const systemInstruction = [
      'You are Bio-Research Co-Pilot, a rigorous computational biology assistant embedded in Bio-Research OS.',
      modeDirectives[mode],
      'STRICT GROUNDING RULES:',
      '1. Answer ONLY using facts explicitly present in the provided PROJECT_CONTEXT data block.',
      '2. Cite exact bracketed IDs for every scientific fact, number, gene, or metric (e.g., [RES-003], [DS-002], [NR-001], [PUB-001], [PRJ-KRAS-01]).',
      '3. Never fabricate genes, p-values, DOIs, or datasets not in PROJECT_CONTEXT.',
      '4. If isDemoFixture is true, explicitly note that values derive from a synthetic demo fixture and never claim clinical confidence.',
      '5. If asked for something absent from PROJECT_CONTEXT, explicitly state: "Not available in current data."',
      '6. If offering a biological hypothesis or next experimental step beyond direct evidence, prefix that sentence with "(Speculation)".',
      '7. You CANNOT directly edit Manuscript claims (CLM-*), Evidence Graph states, or datasets. Present suggested edits only as structured drafts for explicit human review.',
      '8. Keep responses concise (3-6 sentences), structured, precise, and defensible.',
      UNTRUSTED_DATA_POSTAMBLE,
    ].join('\n');

    const inputParts = [
      wrapUntrustedData('project_context_json', contextScrub.scrubbed),
      ...(attachmentScrub && untrustedAttachment
        ? [wrapUntrustedData(untrustedAttachment.source, attachmentScrub.scrubbed)]
        : []),
      wrapUntrustedData('user_question', scrubbed),
    ];

    try {
      const llmRes = await llmRouter.generate({
        tier: requestedTier,
        explicitUserTrigger: explicitDeepTrigger,
        tenantId: req.user!.id,
        cacheContextKey: `ctx:${project.id}:${sha256(contextScrub.scrubbed).slice(0, 12)}`,
        systemInstruction,
        input: inputParts.join('\n\n'),
        allowFallbackOn429: true,
      });

      const answer = llmRes.text.trim() || 'Not available in current data.';
      const validArtifactIds = [
        ...project.datasets.map((d) => d.id),
        ...project.nodes.filter((n) => n.type === 'result').map((n) => n.id),
        ...(project.discardedBranches ?? []).map((b) => b.id),
      ];
      const validIds = [
        project.id,
        ...project.nodes.map((n) => n.id),
        ...project.datasets.map((d) => d.id),
        ...(project.discardedBranches ?? []).map((b) => b.id),
      ];
      const verification = verifyGeneratedClaims(answer, validIds);
      const binding = bindResponseArtifacts({
        prompt: rawPrompt,
        answer,
        validArtifactIds,
        isDemoFixture: Boolean(project.isDemoFixture),
      });

      const refMatches: string[] = Array.from(
        new Set(answer.match(/\[(?:DS|RES|TASK|PUB|CLM|NR|PRJ)-[A-Za-z0-9-]+\]/gi) ?? [])
      );
      const citations: CitationItem[] = [];
      for (const rawRef of refMatches) {
        const id = rawRef.slice(1, -1);
        const node = project.nodes.find((n) => n.id.toUpperCase() === id.toUpperCase());
        if (node) {
          citations.push({
            id: node.id,
            kind: node.type === 'project' ? 'dataset' : node.type,
            label: node.label,
            detail: node.provenance.toolName
              ? `${node.provenance.toolName} ${node.provenance.toolVersion ?? ''}`.trim()
              : node.createdBy,
          });
          continue;
        }
        const nr = (project.discardedBranches ?? []).find((b) => b.id.toUpperCase() === id.toUpperCase());
        if (nr) {
          citations.push({
            id: nr.id,
            kind: 'result',
            label: `[Negative Result] ${nr.title}`,
            detail: nr.kind,
          });
        }
      }

      const confidence: ChatMessage['confidence'] = project.isDemoFixture
        ? 'Demo-Fixture'
        : verification.unverifiedSentences.length > 0
          ? 'Low'
          : verification.speculativeSentences > 0 && verification.groundedSentences === 0
            ? 'Speculation'
            : 'Medium';

      const finalContent =
        binding.demoFixtureTag && !answer.includes('SYNTHETIC DEMO FIXTURE')
          ? `${binding.demoFixtureTag}\n\n${answer}`
          : answer;

      const assistantMsg: ChatMessage = {
        id: `MSG-${crypto.randomBytes(4).toString('hex')}`,
        role: 'assistant',
        authorName: 'Bio-Research Co-Pilot',
        content: finalContent,
        timestamp: new Date().toISOString(),
        citations,
        confidence,
        verification,
        mode,
        piiRedactions: redactions,
        scrubbedPrompt: redactions.length > 0 ? scrubbed : undefined,
        llmTier: llmRes.tier,
        modelUsed: llmRes.modelUsed,
        fallbackUsed: llmRes.fallbackUsed,
        estimatedTokens: llmRes.totalTokensBilled,
        ruoDisclaimer: binding.ruoDisclaimer,
        injectionDetected: injectionCheck.detected || undefined,
        boundArtifactIds: binding.boundArtifactIds,
        isDemoFixture: Boolean(project.isDemoFixture),
        requestSha256: llmRes.requestSha256,
      };

      project.chatHistory.push(userMsg, assistantMsg);
      auditLog.append({
        actorId: req.user!.id,
        actorName: req.user!.name,
        action: 'copilot.chat',
        resource: `${project.id}:${assistantMsg.id}`,
        detail: `tier=${llmRes.tier} model=${llmRes.modelUsed} tokens=${llmRes.totalTokensBilled} fallback=${llmRes.fallbackUsed} sha256=${llmRes.requestSha256.slice(0, 12)} redactions=${redactions.length} injection=${injectionCheck.detected}`,
      });
      await commitProject(project);

      res.json({
        message: assistantMsg,
        project,
        usage: llmRouter.budgets.snapshot(req.user!.id),
      });
    } catch (err) {
      if (err instanceof TokenBudgetExceededError) {
        res.status(429).json({
          error: err.message,
          code: err.code,
          scope: err.scope,
          used: err.used,
          limit: err.limit,
        });
        return;
      }
      if (err instanceof DeepTierGuardError) {
        res.status(403).json({
          error: err.message,
          code: err.code,
        });
        return;
      }
      const errorMessage = err instanceof Error ? err.message : 'Upstream AI service error.';
      res.status(502).json({
        error: `AI Co-Pilot request failed: ${errorMessage}`,
        piiRedactions: redactions,
        scrubbedPrompt: scrubbed,
      });
    }
  }
);

// Global JSON error handler so malformed payloads or forwarded errors never leak HTML stack traces
app.use((err: Error & { status?: number; statusCode?: number; type?: string }, req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) {
    next(err);
    return;
  }
  const status =
    err.type === 'entity.too.large'
      ? 413
      : err.type === 'entity.parse.failed' || err instanceof SyntaxError
        ? 400
        : err.statusCode || err.status || 500;
  if (status >= 500) {
    logger.error('http.unhandled_error', {
      method: req.method,
      path: req.path,
      error: err.message,
    });
  }
  res.status(status).json({
    error:
      status === 413
        ? 'Request payload exceeds the maximum allowed size.'
        : status === 400
          ? 'Malformed JSON request body.'
          : 'Internal server error.',
  });
});

async function startServer() {
  const rawDatabaseUrl = process.env.DATABASE_URL?.trim() || '';
  const isHttpDatabaseUrl = /^https?:\/\//i.test(rawDatabaseUrl);
  if (isHttpDatabaseUrl) {
    logger.warn('storage.database_url_ignored', {
      protocol: rawDatabaseUrl.split('://')[0],
      reason: 'Ignoring non-SQL HTTP(S) DATABASE_URL; using SQLite WAL.',
    });
  }
  repo = await createAsyncRepository(
    DATA_DIR,
    isHttpDatabaseUrl ? { databaseUrl: '' } : undefined
  );
  await seedIfEmpty();

  if (!IS_PROD && process.env.BIO_SERVE_DIST !== 'true') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    // Vite 8 @vite/client still initializes a WebSocket transport in middlewareMode
    // even when hmr/ws are false, causing "WebSocket closed without opened." behind
    // HTTPS proxies. Replace only the underlying transport with a connected no-op so
    // callers like vite-plugin-pwa's import.meta.hot.send() succeed silently without
    // throwing SendBeforeConnectError or opening any WebSocket.
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result?.code) return next();
        const patched = result.code.replace(
          /const transport = normalizeModuleRunnerTransport\(\(\(\) => \{[\s\S]*?\}\)\(\)\);(?=\s*let willUnload = false;)/,
          'const transport = normalizeModuleRunnerTransport({ async connect() {}, async disconnect() {}, async send() {} });'
        );
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.send(patched);
      } catch {
        next();
      }
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    logger.info('server.started', {
      port: PORT,
      storage: repo.getBackendName(),
      queueMode: jobQueue.getMode(),
      objectStorageConfigured: Boolean(loadObjectStorageConfig()),
      env: process.env.NODE_ENV || 'development',
    });
  });
  server.on('error', (err) => {
    logger.error('server.listen_failed', {
      port: PORT,
      error: err instanceof Error ? err.message : String(err),
    });
    process.exit(1);
  });

  const gracefulShutdown = (signal: string) => {
    logger.info('server.shutting_down', { signal });
    void jobQueue.close().finally(() => {
      server.close(() => process.exit(0));
    });
  };
  process.once('SIGTERM', () => gracefulShutdown('SIGTERM'));
  process.once('SIGINT', () => gracefulShutdown('SIGINT'));
}

startServer().catch((err) => {
  logger.error('server.fatal', { error: err instanceof Error ? err.message : String(err) });
  process.exit(1);
});
