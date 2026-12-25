// @vitest-environment node
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SessionHost } from '../src/extension/session';
import type { ToWebview } from '../src/storage/messages';
import { ConflictError, EMPTY } from '../src/storage/repository';
import { candidateOf, exportProblem, release } from '../src/webview/lib/baselines';
import { commitChanges, discardChanges, groupChanges, kindLabel, pendingChanges, pendingItems } from '../src/webview/lib/changes';
import { changeId, merge } from '../src/webview/lib/diff';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';
import { stored } from '../src/storage/names';
import { format2, readFolder, writeFolder } from './folder';
import { jsonRepository, toFiles } from './present';

/** What the stored form promises: nothing it does not know is lost, and a newer form is left alone. */

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'icd-format-'));
  writeFolder(dir, toFiles(sampleProject()));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

type Json = Record<string, any>;
const text = (name: string) => readFileSync(join(dir, name), 'utf8');
const json = (name: string): Json => JSON.parse(text(name));
const write = (name: string, value: unknown) => writeFileSync(join(dir, name), JSON.stringify(value, null, 2) + '\n');
const change = (name: string, how: (v: Json) => void) => { const v = json(name); how(v); write(name, v); };
const everything = () => readFolder(dir);
const differing = (before: Record<string, string>) => { const now = everything(); return [...new Set([...Object.keys(before), ...Object.keys(now)])].filter((n) => before[n] !== now[n]); };
const editSignal = (p: Project, description = 'edited'): Project => ({ ...p, signals: p.signals.map((s, i) => (i === 1 ? { ...s, description } : s)) });
const repo = () => jsonRepository(dir, { settleMs: 5, lockWaitMs: 100 });

/** A folder as it was before files carried a version. */
const unmark = () => change('project.json', (v) => { delete v.formatVersion; });

