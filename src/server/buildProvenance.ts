import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export interface BuildProvenance {
  buildSha: string;
  buildTime: string;
}

const BOOT_TIME = new Date().toISOString();

export function normalizeShortSha(raw: string | undefined): string {
  const cleaned = (raw ?? '').trim();
  if (!cleaned) return '';
  if (cleaned === 'unknown') return 'unknown';
  return cleaned.slice(0, 7);
}

function readBuildInfoFile(cwd: string): Partial<BuildProvenance> | null {
  try {
    const infoPath = path.join(cwd, 'dist', 'build-info.json');
    if (!fs.existsSync(infoPath)) return null;
    const parsed = JSON.parse(fs.readFileSync(infoPath, 'utf8')) as Partial<BuildProvenance>;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export function resolveBuildProvenance(options?: {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  tryGit?: boolean;
}): BuildProvenance {
  const cwd = options?.cwd ?? process.cwd();
  const env = options?.env ?? process.env;
  const tryGit = options?.tryGit ?? true;

  const envSha =
    normalizeShortSha(env.VITE_GIT_SHA) ||
    normalizeShortSha(env.GITHUB_SHA) ||
    normalizeShortSha(env.SOURCE_VERSION);

  const fileInfo = readBuildInfoFile(cwd);
  const fileSha = normalizeShortSha(fileInfo?.buildSha);

  let gitSha = '';
  if (tryGit && (!envSha || envSha === 'unknown') && (!fileSha || fileSha === 'unknown')) {
    try {
      gitSha = normalizeShortSha(
        execSync('git rev-parse --short=7 HEAD', {
          cwd,
          stdio: ['ignore', 'pipe', 'ignore'],
        })
          .toString()
          .trim()
      );
    } catch {
      gitSha = '';
    }
  }

  const buildSha =
    (envSha && envSha !== 'unknown' ? envSha : '') ||
    (fileSha && fileSha !== 'unknown' ? fileSha : '') ||
    (gitSha && gitSha !== 'unknown' ? gitSha : '') ||
    'unknown';

  const envTime = env.VITE_BUILD_TIME?.trim() || '';
  const fileTime = typeof fileInfo?.buildTime === 'string' ? fileInfo.buildTime.trim() : '';
  const buildTime = envTime || fileTime || BOOT_TIME;

  return { buildSha, buildTime };
}
