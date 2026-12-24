// @vitest-environment node
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { FileSet } from '../src/storage/jsonFiles';
import { named, stored } from '../src/storage/names';
import { commitChanges, pendingChanges } from '../src/webview/lib/changes';
import { removeMessage, stopTransmitting } from '../src/webview/lib/designEdits';
import { changeId } from '../src/webview/lib/diff';
import { sampleProject } from '../src/webview/model/sample';
import { format2, format3, readFolder, writeFolder } from './folder';
import { jsonRepository, toFiles } from './present';

/** Every file and folder is held by another program the first time that something is done with it, as a virus scanner does on Windows. */
const held = vi.hoisted(() => ({ on: false, seen: new Set<string>(), kinds: new Set<string>() }));
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>();
  const first = (kind: string, file: string) => {
    if (!held.on || held.seen.has(`${kind} ${file}`)) return;
    held.seen.add(`${kind} ${file}`);
    held.kinds.add(kind);
    throw Object.assign(new Error('EPERM'), { code: 'EPERM' });
  };
  const wrapped = (kind: 'readFile' | 'readdir' | 'writeFile' | 'rename' | 'rm' | 'mkdir' | 'rmdir') => {
    const work = fs[kind] as (...args: unknown[]) => Promise<unknown>;
    // The name of a file that is written beside its target is new each time.
    return async (...args: unknown[]) => { first(kind, String(kind === 'rename' ? args[1] : args[0])); return work(...args); };
  };
  return { ...fs, ...Object.fromEntries((['readFile', 'readdir', 'writeFile', 'rename', 'rm', 'mkdir', 'rmdir'] as const).map((k) => [k, wrapped(k)])) };
});

let dir: string;
const system = process.platform;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'icd-held-')); held.seen.clear(); held.kinds.clear(); held.on = true; Object.defineProperty(process, 'platform', { value: 'win32' }); });
afterEach(() => { held.on = false; Object.defineProperty(process, 'platform', { value: system }); rmSync(dir, { recursive: true, force: true }); });

const old = stored(sampleProject());
const changed = (() => {
  const p = named(old);
  const gone = p.messages[0].id;
  const q = removeMessage(stopTransmitting(p, (r) => r.messageId === gone), gone);
  return stored(commitChanges(q, pendingChanges(q).map(changeId), { message: 'Without a message', author: 'someone', date: '2026-12-24T12:00:00Z' }));
})();
const cases: [string, FileSet, string[]][] = [
  ['the first save', {}, ['mkdir', 'rename', 'writeFile', 'rm']],
  ['a save that changes, adds and removes records', toFiles(old), ['rename', 'writeFile', 'rm', 'readdir', 'readFile']],
  ['the conversion from format 2', format2(old), ['mkdir', 'rename', 'writeFile', 'rm', 'readFile']],
  ['the conversion from format 3', format3(old), ['mkdir', 'rename', 'writeFile', 'rm', 'readFile']],
];
it.each(cases)('%s waits for files that others hold', async (_name, before, kinds) => {
  writeFolder(dir, before);
  const r = jsonRepository(dir, { settleMs: 1 });
  const got = await r.load();
  await r.save(changed, got?.revision ?? 'empty');
  held.on = false;
  expect(Object.keys(readFolder(dir)).sort()).toEqual(Object.keys(toFiles(changed)).sort());
  expect(stored((await jsonRepository(dir).load())!.project)).toEqual(changed);
  expect([...held.kinds]).toEqual(expect.arrayContaining(kinds));
}, 60_000);

it('a save that was cut off is finished from its journal all the same', async () => {
  const [before, after] = [toFiles(old), toFiles(changed)];
  writeFolder(dir, before);
  const files = Object.fromEntries([...new Set([...Object.keys(before), ...Object.keys(after)])].filter((n) => before[n] !== after[n]).map((n) => [n, { before: before[n] ?? null, after: after[n] ?? null }]));
  writeFileSync(join(dir, '.icd-journal.json'), JSON.stringify({ direction: 'forward', files }));
  await jsonRepository(dir, { settleMs: 1 }).load();
  held.on = false;
  expect(readFolder(dir)).toEqual(after);
}, 60_000);
