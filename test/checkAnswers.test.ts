// @vitest-environment node
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { answers, type Answer } from './checkAnswers';

/* Issue #390: the checks say what they said before they were split into rules, word for word and in the same order. */

const FILE = join(import.meta.dirname, 'checkAnswers.json');

it('gives the recorded report for whole projects and for damaged ones', async () => {
  const now = await answers();
  if (process.env.RECORD) writeFileSync(FILE, `{\n${Object.entries(now).map(([name, x]) => `  ${JSON.stringify(name)}: ${JSON.stringify(x)}`).join(',\n')}\n}\n`);
  const recorded = JSON.parse(readFileSync(FILE, 'utf8')) as Record<string, Answer | null>;
  // They have to reach most of the rules, and few may be too damaged for a report.
  expect(new Set(Object.values(recorded).flatMap((x) => Object.keys(x?.counts ?? {}))).size).toBeGreaterThan(40);
  expect(Object.values(recorded).filter((x) => !x).length).toBeLessThan(10);
  expect(now).toEqual(recorded);
});
