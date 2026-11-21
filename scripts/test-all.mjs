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
// Something already answering on the port (e.g. a server orphaned by an interrupted run) would be tested instead
// of the fresh build, silently.
if (await fetch(`http://localhost:${PORT}/api/health`).then(() => true, () => false)) {
  console.error(`✖ port ${PORT} is already in use — stop whatever is running there, or set SMOKE_PORT`);
  process.exit(1);
}
const server = spawn('node', ['server/dist/index.js'], { env: { ...process.env, PORT, DATA_DIR: 'data-test' }, stdio: 'ignore' });
// run() exits the process on failure, which skips `finally`: make sure the server never outlives this script
// (an orphan keeps the port, and the next run would silently test the old server).
process.on('exit', () => server.kill());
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
