import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Server-only game data. The client imports every game module through the registry, but only ever reads their
 * `meta`; the server (bundled separately by esbuild) does the rules. In the client build these modules are
 * replaced by empty stand-ins so large answer lists don't ship to browsers.
 */
const SERVER_ONLY: Record<string, string> = {
  'shortfuse-categories.ts': 'export const FUSE_CATEGORIES = []; export function category() { return undefined; }',
};

function serverOnlyData(): Plugin {
  return {
    name: 'server-only-data',
    apply: 'build',
    enforce: 'pre',
    resolveId(source) {
      const file = Object.keys(SERVER_ONLY).find((f) => source.endsWith(`/${f}`));
      return file ? `\0server-only:${file}` : null;
    },
    load(id) {
      return id.startsWith('\0server-only:') ? SERVER_ONLY[id.slice('\0server-only:'.length)] : null;
    },
  };
}

export default defineConfig({
  root: 'client',
  plugins: [serverOnlyData(), react()],
  build: { outDir: 'dist', emptyOutDir: true },
  server: {
    port: 5173,
    host: true,
    fs: { allow: ['..'] },
    proxy: {
      '/socket.io': { target: 'http://localhost:3000', ws: true },
      // Not the short form: that rewrites Host, and the server compares it with Origin.
      '/api': { target: 'http://localhost:3000' },
    },
  },
});
