// @vitest-environment node
import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { stored } from '../src/core/stored/names';
import { EMPTY } from '../src/storage/repository';
import { replaceFile, type RepositoryOptions } from '../src/storage/jsonRepository';
import { sampleProject } from '../src/webview/model/sample';
import { jsonRepository } from './present';

/**
 * A folder is opened without the lock, while another program saves into it. It is read twice, and a save that is under way is
 * seen by its journal. The save can begin after the first look for the journal, stand still with half of its files written
 * during both readings, and end before the last look. Then both readings are the same and no journal is there, and half of a
 * save was taken for the project.
 */

const own = vi.hoisted(() => ({ before: undefined as ((what: 'read' | 'lock') => Promise<void>) | undefined, after: undefined as (() => Promise<void>) | undefined }));
const opening = new AsyncLocalStorage<true>();
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>();
  const isOf = (file: unknown, name: string) => !!opening.getStore() && typeof file === 'string' && basename(file) === name;
  return {
    ...fs,
    readFile: async (file: string, how: 'utf8') => {
      if (!isOf(file, '.icd-journal.json')) return fs.readFile(file, how);
      await own.before?.('read');
      try { return await fs.readFile(file, how); } finally { await own.after?.(); }
    },
    writeFile: async (file: string, text: string, how: object) => { if (isOf(file, '.icd-lock')) await own.before?.('lock'); return fs.writeFile(file, text, how); },
  };
});

const START = stored(sampleProject());
let dir: string;
beforeEach(async () => { dir = mkdtempSync(join(tmpdir(), 'icd-opened-')); await jsonRepository(dir).save(START, EMPTY); });
afterEach(() => { Object.assign(own, { before: undefined, after: undefined }); rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });

/** Files that stand for so long are told by their time, and asked about in the quick way for large projects. */
const STANDS_MS = 2200;
const ways: [string, RepositoryOptions, number][] = [['read twice', {}, 0], ['read once and then looked at, as a very large one is', { many: 1 }, STANDS_MS]];
// The save ends before the second look for the journal, or before a later one. Whatever the order is, no half may be given.
it.each(ways.flatMap(([how, options, waits]) => [2, 3, 4].map((look) => [how, look, options, waits] as const)))('a folder that is %s gives no half of a save that ends before look %i for the journal', async (_how, look, options, waits) => {
  let [half, goOn] = [() => {}, () => {}];
  const atHalf = new Promise<void>((done) => { half = done; });
  const released = new Promise<void>((done) => { goOn = done; });
  let put = 0;
  // The first file takes its place, and the others wait.
  const writer = jsonRepository(dir, { replace: async (file, text, last) => {
    if (put++ > 0) await released;
    await replaceFile(file, text, last);
    half();
  } });
  const was = (await writer.load())!;
  if (waits) await new Promise((done) => setTimeout(done, waits));
  let saving: Promise<string> | undefined;
  let looks = 0;
  own.before = async (what) => {
    if (what === 'read') looks += 1;
    // Who wants the lock waits for the save, so it has to go on.
    if (saving && (what === 'lock' || looks >= look)) { goOn(); await saving; }
  };
  own.after = async () => {
    if (saving) return;
    const edit = { ...was.project, signals: was.project.signals.map((s, i) => (i ? s : { ...s, description: 'new' })), devices: was.project.devices.map((d, i) => (i ? d : { ...d, title: 'new' })) };
    saving = opening.exit(() => writer.save(edit, was.revision));
    await atHalf;
    if (waits) await new Promise((done) => setTimeout(done, waits));
  };
  const { project: p } = (await opening.run(true, () => jsonRepository(dir, options).load()))!;
  await saving;
  expect(put).toBeGreaterThan(1);
  expect([p.signals[0].description, p.devices[0].title]).toEqual(['new', 'new']);
}, 60_000);
