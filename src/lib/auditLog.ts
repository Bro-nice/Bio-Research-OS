import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { assertSqliteWalVersion } from '../server/sqliteSafety';

export interface ImmutableAuditEntry {
  seq: number;
  id: string;
  timestamp: string;
  actorId: string;
  actorName: string;
  action: string;
  resource: string;
  detail: string;
  prevHash: string;
  entryHash: string;
}

export interface AuditVerificationResult {
  valid: boolean;
  totalEntries: number;
  headHash: string;
  brokenAtSeq: number | null;
  checkedAt: string;
}

function computeEntryHash(fields: {
  prevHash: string;
  timestamp: string;
  actorId: string;
  actorName: string;
  action: string;
  resource: string;
  detail: string;
}): string {
  const payload = [
    fields.prevHash,
    fields.timestamp,
    fields.actorId,
    fields.actorName,
    fields.action,
    fields.resource,
    fields.detail,
  ].join('|');
  return crypto.createHash('sha256').update(payload).digest('hex');
}

const GENESIS_HASH = '0'.repeat(64);

/**
 * Append-only, SHA-256 hash-chained audit ledger persisted in SQLite WAL.
 * Database-level triggers block UPDATE and DELETE operations to provide tamper resistance.
 */
export class ImmutableAuditLogStore {
  private db: DatabaseSync;

  constructor(dataDir: string, dbFileName = 'bio_audit_ledger.sqlite') {
    const dbPath = path.join(dataDir, dbFileName);
    try {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
      this.db = new DatabaseSync(dbPath);
    } catch {
      const fallback = path.join(os.tmpdir(), 'bio-research-os', dbFileName);
      fs.mkdirSync(path.dirname(fallback), { recursive: true });
      this.db = new DatabaseSync(fallback);
    }

    assertSqliteWalVersion(this.db);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = FULL;');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS audit_logs (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT NOT NULL UNIQUE,
        timestamp TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        actor_name TEXT NOT NULL,
        action TEXT NOT NULL,
        resource TEXT NOT NULL,
        detail TEXT NOT NULL,
        prev_hash TEXT NOT NULL,
        entry_hash TEXT NOT NULL
      );

      CREATE TRIGGER IF NOT EXISTS prevent_audit_update
      BEFORE UPDATE ON audit_logs
      BEGIN
        SELECT RAISE(ABORT, 'Audit log entries are immutable and cannot be updated.');
      END;

      CREATE TRIGGER IF NOT EXISTS prevent_audit_delete
      BEFORE DELETE ON audit_logs
      BEGIN
        SELECT RAISE(ABORT, 'Audit log entries are immutable and cannot be deleted.');
      END;
    `);
  }

  append(input: {
    actorId: string;
    actorName: string;
    action: string;
    resource: string;
    detail: string;
  }): ImmutableAuditEntry {
    const prevRow = this.db
      .prepare('SELECT entry_hash FROM audit_logs ORDER BY seq DESC LIMIT 1')
      .get() as { entry_hash: string } | undefined;
    const prevHash = prevRow?.entry_hash ?? GENESIS_HASH;
    const timestamp = new Date().toISOString();
    const id = `AUD-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
    const actorId = input.actorId.slice(0, 80);
    const actorName = input.actorName.slice(0, 100);
    const action = input.action.slice(0, 80);
    const resource = input.resource.slice(0, 120);
    const detail = input.detail.slice(0, 400);
    const entryHash = computeEntryHash({
      prevHash,
      timestamp,
      actorId,
      actorName,
      action,
      resource,
      detail,
    });

    const stmt = this.db.prepare(`
      INSERT INTO audit_logs (id, timestamp, actor_id, actor_name, action, resource, detail, prev_hash, entry_hash)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const result = stmt.run(id, timestamp, actorId, actorName, action, resource, detail, prevHash, entryHash);
    return {
      seq: Number(result.lastInsertRowid),
      id,
      timestamp,
      actorId,
      actorName,
      action,
      resource,
      detail,
      prevHash,
      entryHash,
    };
  }

  list(limit = 100): ImmutableAuditEntry[] {
    const safeLimit = Math.max(1, Math.min(500, Math.floor(limit)));
    const rows = this.db
      .prepare(
        `SELECT seq, id, timestamp, actor_id, actor_name, action, resource, detail, prev_hash, entry_hash
         FROM audit_logs ORDER BY seq DESC LIMIT ?`
      )
      .all(safeLimit) as Array<{
      seq: number;
      id: string;
      timestamp: string;
      actor_id: string;
      actor_name: string;
      action: string;
      resource: string;
      detail: string;
      prev_hash: string;
      entry_hash: string;
    }>;

    return rows.map((r) => ({
      seq: r.seq,
      id: r.id,
      timestamp: r.timestamp,
      actorId: r.actor_id,
      actorName: r.actor_name,
      action: r.action,
      resource: r.resource,
      detail: r.detail,
      prevHash: r.prev_hash,
      entryHash: r.entry_hash,
    }));
  }

  listByActor(actorId: string, limit = 200): ImmutableAuditEntry[] {
    const safeLimit = Math.max(1, Math.min(500, Math.floor(limit)));
    const rows = this.db
      .prepare(
        `SELECT seq, id, timestamp, actor_id, actor_name, action, resource, detail, prev_hash, entry_hash
         FROM audit_logs WHERE actor_id = ? ORDER BY seq DESC LIMIT ?`
      )
      .all(actorId, safeLimit) as Array<{
      seq: number;
      id: string;
      timestamp: string;
      actor_id: string;
      actor_name: string;
      action: string;
      resource: string;
      detail: string;
      prev_hash: string;
      entry_hash: string;
    }>;
    return rows.map((r) => ({
      seq: r.seq,
      id: r.id,
      timestamp: r.timestamp,
      actorId: r.actor_id,
      actorName: r.actor_name,
      action: r.action,
      resource: r.resource,
      detail: r.detail,
      prevHash: r.prev_hash,
      entryHash: r.entry_hash,
    }));
  }

  verifyChain(): AuditVerificationResult {
    const rows = this.db
      .prepare(
        `SELECT seq, timestamp, actor_id, actor_name, action, resource, detail, prev_hash, entry_hash
         FROM audit_logs ORDER BY seq ASC`
      )
      .all() as Array<{
      seq: number;
      timestamp: string;
      actor_id: string;
      actor_name: string;
      action: string;
      resource: string;
      detail: string;
      prev_hash: string;
      entry_hash: string;
    }>;

    let expectedPrev = GENESIS_HASH;
    for (const r of rows) {
      if (r.prev_hash !== expectedPrev) {
        return {
          valid: false,
          totalEntries: rows.length,
          headHash: expectedPrev,
          brokenAtSeq: r.seq,
          checkedAt: new Date().toISOString(),
        };
      }
      const recomputed = computeEntryHash({
        prevHash: r.prev_hash,
        timestamp: r.timestamp,
        actorId: r.actor_id,
        actorName: r.actor_name,
        action: r.action,
        resource: r.resource,
        detail: r.detail,
      });
      if (recomputed !== r.entry_hash) {
        return {
          valid: false,
          totalEntries: rows.length,
          headHash: r.prev_hash,
          brokenAtSeq: r.seq,
          checkedAt: new Date().toISOString(),
        };
      }
      expectedPrev = r.entry_hash;
    }

    return {
      valid: true,
      totalEntries: rows.length,
      headHash: expectedPrev,
      brokenAtSeq: null,
      checkedAt: new Date().toISOString(),
    };
  }

  close(): void {
    this.db.close();
  }
}
