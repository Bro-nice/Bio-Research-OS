import type { DatabaseSync } from 'node:sqlite';

export const MIN_SQLITE_WAL_VERSION = '3.51.3';

export function parseSemverTuple(version: string): [number, number, number] | null {
  const match = version.trim().match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function isSqliteVersionSafe(
  version: string,
  minVersion: string = MIN_SQLITE_WAL_VERSION
): boolean {
  const actual = parseSemverTuple(version);
  const minimum = parseSemverTuple(minVersion);
  if (!actual || !minimum) return false;
  for (let i = 0; i < 3; i += 1) {
    if (actual[i] > minimum[i]) return true;
    if (actual[i] < minimum[i]) return false;
  }
  return true;
}

/**
 * Enforces SQLite >= 3.51.3 before enabling WAL mode to mitigate the 2026
 * WAL-Reset concurrent write/checkpoint data-race bug affecting 3.7.0–3.51.2.
 */
export function assertSqliteWalVersion(db: DatabaseSync): string {
  const row = db.prepare('SELECT sqlite_version() AS version').get() as
    | { version?: string }
    | undefined;
  const version = typeof row?.version === 'string' ? row.version.trim() : '';

  if (!isSqliteVersionSafe(version, MIN_SQLITE_WAL_VERSION)) {
    const message =
      `[SECURITY][SQLITE_WAL_UNSAFE] Bundled SQLite version "${version || 'unknown'}" is below ` +
      `required >= ${MIN_SQLITE_WAL_VERSION} (fixes the 2026 WAL-Reset concurrent write/checkpoint ` +
      `data-race bug affecting 3.7.0–3.51.2). Upgrade Node.js to >= 22.24.0 (bundles SQLite 3.54.1) ` +
      `or set DATABASE_URL=postgres://... for PostgreSQL persistence.`;
    console.error(message);
    throw new Error(message);
  }

  return version;
}
