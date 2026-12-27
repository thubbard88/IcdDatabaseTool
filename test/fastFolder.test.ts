// @vitest-environment node
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FORMAT, isOwn } from '../src/storage/jsonFiles';
import { JsonRepository } from '../src/storage/jsonRepository';
import { allPlaces, isFile, isFolder, isRecords, LAYOUT, layoutOf, prefixOf } from '../src/storage/layout';
import { stored } from '../src/core/stored/names';
import { ConflictError } from '../src/storage/repository';
import { storeProblems } from '../src/core/stored/storable';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/core/model/types';
import { readFolder, writeFolder } from './folder';
import { jsonRepository, toFiles } from './present';

/** A folder with very many files (#303): what is not worked out twice. */

const old = stored(sampleProject());
const edit = (p: Project, i: number, description: string): Project => ({ ...p, signals: p.signals.map((s, k) => (k === i ? { ...s, description } : s)) });
let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'icd-fast-')); writeFolder(dir, toFiles(old)); });
afterEach(() => { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });

describe('what is known of the files as last seen', () => {
  it('is not used for a save on what somebody else stored since', async () => {
    const r = jsonRepository(dir);
    const { project, revision } = (await r.load())!;
    // A script gives a record another place, which only its file knows.
    const file = join(dir, Object.keys(toFiles(old)).find((n) => n.startsWith('devices/') && toFiles(old)[n].startsWith('{\n  "place": 1,'))!);
    const wanted = readFileSync(file, 'utf8').replace('"place": 1,', '"place": 0.5,');
    writeFileSync(file, wanted);
    const e = await r.save(edit(project, 0, 'ours'), revision).then(() => undefined, (x: unknown) => x as ConflictError);
    await r.save(edit(e!.stored!.project, 0, 'ours'), e!.stored!.revision);
    expect(readFileSync(file, 'utf8')).toBe(wanted);
  });
  it('holds the values of a newer version through several saves, with one that came in between', async () => {
    const [a, b] = Object.keys(toFiles(old)).filter((n) => n.startsWith('devices/'));
    const add = (name: string, value: string) => writeFileSync(join(dir, name), readFileSync(join(dir, name), 'utf8').replace('{', `{ "later": "${value}",`));
    add(a, 'first');
    const r = jsonRepository(dir);
    let { project, revision } = (await r.load())!;
    revision = await r.save(project = edit(project, 0, 'one'), revision);
    add(b, 'second');
    const e = await r.save(edit(project, 0, 'two'), revision).then(() => undefined, (x: unknown) => x as ConflictError);
    ({ project, revision } = e!.stored!);
    revision = await r.save(project = edit(project, 0, 'two'), revision);
    // Both files are written anew here, and what is not known in them stays.
    await r.save({ ...project, devices: project.devices.map((d) => ({ ...d, title: `${d.title} x` })) }, revision);
    expect([a, b].map((n) => (JSON.parse(readFileSync(join(dir, n), 'utf8')) as { later: string }).later)).toEqual(['first', 'second']);
    const { revision: again } = (await jsonRepository(dir).load())!;
    expect(again).toBe((await r.load())!.revision);
  });
  it('gives the revision that others read', async () => {
    const r = jsonRepository(dir);
    let { project, revision } = (await r.load())!;
    for (const text of ['one', 'two']) {
      revision = await r.save(project = edit(project, 1, text), revision);
      expect((await jsonRepository(dir).load())!.revision).toBe(revision);
    }
  });
  it('is no reason to touch the folder before a project that cannot be stored is refused', async () => {
    // Without the checks around it, which refuse such a project before it comes here.
    const r = new JsonRepository(dir);
    const { project, revision } = (await r.load())!;
    const before = readFolder(dir);
    // An interrupted save is there: it would be finished if the refusal came later.
    writeFileSync(join(dir, '.icd-journal.json'), JSON.stringify({ direction: 'forward', files: { 'project.json': { before: before['project.json'], after: before['project.json'] } } }));
    await expect(r.save({ ...project, signals: [{ ...project.signals[0], rateHz: NaN }] }, revision)).rejects.toThrow('Nothing was written');
    expect(existsSync(join(dir, '.icd-journal.json'))).toBe(true);
  });
});

it.each([7, 6, 5, 4, 3, 2])('a file is told to be the workbench\'s own as each place of format %i says it', (format) => {
  const names = ['software/ICD-DEV-0004.json', 'removed/0123456789abcdef01234567.json', 'committed/removed/0123456789abcdef01234567.json', 'committed/software/ICD-DEV-0004.json', 'committed/devices/ICD-DEV-0004.json', 'software/0123456789abcdef01234567.json',
    'history/earlier.json', 'committed/history/earlier.json', 'baselines/a-0123456789ab.json', 'integration/integration.json', 'committed/integration/integration.json', 'x.json', 'changes.json', 'software.json', ...Object.keys(toFiles(old))];
  const layout = format === FORMAT ? LAYOUT : layoutOf(format);
  for (const name of names) {
    const own = allPlaces(layout).some((p) => (isFile(p) ? p.file === name : isFolder(p) ? name.startsWith(`${p.folder}/`) && p.owns(name.slice(p.folder.length + 1)) : isRecords(p) && name.startsWith(prefixOf(p)) && p.owns(name.slice(prefixOf(p).length))));
    expect([name, isOwn(name, layout)]).toEqual([name, own]);
  }
});

it('a problem is found and named wherever it is, though the names are only put together for one', () => {
  expect(storeProblems(old)).toEqual([]);
  expect(storeProblems({ ...old, signals: [...old.signals, { ...old.signals[0], id: 'ICD-SIG-X', latencyMs: Infinity }] })).toEqual([expect.stringMatching(/ICD-SIG-X, latencyMs is Infinity/)]);
  expect(storeProblems({ ...old, signals: [...old.signals, { ...old.signals[0], id: 'ICD-SIG-X', name: 3 as unknown as string }] })).toEqual([expect.stringMatching(/ICD-SIG-X, name: expected text, found number 3/)]);
});
