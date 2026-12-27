// @vitest-environment node
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { deltaOf, fromText, toText, withDelta } from '../src/core/delta';
import { KeptEdits, type KeptEditsOptions, type Unsaved } from '../src/extension/keptEdits';
import { changeLines, timeText } from '../src/extension/keptWords';
import { SessionHost } from '../src/extension/session';
import { FORMAT } from '../src/storage/jsonFiles';
import { replaceFile } from '../src/storage/jsonRepository';
import { labelOf, type DatabaseLocation, type Location } from '../src/storage/location';
import type { ToWebview } from '../src/storage/messages';
import { toSend } from '../src/core/stored/records';
import type { ProjectRepository } from '../src/storage/repository';
import { UnreachableError } from '../src/storage/repository';
import { exampleProject, sampleProject } from '../src/webview/model/sample';
import { withDiscreteName } from '../src/core/discreteVariables';
import type { Project } from '../src/core/model/types';
import { largeProject } from './largeProject';
import { checked, readProject } from './present';
import { jsonStorage, memoryStorage, type Storage } from './storages';

/* Issue #257: edits that are not saved outlive a reload, a restart and a crash of the window. A window is a SessionHost with a KeptEdits; one that crashes is just not used any more. */

const plain = (v: unknown) => JSON.parse(JSON.stringify(v));
const S1 = 'ICD-SIG-0611';
const S2 = 'ICD-SIG-0613';
const described = (p: Project, id: string, description: string): Project => ({ ...p, signals: p.signals.map((s) => (s.id === id ? { ...s, description } : s)) });
const said = (p: Project, id: string) => p.signals.find((s) => s.id === id)!.description;

let dir: string;
let windows: KeptEdits[];
let failures: string[];
const files = () => (existsSync(dir) ? readdirSync(dir).sort() : []);
const sets = () => files().filter((n) => /^[^.]+\.json$/.test(n));
const setOf = (n = sets()[0]) => JSON.parse(readFileSync(join(dir, n), 'utf8'));
const rewrite = (n: string, change: (v: any) => void) => { const v = setOf(n); change(v); writeFileSync(join(dir, n), JSON.stringify(v)); };
/** All of them run in this process, so a test says which of the others is alive. */
const ended = 1;
const keeper = (options: Partial<KeptEditsOptions> = {}) => { const k = new KeptEdits(dir, { quietMs: 5, mostMs: 40, waitMs: 150, onError: (e) => failures.push(e.message), alive: () => false, ...options }); windows.push(k); return k; };

beforeEach(() => { dir = join(mkdtempSync(join(tmpdir(), 'icd-kept-')), 'unsaved'); windows = []; failures = []; });
afterEach(async () => { for (const k of windows) await k.dispose(); rmSync(join(dir, '..'), { recursive: true, force: true }); });

