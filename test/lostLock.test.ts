// @vitest-environment node
import { mkdtempSync, readdirSync, rmSync, statSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { Project } from '../src/core/model/types';
import { stored } from '../src/core/stored/names';
import { JsonRepository, replaceFile } from '../src/storage/jsonRepository';
import { EMPTY, whyUnsure } from '../src/storage/repository';
import { sampleProject } from '../src/webview/model/sample';
import { jsonRepository } from './present';

/**
 * A computer that goes to sleep in the middle of a save. The others wait for half a minute and then take the folder over.
 * When it wakes up it goes on where it was, and must not write over what they stored since. Issue #388.
 */

const START = stored(sampleProject());
const text = (words: string, k = 0) => (p: Project): Project => ({ ...p, signals: p.signals.map((s, i) => (i === k ? { ...s, description: words } : s)) });
let dir: string;
let revision: string;
const now = async () => (await jsonRepository(dir).load())!.project.signals.slice(0, 2).map((s) => s.description);
/** Half a minute goes by, and somebody else saves. */
const other = async (change: (p: Project) => Project) => {
  utimesSync(join(dir, '.icd-lock'), 1, 1);
  const r = jsonRepository(dir);
  const { project, revision: base } = (await r.load())!;
  await r.save(change(project), base);
};

beforeEach(async () => { dir = mkdtempSync(join(tmpdir(), 'icd-lost-lock-')); revision = await jsonRepository(dir).save(START, EMPTY); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it('before it wrote anything: nothing is written, and it says so', async () => {
  const r = new JsonRepository(dir);
  const { project } = (await r.load())!;
  const inside = r as unknown as { read(): Promise<unknown> };
  const read = inside.read.bind(r);
  inside.read = async () => { inside.read = read; const files = await read(); await other(text('theirs')); return files; };
  const save = r.save({ ...project, signals: project.signals.map((s, i) => (i ? s : { ...s, description: 'mine' })) }, revision);
  await expect(save).rejects.toThrow(/^Nothing was written, because the folder was taken over by another program/);
  expect((await now())[0]).toBe('theirs');
});

it('with half of the files written: what the others stored since is not taken back', async () => {
  let paused = false;
  const r = jsonRepository(dir, { replace: async (file, words) => {
    if (paused) return replaceFile(file, words);
    paused = true;
    await other(text('theirs', 1));
    // Its new file was cleared away meanwhile, as it had been there for long.
    throw new Error('ENOENT');
  } });
  await r.load();
  const e = await r.save(text('mine')(START), revision).then(() => undefined, (x: Error) => x);
  expect(e?.message).toMatch(/^The folder was taken over by another program in the middle of this save, which may have finished it/);
  expect(whyUnsure(e)).toBeTruthy();
  // The other one finished this save by its journal first, and saved on top of it.
  expect(await now()).toEqual(['mine', 'theirs']);
  expect(readdirSync(dir).filter((x) => x.startsWith('.icd-') && statSync(join(dir, x)).isFile())).toEqual([]);
});
