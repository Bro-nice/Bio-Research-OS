import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI } from '@google/genai';
import {
  REFERENCE_TRANSCRIPTOME,
  parseCountMatrixCsv,
  parsePipelineYaml,
  runDifferentialQuantification,
  runFastqQc,
  runPseudoAlignment,
  serializePipelineYaml,
} from './src/lib/bioinformatics';
import {
  canDeleteNode,
  executeGraphQuery,
  stripPiiForExternalApi,
  verifyGeneratedClaims,
} from './src/lib/provenance';
import { executeNotebookCell } from './src/lib/notebookKernel';
import { createSeedProjects } from './src/lib/seedData';
import type {
  AuthUser,
  ChatMessage,
  CitationItem,
  DatasetFile,
  GraphEdge,
  GraphNode,
  PipelineRun,
  ResearchProject,
} from './src/lib/types';

interface StoredUser {
  id: string;
  name: string;
  email: string;
  role: 'Lead Investigator' | 'Computational Biologist' | 'Reviewer';
  passwordHash: string;
  salt: string;
  avatarUrl?: string;
}

interface PersistedStore {
  users: StoredUser[];
  projects: ResearchProject[];
}

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.resolve(process.cwd(), '.data');
const STORE_PATH = path.join(DATA_DIR, 'bio_os_store.json');
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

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
    const [header, body, sig] = parts;
    const expectedSig = crypto
      .createHmac('sha256', SESSION_SECRET)
      .update(`${header}.${body}`)
      .digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const decoded = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as AuthUser & {
      exp?: number;
    };
    if (decoded.exp && decoded.exp < Math.floor(Date.now() / 1000)) return null;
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

function loadStore(): PersistedStore {
  try {
    if (fs.existsSync(STORE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8')) as PersistedStore;
      if (Array.isArray(parsed.projects) && parsed.projects.length > 0) {
        return parsed;
      }
    }
  } catch {
    // Fall back to fresh seed store if file is unreadable
  }

  const demoSaltElena = crypto.randomBytes(16).toString('hex');
  const demoSaltMarcus = crypto.randomBytes(16).toString('hex');
  const store: PersistedStore = {
    users: [
      {
        id: 'usr-elena',
        name: 'Dr. Elena Vance',
        email: 'elena.vance@biolab.org',
        role: 'Lead Investigator',
        passwordHash: '',
        salt: demoSaltElena,
        avatarUrl: '/src/assets/images/avatar_researcher_elena_1798361624664.jpg',
      },
      {
        id: 'usr-marcus',
        name: 'Dr. Marcus Chen',
        email: 'marcus.chen@biolab.org',
        role: 'Computational Biologist',
        passwordHash: '',
        salt: demoSaltMarcus,
        avatarUrl: '/src/assets/images/avatar_researcher_marcus_1798361626508.jpg',
      },
    ],
    projects: createSeedProjects(),
  };
  saveStore(store);
  return store;
}

function saveStore(store: PersistedStore): void {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(STORE_PATH, JSON.stringify(store, null, 2), 'utf8');
  } catch (err) {
    console.error('Failed to persist store:', err);
  }
}

const store = loadStore();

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
}

function resolveUser(req: Request): AuthUser | null {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    const verified = verifyToken(token);
    if (verified) return verified;
  }
  const queryToken = typeof req.query.token === 'string' ? req.query.token : '';
  if (queryToken) {
    return verifyToken(queryToken);
  }
  return null;
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const user = resolveUser(req);
  if (!user) {
    res.status(401).json({ error: 'Authentication required. Sign in to access workspace.' });
    return;
  }
  req.user = user;
  next();
}

function sanitizeProjectForClient(project: ResearchProject): ResearchProject {
  // Keep rawContent only up to reasonable preview size if huge, though seeded files are small
  return project;
}

const app = express();
app.use(express.json({ limit: '4mb' }));

