import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { SanitizedShareSnapshotPayload, ShareSnapshot } from '../lib/types';

function canonicalSha256(payload: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

export class ShareSnapshotStore {
  private readonly filePath: string;
  private readonly byToken = new Map<string, ShareSnapshot>();
  private readonly byId = new Map<string, ShareSnapshot>();

  constructor(dataDir: string) {
    const resolvedBase = path.resolve(dataDir);
    fs.mkdirSync(resolvedBase, { recursive: true });
    this.filePath = path.resolve(resolvedBase, 'share_snapshots.json');
    if (!this.filePath.startsWith(resolvedBase + path.sep)) {
      throw new Error('ShareSnapshotStore path escaped configured dataDir.');
    }
    this.load();
  }

  private load(): void {
    try {
      if (!fs.existsSync(this.filePath)) return;
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as ShareSnapshot[];
      if (!Array.isArray(parsed)) return;
      for (const snap of parsed) {
        if (snap && typeof snap.id === 'string' && typeof snap.token === 'string') {
          this.byId.set(snap.id, snap);
          this.byToken.set(snap.token, snap);
        }
      }
    } catch {
      // Ignore corrupt snapshot file on cold start and start empty
    }
  }

  private persist(): void {
    const tmpPath = `${this.filePath}.${process.pid}.tmp`;
    const list = Array.from(this.byId.values());
    fs.writeFileSync(tmpPath, JSON.stringify(list, null, 2), 'utf8');
    fs.renameSync(tmpPath, this.filePath);
  }

  create(params: {
    projectId: string;
    createdBy: string;
    includeRawReads: boolean;
    payload: SanitizedShareSnapshotPayload;
  }): ShareSnapshot {
    const id = `SNP-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const token = `snp_${crypto.randomBytes(18).toString('hex')}`;
    const snapshotSha256 = canonicalSha256(params.payload);
    const snapshot: ShareSnapshot = {
      id,
      token,
      projectId: params.projectId,
      createdAt: new Date().toISOString(),
      createdBy: params.createdBy,
      includeRawReads: params.includeRawReads,
      snapshotSha256,
      payload: params.payload,
    };
    this.byId.set(id, snapshot);
    this.byToken.set(token, snapshot);
    this.persist();
    return snapshot;
  }

  findActiveByToken(token: string): ShareSnapshot | null {
    if (!/^snp_[a-f0-9]{24,64}$/.test(token)) return null;
    const snap = this.byToken.get(token);
    if (!snap || snap.revokedAt) return null;
    return snap;
  }

  listByProject(projectId: string): Array<Omit<ShareSnapshot, 'payload'>> {
    return Array.from(this.byId.values())
      .filter((s) => s.projectId === projectId && !s.revokedAt)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(({ payload: _omit, ...summary }) => summary);
  }

  revoke(projectId: string, snapshotId: string): ShareSnapshot | null {
    const snap = this.byId.get(snapshotId);
    if (!snap || snap.projectId !== projectId || snap.revokedAt) return null;
    const updated: ShareSnapshot = {
      ...snap,
      revokedAt: new Date().toISOString(),
    };
    this.byId.set(snapshotId, updated);
    this.byToken.set(snap.token, updated);
    this.persist();
    return updated;
  }
}
