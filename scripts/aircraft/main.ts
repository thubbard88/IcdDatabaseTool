import { join, resolve } from 'node:path';
import { build } from './build';

/** npm run sample-aircraft -- <folder>. The bundle of this file is in build/, so the sources are found from there. */
const [target, ...more] = process.argv.slice(2);
if (!target || more.length) {
  console.error('Give one folder to write to: npm run sample-aircraft -- <folder>');
  process.exit(1);
}
const out = resolve(target);
build(join(__dirname, '../scripts/aircraft'), out).then(
  () => console.log(`Wrote the sample aircraft to ${out}`),
  (e: Error) => { console.error(e.message); process.exit(1); },
);
