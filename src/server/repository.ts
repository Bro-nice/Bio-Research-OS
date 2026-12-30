import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { ResearchProject } from '../lib/types';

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
 */
export class SqliteWalRepository implements ProjectRepository {
  private db: DatabaseSync;
  private dbPath: string;

  constructor(dbPath: string) {
    this.dbPath = dbPath;
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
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
  close(): Promise<void>;
}

/**
 * Production PostgreSQL 16 repository backed by node-postgres (pg) connection pool.
 * Every query is strictly parameterized ($1..$n) and schema migrations run idempotently.
 */
export class PostgresRepository implements AsyncProjectRepository {
  private pool: import('pg').Pool | null = null;
  private readonly connectionString: string;

  constructor(connectionString: string) {
    this.connectionString = connectionString;
  }

  private async getPool(): Promise<import('pg').Pool> {
    if (this.pool) return this.pool;
    const { Pool } = await import('pg');
    this.pool = new Pool({
      connectionString: this.connectionString,
      max: Math.max(2, Number(process.env.PG_POOL_MAX || 20)),
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
      ssl: process.env.PG_SSL === 'true' ? { rejectUnauthorized: true } : undefined,
    });
    return this.pool;
  }

  async init(): Promise<void> {
    const pool = await this.getPool();
    const migrationPath = path.resolve(process.cwd(), 'src/server/migrations/001_initial.sql');
    if (fs.existsSync(migrationPath)) {
      const sql = fs.readFileSync(migrationPath, 'utf8');
      await pool.query(sql);
    }
  }

  async healthCheck(): Promise<{ ok: boolean; latencyMs: number; error?: string }> {
    const start = performance.now();
    try {
      const pool = await this.getPool();
      await pool.query('SELECT 1');
      return { ok: true, latencyMs: Number((performance.now() - start).toFixed(2)) };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Number((performance.now() - start).toFixed(2)),
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  getBackendName(): string {
    return 'postgresql-16';
  }

  async listUsers(): Promise<StoredUser[]> {
    const pool = await this.getPool();
    const res = await pool.query<{ payload: StoredUser }>('SELECT payload FROM users ORDER BY updated_at ASC');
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

export function createRepository(dataDir: string): ProjectRepository {
  const databaseUrl = process.env.DATABASE_URL?.trim();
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

export async function createAsyncRepository(dataDir: string): Promise<AsyncProjectRepository> {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (databaseUrl && /^postgres(ql)?:\/\//i.test(databaseUrl)) {
    const pgRepo = new PostgresRepository(databaseUrl);
    await pgRepo.init();
    return pgRepo;
  }
  return wrapSyncRepository(createRepository(dataDir));
}