describe('a delta', () => {
  const back = (a: unknown, b: unknown) => { const d = deltaOf(a, b); return d ? withDelta(plain(a), fromText(toText(d)) as typeof d) : a; };
  it('gives back exactly what it was made of, whatever was added, removed, moved or repeated', () => {
    let seed = 7;
    const dice = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
    const value = (depth: number): unknown => {
      const kind = dice(depth ? 7 : 4);
      if (kind < 2) return dice(5);
      if (kind === 2) return ['a', '', 'b', null, true][dice(5)];
      if (kind === 3) return [];
      if (kind === 4) return Object.fromEntries(Array.from({ length: dice(4) }, () => ['xyzw'[dice(4)], value(depth - 1)]));
      return Array.from({ length: dice(6) }, () => (dice(3) ? { id: `R${dice(6)}`, v: value(depth - 1) } : value(depth - 1)));
    };
    const changed = (v: unknown): unknown => {
      if (Array.isArray(v)) { const xs = v.filter(() => dice(5)).map((x) => (dice(4) ? x : changed(x))); if (!dice(3)) xs.splice(dice(xs.length + 1), 0, value(1)); if (!dice(4)) xs.reverse(); return xs; }
      if (typeof v === 'object' && v !== null) return Object.fromEntries(Object.entries(v).filter(() => dice(6)).map(([k, x]) => [k, dice(2) ? x : changed(x)]));
      return dice(2) ? v : value(1);
    };
    for (let i = 0; i < 4000; i++) { const a = value(4); const b = changed(a); expect(back(a, b)).toEqual(b); }
  });
  it('is small for a small edit of a large project, and there is none for no edit', () => {
    const p = toSend(readProject(plain(largeProject(60))));
    const edited = toSend(described(readProject(plain(largeProject(60))), S1, 'other'));
    expect(deltaOf(p, plain(p))).toBeUndefined();
    expect(toText(deltaOf(p, edited)).length).toBeLessThan(300);
    expect(deltaOf([{ id: 'a', long: 'x', n: 1 }], [{ id: 'a', long: 'x', n: 2 }])).toEqual({ l: [{ at: 0, d: { o: { n: { v: 2 } } } }] });
    expect(back(p, edited)).toEqual(edited);
  });
  it('carries numbers that JSON has none for', () => {
    expect(back({ a: 1, b: 2 }, { a: NaN, b: -Infinity })).toEqual({ a: NaN, b: -Infinity });
  });
});