// Security headers suitable for AI Studio iframe preview
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// ---- AUTH ROUTES ----
app.post('/api/auth/demo', (req, res) => {
  const profile = req.body?.profile === 'marcus' ? 'usr-marcus' : 'usr-elena';
  const found = store.users.find((u) => u.id === profile) ?? store.users[0];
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

app.post('/api/auth/register', (req, res) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const roleInput = req.body?.role;
  const role: AuthUser['role'] =
    roleInput === 'Lead Investigator' || roleInput === 'Reviewer'
      ? roleInput
      : 'Computational Biologist';

  if (name.length < 2 || !email.includes('@') || password.length < 6) {
    res.status(400).json({
      error: 'Provide a valid name (2+ chars), email address, and password (6+ chars).',
    });
    return;
  }

  if (store.users.some((u) => u.email.toLowerCase() === email)) {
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
  store.users.push(newUser);
  saveStore(store);

  const publicUser: AuthUser = {
    id: newUser.id,
    name: newUser.name,
    email: newUser.email,
    role: newUser.role,
  };
  res.status(201).json({ token: signToken(publicUser), user: publicUser });
});

app.post('/api/auth/login', (req, res) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!email || !password) {
    res.status(400).json({ error: 'Email and password are required.' });
    return;
  }
  const found = store.users.find((u) => u.email.toLowerCase() === email);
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
  res.json({ token: signToken(publicUser), user: publicUser });
});

app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
  res.json({ user: req.user });
});

// ---- PROJECTS & REAL-TIME COLLABORATION ----
app.get('/api/projects', requireAuth, (_req, res) => {
  res.json({ projects: store.projects.map(sanitizeProjectForClient) });
});

app.get('/api/projects/:id', requireAuth, (req, res) => {
  const project = store.projects.find((p) => p.id === req.params.id);
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  res.json({ project: sanitizeProjectForClient(project) });
});

app.post('/api/projects', requireAuth, (req: AuthedRequest, res) => {
  const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
  const researchQuestion =
    typeof req.body?.researchQuestion === 'string' ? req.body.researchQuestion.trim() : '';
  const organism =
    typeof req.body?.organism === 'string' && req.body.organism.trim()
      ? req.body.organism.trim()
      : 'Homo sapiens (GRCh38)';
  const assay =
    typeof req.body?.assay === 'string' && req.body.assay.trim()
      ? req.body.assay.trim()
      : 'RNA-seq Transcriptomics';
  const tagsRaw = Array.isArray(req.body?.tags) ? req.body.tags : [];
  const tags = tagsRaw
    .filter((t: unknown): t is string => typeof t === 'string' && t.trim().length > 0)
    .map((t: string) => t.trim().toLowerCase())
    .slice(0, 8);

  if (title.length < 3 || researchQuestion.length < 10) {
    res.status(400).json({
      error: 'Provide a project title (3+ chars) and research question (10+ chars).',
    });
    return;
  }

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
        title: 'Exploratory QC Check',
        language: 'python',
        code: 'compute_gc("ATGACTGAATATAAACTTGTGGTAGTTGGAGCTGGTGGCGTAGGCAAGAG")',
        status: 'idle',
        stdout: '',
        chartKind: 'none',
      },
    ],
    degResults: [],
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

  store.projects.unshift(project);
  saveStore(store);
  res.status(201).json({ project });
});

app.post('/api/projects/:id/invite', requireAuth, (req: AuthedRequest, res) => {
  const project = store.projects.find((p) => p.id === req.params.id);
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
    project.updatedAt = now;
    saveStore(store);
    broadcastProjectUpdate(project.id, 'project_updated', project);
  }

  res.json({
    inviteToken: project.inviteToken,
    inviteUrl: `/?invite=${encodeURIComponent(project.inviteToken)}&project=${encodeURIComponent(project.id)}`,
    project,
  });
});

app.post('/api/projects/join/:token', requireAuth, (req: AuthedRequest, res) => {
  const project = store.projects.find((p) => p.inviteToken === req.params.token);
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
    project.updatedAt = now;
    saveStore(store);
    broadcastProjectUpdate(project.id, 'project_updated', project);
  }
  res.json({ project });
});

