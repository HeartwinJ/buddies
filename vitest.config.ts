import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// Unit tests. Two projects: `node` (shared game rules + server) and `client` (React components in happy-dom).
// Browser end-to-end tests live in e2e/ and run with Playwright against a built server (npm run e2e).
export default defineConfig({
  // Tests never read .env: it can hold real keys.
  envDir: false,
  plugins: [react()],
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'node',
          environment: 'node',
          include: ['shared/**/*.test.ts', 'server/src/**/*.test.ts'],
        },
      },
      {
        extends: true,
        test: {
          name: 'client',
          environment: 'happy-dom',
          include: ['client/src/**/*.test.{ts,tsx}'],
          setupFiles: ['client/src/test/setup.ts'],
          css: false,
        },
      },
    ],
    coverage: {
      provider: 'v8',
      include: ['shared/**/*.ts', 'server/src/**/*.ts', 'client/src/**/*.{ts,tsx}'],
      exclude: ['**/*.test.*', 'client/src/test/**', 'client/src/main.tsx', 'server/src/index.ts'],
      reporter: ['text-summary', 'html'],
      // `npm run coverage` (and CI) fails below these.
      thresholds: { lines: 98, statements: 98, functions: 98, branches: 96 },
    },
  },
});