describe('values the extension does not know', () => {
  const NAMES = ['project.json', 'messages/ICD-MSG-0142.json', 'connectors.json'];
  const plant = () => {
    for (const name of NAMES) change(name, (v) => { v.futureThing = { keep: name }; });
  };
  const planted = () => NAMES.map((n) => json(n).futureThing);
  const all = NAMES.map((keep) => ({ keep }));

  it('move from a file that this format no longer has to project.json', async () => {
    writeFolder(dir, format2(sampleProject()));
    const OLD = ['project.json', 'connectors.json'];
    for (const name of [...OLD, 'changes.json', 'messages.json']) change(name, (v) => { v.futureThing = { keep: name }; });
    change('changes.json', (v) => { v.other = 1; });
    const st = (await repo().load())!;
    await repo().save(editSignal(st.project), st.revision);
    expect(OLD.map((n) => json(n).futureThing.keep)).toEqual(OLD);
    expect(json('project.json')).toMatchObject({ other: 1, 'futureThing (changes.json)': { keep: 'changes.json' }, 'futureThing (messages.json)': { keep: 'messages.json' } });
  });

  it('stay when something else is edited, and their files are not touched', async () => {
    plant();
    const r = repo();
    const st = (await r.load())!;
    const before = everything();
    await r.save(editSignal(st.project), st.revision);
    expect(differing(before)).toEqual(['signals.json']);
    expect(planted()).toEqual(all);
  });

  it('stay when the very files that hold them are edited, save after save', async () => {
    plant();
    const r = repo();
    const st = (await r.load())!;
    const p: Project = { ...st.project, baselineLabel: 'x', subsystems: st.project.subsystems.slice().reverse(), connectors: st.project.connectors.slice(1) };
    const next = await r.save(p, st.revision);
    await r.save({ ...p, baselineLabel: 'y' }, next);
    expect(planted()).toEqual(all);
    expect((await repo().load())!.project).toEqual({ ...p, baselineLabel: 'y' });
  });

  it('are taken from the stored version when someone else changed them during an edit', async () => {
    plant();
    const r = repo();
    const st = (await r.load())!;
    change('project.json', (v) => { v.futureThing = 'theirs'; });
    const mine = { ...editSignal(st.project), baselineLabel: 'mine' };
    const e = await r.save(mine, st.revision).catch((x) => x);
    expect(e).toBeInstanceOf(ConflictError);
    const { merged, conflicts } = merge(st.project, mine, e.stored.project as Project);
    expect(conflicts).toEqual([]);
    await r.save(merged, e.stored.revision);
    expect(json('project.json')).toMatchObject({ futureThing: 'theirs', baselineLabel: 'mine' });
  });

  it('come back with the project when the files were deleted while it was open', async () => {
    plant();
    const r = repo();
    const st = (await r.load())!;
    writeFolder(dir, {});
    await expect(r.save(st.project, st.revision)).rejects.toBeInstanceOf(ConflictError);
    await r.save(st.project, EMPTY);
    expect(planted()).toEqual(all);
  });

  it('do not bring back a known value that was removed on purpose', async () => {
    change('project.json', (v) => { v.samplingMethods = []; });
    const r = repo();
    const st = (await r.load())!;
    const { samplingMethods: _gone, ...rest } = st.project;
    await r.save(rest as Project, st.revision);
    expect('samplingMethods' in json('project.json')).toBe(false);
  });

  it('in the committed design are neither a pending change nor lost by commit, discard or release', async () => {
    change('committed/project.json', (v) => { v.futureList = [{ id: 'F1' }]; });
    const r = repo();
    const st = (await r.load())!;
    const clean = discardChanges(st.project, pendingChanges(st.project).map(changeId));
    expect(pendingChanges(clean)).toEqual([]);
    const edited = editSignal(clean);
    expect(pendingItems(edited).map((i) => i.collection)).toEqual(['signals']);
    const done = commitChanges(edited, pendingChanges(edited).map(changeId), { message: 'm', author: 'a', date: '2026-05-06' });
    expect((done.committed as Json).futureList).toEqual([{ id: 'F1' }]);
    // Releasing needs a design without errors, so the parts that have them are left out.
    const bare: Project = { ...done, realizations: [], mappings: [], roles: {}, messages: [], connectors: [], discreteLinks: [], devices: [], buses: [] };
    const ready = commitChanges(bare, pendingChanges(bare).map(changeId), { message: 'm', author: 'a', date: '2026-05-06' });
    const released = release(ready, candidateOf(ready), '9.9', 'me', '2026-05-06');
    expect(released.error).toBeUndefined();
    await r.save(released.project, st.revision);
    expect(json(`baselines/${json('project.json').releases[0].file}`).release.snapshot.futureList).toEqual([{ id: 'F1' }]);
    const back = (await repo().load())!.project;
    expect(exportProblem(back.baselines[0])).toBeUndefined();
    expect(json('committed/project.json').futureList).toEqual([{ id: 'F1' }]);
  });
});

it('shows a recorded change to a collection it has no name for', () => {
  const p = sampleProject();
  const [item] = groupChanges(p.committed, p, [{ path: ['futureList'], after: [1] }]);
  expect(kindLabel(item.collection)).toBe('futureList');
});

describe('a byte order mark', () => {
  it('is ignored, and stays on files that were not edited', async () => {
    for (const n of ['buses.json', 'project.json']) writeFileSync(join(dir, n), '\uFEFF' + text(n));
    const r = repo();
    const st = (await r.load())!;
    expect(st.project).toEqual(stored(sampleProject()));
    const before = everything();
    await r.save(editSignal(st.project), st.revision);
    expect(differing(before)).toEqual(['signals.json']);
  });
  it('does not get in the way of editing that file', async () => {
    writeFileSync(join(dir, 'buses.json'), '\uFEFF' + text('buses.json'));
    const r = repo();
    const st = (await r.load())!;
    const p = { ...st.project, buses: st.project.buses.map((b, i) => (i ? b : { ...b, loadLimitPct: 44 })) };
    await r.save(p, st.revision);
    expect((await repo().load())!.project).toEqual(p);
  });
});

