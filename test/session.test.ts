// @vitest-environment node
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SessionHost } from '../src/extension/session';
import { labelOf, type Location } from '../src/storage/location';
import type { ToWebview } from '../src/storage/messages';
import { ConflictError, UnreachableError, type ProjectRepository } from '../src/storage/repository';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';
import { jsonStorage, memoryStorage, type Storage } from './storages';
import { checked, readProject } from './present';

// The same tests with files and with a backend that has none, so that the session leans on nothing but the interface.
describe.each([['in files', jsonStorage], ['in memory', memoryStorage]])('a session on a project kept %s', (_kind, make) => {
const inFiles = make === jsonStorage;
let stores: Storage[];
let A: string;
let B: string;
let posts: ToWebview[];
let errors: string[];
let asked: string[][];
let details: string[];
let need: () => Promise<string | undefined>;
let answer: (choices: string[]) => string | undefined | Promise<string | undefined>;
let reopened: number;
/** What the editor keeps for the workspace. Outlives every host here. */
let kept: string | undefined;
let wrap: (path: string, r: ProjectRepository) => ProjectRepository;

const labelled = (baselineLabel: string): Project => ({ ...sampleProject(), baselineLabel });
/** A repository spread into an object literal, whatever its class keeps on the prototype. */
const bound = (r: ProjectRepository): ProjectRepository => ({ load: () => r.load(), save: (...given) => r.save(...given), others: r.others && (() => r.others!()) });
const checkedSample = () => readProject(JSON.parse(JSON.stringify(sampleProject())));
const store = (path: string) => stores.find((s) => s.path === path)!;
const create = (p?: Project) => { const s = make(); stores.push(s); if (p) s.put(p); return s.path; };
const at = (path: string): Location => ({ kind: 'folder', path });
const fill = (path: string, p: Project) => store(path).put(p);
const read = (path: string) => store(path).held();
const label = (path: string) => store(path).label();
const last = <T extends ToWebview['type']>(type: T) => posts.filter((m): m is Extract<ToWebview, { type: T }> => m.type === type).pop()!;

beforeEach(() => {
  stores = [];
  A = create(labelled('A'));
  B = create(labelled('B'));
  posts = []; errors = []; asked = []; details = []; need = async () => 'me'; reopened = 0; kept = undefined;
  answer = () => undefined;
  wrap = (_f, r) => r;
});
afterEach(() => stores.forEach((s) => s.dispose()));

const host = () => new SessionHost((l) => checked(wrap(labelOf(l), store(labelOf(l)).open())), {
  post: (m) => posts.push(m), ask: async (_m, detail, ...choices) => { details.push(detail); asked.push(choices); return answer(choices); },
  error: (m) => errors.push(m), show: () => {}, reopen: () => { reopened += 1; },
}, { known: 'me', need: () => need() }, { get: () => kept, set: (text) => { kept = text; } });

/** Opens A and leaves an unsaved edit in it. */
async function editing(folder = A) {
  const h = host();
  await h.start(at(folder));
  const { session, revision } = last('project');
  await h.receive({ type: 'draft', session, version: 1, base: revision, project: labelled('A edited') });
  return { h, session, base: revision };
}

describe('what is shown', () => {
  it('is the working copy with its unsaved edits, then what was saved, and nothing once closed', async () => {
    const h = host();
    expect(h.shown).toBeUndefined();
    await h.start(at(A));
    const { session, revision } = last('project');
    const before = h.shown!;
    expect(before.at).toEqual(at(A));
    expect(h.shown!.project).toBe(before.project);
    const edited = labelled('A edited');
    await h.receive({ type: 'draft', session, version: 1, base: revision, project: edited });
    expect(h.shown!.project).toBe(edited);
    await h.receive({ type: 'draft', session, version: 2, base: revision });
    expect(h.shown!.project).toBe(before.project);
    await h.closed();
    expect(h.shown).toBeUndefined();
  });

  it('is the other project after a switch', async () => {
    const h = host();
    await h.start(at(A));
    const a = h.shown!.project;
    await h.switchTo(at(B));
    expect(h.shown!.at).toEqual(at(B));
    expect(h.shown!.project).not.toBe(a);
  });
});

describe('saving', () => {
  it('confirms the exact version, and keeps a later edit unsaved', async () => {
    const { h, session, base } = await editing();
    const saving = h.receive({ type: 'save', session, version: 1, base, project: labelled('A edited') });
    await h.receive({ type: 'draft', session, version: 2, base, project: labelled('A edited twice') });
    await saving;
    expect(last('saved')).toMatchObject({ session, version: 1 });
    expect(label(A)).toBe('A edited');
    expect(h.unsaved).toBe(true);
    await h.receive({ type: 'draft', session, version: 3, base: last('saved').revision });
    expect(h.unsaved).toBe(false);
  });
  it('fails, and keeps warning, with no folder or a failed write', async () => {
    const h = host();
    await h.start(undefined);
    const { session, revision } = last('project');
    await h.receive({ type: 'save', session, version: 1, base: revision, project: labelled('x') });
    expect(last('saveFailed').message).toMatch(/No data folder is set/);
    expect(h.unsaved).toBe(true);

    wrap = (_f, r) => ({ load: () => r.load(), save: async () => { throw new Error('disk full'); } });
    const e = await editing();
    await e.h.receive({ type: 'save', session: e.session, version: 1, base: e.base, project: labelled('x') });
    expect(last('saveFailed')).toMatchObject({ version: 1, message: 'disk full' });
    expect(e.h.unsaved).toBe(true);
  });
  it('reports a conflict with what is stored now', async () => {
    const { h, session, base } = await editing();
    fill(A, labelled('someone else'));
    await h.receive({ type: 'save', session, version: 1, base, project: labelled('A edited') });
    expect(last('conflict').project!.baselineLabel).toBe('someone else');
    expect(label(A)).toBe('someone else');
    expect(h.unsaved).toBe(true);
  });
});

describe('trouble with the storage', () => {
  it('is told once, and again when it is over', async () => {
    let fail = (_e: Error) => {};
    let fine = (_read: boolean) => {};
    let away = false;
    wrap = (_f, r) => ({ ...bound(r), save: async (p, b) => { if (away) throw new UnreachableError('no answer'); return r.save(p, b); }, watch: (_on, onError, onFine) => { fail = onError; fine = onFine!; return { dispose() {} }; } });
    const { h, session, base } = await editing();
    posts = [];
    const told = () => posts.flatMap((m) => (m.type === 'storage' ? [m.trouble ?? 'over'] : []));
    fail(new UnreachableError('no answer'));
    fail(new UnreachableError('no answer'));
    expect(told()).toEqual([{ offline: true, message: 'no answer' }]);
    fine(false);
    expect(told().slice(1)).toEqual(['over']);
    // That it answers does not mean that what it holds can be used.
    fail(new Error('damaged'));
    fine(false);
    expect(told().slice(2)).toEqual([{ offline: false, message: 'damaged' }]);
    fine(true);
    expect(told().slice(3)).toEqual(['over']);
    away = true;
    const save = () => h.receive({ type: 'save', session, version: 1, base, project: labelled('A edited') });
    await save();
    expect([told().length, h.unsaved, last('saveFailed').message]).toEqual([5, true, 'no answer']);
    away = false;
    await save();
    expect([told().at(-1), h.unsaved, last('saved').version]).toEqual(['over', false, 1]);
  });
});

describe('changing folder', () => {
  it('offers to save to A first, and leaves B untouched', async () => {
    const { h } = await editing();
    const before = read(B);
    answer = () => 'Save';
    expect(await h.switchTo(at(B))).toBe(true);
    expect(asked).toEqual([['Save', 'Discard']]);
    expect(label(A)).toBe('A edited');
    expect(read(B)).toEqual(before);
    expect(last('project')).toMatchObject({ folder: B, reason: 'load' });
    expect(h.unsaved).toBe(false);
  });
  it('discards, or stays put', async () => {
    const { h } = await editing();
    const [a, b] = [read(A), read(B)];
    expect(await h.switchTo(at(B))).toBe(false);
    expect(h.location).toEqual(at(A));
    expect(h.unsaved).toBe(true);
    answer = () => 'Discard';
    expect(await h.switchTo(at(B))).toBe(true);
    expect(read(A)).toEqual(a);
    expect(read(B)).toEqual(b);
  });
  it('stays on A when B cannot be read, and never writes to B', async () => {
    const { h, session, base } = await editing();
    if (inFiles) writeFileSync(join(B, 'signals.json'), '{"oops":');
    else store(B).spoil('signals', { oops: 1 });
    const before = read(B);
    expect(await h.switchTo(at(B))).toBe(false);
    expect(errors[0]).toMatch(inFiles ? /was not opened, and has not been changed.*signals\.json is not valid JSON/ : /was not opened, and has not been changed.*signals: expected a list/);
    await h.receive({ type: 'save', session, version: 1, base, project: labelled('A edited') });
    expect(label(A)).toBe('A edited');
    expect(read(B)).toEqual(before);
  });
  it('stays on A when saving to it fails', async () => {
    wrap = (f, r) => (f === A ? { load: () => r.load(), save: async () => { throw new Error('disk full'); } } : r);
    const { h } = await editing();
    answer = () => 'Save';
    expect(await h.switchTo(at(B))).toBe(false);
    expect(h.location).toEqual(at(A));
    expect(h.unsaved).toBe(true);
    expect(errors[0]).toMatch(/disk full/);
  });
  it('opens an empty B without writing to it, and refuses a late save from A', async () => {
    const empty = create();
    const nothing = read(empty);
    const { h, session, base } = await editing();
    answer = () => 'Discard';
    expect(await h.switchTo(at(empty))).toBe(true);
    expect(last('project').project).toBeUndefined();
    await h.receive({ type: 'save', session, version: 1, base, project: labelled('A edited') });
    await h.receive({ type: 'draft', session, version: 2, base, project: labelled('A edited') });
    expect(last('saveFailed').session).toBe(session);
    expect(read(empty)).toEqual(nothing);
    expect(label(A)).toBe('A');
    expect(h.unsaved).toBe(false);
  });
  it('only the last of two quick switches wins, however slow the first', async () => {
    let release = () => {};
    wrap = (f, r) => (f === B ? { load: async () => { await new Promise<void>((d) => { release = d; }); return r.load(); }, save: (p, b) => r.save(p, b) } : r);
    const C = create(labelled('C'));
    const h = host();
    await h.start(at(A));
    const slow = h.switchTo(at(B));
    expect(await h.switchTo(at(C))).toBe(true);
    release();
    expect(await slow).toBe(false);
    expect(h.location).toEqual(at(C));
    expect(last('project').project!.baselineLabel).toBe('C');
  });
  it('stays on A when A is chosen again while B is still loading', async () => {
    let release = () => {};
    wrap = (f, r) => (f === B ? { load: async () => { await new Promise<void>((d) => { release = d; }); return r.load(); }, save: (p, b) => r.save(p, b) } : r);
    const { h, session, base } = await editing();
    const slow = h.switchTo(at(B));
    kept = 'draft';
    expect(await h.switchTo(at(A))).toBe(true);
    posts = [];
    release();
    expect(await slow).toBe(false);
    expect(h.location).toEqual(at(A));
    expect([posts, asked, errors]).toEqual([[], [], []]);
    expect(h.unsaved).toBe(true);
    const before = read(B);
    await h.receive({ type: 'save', session, version: 1, base, project: labelled('A edited') });
    expect(last('saved')).toMatchObject({ session, version: 1 });
    expect(label(A)).toBe('A edited');
    expect(read(B)).toEqual(before);
  });
  it('says nothing of a B that fails after A was chosen again', async () => {
    let fail = (_e: Error) => {};
    wrap = (f, r) => (f === B ? { load: () => new Promise((_d, reject) => { fail = reject; }), save: (p, b) => r.save(p, b) } : r);
    const { h } = await editing();
    const slow = h.switchTo(at(B));
    expect(await h.switchTo(at(A))).toBe(true);
    fail(new Error('B is broken'));
    expect(await slow).toBe(false);
    expect(errors).toEqual([]);
    expect(h.unsaved).toBe(true);
  });
  it('gives false for a refresh that a later choice overtook', async () => {
    let release = () => {};
    const h = host();
    await h.start(at(A));
    // The repository of A is open already, so hold the store itself.
    const s = (h as unknown as { active: { repository: ProjectRepository } }).active;
    const { load } = s.repository;
    s.repository.load = async () => { await new Promise<void>((d) => { release = d; }); return load(); };
    const slow = h.switchTo(at(A));
    expect(await h.switchTo(at(B))).toBe(true);
    release();
    expect(await slow).toBe(false);
    expect(h.location).toEqual(at(B));
  });
  it('treats the same folder as a refresh and keeps the edits', async () => {
    const { h, session } = await editing();
    fill(A, labelled('A from git'));
    expect(await h.switchTo(at(A))).toBe(true);
    expect(asked).toEqual([]);
    expect(last('project')).toMatchObject({ reason: 'external', session });
    expect(h.unsaved).toBe(true);
  });
});

/** Starts without a place and leaves an unsaved edit. */
async function homeless() {
  const h = host();
  await h.start(undefined);
  const { session, revision } = last('project');
  await h.receive({ type: 'draft', session, version: 1, base: revision, project: labelled('new') });
  posts = [];
  return { h, session, base: revision };
}
const SAVE = 'Save project here';
const DISCARD = 'Discard and open';

describe('a project started without a place', () => {
  it('is saved to an empty one, and only then opened there, in the same session', async () => {
    const empty = create();
    const order: string[] = [];
    wrap = (_f, r) => ({ ...bound(r), save: async (p, b) => { order.push(`save on ${b}, after ${posts.length} messages`); return r.save(p, b); } });
    const { h, session } = await homeless();
    answer = () => SAVE;
    expect(await h.switchTo(at(empty))).toBe(true);
    expect([asked, order, errors]).toEqual([[[SAVE, DISCARD]], ['save on empty, after 0 messages'], []]);
    expect(details[0]).toContain(empty);
    expect(h.location).toEqual(at(empty));
    expect(h.unsaved).toBe(false);
    expect(posts.map((m) => m.type)).toEqual(['savedAs']);
    expect(last('savedAs')).toMatchObject({ session, version: 1, folder: empty });
    // The next save goes on from there.
    await h.receive({ type: 'save', session, version: 2, base: last('savedAs').revision, project: labelled('next') });
    expect(last('saved')).toMatchObject({ session, version: 2 });
    const again = host();
    await again.start(at(empty));
    expect(last('project').project!.baselineLabel).toBe('next');
    expect(last('project').project!.signals).toEqual(checkedSample().signals);
    expect(last('project').project!.lastChanged!['baselineLabel'].by).toBe('me');
  });
  it('stays as it is, unsaved, when the question is dismissed', async () => {
    const empty = create();
    const nothing = read(empty);
    const { h } = await homeless();
    expect(await h.switchTo(at(empty))).toBe(false);
    expect([h.unsaved, h.location, posts, errors]).toEqual([true, undefined, [], []]);
    expect(read(empty)).toEqual(nothing);
  });
  it('stays as it is, unsaved, when the write fails, and can be saved after that', async () => {
    const empty = create();
    const nothing = read(empty);
    let full = true;
    wrap = (_f, r) => ({ ...bound(r), save: async (p, b) => { if (full) throw new Error('disk full'); return r.save(p, b); } });
    const { h } = await homeless();
    answer = () => SAVE;
    expect(await h.switchTo(at(empty))).toBe(false);
    expect(errors[0]).toMatch(/was not saved in .*disk full/);
    expect([h.unsaved, h.location, posts]).toEqual([true, undefined, []]);
    expect(read(empty)).toEqual(nothing);
    full = false;
    expect(await h.switchTo(at(empty))).toBe(true);
    expect(label(empty)).toBe('new');
  });
  it('is not written over a project that another program put there meanwhile', async () => {
    const empty = create();
    const { h } = await homeless();
    answer = () => { fill(empty, labelled('theirs')); return SAVE; };
    expect(await h.switchTo(at(empty))).toBe(false);
    expect(errors[0]).toMatch(/Another program put a project there/);
    expect([h.unsaved, h.location, posts]).toEqual([true, undefined, []]);
    expect(label(empty)).toBe('theirs');
  });
  it('is not offered to a place that holds a project', async () => {
    const before = read(B);
    const { h } = await homeless();
    expect(await h.switchTo(at(B))).toBe(false);
    expect(asked).toEqual([[DISCARD]]);
    expect(details[0]).toMatch(/holds a project already/);
    expect(h.unsaved).toBe(true);
    answer = () => DISCARD;
    expect(await h.switchTo(at(B))).toBe(true);
    expect(last('project')).toMatchObject({ reason: 'load', folder: B });
    expect(h.unsaved).toBe(false);
    expect(read(B)).toEqual(before);
  });
  it('is not lost when the place chosen cannot be read, not even after Discard', async () => {
    const empty = create();
    store(B).spoil('buses', null);
    const { h } = await homeless();
    expect(await h.switchTo(at(B))).toBe(false);
    expect(asked).toEqual([]);
    expect(errors[0]).toMatch(/was not opened, and has not been changed/);
    answer = () => { fill(empty, labelled('x')); store(empty).spoil('buses', null); return DISCARD; };
    expect(await h.switchTo(at(empty))).toBe(false);
    expect(h.unsaved).toBe(true);
  });
  it('needs a name, and is not written when another place was chosen while it was asked for', async () => {
    const empty = create();
    const nothing = read(empty);
    const { h } = await homeless();
    answer = () => SAVE;
    need = async () => undefined;
    expect(await h.switchTo(at(empty))).toBe(false);
    expect(errors[0]).toMatch(/no name was given/);
    expect(h.unsaved).toBe(true);
    let later: Promise<boolean> | undefined;
    need = async () => { later = h.switchTo(undefined); return 'me'; };
    expect(await h.switchTo(at(empty))).toBe(false);
    expect(await later).toBe(true);
    expect([h.unsaved, h.location, errors.length]).toEqual([true, undefined, 1]);
    expect(read(empty)).toEqual(nothing);
  });
  it('says where it went when another choice came while it was being written, and stays open and unsaved', async () => {
    const empty = create();
    const { h } = await homeless();
    wrap = (f, r) => (f === empty ? { ...bound(r), save: async (p, b) => { const revision = await r.save(p, b); await h.switchTo(undefined); return revision; } } : r);
    answer = () => SAVE;
    expect(await h.switchTo(at(empty))).toBe(false);
    expect(errors).toEqual([expect.stringMatching(/was stored in .*did not move there/)]);
    expect([h.unsaved, h.location, posts]).toEqual([true, undefined, []]);
    expect(label(empty)).toBe('new');
  });
  it('keeps an edit made while it was being saved, as unsaved', async () => {
    const empty = create();
    const { h, session, base } = await homeless();
    wrap = (_f, r) => ({ ...bound(r), save: async (p, b) => { await h.receive({ type: 'draft', session, version: 2, base, project: labelled('newer') }); return r.save(p, b); } });
    answer = () => SAVE;
    expect(await h.switchTo(at(empty))).toBe(true);
    expect(last('savedAs').version).toBe(1);
    expect(label(empty)).toBe('new');
    expect(h.unsaved).toBe(true);
    wrap = (_f, r) => r;
    answer = () => 'Save';
    await h.closed();
    expect(errors).toEqual([]);
    expect(label(empty)).toBe('newer');
  });
  it('is found again when it was stored although the answer was lost', async () => {
    const empty = create();
    wrap = (_f, r) => ({ ...bound(r), save: async (p, b) => { await r.save(p, b); throw new UnreachableError('It is not known whether it was stored.'); } });
    const { h } = await homeless();
    answer = () => SAVE;
    expect(await h.switchTo(at(empty))).toBe(false);
    expect(h.unsaved).toBe(true);
    expect(await h.switchTo(at(empty))).toBe(true);
    expect(asked).toHaveLength(1);
    expect(last('savedAs').folder).toBe(empty);
    expect(h.unsaved).toBe(false);
  });
  it.runIf(inFiles)('may go beside other files, which are named, and into a folder that has gone since', async () => {
    const [mixed, gone] = [create(), create()];
    writeFileSync(join(mixed, 'notes.txt'), 'mine');
    writeFileSync(join(mixed, '.hidden'), '');
    answer = () => SAVE;
    expect(await (await homeless()).h.switchTo(at(mixed))).toBe(true);
    expect(details[0]).toMatch(/other files.*notes\.txt/);
    expect(details[0]).not.toMatch(/hidden/);
    expect(read(mixed)).toMatchObject({ 'notes.txt': 'mine' });
    answer = () => { rmSync(gone, { recursive: true }); return SAVE; };
    expect(await (await homeless()).h.switchTo(at(gone))).toBe(true);
    expect(details[1]).not.toMatch(/other files/);
    expect(label(gone)).toBe('new');
  });
  it.runIf(inFiles)('is not written into a folder that holds part of a project by now', async () => {
    const empty = create();
    const { h } = await homeless();
    answer = () => { writeFileSync(join(empty, 'signals.json'), '[]'); return SAVE; };
    expect(await h.switchTo(at(empty))).toBe(false);
    expect(errors[0]).toMatch(/Nothing was written/);
    expect(read(empty)).toEqual({ 'signals.json': '[]' });
    expect(h.unsaved).toBe(true);
  });
});

describe('closing', () => {
  it('saves to the folder the edits belong to, even in the middle of a switch', async () => {
    let release = () => {};
    wrap = (f, r) => (f === B ? { load: async () => { await new Promise<void>((d) => { release = d; }); return r.load(); }, save: (p, b) => r.save(p, b) } : r);
    const { h } = await editing();
    const before = read(B);
    answer = () => 'Save';
    const moving = h.switchTo(at(B));
    await h.closed();
    release();
    expect(await moving).toBe(false);
    expect(label(A)).toBe('A edited');
    expect(read(B)).toEqual(before);
  });
  it('reopens on the version the edits were made on, then brings in what changed since', async () => {
    const { h } = await editing();
    fill(A, labelled('someone else'));
    answer = () => 'Save';
    await h.closed();
    expect(reopened).toBe(1);
    expect(label(A)).toBe('someone else');
    posts = [];
    await h.start(at(B));
    expect(posts.map((m) => (m.type === 'project' ? `${m.reason} ${m.project!.baselineLabel} ${m.folder === A}` : m.type === 'restore' ? `restore ${m.project.baselineLabel}` : m.type))).toEqual(['load A true', 'restore A edited', 'external someone else true']);
    expect(h.unsaved).toBe(true);
  });
  it('goes back to the workbench with the edits when the question is dismissed, by Cancel, Escape or its close box', async () => {
    const { h } = await editing();
    const before = read(A);
    answer = () => undefined;
    await h.closed();
    expect(asked[0]).toEqual(['Save', 'Discard']);
    expect(details[0]).toMatch(/Discard gives them up\. Cancel goes back to the workbench/);
    expect(reopened).toBe(1);
    expect(h.unsaved).toBe(true);
    posts = [];
    await h.start(at(A));
    expect(last('restore').project.baselineLabel).toBe('A edited');
    expect(read(A)).toEqual(before);
  });
  it('gives the edits up only when Discard is pressed', async () => {
    const { h } = await editing();
    const before = read(A);
    answer = () => 'Discard';
    await h.closed();
    expect([reopened, h.unsaved]).toEqual([0, false]);
    expect(read(A)).toEqual(before);
  });
  it('asks nothing when all is saved', async () => {
    const h = host();
    await h.start(at(A));
    await h.closed();
    expect(asked).toEqual([]);
  });
});

describe('edits that wait to be put back', () => {
  /** A was closed with unsaved edits and is opening again; its load takes until it is released. */
  async function reopening() {
    const { h } = await editing();
    answer = () => undefined;
    await h.closed();
    asked = []; posts = [];
    answer = () => undefined;
    return h;
  }
  const slowly = async (h: SessionHost, meanwhile: () => Promise<unknown>) => {
    let release = () => {};
    wrap = (f, r) => (f === A ? { ...bound(r), load: async () => { await new Promise<void>((d) => { release = d; }); return r.load(); } } : r);
    const starting = h.start(at(A));
    await meanwhile();
    release();
    await starting;
  };
  it('are not dropped when another folder is chosen while theirs is loading, but put back when that is cancelled', async () => {
    const h = await reopening();
    await slowly(h, async () => { expect(await h.switchTo(at(B))).toBe(false); expect(h.unsaved).toBe(true); });
    expect(asked).toEqual([['Save', 'Discard']]);
    expect(h.location).toEqual(at(A));
    expect(posts.map((m) => m.type)).toEqual(['project', 'restore']);
    expect(last('restore').project.baselineLabel).toBe('A edited');
    expect(h.unsaved).toBe(true);
  });
  it('are saved where they belong, or discarded, before the other folder opens', async () => {
    for (const [choice, stored] of [['Discard', 'A'], ['Save', 'A edited']]) {
      const h = await reopening();
      answer = () => choice;
      await slowly(h, async () => { expect(await h.switchTo(at(B))).toBe(true); });
      expect([label(A), label(B)]).toEqual([stored, 'B']);
      expect(posts.map((m) => m.type)).toEqual(['project']);
      expect([h.location, h.unsaved]).toEqual([at(B), false]);
      wrap = (_f, r) => r;
    }
  });
  it('stay when the other folder cannot be read, and when the same one is chosen', async () => {
    const h = await reopening();
    store(B).spoil('buses', null);
    let same: Promise<boolean> | undefined;
    await slowly(h, async () => { expect(await h.switchTo(at(B))).toBe(false); same = h.switchTo(at(A)); });
    expect(await same).toBe(true);
    expect(asked).toEqual([]);
    expect(posts.map((m) => m.type)).toEqual(['project', 'restore']);
    expect(h.unsaved).toBe(true);
  });
  it('are asked about when the workbench is closed again before they are back', async () => {
    const h = await reopening();
    answer = () => 'Save';
    await slowly(h, () => h.closed());
    expect(label(A)).toBe('A edited');
    expect([posts, h.unsaved]).toEqual([[], false]);
  });
  it('are put back once data that could not be read is mended, or asked about before another folder opens', async () => {
    const h = await reopening();
    store(A).spoil('buses', null);
    await h.start(at(A));
    expect(h.unsaved).toBe(true);
    expect(await h.switchTo(at(B))).toBe(false);
    expect(asked).toEqual([['Save', 'Discard']]);
    fill(A, labelled('A'));
    posts = [];
    await h.refresh();
    expect(posts.map((m) => m.type)).toEqual(['project', 'restore']);
    expect(last('restore').project.baselineLabel).toBe('A edited');
  });
  it('are put back when the webview starts again by itself', async () => {
    const { h } = await editing();
    posts = [];
    await h.start(at(A));
    expect(posts.map((m) => m.type)).toEqual(['project', 'restore']);
    expect(h.unsaved).toBe(true);
  });
  it('can go to a first folder that is chosen before the workbench is back', async () => {
    const empty = create();
    const { h } = await homeless();
    answer = () => undefined;
    await h.closed();
    answer = () => SAVE;
    expect(await h.switchTo(at(empty))).toBe(true);
    expect(label(empty)).toBe('new');
    expect(posts.map((m) => m.type)).toEqual(['project']);
    expect(h.unsaved).toBe(false);
  });
});

describe('the signal being added', () => {
  const types = () => posts.map((m) => m.type);
  it('is given back after the panel was closed or the window reloaded, once, and asks nothing', async () => {
    const h = host();
    await h.start(at(A));
    expect(types()).toEqual(['project']);
    await h.receive({ type: 'signalDraft', text: 'draft' });
    await h.closed();
    expect(asked).toEqual([]);
    for (const next of [h, host()]) {
      posts = [];
      await next.start(at(A));
      expect(types()).toEqual(['project', 'signalDraft']);
      expect(last('signalDraft')).toEqual({ type: 'signalDraft', session: last('project').session, text: 'draft' });
      await next.switchTo(at(B));
      expect(types()).toEqual(['project', 'signalDraft', 'project']);
    }
  });
  it('is gone once the webview says so, and is no unsaved edit', async () => {
    const h = host();
    await h.start(at(A));
    await h.receive({ type: 'signalDraft', text: 'draft' });
    expect(h.unsaved).toBe(false);
    await h.receive({ type: 'signalDraft' });
    await h.closed();
    posts = [];
    await h.start(at(A));
    expect(types()).toEqual(['project']);
  });
  it('comes after the unsaved edits it may rest on', async () => {
    const { h } = await editing();
    await h.receive({ type: 'signalDraft', text: 'draft' });
    fill(A, labelled('someone else'));
    answer = () => undefined;
    await h.closed();
    posts = [];
    await h.start(at(A));
    expect(types()).toEqual(['project', 'restore', 'project', 'signalDraft']);
  });
  it('waits until data that could not be read has been mended', async () => {
    kept = 'draft';
    store(A).spoil('buses', null);
    const h = host();
    await h.start(at(A));
    expect(types()).toEqual(['error']);
    fill(A, labelled('mended'));
    await h.refresh();
    expect(types().slice(-2)).toEqual(['project', 'signalDraft']);
    expect(kept).toBe('draft');
  });
});

it('shows nothing, and writes nothing, when the folder cannot be read at the start', async () => {
  store(A).spoil('buses', null);
  const before = read(A);
  const h = host();
  await h.start(at(A));
  expect(posts.map((m) => m.type)).toEqual(['error']);
  expect(last('error').message).toMatch(/buses(\.json)?: expected .*found null/);
  // No lock, and no other trace.
  expect(read(A)).toEqual(before);
  fill(A, labelled('mended'));
  await h.refresh();
  expect(last('project')).toMatchObject({ reason: 'load' });
  expect(last('project').project!.baselineLabel).toBe('mended');
});

it('posts nothing of a project with the wrong shape, however it came: opened, changed from outside, or in the way of a save', async () => {
  const wrong = { ...labelled('wrong'), signals: 'x' } as unknown as Project;
  let change: (() => void) | undefined;
  wrap = (_f, r) => ({ ...r, load: async () => ({ project: wrong, revision: 'w' }), save: async () => { throw new ConflictError({ project: wrong, revision: 'w' }); } });
  const h = host();
  await h.start(at(A));
  expect(posts.map((m) => m.type)).toEqual(['error']);
  expect(last('error').message).toMatch(/signals: expected a list, found string "x"/);

  wrap = (_f, r) => ({ load: () => r.load(), save: async () => { throw new ConflictError({ project: wrong, revision: 'w' }); }, watch: (on) => { change = () => on({ project: wrong, revision: 'w' }); return { dispose() {} }; } });
  const e = await editing();
  posts = [];
  change!();
  expect(errors[0]).toMatch(/last good version is still shown.*signals: expected a list/);
  await e.h.receive({ type: 'save', session: e.session, version: 1, base: e.base, project: labelled('mine') });
  // What is wrong with the storage was told when it was seen.
  expect(posts.map((m) => m.type)).toEqual(['storage', 'saveFailed']);
  expect(last('saveFailed').message).toMatch(/^Nothing was written.*signals: expected a list/);
  expect(e.h.unsaved).toBe(true);
});
});
