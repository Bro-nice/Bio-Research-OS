import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Pool, PoolClient, PoolConfig, QueryResult, QueryResultRow } from 'pg';
import type { ResearchProject } from '../lib/types';
import { metrics } from './metrics';
import { assertSqliteWalVersion } from './sqliteSafety';

export interface StoredUser {
  id: string;
  name: string;
  email: string;
  role: 'Lead Investigator' | 'Computational Biologist' | 'Reviewer';
  passwordHash: string;
  salt: string;
  avatarUrl?: string;
}

export interface ProjectRepository {
  listUsers(): StoredUser[];
  findUserByEmail(email: string): StoredUser | undefined;
  findUserById(id: string): StoredUser | undefined;
  saveUser(user: StoredUser): void;
  listProjects(): ResearchProject[];
  findProjectById(id: string): ResearchProject | undefined;
  findProjectByInviteToken(token: string): ResearchProject | undefined;
  saveProject(project: ResearchProject): void;
  replaceAll(users: StoredUser[], projects: ResearchProject[]): void;
  getBackendName(): string;
  close(): void;
}

/**
 * Zero-infrastructure ACID repository backed by Node 22 built-in SQLite in WAL mode.
 * Every statement is strictly parameterized and writes run atomically.
 * Intended strictly for local single-node development and automated tests.
 */
export class SqliteWalRepository implements ProjectRepository {
  private db: DatabaseSync;
  private dbPath: string;

  constructor(dbPath: string) {
    this.dbPath = dbPath;
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    assertSqliteWalVersion(this.db);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        payload TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        invite_token TEXT NOT NULL UNIQUE,
        payload TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
  }

  getBackendName(): string {
    return `sqlite-wal (${path.basename(this.dbPath)})`;
  }

  listUsers(): StoredUser[] {
    const stmt = this.db.prepare('SELECT payload FROM users ORDER BY rowid ASC');
    const rows = stmt.all() as Array<{ payload: string }>;
    return rows.map((r) => JSON.parse(r.payload) as StoredUser);
  }

  findUserByEmail(email: string): StoredUser | undefined {
    const stmt = this.db.prepare('SELECT payload FROM users WHERE lower(email) = lower(?) LIMIT 1');
    const row = stmt.get(email) as { payload: string } | undefined;
    return row ? (JSON.parse(row.payload) as StoredUser) : undefined;
  }

  findUserById(id: string): StoredUser | undefined {
    const stmt = this.db.prepare('SELECT payload FROM users WHERE id = ? LIMIT 1');
    const row = stmt.get(id) as { payload: string } | undefined;
    return row ? (JSON.parse(row.payload) as StoredUser) : undefined;
  }

  saveUser(user: StoredUser): void {
    const stmt = this.db.prepare(`
      INSERT INTO users (id, email, payload, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        email = excluded.email,
        payload = excluded.payload,
        updated_at = excluded.updated_at
    `);
    stmt.run(user.id, user.email.toLowerCase(), JSON.stringify(user), new Date().toISOString());
  }

  listProjects(): ResearchProject[] {
    const stmt = this.db.prepare('SELECT payload FROM projects ORDER BY updated_at DESC');
    const rows = stmt.all() as Array<{ payload: string }>;
    return rows.map((r) => JSON.parse(r.payload) as ResearchProject);
  }

  findProjectById(id: string): ResearchProject | undefined {
    const stmt = this.db.prepare('SELECT payload FROM projects WHERE id = ? LIMIT 1');
    const row = stmt.get(id) as { payload: string } | undefined;
    return row ? (JSON.parse(row.payload) as ResearchProject) : undefined;
  }

  findProjectByInviteToken(token: string): ResearchProject | undefined {
    const stmt = this.db.prepare('SELECT payload FROM projects WHERE invite_token = ? LIMIT 1');
    const row = stmt.get(token) as { payload: string } | undefined;
    return row ? (JSON.parse(row.payload) as ResearchProject) : undefined;
  }

  saveProject(project: ResearchProject): void {
    const stmt = this.db.prepare(`
      INSERT INTO projects (id, invite_token, payload, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        invite_token = excluded.invite_token,
        payload = excluded.payload,
        updated_at = excluded.updated_at
    `);
    stmt.run(project.id, project.inviteToken, JSON.stringify(project), project.updatedAt);
  }