describe.each([['in files', jsonStorage], ['in memory', memoryStorage]])('unsaved edits of a project kept %s', (_kind, make) => {
  let stores: Storage[];
  let asked: { message: string; detail: string; choices: string[] }[];
  let answers: (string | undefined)[];
  let A: string;
  let B: string;
  const create = (p?: Project) => { const s = make(); if (p) s.put(p); stores.push(s); return s.path; };
  const store = (path: string) => stores.find((s) => s.path === path)!;
  const at = (path: string): Location => ({ kind: 'folder', path });
  let wrap: (r: ProjectRepository) => ProjectRepository;
  /** Holds back the answer to a question. */
  let gate: Promise<void> | undefined;

  function window(k = keeper()) {
    const posts: ToWebview[] = [];
    const errors: string[] = [];
    const h = new SessionHost((l) => checked(wrap(store(labelOf(l)).open())), {
      post: (m) => posts.push(m), ask: async (message, detail, ...choices) => { asked.push({ message, detail, choices }); await gate; return answers.shift(); },
      error: (m) => errors.push(m), show: () => {}, reopen: () => {},
    }, { known: 'me', need: async () => 'me' }, undefined, k);
    const last = <T extends ToWebview['type']>(type: T) => posts.filter((m): m is Extract<ToWebview, { type: T }> => m.type === type).pop();
    let version = 0;
    const edit = async (change: (p: Project) => Project) => {
      const { session, revision } = last('project')!;
      await h.receive({ type: 'draft', session, version: ++version, base: revision, project: change(h.shown!.project) });
    };
    const save = async () => { const { session, revision } = last('project')!; if (last('restore')) version = Math.max(version, 1); await h.receive({ type: 'save', session, version, base: revision, project: h.shown!.project }); };
    return { h, k, posts, errors, last, edit, save, kinds: () => posts.map((m) => (m.type === 'project' ? m.reason : m.type)) };
  }
  /** A window with one edit, that ended without being asked anything. */
  async function crashed(path = A, id = S1, text = 'mine') {
    const w = window();
    await w.h.start(at(path));
    await w.edit((p) => described(p, id, text));
    await w.k.flush();
    // It writes no more: the test holds its files against what the next window does.
    w.k.hold = () => {};
    return w;
  }
  beforeEach(() => { gate = undefined; stores = []; asked = []; answers = []; wrap = (r) => r; A = create(sampleProject()); B = create({ ...sampleProject(), baselineLabel: 'B' }); });
  afterEach(() => stores.forEach((s) => s.dispose()));

  it('are offered to the next window with what they are, and put back when that is chosen', async () => {
    await crashed();
    const before = store(A).held();
    const w = window();
    answers = ['Restore'];
    await w.h.start(at(A));
    expect(asked).toEqual([{ message: expect.stringMatching(/^Edits from \d\d:\d\d were not saved\.$/), detail: expect.stringContaining('Signal [Calibrated Airspeed]: '), choices: ['Restore', 'Discard'] }]);
    expect(asked[0].detail).toContain(`They belong to ${A}.`);
    expect(asked[0].detail).not.toContain('has changed since');
    expect(w.kinds()).toEqual(['load', 'restore']);
    expect(said(w.h.shown!.project, S1)).toBe('mine');
    expect(w.h.unsaved).toBe(true);
    expect(store(A).held()).toEqual(before);
    await w.save();
    expect(w.last('saved')).toBeTruthy();
    await w.k.flush();
    expect(files()).toEqual([]);
  });
  it('are not applied before there is an answer, and Cancel asks again the next time', async () => {
    await crashed();
    for (let i = 0; i < 2; i++) {
      const w = window();
      await w.h.start(at(A));
      expect(asked).toHaveLength(i + 1);
      expect([w.kinds(), w.h.unsaved, said(w.h.shown!.project, S1)]).toEqual([['load'], false, said(sampleProject(), S1)]);
      await w.k.flush();
      expect(sets()).toHaveLength(1);
    }
  });
  it('are gone after Discard', async () => {
    await crashed();
    const w = window();
    answers = ['Discard'];
    await w.h.start(at(A));
    expect(w.h.unsaved).toBe(false);
    expect(files()).toEqual([]);
    await window().h.start(at(A));
    expect(asked).toHaveLength(1);
  });
  it('survive another crash right after they were put back, and with what was edited since', async () => {
    await crashed();
    answers = ['Restore', 'Restore', 'Restore'];
    const second = window();
    second.k.hold = () => {};
    await second.h.start(at(A));
    expect(said(second.h.shown!.project, S1)).toBe('mine');
    const third = window();
    await third.h.start(at(A));
    await third.edit((p) => described(p, S2, 'later'));
    await third.k.flush();
    third.k.hold = () => {};
    expect(files()).toHaveLength(2);
    const fourth = window();
    await fourth.h.start(at(A));
    expect([S1, S2].map((id) => said(fourth.h.shown!.project, id))).toEqual(['mine', 'later']);
  });
  it('stay on disk while the page loads, which says at first that nothing is unsaved', async () => {
    await crashed();
    const w = window();
    answers = ['Restore'];
    await w.h.start(at(A));
    const { session, revision } = w.last('project')!;
    await w.h.receive({ type: 'draft', session, version: 0, base: revision });
    await w.k.flush();
    expect([w.h.unsaved, sets().length]).toEqual([true, 1]);
    // Undo of what was put back is another matter.
    await w.h.receive({ type: 'draft', session, version: 2, base: revision });
    await w.k.flush();
    expect(files()).toEqual([]);
  });
  it('are brought together with what others stored since', async () => {
    await crashed();
    store(A).put(described(sampleProject(), S2, 'theirs'));
    const w = window();
    answers = ['Restore'];
    await w.h.start(at(A));
    expect(asked[0].detail).toContain('What is stored has changed since');
    // The version that was edited, the edits, and then what is stored: the workbench combines them as it does while it is open.
    expect(w.kinds()).toEqual(['load', 'restore', 'external']);
    const [load, , external] = w.posts as [any, any, any];
    expect([said(readProject(load.project), S2), said(readProject(external.project), S2)]).toEqual([said(sampleProject(), S2), 'theirs']);
  });
  it('are kept when the project cannot be read, and offered once it can', async () => {
    await crashed();
    let down = true;
    let come: ((s: any) => void) | undefined;
    wrap = (r) => ({ load: async () => { if (down) throw new UnreachableError('No connection.'); return r.load(); }, save: (...x) => r.save(...x), watch: (on) => { come = on; return { dispose: () => {} }; } });
    const w = window();
    answers = ['Restore'];
    await w.h.start(at(A));
    expect(asked).toEqual([]);
    expect(sets()).toHaveLength(1);
    down = false;
    const stored = await store(A).open().load();
    come!(stored); come!(stored);
    await expect.poll(() => w.kinds().slice(-2)).toEqual(['load', 'restore']);
    expect(asked).toHaveLength(1);
  });
  it('are never offered for another project', async () => {
    await crashed();
    const w = window();
    await w.h.start(at(B));
    await w.h.switchTo(undefined);
    expect(asked).toEqual([]);
    expect(sets()).toHaveLength(1);
    answers = ['Restore'];
    expect(await w.h.switchTo(at(A))).toBe(true);
    expect(asked).toHaveLength(1);
    expect(said(w.h.shown!.project, S1)).toBe('mine');
  });
  it('of an earlier run are dropped once its page has handed them over, and not offered again', async () => {
    const old = await crashed();
    const next = window();
    await next.k.dropRun(at(B), old.k.run);
    expect(sets()).toHaveLength(1);
    await next.k.dropRun(at(A), old.k.run);
    expect(files()).toEqual([]);
    await next.h.start(at(A));
    expect(asked).toEqual([]);
  });
  it('are offered one after the other, the latest first', async () => {
    await crashed(A, S1, 'first');
    const [first] = sets();
    await crashed(A, S2, 'second');
    rewrite(first, (v) => { v.time = '2020-01-02T03:04:00.000Z'; });
    asked = [];
    answers = ['Discard', 'Restore'];
    const w = window();
    await w.h.start(at(A));
    expect(asked.map((a) => /2020/.test(a.message))).toEqual([false, true]);
    expect(said(w.h.shown!.project, S1)).toBe('first');
  });
  it('are not offered when they were saved and only the note of it is missing', async () => {
    const w = await crashed();
    await w.save();
    expect(sets()).toHaveLength(1);
    const next = window();
    await next.h.start(at(A));
    expect(asked).toEqual([]);
    expect(files()).toEqual([]);
  });
  it('are gone from the disk once they are saved, undone, or given up at closing', async () => {
    const w = window();
    await w.h.start(at(A));
    await w.edit((p) => described(p, S1, 'a'));
    await expect.poll(() => files().length).toBe(2);
    const { session, revision } = w.last('project')!;
    await w.h.receive({ type: 'draft', session, version: 2, base: revision });
    await expect.poll(files).toEqual([]);
    await w.edit((p) => described(p, S1, 'b'));
    await w.k.flush();
    // While the question is open they stay, as the window can end with it.
    let answer = () => {};
    gate = new Promise((r) => { answer = r; });
    const open = w.h.closed();
    await expect.poll(() => asked.length).toBe(1);
    await w.k.flush();
    expect(sets()).toHaveLength(1);
    answer();
    await open;
    await w.k.flush();
    expect(sets()).toHaveLength(1);
    answers = ['Discard'];
    await w.h.closed();
    await w.k.flush();
    expect(files()).toEqual([]);
  });
  it('of a project without a place are kept too', async () => {
    const w = window();
    await w.h.start(undefined);
    await w.h.receive({ type: 'draft', session: 1, version: 1, base: 'empty', project: sampleProject() });
    await w.k.flush();
    w.k.hold = () => {};
    const next = window();
    answers = ['Restore'];
    await next.h.start(undefined);
    expect(asked[0].detail).toContain('no folder yet');
    expect(said(next.h.shown!.project, S1)).toBe(said(sampleProject(), S1));
    expect(next.h.unsaved).toBe(true);
  });
  it('that could not be saved as they are come back as they are', async () => {
    const w = window();
    await w.h.start(at(A));
    await w.edit((p) => ({ ...p, signals: p.signals.map((s) => (s.id === S1 ? { ...s, rateHz: NaN } : s)) }));
    await w.k.flush();
    w.k.hold = () => {};
    const next = window();
    answers = ['Restore'];
    await next.h.start(at(A));
    expect(next.h.shown!.project.signals.find((s) => s.id === S1)!.rateHz).toBeNaN();
  });
});

