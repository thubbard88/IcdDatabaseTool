// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { prepareSave } from '../src/extension/prepareSave';
import { KeptEdits } from '../src/extension/keptEdits';
import { Pictures } from '../src/extension/pictures';
import { copyProject } from '../src/storage/copyProject';
import { JOURNAL, JOURNAL_OF_INTEGRATION, replaceFile } from '../src/storage/jsonRepository';
import { stored } from '../src/storage/names';
import { EMPTY } from '../src/storage/repository';
import { addBinding, changeBinding, changeConfiguration, changeTarget, removeBinding, removeConfiguration, removeTarget, takeBack } from '../src/webview/lib/bindings/edit';
import { allTargets, integrationChecksum } from '../src/webview/lib/bindings/data';
import { unsavedIntegration, unsavedWords } from '../src/webview/lib/bindings/words';
import { approvalStates, approve } from '../src/webview/lib/approvals';
import { candidateOf, release } from '../src/webview/lib/baselines';
import { commitChanges, discardChanges, pendingChanges } from '../src/webview/lib/changes';
import { mergeProjects } from '../src/webview/lib/commits';
import { changeId, conflictId } from '../src/webview/lib/diff';
import { designOf } from '../src/storage/migrate';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';
import { readFolder, writeFolder } from './folder';
import { lru, made, seeded, withIntegration } from './integrationFixture';
import { jsonRepository, postgresRepository, toFiles } from './present';
import { releasable } from './releaseFixture';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'icd-integration-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));

const clean = (): Project => { const p = sampleProject(); return stored({ ...p, committed: designOf(stored(p)), commitDraft: '' }); };
const base = clean();
const full = withIntegration(base);
const NOW = '2026-05-06T07:08:09Z';
const marked = (before: Project, after: Project, by = 'Ann', at = NOW) => { const r = prepareSave(before, after, by, at); if ('refused' in r) throw new Error(r.refused); return r.project; };
const disk = () => Object.fromEntries(Object.entries(readFolder(dir)).filter(([n]) => !n.startsWith('.')));
const integrationFiles = () => Object.fromEntries(Object.entries(disk()).filter(([n]) => n.startsWith('integration/')));
const repo = (folder = dir, options = {}) => jsonRepository(folder, options);
const load = async (folder = dir) => (await repo(folder).load())!;
const save = async (p: Project) => { const had = await repo().load(); return repo().save(p, had?.revision ?? EMPTY); };
const byId = <T extends { id: string }>(xs: T[] | undefined, path: (x: T) => boolean) => xs!.find(path)!;
const bound = (p: Project, path: string) => byId(p.signalBindings, (b) => b.path === path);

