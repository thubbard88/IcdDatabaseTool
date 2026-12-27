// @vitest-environment node
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import manifest from '../package.json';

/* The test in a real VS Code runs only on GitHub and takes minutes. A command that got another name would be found there late. */
it('runs commands in VS Code by the names that they have', () => {
  const text = readFileSync('scripts/smokeTest.mjs', 'utf8');
  const list = /for \(const \[title, choice, text, at\] of \[([\s\S]*?)\n {2}\]\)/.exec(text)![1];
  const used = [...list.matchAll(/\['([^']+)', (?:'|undefined)/g)].map((m) => m[1]);
  const names = manifest.contributes.commands.map((c) => c.title.replace(/^ICD Workbench: /, ''));
  expect(used.length).toBeGreaterThan(10);
  expect(used.filter((x) => !names.includes(x))).toEqual([]);
});
