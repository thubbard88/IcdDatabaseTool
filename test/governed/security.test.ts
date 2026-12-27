// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { protectionScript } from '../../src/storage/postgresProtection';
import { setUpTables } from '../../src/storage/postgresRepository';
import { embedded } from '../postgresServer';
import { catalogueOf, type Catalogue } from './catalogue';
import { moduleFiles, objectsAsText } from './objects';

/** docs/design/governed-security.md says what is true: its objects are those of the catalogs, and each rule leads to a module and a test. */

const DOC = join(__dirname, '../../docs/design/governed-security.md');
const doc = () => readFileSync(DOC, 'utf8');
const RULES = () => doc().split('\n## ').find((x) => x.startsWith('2. '))!.split('\n').filter((l) => l.startsWith('| ') && !l.startsWith('| Rule'));

const installed = async (): Promise<Catalogue> => {
  const s = await embedded();
  try {
    const c = await s.connect();
    try { await setUpTables(c); await c.query(protectionScript()); return await catalogueOf(s); } finally { c.close(); }
  } finally { await s.stop(); }
};

it('names every object that the catalogs of the server have, as they have it', async () => {
  const [before, rest] = doc().split('<!-- objects -->');
  const after = rest.split('<!-- end of objects -->')[1];
  await expect(`${before}<!-- objects -->\n\n${objectsAsText(await installed())}\n\n<!-- end of objects -->${after}`).toMatchFileSnapshot(DOC);
}, 60_000);

it('leads from each rule to a module and to a test that is there', () => {
  const tests = new Map([...readdirSync(__dirname).filter((f) => /\.test\.tsx?$/.test(f)).map((f): [string, string] => [f, join(__dirname, f)]), ['protectionUpdate.test.ts', join(__dirname, '../protectionUpdate.test.ts')]]);
  const modules = moduleFiles();
  const rules = RULES();
  expect(rules.length).toBeGreaterThan(20);
  const named = new Set<string>();
  for (const line of rules) {
    const [rule, where, test] = line.split(' | ').map((x) => x.replace(/^\| | \|$/g, ''));
    const at = [...where.matchAll(/`([\w.]+)`/g)].map((m) => m[1]);
    expect([rule, at.length > 0 && at.every((m) => modules.has(m))]).toEqual([rule, true]);
    at.forEach((m) => named.add(m));
    const [, file, name] = /^`([\w.]+)`: \*(.+)\*$/.exec(test)!;
    expect([rule, file, tests.has(file)]).toEqual([rule, file, true]);
    expect([rule, readFileSync(tests.get(file)!, 'utf8').includes(`it('${name}'`)]).toEqual([rule, true]);
  }
  // Each module has a rule that rests on it. common.ts holds names only.
  expect([...modules.keys()].filter((m) => !named.has(m))).toEqual(['common.ts']);
});

it('speaks of each module, and calls the protection what it is', () => {
  for (const m of moduleFiles().keys()) expect([m, doc().includes(`\`${m}\``)]).toEqual([m, true]);
  expect(doc()).toContain('protected against changes by users');
  for (const f of ['governed-security.md', 'governed-review.md']) expect([f, /tamper/i.test(readFileSync(join(DOC, '..', f), 'utf8'))]).toEqual([f, false]);
});