describe('in a folder', () => {
  it('is saved and reopened to the letter, in the files and lines of the design', async () => {
    const p = marked(base, full);
    await save(p);
    const got = await load();
    expect(got.warning).toBeUndefined();
    expect(got.project).toEqual(p);
    const hil = byId(p.targets, (t) => t.key === 'hil').id;
    const fti = byId(p.targets, (t) => t.key === 'fti').id;
    expect(Object.keys(integrationFiles()).sort()).toEqual([
      `integration/bindings/${fti}/${lru(p, 0)}.json`, `integration/bindings/${hil}/${lru(p, 0)}.json`, `integration/bindings/${hil}/${lru(p, 1)}.json`,
      `integration/configurations/${p.configurations![0].id}.json`, 'integration/integration.json',
      `integration/targets/ICD-TGT-0001.json`, `integration/targets/${fti}.json`, `integration/targets/${hil}.json`,
    ].sort());
    const lines = integrationFiles()[`integration/bindings/${hil}/${lru(p, 0)}.json`].split('\n');
    expect(lines[0]).toBe('{ "signalBindings": [');
    expect(lines.slice(1, 3).map((l) => /"id": "(ICD-BND-\d{6})"/.exec(l)![1])).toEqual(lines.slice(1, 3).map((l) => /ICD-BND-\d{6}/.exec(l)![0]).sort());
    expect(lines[1] + lines[2]).toContain('{ "scale": 2, "offset": -1 }');
    expect(lines.slice(3)).toEqual(['] }', '']);
    expect(JSON.parse(integrationFiles()['integration/targets/ICD-TGT-0001.json'])).toEqual({ id: 'ICD-TGT-0001', name: 'Embedded', changed: expect.objectContaining({ by: 'Ann' }) });
    // Who and when is kept with the record, and people.json is as it was.
    expect(got.project.lastChanged![`signalBindings/${bound(p, 'CAS_IN').id}`]).toMatchObject({ by: 'Ann', at: NOW });
    expect(disk()['people.json']).not.toMatch(/signalBindings|targets|configurations|integration/);
  });

  it('keeps the text of files it does not change, and what it does not know in them', async () => {
    await save(marked(base, full));
    const hil = byId(full.targets, (t) => t.key === 'hil').id;
    const name = `integration/targets/${hil}.json`;
    const text = readFileSync(join(dir, name), 'utf8').replace('"name": "Bench HIL"', '"name": "Bench HIL",\n  "later": 7').replace(/\n/g, '\r\n');
    writeFileSync(join(dir, name), text);
    const rows = `integration/bindings/${hil}/${lru(full, 0)}.json`;
    writeFileSync(join(dir, rows), readFileSync(join(dir, rows), 'utf8').replace('"path": "ADAHRS_L_CAS"', '"path": "ADAHRS_L_CAS", "later": "x"'));
    const got = await load();
    const next = made(changeBinding(got.project, bound(got.project, 'a.b[0]::c').id, { note: 'n' })).project;
    await repo().save(next, got.revision);
    expect(readFileSync(join(dir, name), 'utf8')).toBe(text);
    expect(readFileSync(join(dir, rows), 'utf8')).toContain('"later": "x"');
    expect((await load()).project.signalBindings).toEqual(next.signalBindings);
  });

  it('makes nothing in a folder that has none, by opening it or by saving an edit of the design', async () => {
    writeFolder(dir, toFiles(base));
    const before = disk();
    const got = await load();
    expect(await repo().save(got.project, got.revision)).toBe(got.revision);
    expect(disk()).toEqual(before);
    await repo().save(marked(got.project, { ...got.project, signals: got.project.signals.map((s, i) => (i ? s : { ...s, description: 'new' })) }), got.revision);
    expect(Object.keys(disk()).filter((n) => n.startsWith('integration'))).toEqual([]);
    expect(existsSync(join(dir, 'integration'))).toBe(false);
    expect(disk()['people.json']).not.toMatch(/signalBindings|targets|configurations|integration/);
  });

  it('keeps only its format once everything is removed again', async () => {
    await save(full);
    const got = await load();
    let p: Project = got.project;
    for (const b of p.signalBindings!) p = made(removeBinding(p, b.id)).project;
    for (const c of p.configurations!) p = made(removeConfiguration(p, c.id)).project;
    p = made(changeTarget(p, 'ICD-TGT-0001', { name: 'Flight software' })).project;
    for (const t of p.targets!) p = made(removeTarget(p, t.id)).project;
    expect(p.signalBindings ?? p.targets ?? p.configurations).toBeUndefined();
    await repo().save(p, got.revision);
    expect(integrationFiles()).toEqual({ 'integration/integration.json': '{\n  "format": 1\n}\n' });
    expect(existsSync(join(dir, 'integration', 'bindings'))).toBe(false);
  });

  it('refuses a file with an unfinished Git merge, by name', async () => {
    await save(full);
    const name = Object.keys(integrationFiles()).find((n) => n.includes('/bindings/'))!;
    writeFileSync(join(dir, name), `<<<<<<< HEAD\n${integrationFiles()[name]}=======\n${integrationFiles()[name]}>>>>>>> other\n`);
    await expect(load()).rejects.toThrow(`${name} holds a Git merge that is not finished`);
  });

  it.each([
    ['integration/targets/ICD-TGT-731905.json', '{ "id": "ICD-TGT-731905" }', /ICD-TGT-731905\.json at key: expected text/],
    ['integration/bindings/ICD-TGT-731905/ICD-DEV-0002.json', '{ "signalBindings": [\n{ "id": "ICD-BND-204518", "device": "../x", "signalId": "s", "path": "p" }\n] }', /ICD-DEV-0002\.json at signalBindings\[0\]\.device: expected an ID/],
    ['integration/configurations/ICD-CFG-118204.json', '{ "id": "ICD-CFG-1" }', /must hold the configuration ICD-CFG-118204/],
  ])('refuses %s when its shape is wrong, naming the place', async (name, text, said) => {
    writeFolder(dir, { ...toFiles(base), [name]: text });
    await expect(load()).rejects.toThrow(said);
  });

  it('leaves integration data of a newer format as it is, and opens the design', async () => {
    await save(full);
    writeFileSync(join(dir, 'integration/integration.json'), '{ "format": 2 }\n');
    const name = Object.keys(integrationFiles()).find((n) => n.includes('/bindings/'))!;
    // In a later format a file may look like anything.
    writeFileSync(join(dir, name), '<<<<<<< a form of later\nnot JSON');
    const before = integrationFiles();
    const got = await load();
    expect(got.project.integrationNewer).toBe(2);
    expect(got.project.signalBindings).toBeUndefined();
    expect(addBinding(got.project, { target: 'ICD-TGT-1', device: lru(base, 0), signalId: 's', path: 'p' }).refused).toMatch(/newer version/);
    await repo().save({ ...got.project, nextRelease: '9' }, got.revision);
    expect(integrationFiles()).toEqual(before);
    expect((await load()).project.nextRelease).toBe('9');
    await expect(copyProject(repo(), repo(join(dir, 'copy')))).rejects.toThrow(/newer version.*would leave out/);
    // Nor is it written from nothing when the folder "integration" is gone.
    const open = await load();
    rmSync(join(dir, 'integration'), { recursive: true });
    await expect(repo().save(open.project, (await load()).revision)).rejects.toThrow(/cannot be written again/);
  });

  it('goes into the first save of an empty folder, and to another folder with a copy', async () => {
    await repo().save(full, EMPTY);
    expect((await load()).project.signalBindings).toEqual(full.signalBindings);
    const to = join(dir, 'copy');
    await copyProject(repo(), repo(to));
    expect((await load(to)).project).toEqual((await load()).project);
    const files = (d: string) => Object.fromEntries(Object.entries(readFolder(d)).filter(([n]) => n.startsWith('integration/')));
    expect(files(to)).toEqual(files(dir));
  });

  it('is refused by a database with a sentence, and nothing is written', async () => {
    const database = postgresRepository('p', { connect: () => { throw new Error('asked the database'); } } as never);
    await expect(database.save(full, EMPTY)).rejects.toThrow('cannot hold targets, signal bindings or configurations yet');
    await save(full);
    await expect(copyProject(repo(), { load: async () => undefined, save: database.save.bind(database) })).rejects.toThrow('cannot hold targets');
  });

  it('writes the journal of a save with such files so that an older version leaves it, and finishing it leaves the folder in format 4', async () => {
    writeFolder(dir, toFiles(base));
    const got = await load();
    let journal: { format: number; files: object } | undefined;
    const failing = repo(dir, { replace: async (file: string, text: string) => {
      journal = JSON.parse(readFileSync(join(dir, JOURNAL), 'utf8'));
      if (file.includes('configurations')) throw new Error('stopped');
      await replaceFile(file, text);
    } });
    await expect(failing.save(full, got.revision)).rejects.toThrow('stopped');
    expect(journal!.format).toBe(JOURNAL_OF_INTEGRATION);
    expect(JOURNAL_OF_INTEGRATION).toBe(5);
    // As a save that the program did not live to finish.
    const before = toFiles(base);
    const after = toFiles(full);
    const files = Object.fromEntries(Object.keys(after).filter((n) => before[n] !== after[n]).map((n) => [n, { before: before[n] ?? null, after: after[n] }]));
    writeFolder(dir, before);
    writeFileSync(join(dir, JOURNAL), JSON.stringify({ format: 5, direction: 'forward', files }));
    const done = await load();
    expect(done.warning).toBeUndefined();
    expect(done.project.signalBindings).toEqual(full.signalBindings);
    expect(existsSync(join(dir, JOURNAL))).toBe(false);
    expect(JSON.parse(disk()['project.json']).formatVersion).toBe(4);
    // A journal of a later folder, which names none of these, stays refused.
    writeFileSync(join(dir, JOURNAL), JSON.stringify({ format: 5, direction: 'forward', files: { 'signals.json': { before: '[]', after: '[]' } } }));
    await expect(load()).rejects.toThrow('written by a newer version');
  });

  it('gives a journal of a save without them the format of the folder', async () => {
    await save(full);
    const got = await load();
    let format: number | undefined;
    await repo(dir, { replace: async (file: string, text: string) => { format = JSON.parse(readFileSync(join(dir, JOURNAL), 'utf8')).format; await replaceFile(file, text); } }).save({ ...got.project, nextRelease: '9' }, got.revision);
    expect(format).toBe(4);
  });
});

