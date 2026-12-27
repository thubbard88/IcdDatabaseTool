import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { run, TO } from './help/steps';
import { openWorkbench } from './help/workbench';

/** Takes every picture of the help pages from the program itself, on a copy of the sample aircraft: `npm run help-pictures`. */
async function main() {
  mkdirSync(TO, { recursive: true });
  for (const old of readdirSync(TO)) rmSync(path.join(TO, old));
  const began = performance.now();
  const w = await openWorkbench();
  try { await run(w); } finally { await w.close(); }
  console.log(`${readdirSync(TO).length} pictures in ${TO}, in ${Math.round((performance.now() - began) / 1000)} s.`);
}

// The host still watches the folder of the sample, which would keep this program alive.
main().then(() => process.exit(0), (e: Error) => { console.error(`The pictures were not all taken. ${e.message}`); process.exit(1); });
