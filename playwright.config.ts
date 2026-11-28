import { defineConfig, devices } from '@playwright/test';

// Browser end-to-end tests against the built app (run `npm run build` first). The server gets its own port and a
// throwaway data dir so it never touches ./data.
const PORT = Number(process.env.E2E_PORT ?? 3250);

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
  webServer: {
    command: 'node server/dist/index.js',
    url: `http://localhost:${PORT}/api/health`,
    env: { PORT: String(PORT), DATA_DIR: 'data-e2e' },
    reuseExistingServer: false,
    timeout: 20_000,
  },
});