describe('beside the design', () => {
  const role = base.approvals[0];
  const approved = approve(base, candidateOf(base), role, 'R. Viewer', NOW).project;

  it('makes no pending change, leaves the checksum, and approvals stand', () => {
    const next = withIntegration(approved);
    expect(pendingChanges(next)).toEqual([]);
    expect(candidateOf(next).checksum).toBe(candidateOf(approved).checksum);
    expect(approvalStates(next)).toEqual(approvalStates(approved));
    expect(approvalStates(next)[0].current).toBeDefined();
    expect(integrationChecksum(next)).toMatch(/^[0-9a-f]{64}$/);
    expect(integrationChecksum(next)).not.toBe(integrationChecksum(approved));
    expect(integrationChecksum({ ...next, signalBindings: [...next.signalBindings!].reverse() })).toBe(integrationChecksum(next));
  });

  it('stays out of a commit and a baseline, and stays when pending changes are discarded or deleted', () => {
    const edited: Project = { ...full, signals: full.signals.map((s, i) => (i ? s : { ...s, description: 'edited' })) };
    const ids = pendingChanges(edited).map(changeId);
    const committed = commitChanges(edited, ids, { author: 'A', message: 'm', date: NOW });
    expect(JSON.stringify([committed.committed, committed.history])).not.toMatch(/ADAHRS_L_CAS|HIL bench/);
    expect(committed.signalBindings).toEqual(full.signalBindings);
    expect(discardChanges(edited, ids).signalBindings).toEqual(full.signalBindings);
    const releasing = withIntegration(releasable());
    const released = release(releasing, candidateOf(releasing), 'B1', 'R. Viewer', NOW);
    expect(released.error).toBeUndefined();
    expect(JSON.stringify(released.project.baselines[0])).not.toMatch(/ADAHRS_L_CAS|HIL bench/);
    expect(released.project.signalBindings).toEqual(releasing.signalBindings);
  });

  it('is combined with a stored version record by record', () => {
    const ours = made(changeBinding(full, bound(full, 'ADAHRS_L_CAS').id, { path: 'OURS' })).project;
    const theirs = made(changeBinding(full, bound(full, 'CAS_IN').id, { path: 'THEIRS' })).project;
    const both = mergeProjects(full, ours, theirs);
    expect(both.conflicts).toEqual([]);
    expect(both.merged.signalBindings!.map((b) => b.path).sort()).toEqual(['CAS_IN'.replace('CAS_IN', 'THEIRS'), 'CAS_REC', 'OURS', 'a.b[0]::c'].sort());
    // The first ones of all, entered on both sides.
    const first = mergeProjects(base, withIntegration(base, seeded(1)), withIntegration(base, seeded(5000)));
    expect(first.conflicts).toEqual([]);
    expect(first.merged.signalBindings).toHaveLength(8);
    // A project without any keeps no empty list.
    expect(Object.keys(mergeProjects(base, { ...base, nextRelease: '2' }, base).merged)).not.toContain('signalBindings');
    const clash = made(changeBinding(full, bound(full, 'ADAHRS_L_CAS').id, { path: 'OTHER' })).project;
    const asked = mergeProjects(full, ours, clash);
    expect(asked.conflicts.map(conflictId)).toEqual([`signalBindings/${bound(full, 'ADAHRS_L_CAS').id}/path`]);
    expect(bound(mergeProjects(full, ours, clash, { [conflictId(asked.conflicts[0])]: 'local' }).merged, 'OURS')).toBeDefined();
  });

  it('gives way to stored integration data that is too new to read, and says so', () => {
    const newer = { ...base, integrationNewer: 2 };
    const ours = made(changeBinding(full, bound(full, 'CAS_IN').id, { path: 'OURS' })).project;
    const both = mergeProjects(full, ours, newer);
    expect(both.merged.integrationNewer).toBe(2);
    expect(both.merged.signalBindings).toBeUndefined();
    expect(both.notes.join()).toMatch(/are not kept/);
    expect(mergeProjects(full, full, newer).notes).toEqual([]);
  });

  it('is kept with unsaved edits, and in the picture of a large folder', async () => {
    const kept = new KeptEdits(join(dir, 'unsaved'), { onError: (e) => { throw e; }, alive: () => false });
    const at = { kind: 'folder' as const, path: join(dir, 'data') };
    kept.hold(() => ({ at, base: 'r1', stored: base, project: full }));
    await kept.flush();
    await kept.dispose();
    const next = new KeptEdits(join(dir, 'unsaved'), { onError: (e) => { throw e; }, alive: () => false });
    const found = await next.find(at);
    await next.dispose();
    expect(found[0].problem).toBeUndefined();
    expect(found[0].edits!.project.signalBindings).toEqual(full.signalBindings);
    expect(found[0].edits!.project.configurations).toEqual(full.configurations);

    mkdirSync(at.path);
    await repo(at.path).save(full, EMPTY);
    const got = await load(at.path);
    const pictures = new Pictures(join(dir, 'pictures'), { slowMs: 0, waitMs: 1 });
    pictures.keep(at, got);
    await pictures.flush();
    expect((await pictures.find(at))!.project.signalBindings).toEqual(full.signalBindings);
  });
});