it('leaves a file alone whose only difference is how it is laid out', async () => {
  writeFileSync(join(dir, 'buses.json'), JSON.stringify(JSON.parse(text('buses.json')), null, 4));
  const r = repo();
  const st = (await r.load())!;
  const before = everything();
  await r.save(editSignal(st.project), st.revision);
  expect(differing(before)).toEqual(['signals.json']);
});

describe('the format version', () => {
  it('is written, and a folder from before it loads, is not written on opening, and gets it with the first save, which writes the newer form', async () => {
    expect(json('project.json').formatVersion).toBe(5);
    writeFolder(dir, format2(sampleProject()));
    unmark();
    const before = everything();
    const r = repo();
    const st = (await r.load())!;
    expect(st.project).toEqual(stored(sampleProject()));
    expect(differing(before)).toEqual([]);
    await r.save(editSignal(st.project), st.revision);
    expect(differing(before).filter((n) => !n.includes('/')).sort()).toEqual(['changes.json', 'devices.json', 'messages.json', 'people.json', 'project.json', 'realizations.json', 'routing.json', 'signals.json', 'software.json', 'subsystems.json']);
    expect(existsSync(join(dir, 'changes.json'))).toBe(false);
    expect(json('project.json').formatVersion).toBe(5);
  });

  const newer = () => change('project.json', (v) => { v.formatVersion = 6; v.newThing = 1; });

  it('stops a newer folder from being opened, naming both versions', async () => {
    newer();
    const before = everything();
    await expect(repo().load()).rejects.toThrow(/format 6.*up to 5/);
    expect(differing(before)).toEqual([]);
  });

  it.each([['"4"'], ['null'], ['1.5'], ['0'], ['-1'], ['[1]']])('that makes no sense, %s, is refused too', async (value) => {
    const { revision, project } = (await repo().load())!;
    writeFileSync(join(dir, 'project.json'), text('project.json').replace('"formatVersion": 5', `"formatVersion": ${value}`));
    const before = everything();
    await expect(repo().load()).rejects.toThrow(/formatVersion/);
    await expect(repo().save(project, revision)).rejects.toThrow(/formatVersion/);
    expect(differing(before)).toEqual([]);
  });

  it('stops a save over a folder that became newer while it was open, with any base', async () => {
    const r = repo();
    const st = (await r.load())!;
    newer();
    const before = everything();
    for (const base of [st.revision, EMPTY]) await expect(r.save(editSignal(st.project), base)).rejects.toThrow(/format 6/);
    // Not even when what is stored is otherwise the same.
    await expect(r.save(st.project, st.revision)).rejects.toThrow(/format 6/);
    expect(differing(before)).toEqual([]);
  });

  it('stops recovery: an old journal is not played, or set aside, in a newer folder', async () => {
    const was = text('signals.json');
    newer();
    write('.icd-journal.json', { direction: 'forward', files: { 'signals.json': { before: was, after: '[]' } } });
    const before = everything();
    await expect(repo().load()).rejects.toThrow(/format 6/);
    await expect(repo().save(sampleProject(), EMPTY)).rejects.toThrow(/format 6/);
    expect(differing(before)).toEqual([]);
  });

  it.each([
    ['says so', (): Json => ({ format: 6, direction: 'forward', files: { 'signals.json': { before: text('signals.json'), after: '[]' } } })],
    ['holds a newer project.json', (): Json => ({ direction: 'forward', files: { 'project.json': { before: text('project.json'), after: text('project.json').replace('"formatVersion": 5', '"formatVersion": 6') } } })],
    ['has files unknown here', (): Json => ({ format: 6, direction: 'forward', files: { 'power.json': { before: null, after: '[]' } } })],
  ])('stops recovery of an interrupted save by a newer version, when its journal %s', async (_what, journal) => {
    write('.icd-journal.json', journal());
    const before = everything();
    await expect(repo().load()).rejects.toThrow(/format 6/);
    await expect(repo().save(editSignal(sampleProject()), EMPTY)).rejects.toThrow(/format 6/);
    expect(differing(before)).toEqual([]);
  });

  it('is unknown while project.json cannot be read, so nothing is recovered until it can', async () => {
    write('.icd-journal.json', { direction: 'forward', files: { 'signals.json': { before: text('signals.json'), after: '[]\n' } } });
    const good = text('project.json');
    writeFileSync(join(dir, 'project.json'), '<<<<<<< HEAD\n' + good);
    const before = everything();
    await expect(repo().load()).rejects.toThrow(/project\.json is not valid JSON/);
    expect(differing(before)).toEqual([]);
    writeFileSync(join(dir, 'project.json'), good);
    expect((await repo().load())!.project.signals).toEqual([]);
    expect(existsSync(join(dir, '.icd-journal.json'))).toBe(false);
  });

  it('protects a newer folder from an unsaved draft, on Save, on closing and on reopening', async () => {
    const posts: ToWebview[] = [];
    const errors: string[] = [];
    let reopened = 0;
    const h = new SessionHost(() => repo(), { post: (m) => posts.push(m), ask: async () => 'Save', error: (m) => errors.push(m), show: () => {}, reopen: () => { reopened += 1; } }, { known: 'me', need: async () => 'me' });
    await h.start({ kind: 'folder', path: dir });
    const { session, revision } = posts.find((m) => m.type === 'project')!;
    const project = editSignal(sampleProject());
    await h.receive({ type: 'draft', session, version: 1, base: revision, project });
    newer();
    const before = everything();
    await h.receive({ type: 'save', session, version: 1, base: revision, project });
    expect(posts[posts.length - 1]).toMatchObject({ type: 'saveFailed', message: expect.stringMatching(/format 6/) });
    expect(h.unsaved).toBe(true);
    await h.closed();
    expect(errors[0]).toMatch(/not saved.*format 6/);
    expect(reopened).toBe(1);
    await h.start({ kind: 'folder', path: dir });
    expect(posts[posts.length - 1]).toMatchObject({ type: 'error', message: expect.stringMatching(/format 6/) });
    expect(differing(before)).toEqual([]);
  });
});