  replaceAll(users: StoredUser[], projects: ResearchProject[]): void {
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      this.db.exec('DELETE FROM users; DELETE FROM projects;');
      const insertUser = this.db.prepare(
        'INSERT INTO users (id, email, payload, updated_at) VALUES (?, ?, ?, ?)'
      );
      const now = new Date().toISOString();
      for (const u of users) {
        insertUser.run(u.id, u.email.toLowerCase(), JSON.stringify(u), now);
      }
      const insertProj = this.db.prepare(
        'INSERT INTO projects (id, invite_token, payload, updated_at) VALUES (?, ?, ?, ?)'
      );
      for (const p of projects) {
        insertProj.run(p.id, p.inviteToken, JSON.stringify(p), p.updatedAt);
      }
      this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }
  }

  close(): void {
    this.db.close();
  }
}

export interface AsyncProjectRepository {
  init(): Promise<void>;
  healthCheck(): Promise<{ ok: boolean; latencyMs: number; error?: string }>;
  listUsers(): Promise<StoredUser[]>;
  findUserByEmail(email: string): Promise<StoredUser | undefined>;
  findUserById(id: string): Promise<StoredUser | undefined>;
  saveUser(user: StoredUser): Promise<void>;
  listProjects(): Promise<ResearchProject[]>;
  findProjectById(id: string): Promise<ResearchProject | undefined>;
  findProjectByInviteToken(token: string): Promise<ResearchProject | undefined>;
  saveProject(project: ResearchProject): Promise<void>;
  replaceAll(users: StoredUser[], projects: ResearchProject[]): Promise<void>;
  getBackendName(): string;
  getPoolStats?(): { total: number; idle: number; waiting: number };
  close(): Promise<void>;
}

export type PgPoolerMode = 'transaction' | 'session' | 'direct';

export interface PgClientLike {
  query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: unknown[]
  ): Promise<Pick<QueryResult<R>, 'rows' | 'rowCount'>>;
  release(err?: Error | boolean): void;
}

export interface PgPoolLike {
  query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: unknown[]
  ): Promise<Pick<QueryResult<R>, 'rows' | 'rowCount'>>;
  connect(): Promise<PgClientLike>;
  end(): Promise<void>;
  totalCount?: number;
  idleCount?: number;
  waitingCount?: number;
  on?(event: 'error', listener: (err: Error) => void): unknown;
}

export interface PostgresRepositoryOptions {
  migrationsDir?: string;
  poolerMode?: PgPoolerMode;
  maxConnections?: number;
  idleTimeoutMillis?: number;
  connectionTimeoutMillis?: number;
  statementTimeoutMillis?: number;
  ssl?: boolean;
  poolFactory?: (config: PoolConfig) => PgPoolLike;
}

function parsePositiveInt(raw: string | undefined, fallback: number, min = 1, max = 300_000): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

export function validatePostgresUrl(connectionString: string): URL {
  const trimmed = connectionString.trim();
  if (!trimmed) {
    throw new Error('[STORAGE] DATABASE_URL is empty. Provide a valid postgres:// or postgresql:// URL.');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(
      '[STORAGE] Invalid DATABASE_URL format. Expected postgresql://<user>:<password>@<host>:<port>/<db>.'
    );
  }
  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    throw new Error(
      `[STORAGE] Unsupported DATABASE_URL protocol "${parsed.protocol}". Expected postgres:// or postgresql://.`
    );
  }
  if (!parsed.hostname) {
    throw new Error(
      '[STORAGE] Invalid DATABASE_URL: missing hostname. Expected postgresql://<user>:<password>@<host>:<port>/<db>.'
    );
  }
  return parsed;
}