describe('the edits', () => {
  const hil = () => byId(full.targets, (t) => t.key === 'hil').id;
  const fti = () => byId(full.targets, (t) => t.key === 'fti').id;

  it('number new records at random, keep the lists by ID, and change nothing when nothing changes', () => {
    expect(full.signalBindings!.map((b) => b.id)).toEqual(full.signalBindings!.map((b) => b.id).sort());
    expect(full.configurations![0].id).toMatch(/^ICD-CFG-\d{6}$/);
    const b = bound(full, 'CAS_IN');
    expect(made(changeBinding(full, b.id, { path: 'CAS_IN' })).project).toBe(full);
    const moved = made(changeBinding(full, b.id, { signalId: full.signals[3].id, subscriptionId: undefined, unit: '' })).project;
    expect(bound(moved, 'CAS_IN')).toEqual({ id: b.id, target: b.target, device: b.device, signalId: full.signals[3].id, path: 'CAS_IN', type: 'float32' });
    expect(allTargets(full).map((t) => t.name)).toEqual(['Embedded', 'Simulation', 'Bench HIL', 'Recorder']);
    expect(made(changeTarget(full, 'ICD-TGT-0001', { name: 'Flight software' })).project.targets).toHaveLength(2);
  });

  it('refuse what cannot be, with a reason', () => {
    const b = { target: hil(), device: lru(full, 0), signalId: full.signals[0].id, path: 'p' };
    expect(addBinding(full, { ...b, target: 'ICD-TGT-999999' }).refused).toMatch(/not there/);
    expect(addBinding(full, { ...b, target: 'ICD-TGT-0001' }).refused).toMatch(/part of the design/);
    expect(addBinding(full, { ...b, path: '' }).refused).toMatch(/path/);
    expect(addBinding(full, { ...b, target: fti() }).refused).toMatch(/where it records/);
    expect(changeTarget(full, hil(), { key: 'FSW' }).refused).toMatch(/Another target has the key/);
    expect(changeTarget(full, 'ICD-TGT-0002', { description: 'x' }).refused).toMatch(/only the name/);
    expect(removeTarget(full, hil()).refused).toMatch(/3 signal bindings/);
    expect(removeTarget(full, 'ICD-TGT-0001').refused).toMatch(/built in/);
    let free = made(removeBinding(full, bound(full, 'CAS_REC').id)).project;
    expect(removeTarget(free, fti()).refused).toMatch(/HIL bench 01 uses Recorder/);
    free = made(changeConfiguration(free, free.configurations![0].id, { observers: [] })).project;
    expect(free.configurations![0]).not.toHaveProperty('observers');
    expect(made(removeTarget(free, fti())).project.targets!.map((t) => t.id)).not.toContain(fti());
  });

  it('are listed with before and after, and each can be taken back', () => {
    const b = bound(full, 'ADAHRS_L_CAS');
    let p = made(changeBinding(full, b.id, { path: 'NEW' })).project;
    p = made(removeBinding(p, bound(full, 'CAS_IN').id)).project;
    p = made(addBinding(p, { target: hil(), device: lru(p, 2), signalId: p.signals[2].id, path: 'ADDED' }, seeded(99))).project;
    p = made(changeConfiguration(p, p.configurations![0].id, { default: 'off' })).project;
    const unsaved = unsavedIntegration(full, p);
    expect(unsavedWords(unsaved)).toBe('3 signal bindings and 1 configuration not saved');
    expect(unsaved.find((x) => x.id === b.id)).toMatchObject({ before: 'path: ADAHRS_L_CAS', after: 'path: NEW', name: expect.stringContaining('Bench HIL') });
    expect(unsaved.find((x) => x.key === 'configurations')).toMatchObject({ before: 'all other LRUs: hardware', after: 'all other LRUs: off' });
    for (const x of unsaved) p = made(takeBack(p, full, x.key, x.id)).project;
    expect(p).toEqual(full);
    expect(unsavedIntegration(full, p)).toEqual([]);
  });
});

