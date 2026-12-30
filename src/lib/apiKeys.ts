import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ApiKeyScope, ApiKeySummary, AuthUser } from './types';

export interface StoredApiKey {
  id: string;
  name: string;
  prefix: string;
  keyHash: string;
  scopes: ApiKeyScope[];
  ownerId: string;
  ownerName: string;
  ownerEmail: string;
  ownerRole: AuthUser['role'];
  createdAt: string;
  lastUsedAt?: string;
  revokedAt?: string;
}

export const ALLOWED_API_SCOPES: ReadonlyArray<ApiKeyScope> = ['read', 'write', 'export'];

export function hashApiKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey, 'utf8').digest('hex');
}

export function sanitizeApiKeyScopes(input: unknown): ApiKeyScope[] {
  if (!Array.isArray(input)) return ['read'];
  const unique = new Set<ApiKeyScope>();
  for (const item of input) {
    if (item === 'read' || item === 'write' || item === 'export') {
      unique.add(item);
    }
  }
  return unique.size > 0 ? Array.from(unique) : ['read'];
}

export function toApiKeySummary(record: StoredApiKey): ApiKeySummary {
  return {
    id: record.id,
    name: record.name,
    prefix: record.prefix,
    scopes: record.scopes,
    createdAt: record.createdAt,
    lastUsedAt: record.lastUsedAt,
    revokedAt: record.revokedAt,
  };
}

export function verifyRawApiKey(rawKey: string, records: StoredApiKey[]): StoredApiKey | null {
  if (!rawKey || !rawKey.startsWith('bios_') || rawKey.length < 20) return null;
  const candidateBuf = Buffer.from(hashApiKey(rawKey), 'hex');
  for (const record of records) {
    if (record.revokedAt) continue;
    const storedBuf = Buffer.from(record.keyHash, 'hex');
    if (candidateBuf.length === storedBuf.length && crypto.timingSafeEqual(candidateBuf, storedBuf)) {
      return record;
    }
  }
  return null;
}

export class ApiKeyStore {
  private readonly filePath: string;
  private keys: StoredApiKey[] = [];

  constructor(dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.filePath = path.join(dataDir, 'api_keys.json');
    this.load();
  }

  private load(): void {
    try {
      if (!fs.existsSync(this.filePath)) {
        this.keys = [];
        return;
      }
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw);
      this.keys = Array.isArray(parsed) ? parsed : [];
    } catch {
      this.keys = [];
    }
  }

  private persist(): void {
    const tmpPath = `${this.filePath}.tmp.${crypto.randomBytes(4).toString('hex')}`;
    fs.writeFileSync(tmpPath, JSON.stringify(this.keys, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, this.filePath);
  }

  listByOwner(ownerId: string): ApiKeySummary[] {
    return this.keys
      .filter((k) => k.ownerId === ownerId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(toApiKeySummary);
  }

  create(owner: AuthUser, name: string, scopes: ApiKeyScope[]): { summary: ApiKeySummary; secret: string } {
    const secret = `bios_${crypto.randomBytes(24).toString('base64url')}`;
    const record: StoredApiKey = {
      id: `key_${crypto.randomBytes(6).toString('hex')}`,
      name,
      prefix: `${secret.slice(0, 12)}…`,
      keyHash: hashApiKey(secret),
      scopes,
      ownerId: owner.id,
      ownerName: owner.name,
      ownerEmail: owner.email,
      ownerRole: owner.role,
      createdAt: new Date().toISOString(),
    };
    this.keys.push(record);
    this.persist();
    return { summary: toApiKeySummary(record), secret };
  }

  authenticate(rawKey: string): { user: AuthUser; scopes: ApiKeyScope[]; keyId: string } | null {
    const matched = verifyRawApiKey(rawKey, this.keys);
    if (!matched) return null;
    matched.lastUsedAt = new Date().toISOString();
    this.persist();
    return {
      user: {
        id: matched.ownerId,
        name: matched.ownerName,
        email: matched.ownerEmail,
        role: matched.ownerRole,
      },
      scopes: matched.scopes,
      keyId: matched.id,
    };
  }

  revoke(ownerId: string, keyId: string): boolean {
    const match = this.keys.find((k) => k.id === keyId && k.ownerId === ownerId && !k.revokedAt);
    if (!match) return false;
    match.revokedAt = new Date().toISOString();
    this.persist();
    return true;
  }

  revokeAllByOwner(ownerId: string): number {
    const now = new Date().toISOString();
    let count = 0;
    for (const key of this.keys) {
      if (key.ownerId === ownerId && !key.revokedAt) {
        key.revokedAt = now;
        count += 1;
      }
    }
    if (count > 0) this.persist();
    return count;
  }
}