// SSE endpoint for real-time multi-user sync
app.get('/api/projects/:id/events', requireAuth, (req, res) => {
  const projectId = req.params.id;
  if (!store.projects.some((p) => p.id === projectId)) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }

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
app.post('/api/projects/:id/files', requireAuth, (req: AuthedRequest, res) => {
  const project = store.projects.find((p) => p.id === req.params.id);
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }

  const rawName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const content = typeof req.body?.content === 'string' ? req.body.content : '';
  const description =
    typeof req.body?.description === 'string' ? req.body.description.trim() : 'Uploaded genomic dataset.';

  if (!rawName || !content) {
    res.status(400).json({ error: 'File name and non-empty content are required.' });
    return;
  }

  // Sanitize filename to avoid path characters
  const safeName = path.basename(rawName).replace(/[^a-zA-Z0-9._-]/g, '_');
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

  project.activityLog.unshift({
    id: `ACT-${crypto.randomBytes(3).toString('hex')}`,
    projectId: project.id,
    timestamp: now,
    actorName: req.user!.name,
    actorType: 'user',
    action: `Uploaded dataset ${safeName} [${dsId}] (SHA-256: ${checksum.slice(0, 10)})`,
    targetNodeId: dsId,
  });
  project.updatedAt = now;
  saveStore(store);
  broadcastProjectUpdate(project.id, 'project_updated', project);

  res.status(201).json({ dataset, project });
});

// ---- PIPELINE YAML UPDATE & EXECUTION ----
app.put('/api/projects/:id/pipelines/:pipeId', requireAuth, (req: AuthedRequest, res) => {
  const project = store.projects.find((p) => p.id === req.params.id);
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

  pipe.name = parsed.name;
  pipe.steps = parsed.steps;
  pipe.yaml = serializePipelineYaml(parsed.name, parsed.steps);
  pipe.updatedAt = new Date().toISOString();
  pipe.updatedBy = req.user!.name;

  project.activityLog.unshift({
    id: `ACT-${crypto.randomBytes(3).toString('hex')}`,
    projectId: project.id,
    timestamp: pipe.updatedAt,
    actorName: req.user!.name,
    actorType: 'user',
    action: `Updated pipeline YAML "${pipe.name}" (${pipe.steps.length} steps)`,
  });
  project.updatedAt = pipe.updatedAt;
  saveStore(store);
  broadcastProjectUpdate(project.id, 'project_updated', project);
  res.json({ pipeline: pipe, project });
});