describe('numbers that JSON has no way to write', () => {
  it.each([NaN, Infinity, -Infinity])('%s stops the save and names the record', async (bad) => {
    const r = repo();
    const st = (await r.load())!;
    const before = everything();
    const id = st.project.signals[1].id;
    const p = { ...st.project, signals: st.project.signals.map((s, i) => (i === 1 ? { ...s, latencyMs: bad } : s)) };
    await expect(r.save(p, st.revision)).rejects.toThrow(new RegExp(`${id}.*latencyMs`));
    expect(differing(before)).toEqual([]);
  });
  it('stops a project with a whole collection missing', async () => {
    const r = repo();
    const st = (await r.load())!;
    const before = everything();
    const { buses: _gone, ...rest } = st.project;
    await expect(r.save(rest as Project, st.revision)).rejects.toThrow(/Nothing was written.*no "buses"/);
    expect(differing(before)).toEqual([]);
  });
  it('stops a project that could not be read back, as after such a number was turned into null on the way here', async () => {
    const r = repo();
    const st = (await r.load())!;
    const before = everything();
    const f = st.project.realizations[0].frames[0];
    const p = JSON.parse(JSON.stringify(st.project)) as Project;
    p.realizations[0].frames[0].rateHz = null as unknown as number;
    await expect(r.save(p, st.revision)).rejects.toThrow(new RegExp(`${f.id}.*rateHz.*null`));
    expect(differing(before)).toEqual([]);
  });
});