describe('the files of kept edits', () => {
  const at: DatabaseLocation = { kind: 'postgres', host: 'db.example.com', port: 5432, database: 'icd', user: 'ann', project: 'Wing' };
  const base = exampleProject();
  const unsaved = (text = 'mine', where: Location = at): Unsaved => ({ at: where, base: 'r1', stored: base, project: described(base, S1, text) });
  async function left(u = unsaved(), k = keeper()) { k.hold(() => u); await k.flush(); await k.dispose(); (k as any).own = undefined; return k; }

  it('do not say which database they are of, nor who uses it', async () => {
    await left();
    for (const n of files()) for (const secret of ['db.example.com', 'ann"', 'postgres', 'Wing']) expect(n + readFileSync(join(dir, n), 'utf8')).not.toContain(secret);
    expect(await keeper().find(at)).toMatchObject([{ edits: { at, base: 'r1' } }]);
    for (const other of [{ ...at, project: 'Tail' }, { ...at, host: 'x' }, { ...at, user: 'bob' }, { kind: 'folder' as const, path: 'Wing' }, undefined]) expect(await keeper().find(other)).toEqual([]);
  });
  it('are written soon after an edit, not at each, and never later than some seconds while someone types on', async () => {
    let writes: string[] = [];
    const k = keeper({ quietMs: 60, mostMs: 200, replace: async (f, t) => { writes.push(f); await replaceFile(f, t); } });
    const began = Date.now();
    for (let i = 0; Date.now() - began < 500; i++) { const u = unsaved(`${i}`); k.hold(() => u); await new Promise((r) => setTimeout(r, 10)); }
    const changes = writes.filter((f) => !f.includes('.stored'));
    expect(changes.length).toBeGreaterThanOrEqual(1);
    expect(changes.length).toBeLessThanOrEqual(4);
    await k.flush();
    // The version that was edited is written once.
    expect(writes.filter((f) => f.includes('.stored'))).toHaveLength(1);
    expect(files()).toHaveLength(2);
  });
  it('are whole or not there: a write that breaks off leaves the edits from before', async () => {
    let broken = false;
    const k = keeper({ replace: async (f, t) => { if (broken) { writeFileSync(join(dir, '.icd-tmp-x'), t.slice(0, 20)); throw new Error('disk full'); } await replaceFile(f, t); } });
    k.hold(() => unsaved('first')); await k.flush();
    broken = true;
    k.hold(() => unsaved('second')); await k.flush();
    k.hold(() => unsaved('third')); await k.flush();
    expect(failures).toEqual(['disk full']);
    expect((await keeper().find(at)).map((f) => said(f.edits!.project, S1))).toEqual(['first']);
    broken = false;
    k.hold(() => unsaved('fourth')); await k.flush();
    expect((await keeper().find(at)).map((f) => said(f.edits!.project, S1))).toEqual(['fourth']);
  });
  it('without the version they were made on are no set, and nothing is offered before that is there', async () => {
    let n = 0;
    const k = keeper({ replace: async (f, t) => { if (++n === 2) throw new Error('ended'); await replaceFile(f, t); } });
    k.hold(() => unsaved()); await k.flush();
    expect(files().map((f) => f.includes('.stored'))).toEqual([true]);
    expect(await keeper().find(at)).toEqual([]);
  });
  it('of a newer version are said to be there, and left alone', async () => {
    await left();
    for (const change of [(v: any) => { v.format = 2; v.generator = 'ICD Workbench 9.0'; }, (v: any) => { v.format = 1; v.projectFormat = FORMAT + 1; }]) {
      rewrite(sets()[0], change);
      const before = files().map((n) => readFileSync(join(dir, n), 'utf8'));
      const [f] = await keeper().find(at);
      expect([f.edits, f.problem]).toEqual([undefined, expect.stringMatching(/newer version, ICD Workbench 9\.0/)]);
      expect(files().map((n) => readFileSync(join(dir, n), 'utf8'))).toEqual(before);
    }
  });
  it('are of format 6 where the edits, or what they were made on, have a variable of a discrete or a list of names', async () => {
    const plain = unsaved();
    const discrete = (p: Project) => withDiscreteName(p, 'FCC-A', p.discreteLinks[0].discretes[0].id, { variable: 'x' });
    const listed = (p: Project) => ({ ...p, symbolLists: [{ id: 'ICD-TGT-0001', file: 'a.csv', read: '2026-01-02', symbols: [{ name: 'a' }] }] });
    const formatOf = async (u: Unsaved) => {
      const k = keeper();
      k.hold(() => u); await k.flush();
      const { projectFormat } = JSON.parse(readFileSync(join(dir, sets()[0]), 'utf8'));
      k.hold(() => undefined); await k.flush();
      return projectFormat;
    };
    expect(await formatOf(plain)).toBe(5);
    for (const f of [discrete, listed]) {
      expect(await formatOf({ ...plain, project: f(plain.project) })).toBe(6);
      expect(await formatOf({ ...plain, stored: f(plain.stored!) })).toBe(6);
    }
  });
  it('say by name what of format 7 they hold, and one with a name that is not known is left alone', async () => {
    const k = keeper();
    const u = unsaved();
    k.hold(() => ({ ...u, project: { ...u.project, releasePolicy: { form: 1 } } })); await k.flush();
    const { projectFormat, projectNeeds } = JSON.parse(readFileSync(join(dir, sets()[0]), 'utf8'));
    expect([projectFormat, projectNeeds]).toEqual([7, ['release-policy']]);
    k.hold(() => undefined); await k.flush();
    await left();
    rewrite(sets()[0], (v) => { v.projectFormat = 7; v.projectNeeds = ['release-policy', 'later']; v.generator = 'ICD Workbench 9.0'; });
    const before = files().map((n) => readFileSync(join(dir, n), 'utf8'));
    const [f] = await keeper().find(at);
    expect([f.edits, f.problem]).toEqual([undefined, expect.stringMatching(/newer version, ICD Workbench 9\.0/)]);
    expect(files().map((n) => readFileSync(join(dir, n), 'utf8'))).toEqual(before);
  });
  it('of an older format are brought up to date', async () => {
    await left();
    rewrite(sets()[0], (v) => { v.projectFormat = FORMAT - 1; });
    expect((await keeper().find(at)).map((f) => said(f.edits!.project, S1))).toEqual(['mine']);
  });
  it('that are damaged are said once, and not thrown away', async () => {
    await left();
    writeFileSync(join(dir, sets()[0]), '{"format": 1, "del');
    // Older than what is cleared away: it belongs to the edits that could not be read.
    const old = new Date(Date.now() - 2 * 86_400_000);
    for (const n of files()) utimesSync(join(dir, n), old, old);
    const [f] = await keeper().find(at);
    expect(f.problem).toMatch(/could not be read, and stay in .*\.unreadable/);
    expect(await keeper().find(at)).toEqual([]);
    expect(files().filter((n) => n.endsWith('.unreadable'))).toHaveLength(1);
    expect(files().filter((n) => n.endsWith('.stored.json'))).toHaveLength(1);
  });
  it('of a window that is still there are not offered to another one', async () => {
    const other = keeper({ beatMs: 20 });
    other.hold(() => unsaved()); await other.flush();
    rewrite(sets()[0], (v) => { v.pid = ended; });
    const k = keeper({ alive: () => true });
    expect(await k.find(at)).toEqual([]);
    // Nobody has touched the file for long.
    await other.dispose();
    const long = new Date(Date.now() - 60_000);
    utimesSync(join(dir, sets()[0]), long, long);
    expect(await k.find(at)).toHaveLength(1);
  });
  it('of a window that was killed are offered at once also when Windows has given its process number to another program', async () => {
    await left();
    rewrite(sets()[0], (v) => { v.pid = ended; });
    // Touched a moment ago, and by nobody from now on.
    const lately = new Date(Date.now() - 1000);
    utimesSync(join(dir, sets()[0]), lately, lately);
    expect(await keeper({ alive: () => true }).find(at)).toHaveLength(1);
  });
  it('are touched while their window is there, and written again when they have gone', async () => {
    const k = keeper({ beatMs: 20 });
    k.hold(() => unsaved()); await k.flush();
    const long = new Date(Date.now() - 60_000);
    utimesSync(join(dir, sets()[0]), long, long);
    await expect.poll(() => statSync(join(dir, sets()[0])).mtimeMs > Date.now() - 5000).toBe(true);
    for (const n of files()) rmSync(join(dir, n));
    await expect.poll(() => sets().length).toBe(1);
    expect((await keeper().find(at)).map((f) => said(f.edits!.project, S1))).toEqual(['mine']);
  });
  it('of the window before a reload are waited for, as it takes a moment to end', async () => {
    await left();
    rewrite(sets()[0], (v) => { v.pid = ended; });
    let alive = true;
    setTimeout(() => { alive = false; }, 60);
    expect(await keeper({ alive: () => alive, waitMs: 5000 }).find(at)).toHaveLength(1);
  });
  it('that came too late for their window are of none: offered at once, to any, and gone with nobody', async () => {
    const k = keeper();
    k.hold(() => unsaved()); await k.flush();
    const late = unsaved();
    const before = k.leave(late);
    await k.leave(late, before);
    // Those on screen stay as they are, and the second takes the place of the first.
    expect(sets()).toHaveLength(2);
    k.hold(() => undefined); await k.flush();
    const other = keeper({ alive: () => true, waitMs: 60_000 });
    await other.dropRun(at, k.run);
    expect((await other.find(at)).map((f) => said(f.edits!.project, S1))).toEqual(['mine']);
    const [f] = await other.find(at);
    await other.drop(f);
    expect(files()).toEqual([]);
  });
  it('are taken over by one window only', async () => {
    await left();
    const [one, two] = [keeper(), keeper()];
    const [[a], [b]] = [await one.find(at), await two.find(at)];
    expect([await one.adopt(a), await two.adopt(b)]).toEqual([true, false]);
    // From then on they carry its number, so that no other window offers them.
    rewrite(sets()[0], (v) => { v.pid = ended; });
    one.hold(() => a.edits); await one.flush();
    expect(setOf().pid).toBe(process.pid);
    expect(files()).toHaveLength(2);
  });
  it('that were left over by a crash in the middle of writing go after a day', async () => {
    await left();
    const old = new Date(Date.now() - 2 * 86_400_000);
    for (const n of ['0123456789abcdef-x-1.stored.json', '.icd-tmp-1']) { writeFileSync(join(dir, n), '{}'); utimesSync(join(dir, n), old, old); }
    writeFileSync(join(dir, '0123456789abcdef-x-2.stored.json'), '{}');
    const used = files().find((n) => n.endsWith('.stored.json') && !n.startsWith('0123'))!;
    utimesSync(join(dir, used), old, old);
    await keeper().find(undefined);
    expect(files()).toEqual(expect.arrayContaining([used, '0123456789abcdef-x-2.stored.json']));
    expect(files()).toHaveLength(3);
  });
});

describe('the words about kept edits', () => {
  it('name the time, with the day when it is not today', () => {
    const now = new Date(2026, 11, 24, 18, 0);
    expect(timeText(new Date(2026, 11, 24, 9, 5), now)).toBe('09:05');
    expect(timeText(new Date(2026, 11, 23, 14, 5), now)).toBe('23 December 2026, 14:05');
  });
  it('name a few records, the number of the others, and what is not design', () => {
    const p = exampleProject();
    const many = { ...p, signals: p.signals.map((s) => ({ ...s, description: 'x' })), commitDraft: 'words' } as Project;
    const lines = changeLines({ base: 'r', stored: p, project: many });
    expect(lines).toHaveLength(8);
    expect(lines[0]).toMatch(/^Signal \[.*\]: \w+$/);
    expect(lines[6]).toBe(`And ${p.signals.length - 6} more records`);
    expect(lines[7]).toBe('Also the text of the next commit');
  });
});