export function buildPgPoolConfig(
  connectionString: string,
  options?: PostgresRepositoryOptions,
  env: NodeJS.ProcessEnv = process.env
): PoolConfig & { poolerMode: PgPoolerMode; statementTimeoutMillis: number } {
  validatePostgresUrl(connectionString);

  const rawMode = (options?.poolerMode ?? env.PG_POOLER_MODE ?? 'transaction').toLowerCase();
  const poolerMode: PgPoolerMode =
    rawMode === 'session' || rawMode === 'direct' ? rawMode : 'transaction';

  const max = options?.maxConnections ?? parsePositiveInt(env.PG_POOL_MAX, 10, 1, 100);
  const idleTimeoutMillis =
    options?.idleTimeoutMillis ?? parsePositiveInt(env.PG_IDLE_TIMEOUT_MS, 30_000, 1_000, 300_000);
  const connectionTimeoutMillis =
    options?.connectionTimeoutMillis ??
    parsePositiveInt(env.PG_CONNECTION_TIMEOUT_MS, 5_000, 500, 60_000);
  const statementTimeoutMillis =
    options?.statementTimeoutMillis ??
    parsePositiveInt(env.PG_STATEMENT_TIMEOUT_MS, 15_000, 500, 300_000);
  const useSsl = options?.ssl ?? env.PG_SSL === 'true';

  const config: PoolConfig & { poolerMode: PgPoolerMode; statementTimeoutMillis: number } = {
    connectionString,
    max,
    idleTimeoutMillis,
    connectionTimeoutMillis,
    query_timeout: statementTimeoutMillis,
    allowExitOnIdle: true,
    ssl: useSsl ? { rejectUnauthorized: true } : undefined,
    poolerMode,
    statementTimeoutMillis,
  };

  // PgBouncer transaction pooling rejects startup-time GUCs like `options=-c statement_timeout=...`.
  // Only attach server-side statement_timeout when connecting directly or in session mode.
  if (poolerMode !== 'transaction') {
    config.statement_timeout = statementTimeoutMillis;
  }

  return config;
}

function migrationChecksum(sql: string): string {
  return crypto.createHash('sha256').update(sql, 'utf8').digest('hex');
}

/**
 * Production PostgreSQL 16 repository backed by node-postgres (pg.Pool).
 * - Safe for PgBouncer `transaction` pooling (zero session-scoped advisory locks, zero LISTEN/NOTIFY).
 * - Strictly parameterized ($1..$n) queries everywhere.
 * - Idempotent transactional startup migration runner with schema_migrations tracking.
 */
export class PostgresRepository implements AsyncProjectRepository {
  private pool: PgPoolLike | null = null;
  private readonly connectionString: string;
  private readonly options: PostgresRepositoryOptions;
  private readonly migrationsDir: string;
  private readonly poolerMode: PgPoolerMode;
  private readonly statementTimeoutMillis: number;
  private appliedMigrations: string[] = [];

  constructor(connectionString: string, options: PostgresRepositoryOptions = {}) {
    validatePostgresUrl(connectionString);
    this.connectionString = connectionString.trim();
    this.options = options;
    this.migrationsDir =
      options.migrationsDir ?? path.resolve(process.cwd(), 'src/server/migrations');
    const resolved = buildPgPoolConfig(this.connectionString, options);
    this.poolerMode = resolved.poolerMode;
    this.statementTimeoutMillis = resolved.statementTimeoutMillis;
  }

  private async getPool(): Promise<PgPoolLike> {
    if (this.pool) return this.pool;
    const config = buildPgPoolConfig(this.connectionString, this.options);
    const { poolerMode: _m, statementTimeoutMillis: _s, ...pgConfig } = config;
    let pool: PgPoolLike;
    if (this.options.poolFactory) {
      pool = this.options.poolFactory(pgConfig);
    } else {
      const { Pool: PgPool } = await import('pg');
      pool = new PgPool(pgConfig) as Pool;
    }
    pool.on?.('error', (err) => {
      console.error('[STORAGE][PG_POOL_ERROR]', err.message);
    });
    this.pool = pool;
    return this.pool;
  }

  getAppliedMigrations(): string[] {
    return [...this.appliedMigrations];
  }

  getPoolerMode(): PgPoolerMode {
    return this.poolerMode;
  }

  private async runMigrations(pool: PgPoolLike): Promise<void> {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename TEXT PRIMARY KEY,
        checksum_sha256 TEXT NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    if (!fs.existsSync(this.migrationsDir)) {
      return;
    }

    const files = fs
      .readdirSync(this.migrationsDir)
      .filter((name) => name.endsWith('.sql'))
      .sort((a, b) => a.localeCompare(b));

    const existingRes = await pool.query<{ filename: string; checksum_sha256: string }>(
      'SELECT filename, checksum_sha256 FROM schema_migrations ORDER BY filename ASC'
    );
    const applied = new Map<string, string>();
    for (const row of existingRes.rows) {
      applied.set(row.filename, row.checksum_sha256);
    }

    for (const filename of files) {
      const fullPath = path.join(this.migrationsDir, filename);
      const sql = fs.readFileSync(fullPath, 'utf8');
      const checksum = migrationChecksum(sql);

      if (applied.has(filename)) {
        this.appliedMigrations.push(filename);
        continue;
      }

      // Transaction-scoped migration execution (no session-scoped advisory locks — PgBouncer transaction safe).
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(`SET LOCAL statement_timeout = ${Math.floor(this.statementTimeoutMillis)}`);
        await client.query(sql);
        await client.query(
          `INSERT INTO schema_migrations (filename, checksum_sha256, applied_at)
           VALUES ($1, $2, NOW())
           ON CONFLICT (filename) DO NOTHING`,
          [filename, checksum]
        );
        await client.query('COMMIT');
        this.appliedMigrations.push(filename);
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    }
  }

