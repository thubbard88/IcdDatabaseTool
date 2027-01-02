// Writes the list of elements and their tables into docs/design/software-blocks-logic.md, from their definitions (#448).
//   node scripts/writeLogicPage.mjs
// test/blocks/logic/elements.test.ts fails when the page is stale.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const at = (path) => fileURLToPath(new URL(path, import.meta.url));
const { outputFiles: [made] } = await build({ entryPoints: [at('logicPage.ts')], bundle: true, platform: 'node', format: 'esm', write: false, logLevel: 'warning' });
const { withElements } = await import(`data:text/javascript;base64,${Buffer.from(made.contents).toString('base64')}`);

const page = at('../docs/design/software-blocks-logic.md');
const before = readFileSync(page, 'utf8').replaceAll('\r\n', '\n'), after = withElements(before);
if (after !== before) writeFileSync(page, after);
console.log(after === before ? 'The page is up to date.' : 'Wrote the list and the entries of the elements.');
