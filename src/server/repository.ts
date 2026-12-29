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

export function createRepository(dataDir: string): ProjectRepository {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (databaseUrl && /^postgres(ql)?:\/\//i.test(databaseUrl)) {
    throw new Error(
      'PostgreSQL DATABASE_URL detected, but this runtime ships zero-infra SQLite WAL mode. ' +
        'Deploy with services/bio-engine/docker-compose.yml and bind the pg adapter, or unset DATABASE_URL for local SQLite WAL.'
    );
  }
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
