// Runs every test: game rules tests, then the room smoke test and the jigsaw end-to-end test against a
// freshly started built server. Requires `npm run build` first. Exits non-zero on the first failure.
import { spawn, spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const run = (cmd, args, env = {}) => {
  console.log(`\n▶ ${cmd} ${args.join(' ')}`);
  const r = spawnSync(cmd, args, { stdio: 'inherit', env: { ...process.env, ...env } });
  if (r.status !== 0) {
    console.error(`✖ failed: ${cmd} ${args.join(' ')}`);
    process.exit(r.status ?? 1);
  }
};

for (const f of readdirSync('scripts').filter((f) => /^test-.*\.ts$/.test(f)).sort()) {
  run('npx', ['tsx', `scripts/${f}`]);
}

const PORT = process.env.SMOKE_PORT ?? '3190';
const server = spawn('node', ['server/dist/index.js'], { env: { ...process.env, PORT, DATA_DIR: 'data-test' }, stdio: 'ignore' });
try {
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(`http://localhost:${PORT}/api/health`)).ok) break;
    } catch {}
    await sleep(100);
  }
  run('node', ['scripts/smoke.mjs'], { URL: `http://localhost:${PORT}` });
} finally {
  server.kill();
}
run('node', ['scripts/test-jigsaw.mjs'], { PORT: process.env.JIGSAW_PORT ?? '3191' });
console.log('\n✔ all tests passed');