app.post('/api/projects/:id/pipelines/run', requireAuth, (req: AuthedRequest, res) => {
  const project = store.projects.find((p) => p.id === req.params.id);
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
  const csvDs = project.datasets.find((d) => d.format === 'csv');

  if (!fastqDs && !csvDs) {
    res.status(400).json({ error: 'Upload at least one FASTQ or CSV dataset before running.' });
    return;
  }

  const lfcOverride = Number(req.body?.lfcThreshold);
  const padjOverride = Number(req.body?.padjThreshold);
  const lfcThreshold = Number.isFinite(lfcOverride) && lfcOverride > 0 ? lfcOverride : Number(pipe.steps[2]?.parameters?.lfc_threshold ?? 1.0);
  const padjThreshold = Number.isFinite(padjOverride) && padjOverride > 0 ? padjOverride : Number(pipe.steps[2]?.parameters?.padj_threshold ?? 0.05);
  const kmerSize = Math.max(7, Math.min(15, Number(pipe.steps[1]?.parameters?.kmer_size ?? 11)));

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
      name: pipe.steps[1]?.name ?? 'K-mer Transcript Alignment',
      tool: pipe.steps[1]?.tool ?? 'Salmon-KmerAlign',
      version: pipe.steps[1]?.version ?? '1.10.3',
      status: 'completed',
      startedAt,
      completedAt,
      durationMs: 690,
      outputNodeId: resAlnId,
      metricsSummary: {
        kmerSize,
        mappingRate: `${alignMetrics.mappingRatePercent}%`,
        uniqueReads: alignMetrics.uniquelyMappedReads,
      },
      logs: [
        `[Salmon-KmerAlign] Built k=${kmerSize} index over ${REFERENCE_TRANSCRIPTOME.length} transcripts`,
        `[Salmon-KmerAlign] Mapped ${alignMetrics.mappedReads}/${alignMetrics.totalReads} reads (${alignMetrics.mappingRatePercent}%)`,
        `[Salmon-KmerAlign] Unique=${alignMetrics.uniquelyMappedReads}, Multi=${alignMetrics.multiMappedReads}, Unmapped=${alignMetrics.unmappedReads}`,
        `[Provenance] Logged immutable result ${resAlnId}`,
      ],
    });
    project.nodes.push(
      {
        id: taskAlnId,
        projectId: project.id,
        type: 'task',
        label: `Salmon Alignment ${seqTag}`,
        description: `K-mer (k=${kmerSize}) pseudo-alignment on ${fastqDs.name}.`,
        createdAt: startedAt,
        createdBy: req.user!.name,
        tags: ['pipeline', runId, 'alignment'],
        provenance: {
          sourceFile: fastqDs.name,
          toolName: 'Salmon-KmerAlign',
          toolVersion: pipe.steps[1]?.version ?? '1.10.3',
          dockerImage: pipe.steps[1]?.dockerImage ?? 'combinelab/salmon:1.10.3',
          parameters: { kmer_size: kmerSize, min_hits: 2 },
          codeSnippet: `salmon quant -k ${kmerSize} -i grch38_panel -r ${fastqDs.name}`,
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
        label: `Alignment ${seqTag}: ${alignMetrics.mappingRatePercent}%`,
        description: `${alignMetrics.uniquelyMappedReads} uniquely mapped reads using k=${kmerSize}.`,
        createdAt: completedAt,
        createdBy: 'Bio-Research Engine',
        tags: ['alignment', runId, 'immutable'],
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
    stepRuns.push({
      stepId: 'step_quant',
      name: pipe.steps[2]?.name ?? 'Differential Expression Quantification',
      tool: pipe.steps[2]?.tool ?? 'DESeq2-WelchBH',
      version: pipe.steps[2]?.version ?? '1.42.0',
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
        `[DESeq2-WelchBH] Loaded ${degRows.length} genes from ${csvDs.name}`,
        `[DESeq2-WelchBH] Cutoffs: |log2FC| >= ${lfcThreshold}, padj <= ${padjThreshold}`,
        `[DESeq2-WelchBH] Identified ${up} Up, ${down} Down significant DEGs`,
        `[Provenance] Logged immutable result ${resQuantId}`,
      ],
    });
    project.nodes.push(
      {
        id: taskQuantId,
        projectId: project.id,
        type: 'task',
        label: `DESeq2-WelchBH ${seqTag}`,
        description: `Differential expression quantification with |log2FC| >= ${lfcThreshold}, padj <= ${padjThreshold}.`,
        createdAt: startedAt,
        createdBy: req.user!.name,
        tags: ['pipeline', runId, 'quantification'],
        provenance: {
          sourceFile: csvDs.name,
          toolName: 'DESeq2-WelchBH',
          toolVersion: pipe.steps[2]?.version ?? '1.42.0',
          dockerImage: pipe.steps[2]?.dockerImage ?? 'bioconductor/deseq2:1.42.0',
          parameters: { lfcThreshold, padjThreshold, normMethod: 'CPM' },
          codeSnippet: `Rscript run_deg.R --counts ${csvDs.name} --fdr ${padjThreshold} --lfc ${lfcThreshold}`,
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
        description: `Differential expression results from ${csvDs.name}. Top hit: ${degRows[0].gene} (log2FC=${degRows[0].log2FoldChange}).`,
        createdAt: completedAt,
        createdBy: 'Bio-Research Engine',
        tags: ['deg-table', runId, 'immutable'],
        metrics: { genesTested: degRows.length, upRegulated: up, downRegulated: down },
        provenance: {
          sourceFile: csvDs.name,
          parameters: { lfcThreshold, padjThreshold },
          toolName: 'DESeq2-WelchBH',
          toolVersion: pipe.steps[2]?.version ?? '1.42.0',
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
    steps: stepRuns,
    qcMetrics,
    alignmentMetrics: alignMetrics,
    degRows,
    generatedNodeIds,
  };

  project.pipelineRuns.unshift(runRecord);
  project.activityLog.unshift({
    id: `ACT-${crypto.randomBytes(3).toString('hex')}`,
    projectId: project.id,
    timestamp: completedAt,
    actorName: req.user!.name,
    actorType: 'pipeline-runner',
    action: `Executed ${stepRuns.length}-step pipeline run ${runId} (generated ${generatedNodeIds.join(', ')})`,
    targetNodeId: generatedNodeIds[generatedNodeIds.length - 1],
  });
  project.updatedAt = completedAt;
  saveStore(store);
  broadcastProjectUpdate(project.id, 'project_updated', project);

  res.status(201).json({ run: runRecord, project });
});

// ---- NOTEBOOK EXECUTION ----
app.post('/api/projects/:id/notebook/execute', requireAuth, (req: AuthedRequest, res) => {
  const project = store.projects.find((p) => p.id === req.params.id);
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }

  const cellId = typeof req.body?.cellId === 'string' ? req.body.cellId : '';
  const code = typeof req.body?.code === 'string' ? req.body.code : '';
  const title = typeof req.body?.title === 'string' ? req.body.title.trim() : 'Analysis Cell';

  const outcome = executeNotebookCell(project, code, title, req.user!.name);
  const now = new Date().toISOString();

  let cell = project.notebookCells.find((c) => c.id === cellId);
  if (!cell) {
    cell = {
      id: `CELL-${String(project.notebookCells.length + 1).padStart(3, '0')}`,
      title: title || 'New Analysis Cell',
      language: 'python',
      code,
      status: outcome.status,
      stdout: outcome.stdout,
      table: outcome.table,
      chartKind: outcome.chartKind,
      lastRunAt: now,
      lastRunBy: req.user!.name,
      generatedNodeId: outcome.newNode?.id,
    };
    project.notebookCells.push(cell);
  } else {
    cell.title = title || cell.title;
    cell.code = code;
    cell.status = outcome.status;
    cell.stdout = outcome.stdout;
    cell.table = outcome.table;
    cell.chartKind = outcome.chartKind;
    cell.lastRunAt = now;
    cell.lastRunBy = req.user!.name;
    cell.generatedNodeId = outcome.newNode?.id;
  }

  if (outcome.newNode) {
    project.nodes.push(outcome.newNode);
  }
  if (outcome.newEdges && outcome.newEdges.length > 0) {
    for (const edge of outcome.newEdges) {
      // Ensure referenced source node exists for standalone notebook tasks
      if (edge.relation === 'GENERATED' && !project.nodes.some((n) => n.id === edge.sourceId)) {
        project.nodes.push({
          id: edge.sourceId,
          projectId: project.id,
          type: 'task',
          label: `Notebook Task: ${cell.title}`,
          description: 'Interactive Python-compatible cell execution recorded in provenance graph.',
          createdAt: now,
          createdBy: req.user!.name,
          tags: ['notebook', 'task'],
          provenance: {
            toolName: 'Bio-Research Notebook',
            toolVersion: 'Python-compat 3.11',
            codeSnippet: code,
            checksumSha256: sha256(code),
            actor: 'user',
            actorName: req.user!.name,
            recordedAt: now,
            immutable: true,
          },
        });
      }
      project.edges.push(edge);
    }
  }

  project.activityLog.unshift({
    id: `ACT-${crypto.randomBytes(3).toString('hex')}`,
    projectId: project.id,
    timestamp: now,
    actorName: req.user!.name,
    actorType: 'user',
    action: outcome.newNode
      ? `Executed notebook cell "${cell.title}" → logged [${outcome.newNode.id}]`
      : `Attempted notebook cell "${cell.title}" (${outcome.status})`,
    targetNodeId: outcome.newNode?.id,
  });
  project.updatedAt = now;
  saveStore(store);
  broadcastProjectUpdate(project.id, 'project_updated', project);

  res.json({ cell, outcome, project });
});

// ---- KNOWLEDGE GRAPH CRUD & QUERIES ----
app.post('/api/projects/:id/graph/query', requireAuth, (req, res) => {
  const project = store.projects.find((p) => p.id === req.params.id);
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

app.post('/api/projects/:id/graph/nodes', requireAuth, (req: AuthedRequest, res) => {
  const project = store.projects.find((p) => p.id === req.params.id);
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

  if (label.length < 3 || description.length < 6) {
    res.status(400).json({ error: 'Provide a concise title and supporting description.' });
    return;
  }

  const prefix = type === 'publication' ? 'PUB' : 'CLM';
  const count = project.nodes.filter((n) => n.type === type).length + 1;
  const id = `${prefix}-${String(count).padStart(3, '0')}`;
  const now = new Date().toISOString();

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
    tags: type === 'publication' ? ['literature'] : ['claim'],
    doi,
    pmid,
    provenance: {
      sourceFile: evidenceId || doi || pmid || project.id,
      toolName: 'Graph Entry',
      toolVersion: '1.0',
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
    action: `Added ${type} node [${id}] "${label.slice(0, 48)}"`,
    targetNodeId: id,
  });
  project.updatedAt = now;
  saveStore(store);
  broadcastProjectUpdate(project.id, 'project_updated', project);

  res.status(201).json({ node, project });
});

// Explicitly enforce immutable provenance (no deletion of results or tasks)
app.delete('/api/projects/:id/graph/nodes/:nodeId', requireAuth, (req: AuthedRequest, res) => {
  const project = store.projects.find((p) => p.id === req.params.id);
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
  saveStore(store);
  broadcastProjectUpdate(project.id, 'project_updated', project);
  res.json({ deleted: node.id, project });
});

// ---- GROUNDED AI CO-PILOT (SERVER-SIDE GEMINI + PII STRIPPING + CLAIM CHECK) ----
function buildProjectContextDigest(project: ResearchProject): string {
  const latestRun = project.pipelineRuns[0];
  const topDeg = project.degResults.slice(0, 10).map((r) => ({
    gene: r.gene,
    pathway: r.pathway,
    log2FC: r.log2FoldChange,
    padj: r.padj,
    direction: r.regulation,
    source: r.sourceDatasetId,
    result: r.resultNodeId,
  }));
  const datasets = project.datasets.map((d) => ({ id: d.id, name: d.name, format: d.format, bytes: d.sizeBytes }));
  const pubs = project.nodes
    .filter((n) => n.type === 'publication')
    .map((n) => ({ id: n.id, title: n.label, doi: n.doi, pmid: n.pmid }));
  const claims = project.nodes
    .filter((n) => n.type === 'claim')
    .map((n) => ({ id: n.id, text: n.description }));
  const results = project.nodes
    .filter((n) => n.type === 'result')
    .map((n) => ({ id: n.id, label: n.label, tool: n.provenance.toolName, version: n.provenance.toolVersion }));

  return JSON.stringify({
    projectId: project.id,
    title: project.title,
    researchQuestion: project.researchQuestion,
    organism: project.organism,
    assay: project.assay,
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
          mappingRatePercent: latestRun.alignmentMetrics.mappingRatePercent,
          uniqueReads: latestRun.alignmentMetrics.uniquelyMappedReads,
          multiMappedReads: latestRun.alignmentMetrics.multiMappedReads,
        }
      : null,
    topDifferentialExpression: topDeg,
    results,
    publications: pubs,
    claims,
  });
}

app.post('/api/copilot/chat', requireAuth, async (req: AuthedRequest, res) => {
  const projectId = typeof req.body?.projectId === 'string' ? req.body.projectId : '';
  const rawPrompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';

  const project = store.projects.find((p) => p.id === projectId);
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  if (!rawPrompt) {
    res.status(400).json({ error: 'Enter a question for the Bio-Research Co-Pilot.' });
    return;
  }

  // Strip any PII/PHI before leaving the local server boundary
  const { scrubbed, redactions } = stripPiiForExternalApi(rawPrompt);
  const contextDigest = buildProjectContextDigest(project);
  const { scrubbed: scrubbedContext } = stripPiiForExternalApi(contextDigest);

  const userMsg: ChatMessage = {
    id: `MSG-${crypto.randomBytes(4).toString('hex')}`,
    role: 'user',
    authorName: req.user!.name,
    content: rawPrompt,
    scrubbedPrompt: scrubbed,
    piiRedactions: redactions,
    timestamp: new Date().toISOString(),
  };

  if (!process.env.GEMINI_API_KEY) {
    res.status(503).json({
      error:
        'GEMINI_API_KEY is not configured in server secrets. Configure it in Settings > Secrets to enable the AI Co-Pilot.',
    });
    return;
  }

  const systemInstruction = [
    'You are Bio-Research Co-Pilot, a rigorous computational biology assistant embedded in Bio-Research OS.',
    'STRICT GROUNDING RULES:',
    '1. Answer ONLY using facts explicitly present in the provided PROJECT_CONTEXT JSON.',
    '2. Cite exact bracketed IDs for every scientific fact, number, gene, or metric (e.g., [RES-003], [DS-002], [PUB-001], [DS-001], [PRJ-KRAS-01]).',
    '3. Never fabricate genes, p-values, DOIs, or datasets not in PROJECT_CONTEXT.',
    '4. If asked for something absent from PROJECT_CONTEXT, explicitly state: "Not available in current data."',
    '5. If offering a biological hypothesis or next experimental step beyond direct evidence, prefix that sentence with "(Speculation)".',
    '6. Keep responses concise (3-6 sentences), structured, precise, and defensible.',
  ].join('\n');

  try {
    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction: systemInstruction,
      input: `PROJECT_CONTEXT:\n${scrubbedContext}\n\nUSER_QUESTION:\n${scrubbed}`,
      store: false,
    });

    const answer = interaction.output_text?.trim() || 'Not available in current data.';
    const validIds = [
      project.id,
      ...project.nodes.map((n) => n.id),
      ...project.datasets.map((d) => d.id),
    ];
    const verification = verifyGeneratedClaims(answer, validIds);

    // Extract referenced citation objects
    const refMatches = Array.from(new Set(answer.match(/\[(?:DS|RES|TASK|PUB|CLM|PRJ)-[A-Za-z0-9-]+\]/gi) ?? []));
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
      }
    }

    const confidence: ChatMessage['confidence'] =
      verification.unverifiedSentences.length > 0
        ? 'Low'
        : verification.speculativeSentences > 0 && verification.groundedSentences === 0
          ? 'Speculation'
          : verification.coveragePercent >= 90
            ? 'High'
            : 'Medium';

    const assistantMsg: ChatMessage = {
      id: `MSG-${crypto.randomBytes(4).toString('hex')}`,
      role: 'assistant',
      authorName: 'Bio-Research Co-Pilot',
      content: answer,
      timestamp: new Date().toISOString(),
      citations,
      confidence,
      verification,
      piiRedactions: redactions,
      scrubbedPrompt: redactions.length > 0 ? scrubbed : undefined,
    };

    project.chatHistory.push(userMsg, assistantMsg);
    project.updatedAt = assistantMsg.timestamp;
    saveStore(store);
    broadcastProjectUpdate(project.id, 'project_updated', project);

    res.json({ message: assistantMsg, project });
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : 'Upstream AI service error.';
    res.status(502).json({
      error: `AI Co-Pilot request failed: ${errorMessage}`,
      piiRedactions: redactions,
      scrubbedPrompt: scrubbed,
    });
  }
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Bio-Research OS server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Bio-Research OS server:', err);
  process.exit(1);
});