  async init(): Promise<void> {
    const pool = await this.getPool();
    this.appliedMigrations = [];
    await this.runMigrations(pool);
  }

  async healthCheck(): Promise<{ ok: boolean; latencyMs: number; error?: string }> {
    const start = performance.now();
    try {
      const pool = await this.getPool();
      await pool.query('SELECT 1');
      const latencyMs = Number((performance.now() - start).toFixed(2));
      metrics.pgPoolWaitSeconds.observe({ operation: 'health_check' }, latencyMs / 1000);
      return { ok: true, latencyMs };
    } catch (err) {
      const latencyMs = Number((performance.now() - start).toFixed(2));
      metrics.pgPoolWaitSeconds.observe({ operation: 'health_check_error' }, latencyMs / 1000);
      return {
        ok: false,
        latencyMs,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  getPoolStats(): { total: number; idle: number; waiting: number } {
    return {
      total: this.pool?.totalCount ?? 0,
      idle: this.pool?.idleCount ?? 0,
      waiting: this.pool?.waitingCount ?? 0,
    };
  }

  getBackendName(): string {
    return `postgresql-16 (${this.poolerMode})`;
  }

  async listUsers(): Promise<StoredUser[]> {
    const pool = await this.getPool();
    const res = await pool.query<{ payload: StoredUser }>(
      'SELECT payload FROM users ORDER BY updated_at ASC'
    );
    return res.rows.map((r) => r.payload);
  }

  async findUserByEmail(email: string): Promise<StoredUser | undefined> {
    const pool = await this.getPool();
    const res = await pool.query<{ payload: StoredUser }>(
      'SELECT payload FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1',
      [email]
    );
    return res.rows[0]?.payload;
  }

  async findUserById(id: string): Promise<StoredUser | undefined> {
    const pool = await this.getPool();
    const res = await pool.query<{ payload: StoredUser }>(
      'SELECT payload FROM users WHERE id = $1 LIMIT 1',
      [id]
    );
    return res.rows[0]?.payload;
  }

  async saveUser(user: StoredUser): Promise<void> {
    const pool = await this.getPool();
    await pool.query(
      `INSERT INTO users (id, email, role, payload, updated_at)
       VALUES ($1, $2, $3, $4::jsonb, NOW())
       ON CONFLICT (id) DO UPDATE SET
         email = EXCLUDED.email,
         role = EXCLUDED.role,
         payload = EXCLUDED.payload,
         updated_at = NOW()`,
      [user.id, user.email.toLowerCase(), user.role, JSON.stringify(user)]
    );
  }

  async listProjects(): Promise<ResearchProject[]> {
    const pool = await this.getPool();
    const res = await pool.query<{ payload: ResearchProject }>(
      'SELECT payload FROM projects ORDER BY updated_at DESC'
    );
    return res.rows.map((r) => r.payload);
  }

  async findProjectById(id: string): Promise<ResearchProject | undefined> {
    const pool = await this.getPool();
    const res = await pool.query<{ payload: ResearchProject }>(
      'SELECT payload FROM projects WHERE id = $1 LIMIT 1',
      [id]
    );
    return res.rows[0]?.payload;
  }

  async findProjectByInviteToken(token: string): Promise<ResearchProject | undefined> {
    const pool = await this.getPool();
    const res = await pool.query<{ payload: ResearchProject }>(
      'SELECT payload FROM projects WHERE invite_token = $1 LIMIT 1',
      [token]
    );
    return res.rows[0]?.payload;
  }

  async saveProject(project: ResearchProject): Promise<void> {
    const pool = await this.getPool();
    await pool.query(
      `INSERT INTO projects (id, owner_id, invite_token, is_demo_fixture, payload, updated_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6)
       ON CONFLICT (id) DO UPDATE SET
         owner_id = EXCLUDED.owner_id,
         invite_token = EXCLUDED.invite_token,
         is_demo_fixture = EXCLUDED.is_demo_fixture,
         payload = EXCLUDED.payload,
         updated_at = EXCLUDED.updated_at`,
      [
        project.id,
        project.ownerId,
        project.inviteToken,
        Boolean(project.isDemoFixture),
        JSON.stringify(project),
        project.updatedAt,
      ]
    );
  }

  async replaceAll(users: StoredUser[], projects: ResearchProject[]): Promise<void> {
    const pool = await this.getPool();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SET LOCAL statement_timeout = ${Math.floor(this.statementTimeoutMillis)}`);
      await client.query('DELETE FROM projects');
      await client.query('DELETE FROM users');
      for (const u of users) {
        await client.query(
          'INSERT INTO users (id, email, role, payload, updated_at) VALUES ($1, $2, $3, $4::jsonb, NOW())',
          [u.id, u.email.toLowerCase(), u.role, JSON.stringify(u)]
        );
      }
      for (const p of projects) {
        await client.query(
          `INSERT INTO projects (id, owner_id, invite_token, is_demo_fixture, payload, updated_at)
           VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
          [p.id, p.ownerId, p.inviteToken, Boolean(p.isDemoFixture), JSON.stringify(p), p.updatedAt]
        );
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async close(): Promise<void> {
    if (this.pool) {
      await this.pool.end();
      this.pool = null;
    }
  }
}

export function wrapSyncRepository(syncRepo: ProjectRepository): AsyncProjectRepository {
  return {
    async init() {},
    async healthCheck() {
      const start = performance.now();
      try {
        syncRepo.listUsers();
        return { ok: true, latencyMs: Number((performance.now() - start).toFixed(2)) };
      } catch (err) {
        return {
          ok: false,
          latencyMs: Number((performance.now() - start).toFixed(2)),
          error: err instanceof Error ? err.message : String(err),
        };
      }
    },
    async listUsers() {
      return syncRepo.listUsers();
    },
    async findUserByEmail(email) {
      return syncRepo.findUserByEmail(email);
    },
    async findUserById(id) {
      return syncRepo.findUserById(id);
    },
    async saveUser(user) {
      syncRepo.saveUser(user);
    },
    async listProjects() {
      return syncRepo.listProjects();
    },
    async findProjectById(id) {
      return syncRepo.findProjectById(id);
    },
    async findProjectByInviteToken(token) {
      return syncRepo.findProjectByInviteToken(token);
    },
    async saveProject(project) {
      syncRepo.saveProject(project);
    },
    async replaceAll(users, projects) {
      syncRepo.replaceAll(users, projects);
    },
    getBackendName() {
      return syncRepo.getBackendName();
    },
    async close() {
      syncRepo.close();
    },
  };
}

export function createRepository(dataDir: string, databaseUrlOverride?: string): ProjectRepository {
  const databaseUrl = (databaseUrlOverride ?? process.env.DATABASE_URL)?.trim();
  const dbPath =
    databaseUrl && databaseUrl.startsWith('file:')
      ? path.resolve(databaseUrl.slice(5))
      : path.join(dataDir, 'bio_research_os.sqlite');
  try {
    return new SqliteWalRepository(dbPath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'EROFS' || code === 'EACCES' || code === 'EPERM') {
      const fallbackPath = path.join(os.tmpdir(), 'bio-research-os', 'bio_research_os.sqlite');
      console.warn(
        `[STORAGE] Cannot write SQLite DB at ${dbPath} (${code}); falling back to ${fallbackPath}.`
      );
      return new SqliteWalRepository(fallbackPath);
    }
    throw err;
  }
}

export async function createAsyncRepository(
  dataDir: string,
  options?: { databaseUrl?: string; pgOptions?: PostgresRepositoryOptions }
): Promise<AsyncProjectRepository> {
  const databaseUrl = (options?.databaseUrl ?? process.env.DATABASE_URL)?.trim() ?? '';
  if (databaseUrl) {
    if (/^postgres(ql)?:\/\//i.test(databaseUrl)) {
      const pgRepo = new PostgresRepository(databaseUrl, options?.pgOptions);
      await pgRepo.init();
      return pgRepo;
    }
    if (!databaseUrl.startsWith('file:')) {
      throw new Error(
        `[STORAGE] Invalid DATABASE_URL "${databaseUrl.split('://')[0] || 'unknown'}". ` +
          'Expected postgres://, postgresql://, or file:./path/to.sqlite.'
      );
    }
  }
  return wrapSyncRepository(createRepository(dataDir, databaseUrl || undefined));
}
