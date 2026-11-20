// Every registered game must have "How to play" instructions.
import { GAMES } from '../shared/games/registry.ts';
import { HOW_TO } from '../client/src/games/howto.ts';

let failed = 0;
for (const g of GAMES) {
  const h = HOW_TO[g.meta.id];
  if (!h || !h.goal.trim() || h.steps.length === 0 || h.steps.some((s) => !s.trim())) {
    console.error(`FAIL: missing or empty how-to for ${g.meta.id}`);
    failed++;
  }
}
for (const id of Object.keys(HOW_TO)) {
  if (!GAMES.some((g) => g.meta.id === id)) {
    console.error(`FAIL: how-to for unknown game ${id}`);
    failed++;
  }
}
if (failed) process.exit(1);
console.log(`all how-to tests passed (${GAMES.length} games)`);
