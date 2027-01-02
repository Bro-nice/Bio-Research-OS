import fs from 'node:fs';
import { defineConfig } from '@playwright/test';

const SANDBOX_CHROMIUM_PATH =
  '/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell';

const executablePath = fs.existsSync(SANDBOX_CHROMIUM_PATH)
  ? SANDBOX_CHROMIUM_PATH
  : undefined;

const E2E_PORT = 3100;

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 60_000,
  expect: {
    timeout: 15_000,
  },
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: process.env.CI ? [['list'], ['github']] : [['list']],
  projects: [
    {
      name: 'smoke',
      testMatch: /smoke\.spec\.ts/,
    },
    {
      name: 'acceptance',
      testMatch: /acceptance\.spec\.ts/,
      dependencies: ['smoke'],
    },
  ],
  use: {
    baseURL: `http://127.0.0.1:${E2E_PORT}`,
    headless: true,
    launchOptions: executablePath ? { executablePath } : undefined,
    trace: 'retain-on-failure',
  },
  webServer: {
    command: `rm -rf /tmp/bio-research-os-e2e && mkdir -p /tmp/bio-research-os-e2e && PORT=${E2E_PORT} NODE_ENV=test BIO_SERVE_DIST=true BIO_DATA_DIR=/tmp/bio-research-os-e2e SESSION_SECRET=ci_playwright_smoke_secret_32bytes node dist/server.mjs`,
    url: `http://127.0.0.1:${E2E_PORT}/api/health`,
    timeout: 30_000,
    reuseExistingServer: false,
  },
});
