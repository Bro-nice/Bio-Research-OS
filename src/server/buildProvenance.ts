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

  const validSha = (raw: string | undefined): string => {
    const s = normalizeShortSha(raw);
    return s && s !== 'unknown' ? s : '';
  };

  // Fallback order: VITE_GIT_SHA -> GITHUB_SHA -> COMMIT_SHA -> SOURCE_VERSION -> dist/build-info.json -> git rev-parse --short HEAD -> "unknown"
  const envSha =
    validSha(env.VITE_GIT_SHA) ||
    validSha(env.GITHUB_SHA) ||
    validSha(env.COMMIT_SHA) ||
    validSha(env.SOURCE_VERSION);

  const fileInfo = readBuildInfoFile(cwd);
  const fileSha = validSha(fileInfo?.buildSha);

  let gitSha = '';
  if (tryGit && !envSha && !fileSha) {
    try {
      gitSha = validSha(
        execSync('git rev-parse --short HEAD', {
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

  const buildSha = envSha || fileSha || gitSha || 'unknown';

  const envTime = env.VITE_BUILD_TIME?.trim() || '';
  const fileTime = typeof fileInfo?.buildTime === 'string' ? fileInfo.buildTime.trim() : '';
  const buildTime = envTime || fileTime || BOOT_TIME;

  return { buildSha, buildTime };
}
