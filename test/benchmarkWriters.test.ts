// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { describe } from '../scripts/benchmarkParts/project';
import { lostEdits, savedAgain, triesText, writer } from '../scripts/benchmarkParts/writers';
import { EMPTY, type ProjectRepository } from '../src/storage/repository';
import { manyDevices } from './largeProject';
import { checked, jsonRepository } from './present';
import { stored } from '../src/core/stored/names';

/** The parts of scripts/benchmark.ts that could go wrong without anybody seeing: counting the tries, and finding a lost edit. */

const small = () => stored(manyDevices(8, 2, 150));
let dir: string;
const open = () => checked(jsonRepository(dir));
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'icd-writers-'));
  await open().save(small(), EMPTY);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const storedNow = async () => (await open().load())!.project;

test('a writer who is overtaken does not have to save again', async () => {
  const first = await writer(open(), 0, 2);
  const second = await writer(open(), 1, 2);
  expect(await first(0)).toMatchObject({ tries: 1, busy: 0 });
  // Opened before the first one saved.
  const over = await second(0);
  expect(over).toMatchObject({ tries: 1, busy: 0 });
  expect(triesText([over])).toBe('1 saves, and nobody had to save a second time');
  expect(await second(1)).toMatchObject({ tries: 1 });
  expect(await first(1)).toMatchObject({ tries: 1 });
  expect(lostEdits(await storedNow(), 2, 2)).toEqual([]);
});

test('a refusal as another program is saving counts as a try, and any other error ends it', async () => {
  const real = open();
  const errors = [new Error('Another program is saving to this folder. Try again in a moment.'), new Error('Another program is saving to this folder. Try again in a moment.')];
  const repository: ProjectRepository = { load: () => real.load(), save: async (p, base) => { const e = errors.shift(); if (e) throw e; return real.save(p, base); } };
  const save = await writer(repository, 0, 2);
  const done = await save(0);
  expect(done).toMatchObject({ tries: 3, busy: 2 });
  expect(triesText([done])).toBe('1 saves, 2 more times Save had to be pressed, 2 of them as another one was saving');
  expect([savedAgain([done]), savedAgain([done, { tries: 2, busy: 0, ms: 1 }])]).toEqual([0, 1]);
  errors.push(new Error('disk full'));
  await expect(save(1)).rejects.toThrow('disk full');
});

test('an edit that somebody else put back is found as lost', async () => {
  const first = await writer(open(), 0, 2);
  const second = await writer(open(), 1, 2);
  for (const save of [first, second]) for (let i = 0; i < 2; i++) await save(i);
  const r = open();
  const { project, revision } = (await r.load())!;
  expect(lostEdits(project, 2, 2)).toEqual([]);
  // The second signal of the second writer, as it was before.
  await r.save(describe(project, 103, 'as before'), revision);
  expect(lostEdits(await storedNow(), 2, 2)).toEqual(['Writer 1, 1']);
});
