// @vitest-environment node
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { stored } from '../src/core/stored/names';
import type { Project } from '../src/core/model/types';
import { EMPTY } from '../src/storage/repository';
import { sampleProject } from '../src/webview/model/sample';
import { readFolder } from './folder';
import { jsonRepository } from './present';

/** New files that a program left when it was killed in the middle of a save. The next save removes them, and nothing else. Issue #388. */

let dir: string;
let revision: string;
let n = 0;
const START = stored(sampleProject());
const text = (words: string): Project => ({ ...START, signals: START.signals.map((s, i) => (i ? s : { ...s, description: words })) });
const name = () => `.icd-tmp-0b9f6c1e-3d2a-4b5c-8d7e-${String(++n).padStart(12, '0')}`;
/** Puts a file there that was last written so many minutes ago. */
const leave = (at: string, minutes: number): string => {
  const file = join(dir, at);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, '{"half":');
  const then = new Date(Date.now() - minutes * 60_000);
  utimesSync(file, then, then);
  return file;
};
const save = async (words: string) => { const r = jsonRepository(dir, { settleMs: 5 }); await r.load(); revision = await r.save(text(words), revision); };
/** A folder of the workbench that holds files of the project. */
const inner = () => { const at = Object.keys(readFolder(dir)).find((x) => x.includes('/')); if (!at) throw new Error('The sample has no folder within.'); return dirname(at); };

beforeEach(async () => { dir = mkdtempSync(join(tmpdir(), 'icd-left-')); revision = await jsonRepository(dir).save(START, EMPTY); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it('go with the next save, beside the project and in its folders', async () => {
  const files = [leave(name(), 60), leave(join(inner(), name()), 60)];
  await save('one');
  expect(files.map((f) => existsSync(f))).toEqual([false, false]);
  expect((await jsonRepository(dir).load())!.project.signals[0].description).toBe('one');
});

it('stay while another program can still be writing them', async () => {
  const [young, inside] = [leave(name(), 1), leave(join(inner(), name()), 9)];
  await save('one');
  expect([young, inside].map((f) => existsSync(f))).toEqual([true, true]);
});

it('stay when nothing is saved: opening changes nothing', async () => {
  const file = leave(name(), 60);
  await jsonRepository(dir).load();
  expect(existsSync(file)).toBe(true);
});

it('are only those with the name that the workbench gives, as files, in its own folders', async () => {
  const other = [leave('.icd-tmp-notes', 60), leave('notes/' + name(), 60), leave(`${name()}.json.bak`, 60), leave('.icd-tmpfile', 60)];
  const target = leave('notes/target.txt', 60);
  const link = join(dir, name());
  symlinkSync(target, link);
  const folder = join(dir, name());
  mkdirSync(folder);
  await save('one');
  expect([...other, target, link, folder].filter((f) => !existsSync(f))).toEqual([]);
  expect(readFileSync(target, 'utf8')).toBe('{"half":');
});
