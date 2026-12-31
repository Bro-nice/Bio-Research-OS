import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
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
  isDemoKey?: boolean;
}

export const ALLOWED_API_SCOPES: ReadonlyArray<ApiKeyScope> = ['read', 'write', 'export'];
export const SEEDED_DEMO_KEY_NAMES: ReadonlySet<string> = new Set(['Export Test', 'ReadOnly Test']);

export function isDemoApiKeyRecord(record: Pick<StoredApiKey, 'name' | 'isDemoKey'>): boolean {
  return Boolean(record.isDemoKey) || SEEDED_DEMO_KEY_NAMES.has(record.name);
}

export function sanitizeDemoKeyScopes(scopes: ApiKeyScope[]): ApiKeyScope[] {
  const readOnly = scopes.filter((s): s is ApiKeyScope => s === 'read' || s === 'export');
  return readOnly.length > 0 ? readOnly : ['read'];
}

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
  const demo = isDemoApiKeyRecord(record);
  return {
    id: record.id,
    name: record.name,
    prefix: record.prefix,
    scopes: demo ? sanitizeDemoKeyScopes(record.scopes) : record.scopes,
    createdAt: record.createdAt,
    lastUsedAt: record.lastUsedAt,
    revokedAt: record.revokedAt,
    isDemoKey: demo || undefined,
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
  private readonly isProduction: boolean;
  private keys: StoredApiKey[] = [];

  constructor(dataDir: string, options?: { isProduction?: boolean }) {
    let resolvedDir = dataDir;
    try {
      fs.mkdirSync(resolvedDir, { recursive: true });
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'EROFS' || code === 'EACCES' || code === 'EPERM') {
        resolvedDir = path.join(os.tmpdir(), 'bio-research-os');
        fs.mkdirSync(resolvedDir, { recursive: true });
      } else {
        throw err;
      }
    }
    this.filePath = path.join(resolvedDir, 'api_keys.json');
    this.isProduction = options?.isProduction ?? process.env.NODE_ENV === 'production';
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
      if (!Array.isArray(parsed)) {
        this.keys = [];
        return;
      }
      this.keys = parsed.map((record: StoredApiKey) => {
        if (isDemoApiKeyRecord(record)) {
          return {
            ...record,
            isDemoKey: true,
            scopes: sanitizeDemoKeyScopes(sanitizeApiKeyScopes(record.scopes)),
          };
        }
        return record;
      });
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
      .filter((k) => k.ownerId === ownerId && !(this.isProduction && isDemoApiKeyRecord(k)))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(toApiKeySummary);
  }

  create(owner: AuthUser, name: string, scopes: ApiKeyScope[]): { summary: ApiKeySummary; secret: string } {
    const demoKey = Boolean(owner.isDemo) || SEEDED_DEMO_KEY_NAMES.has(name);
    if (demoKey && this.isProduction) {
      throw new Error('Demo API keys are disabled and cannot be created when NODE_ENV=production.');
    }
    const effectiveScopes = demoKey ? sanitizeDemoKeyScopes(scopes) : scopes;
    const secret = `bios_${crypto.randomBytes(24).toString('base64url')}`;
    const record: StoredApiKey = {
      id: `key_${crypto.randomBytes(6).toString('hex')}`,
      name,
      prefix: `${secret.slice(0, 12)}…`,
      keyHash: hashApiKey(secret),
      scopes: effectiveScopes,
      ownerId: owner.id,
      ownerName: owner.name,
      ownerEmail: owner.email,
      ownerRole: owner.role,
      createdAt: new Date().toISOString(),
      isDemoKey: demoKey || undefined,
    };
    this.keys.push(record);
    this.persist();
    return { summary: toApiKeySummary(record), secret };
  }

  authenticate(
    rawKey: string
  ): { user: AuthUser; scopes: ApiKeyScope[]; keyId: string; isDemoKey: boolean } | null {
    const matched = verifyRawApiKey(rawKey, this.keys);
    if (!matched) return null;
    const demoKey = isDemoApiKeyRecord(matched);
    if (demoKey && this.isProduction) {
      return null;
    }
    matched.lastUsedAt = new Date().toISOString();
    this.persist();
    return {
      user: {
        id: matched.ownerId,
        name: matched.ownerName,
        email: matched.ownerEmail,
        role: matched.ownerRole,
        isDemo: demoKey || undefined,
      },
      scopes: demoKey ? sanitizeDemoKeyScopes(matched.scopes) : matched.scopes,
      keyId: matched.id,
      isDemoKey: demoKey,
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
