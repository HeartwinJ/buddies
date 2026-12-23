import { defineConfig, devices } from '@playwright/test';
import { FAKE_SFU, OWNER } from './e2e/helpers';

// Browser end-to-end tests against the built app (run `npm run build` first). The server gets its own port and a
// throwaway data dir so it never touches ./data.
const PORT = Number(process.env.E2E_PORT ?? 3250);

/**
 * One server without accounts (the default, used by every spec that doesn't say otherwise), one with them, and one with
 * calls too, whose requests to Cloudflare go to a fake SFU on this machine.
 */
const server = (port: number, env: Record<string, string>, node = '') => ({
  command: `node ${node} server/dist/index.js`,
  url: `http://localhost:${port}/api/health`,
  env: { PORT: String(port), CF_SFU_APP_ID: '', CF_SFU_APP_SECRET: '', ...env },
  reuseExistingServer: false,
  timeout: 20_000,
});
const owner = { ADMIN_USERNAME: OWNER.username, ADMIN_PASSWORD: OWNER.password };

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } },
    { name: 'phone', use: { ...devices['Pixel 7'] } },
  ],
  webServer: [
    server(PORT, { DATA_DIR: 'data-e2e', ADMIN_PASSWORD: '' }),
    server(PORT + 1, { DATA_DIR: 'data-e2e/accounts', ...owner }),
    { command: 'node --import tsx e2e/sfu/server.ts', url: `${FAKE_SFU.url}/state`, env: { PORT: String(PORT + 3), IDLE_MS: '5000' }, reuseExistingServer: false, timeout: 30_000 },
    server(PORT + 2, { DATA_DIR: 'data-e2e/calls', TRUST_PROXY: '1', ...owner, ...FAKE_SFU.env }, '--import ./e2e/sfu/redirect.mjs'),
  ],
});