/** Two branches from one folder, each saving through the workbench, then `git merge`. */
describe('in Git', () => {
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' } });
  async function branches(start: Project, ann: (p: Project) => Project, ben: (p: Project) => Project): Promise<string[]> {
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'test');
    git('config', 'user.email', 'test@example.invalid');
    const commit = async (p: Project, by: string, at: string) => {
      const had = await repo().load();
      await repo().save(marked(had?.project ?? base, p, by, at), had?.revision ?? EMPTY);
      git('add', '-A');
      git('commit', '-qm', by);
    };
    await commit(start, 'Zoe', '2026-01-01T08:00:00.000Z');
    git('checkout', '-qb', 'ann');
    await commit(ann((await load()).project), 'Ann', '2026-02-01T08:00:00.000Z');
    git('checkout', '-q', 'main');
    await commit(ben((await load()).project), 'Ben', '2026-02-02T08:00:00.000Z');
    try { git('merge', '-q', '--no-edit', 'ann'); } catch { /* It stopped. */ }
    return git('diff', '--name-only', '--diff-filter=U').split('\n').filter(Boolean);
  }
  const hil = () => byId(full.targets, (t) => t.key === 'hil').id;
  const add = (device: number, signal: number, path: string, start: number) => (p: Project) => made(addBinding(p, { target: hil(), device: lru(p, device), signalId: p.signals[signal].id, path }, seeded(start))).project;

  it('merges bindings that two people add for different LRUs', async () => {
    expect(await branches(full, add(2, 0, 'ANN', 100), add(3, 0, 'BEN', 200))).toEqual([]);
    const got = await load();
    expect(got.warning).toBeUndefined();
    expect(got.project.signalBindings!.map((b) => b.path)).toEqual(expect.arrayContaining(['ANN', 'BEN', 'CAS_IN']));
    expect(got.project.signalBindings).toHaveLength(6);
    expect(Object.values(got.project.lastChanged!).map((m) => m.by)).toEqual(expect.arrayContaining(['Ann', 'Ben']));
  });

  it('merges the first bindings of all', async () => {
    const start = { ...base, targets: full.targets!.filter((t) => t.key === 'hil') };
    expect(await branches(start, add(2, 0, 'ANN', 100), add(3, 0, 'BEN', 200))).toEqual([]);
    expect((await load()).project.signalBindings).toHaveLength(2);
  });

  it('stops where both start the file of one LRU, and keeping both lines is for a person', async () => {
    const stopped = await branches(full, add(2, 0, 'ANN', 100), add(2, 0, 'BEN', 200));
    expect(stopped).toEqual([`integration/bindings/${hil()}/${lru(full, 2)}.json`]);
  });

  it('gives two records when both bind a value at an LRU that has bindings', async () => {
    let start = full;
    for (let i = 2; i < 12; i++) start = add(0, i, `P${i}`, i * 31)(start);
    const stopped = await branches(start, add(0, 12, 'ANN', 4000), add(0, 12, 'BEN', 600_000));
    expect(stopped).toEqual([]);
    const two = (await load()).project.signalBindings!.filter((b) => b.signalId === start.signals[12].id && b.device === lru(start, 0));
    expect(two.map((b) => b.path).sort()).toEqual(['ANN', 'BEN']);
  });
});
