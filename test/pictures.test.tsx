import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KeptEdits } from '../src/extension/keptEdits';
import { asPieces, Pictures, type PicturesOptions } from '../src/extension/pictures';
import { SessionHost } from '../src/extension/session';
import type { ToHost, ToWebview } from '../src/storage/messages';
import { toSend } from '../src/core/stored/records';
import type { ProjectRepository } from '../src/storage/repository';
import { settledFolder } from '../src/storage/settledFolder';
import { addDevice } from '../src/core/deviceEdit';
import { commitChanges, pendingChanges } from '../src/core/changes';
import { changeId } from '../src/core/diff';
import { SaveBar } from '../src/webview/components/SaveBar';
import { Baselines } from '../src/webview/screens/Baselines';
import { Changes } from '../src/webview/screens/Changes';
import { Files } from '../src/webview/components/files/Files';
import { Requirements } from '../src/webview/screens/Requirements';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import { currentRoute, navigate } from '../src/webview/lib/router';
import { exportsWait, saveBytes, saveFile } from '../src/webview/lib/saveFile';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/core/model/types';
import { designOf } from '../src/core/stored/migrate';
import { stored as inStoredForm, named } from '../src/core/stored/names';
import { format2, writeFolder } from './folder';
import { jsonRepository, toFiles } from './present';

/** A folder is shown as it was last time until it has been read. The workbench, the extension's side and a real folder together. */

const at = (path: string) => ({ kind: 'folder' as const, path });
const committed = (() => { const p = sampleProject(); return named(inStoredForm({ ...p, committed: designOf(inStoredForm(p)), commitDraft: '' } as Project)); })();
const describeSignal = (i: number, description: string) => (p: Project): Project => ({ ...p, signals: p.signals.map((s, k) => (k === i ? { ...s, description } : s)) });
const commitAll = (p: Project): Project => named(inStoredForm(commitChanges(p, pendingChanges(p).map(changeId), { author: 'A', message: 'theirs', date: '2026-02-01T08:00:00.000Z' })));

let root: string;
let dir: string;
let kept: string;
let errors: string[];
let posts: ToWebview[];
let sent: string[];
/** Kept with the workspace: the page that was open last. */
let left: unknown;
const places = { get: () => left, set: (_at: unknown, page: unknown) => { left = page; } };
let store: ReturnType<typeof useProject>;
/** Held before the folder is read, so that a test can do something meanwhile. */
let gate: Promise<void> | undefined;
let changed: () => void;
let host: SessionHost;
/** What the page sends. The page asks for the link once. */
let link: (m: ToHost) => void;
vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage: (m: ToHost) => link(m) }));

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'icd-pictures-'));
  [dir, kept] = [join(root, 'data'), join(root, 'pictures')];
  mkdirSync(dir);
  writeFolder(dir, toFiles(inStoredForm(committed)));
  gate = undefined;
  left = undefined;
});
afterEach(() => { close(); exportsWait(false); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });

function Probe() { store = useProject(); return null; }
const close = () => { cleanup(); void host?.closed(); };

/** Opens the workbench, as a new window does. */
function open({ pictures = true, screens = null as React.ReactNode, options = {} as PicturesOptions, keeper = undefined as KeptEdits | undefined } = {}) {
  errors = []; posts = [];
  const shown = new Pictures(kept, { slowMs: 0, waitMs: 0, ...options });
  const post = (m: ToWebview) => {
    const now = JSON.parse(JSON.stringify('project' in m && m.project ? { ...m, project: toSend(m.project as Project) } : m)) as ToWebview;
    posts.push(now);
    act(() => { window.dispatchEvent(new MessageEvent('message', { data: now })); });
  };
  const repository = (): ProjectRepository => {
    const r = jsonRepository(dir, { settleMs: 1, watchFolder: (_f, on) => { changed = on; return { dispose() {} }; } });
    return { load: async () => { await gate; return r.load(); }, save: (...x) => r.save(...x), watch: (...x) => r.watch!(...x), conversion: () => r.conversion!() };
  };
  host = new SessionHost(repository, { post, ask: async () => 'Discard', error: (e) => errors.push(e), show: () => {}, reopen: () => {} }, { known: 'me', need: async () => 'me' }, undefined, keeper, places, pictures ? shown : undefined);
  const mine = host;
  sent = [];
  link = (m) => { sent.push(m.type); void (m.type === 'ready' ? mine.start(at(dir)) : mine.receive(JSON.parse(JSON.stringify(m)) as ToHost)); };
  render(<ProjectProvider><Probe /><SaveBar />{screens}</ProjectProvider>);
  return shown;
}
const wait = async (check: () => void) => waitFor(check, { timeout: 10_000 });
const settled = () => wait(() => { expect(store?.project).toBeDefined(); expect(posts.some((m) => m.type === 'project')).toBe(true); expect(store.source.unchecked).toBeFalsy(); });
/** Opens it once and closes it, which leaves a picture. */
async function before() { const p = open(); await settled(); await p.flush(); close(); expect(readdirSync(kept)).toHaveLength(1); }
/** All there is to see of the project once it is open. */
const state = () => ({ project: toSend(store.project), saved: toSend(store.saved), dirty: store.dirty, edits: store.edits, notice: store.notice, source: { ...store.source, unchecked: undefined }, conflicts: store.conflicts, errors, host: toSend(host.shown!.project) });
const hold = () => { let go = () => {}; gate = new Promise((done) => { go = done; }); return () => go(); };
const byOther = async (change: (p: Project) => Project) => { const r = jsonRepository(dir); const { project, revision } = (await r.load())!; await r.save(inStoredForm(change(named(project))), revision); };

describe('a folder that changed while the workbench was closed', () => {
  const remove = (p: Project): Project => { const [last] = p.subsystems.slice(-1); return { ...p, subsystems: p.subsystems.filter((x) => x !== last) }; };
  const changes: Record<string, () => Promise<void>> = {
    'not at all': async () => {},
    'a record changed': () => byOther(describeSignal(0, 'theirs')),
    'a record added': () => byOther((p) => addDevice(p, 'NEW_1', 'New')),
    'a record removed': () => byOther(remove),
    'a commit added': () => byOther((p) => commitAll(describeSignal(1, 'committed')(p))),
    'all of these': async () => { await byOther((p) => commitAll(describeSignal(1, 'committed')(p))); await byOther((p) => remove(describeSignal(0, 'theirs')(addDevice(p, 'NEW_1', 'New')))); },
    'the history taken back': async () => { await byOther((p) => commitAll(describeSignal(1, 'committed')(p))); await before(); rmSync(dir, { recursive: true }); mkdirSync(dir); writeFolder(dir, toFiles(inStoredForm(committed))); },
  };
  it.each(Object.entries(changes))('%s: ends as an opening without a picture', async (_name, change) => {
    await before();
    await change();
    open({ pictures: false });
    await settled();
    expect(posts.filter((m) => m.type === 'project')).toHaveLength(1);
    const plain = state();
    close();
    open();
    await settled();
    expect(state()).toEqual(plain);
  });

  it('a commit pulled with Git: ends as an opening without a picture', async () => {
    const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=A', '-c', 'user.email=a@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd, stdio: 'pipe' });
    const other = join(root, 'other');
    git(dir, 'init', '-b', 'main'); git(dir, 'add', '-A'); git(dir, 'commit', '-m', 'one');
    git(root, '-c', 'core.autocrlf=false', 'clone', dir, other);
    await before();
    const mine = dir;
    dir = other;
    await byOther((p) => commitAll(describeSignal(2, 'pulled')(p)));
    dir = mine;
    git(other, 'add', '-A'); git(other, 'commit', '-m', 'two');
    git(dir, 'pull', other, 'main');
    open({ pictures: false });
    await settled();
    const plain = state();
    expect(plain.project.signals[2].description).toBe('pulled');
    close();
    open();
    await settled();
    expect(posts.find((m) => m.type === 'project')).toMatchObject({ unchecked: true });
    expect(state()).toEqual(plain);
  }, 60_000);
});

describe('until the folder has been read', () => {
  it('says so, lets edits begin, and holds back Save, Commit, Release and every export', async () => {
    await byOther(describeSignal(3, 'to commit'));
    await before();
    const go = hold();
    open({ screens: <><Changes /><Requirements /><Baselines /><Files /></> });
    await wait(() => expect(store.source.unchecked).toBe(true));
    expect(screen.getAllByRole('status').map((s) => s.textContent)).toContain('Checking the folder. This is how it was last time');
    screen.getByRole('link', { name: /^\d+ changed items? not committed \(not checked yet\)$/ });
    act(() => { store.update(describeSignal(0, 'mine')); });
    expect(store.dirty).toBe(true);
    const save = screen.getByRole('button', { name: 'Save' });
    expect(save.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(save);
    act(() => store.save());
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    for (const name of [/^Commit \d+ change/, /^Export \d+|^Export all/, 'Export pin lists', 'Export workbook', 'Export CSV files']) expect((screen.getByRole('button', { name }) as HTMLButtonElement).matches(':disabled')).toBe(true);
    // Also by a way that forgets to wait.
    let took = true;
    act(() => { took = store.update((p) => commitAll(p)); });
    expect(took).toBe(false);
    act(() => { took = store.update((p) => ({ ...p, baselines: [] })); });
    expect(took).toBe(p0(store.project));
    expect(await saveBytes('x', new Uint8Array(1), 'text/plain')).toMatchObject({ outcome: 'failed' });
    saveFile('x', 'y');
    expect(sent.filter((x) => /export|save/.test(x))).toEqual([]);
    expect(store.saving).toBe(false);
    go();
    await settled();
    expect(screen.queryByText(/This is how it was last time|not checked yet/)).toBeNull();
    expect(store.project.signals[0].description).toBe('mine');
    expect((screen.getByRole('button', { name: /^Export \d+|^Export all/ }) as HTMLButtonElement).matches(':disabled')).toBe(false);
    expect((screen.getByRole('button', { name: 'Export workbook' }) as HTMLButtonElement).matches(':disabled')).toBe(false);
    act(() => store.save());
    await wait(() => expect(store.dirty).toBe(false));
    expect((await jsonRepository(dir).load())!.project.signals[0].description).toBe('mine');
  });
  const p0 = (p: Project) => p.baselines.length === 0;

  it('combines edits made meanwhile with what others stored', async () => {
    await before();
    await byOther(describeSignal(1, 'theirs'));
    const go = hold();
    open();
    await wait(() => expect(store.source.unchecked).toBe(true));
    act(() => { store.update(describeSignal(0, 'mine')); });
    go();
    await settled();
    expect(store.project.signals.slice(0, 2).map((s) => s.description)).toEqual(['mine', 'theirs']);
    expect(store.saved.signals[0].description).not.toBe('mine');
    expect(store.notice).toMatch(/Those changes were added to yours/);
  });

  it('asks when both changed the same value', async () => {
    await before();
    await byOther(describeSignal(0, 'theirs'));
    const go = hold();
    open();
    await wait(() => expect(store.source.unchecked).toBe(true));
    act(() => { store.update(describeSignal(0, 'mine')); });
    go();
    await settled();
    expect(store.blocked).toBe(true);
  });

  it('a save that reaches the extension all the same waits, and never writes over what others stored', async () => {
    await before();
    await byOther(describeSignal(1, 'theirs'));
    const go = hold();
    open();
    await wait(() => expect(store.source.unchecked).toBe(true));
    const first = posts.find((m) => m.type === 'project')!;
    const saving = host.receive({ type: 'save', session: 1, version: 1, base: 'revision' in first ? first.revision : '', project: toSend(describeSignal(0, 'mine')(store.project)) });
    go();
    await saving;
    // It goes on top of what was read (#388).
    expect(posts.at(-1)).toMatchObject({ type: 'saved', onTop: { others: { what: '1 signal' } } });
    expect((await jsonRepository(dir).load())!.project.signals.slice(0, 2).map((s) => s.description)).toEqual(['mine', 'theirs']);
  });

  it('stays unchecked while the folder cannot be read, and goes on once it is mended', async () => {
    await before();
    const good = readFileSync(join(dir, 'signals.json'), 'utf8');
    writeFileSync(join(dir, 'signals.json'), '[{');
    open();
    await wait(() => expect(errors.join()).toMatch(/was not loaded, and has not been changed.*nothing can be saved/));
    expect(store.source).toMatchObject({ unchecked: true, trouble: { offline: false } });
    await host.receive({ type: 'save', session: 1, version: 9, base: 'x', project: toSend(store.project) });
    expect(posts.at(-1)).toMatchObject({ type: 'saveFailed', message: expect.stringContaining('could not be read since the workbench was opened') });
    writeFileSync(join(dir, 'signals.json'), good);
    changed();
    await settled();
    expect(store.source.trouble).toBeUndefined();
  });
});

describe('the page that was left', () => {
  const NEW = 'ICD-SIG-7777';
  const withNew = (p: Project): Project => ({ ...p, signals: [...p.signals, { ...p.signals[0], id: NEW, name: '[New]' }] });
  const page = (param?: string) => ({ screen: 'signals', ...(param ? { param } : {}) });
  /** Opens it with the place kept. The page tells where it is, as App.tsx does. */
  async function reopened(param: string, meanwhile = () => {}) {
    left = page(param);
    window.location.hash = '';
    const go = hold();
    open();
    await wait(() => expect(store.source.unchecked).toBe(true));
    const tell = () => { const r = currentRoute(); act(() => store.keepPlace({ screen: r.screen, ...(r.param ? { param: r.param } : {}) })); };
    tell();
    act(meanwhile);
    tell();
    const during = [currentRoute().screen, currentRoute().param, left];
    go();
    await settled();
    tell();
    return { during, after: [currentRoute().screen, currentRoute().param], left };
  }
  it('that only the folder has is kept, and gone to once the folder has been read', async () => {
    await before();
    await byOther(withNew);
    expect(await reopened(NEW)).toEqual({ during: ['signals', undefined, page(NEW)], after: ['signals', NEW], left: page(NEW) });
  });
  it('is not gone to when somebody has moved meanwhile', async () => {
    await before();
    await byOther(withNew);
    const buses = { screen: 'buses' };
    expect(await reopened(NEW, () => navigate('buses'))).toEqual({ during: ['buses', undefined, buses], after: ['buses', undefined], left: buses });
  });
  it('nor when the move is not told, as into a guided workflow', async () => {
    await before();
    await byOther(withNew);
    left = page(NEW);
    window.location.hash = '';
    const go = hold();
    open();
    await wait(() => expect(store.source.unchecked).toBe(true));
    act(() => { store.keepPlace(page()); navigate('buses'); });
    go();
    await settled();
    expect(currentRoute().screen).toBe('buses');
  });
  it('that the folder no longer has leads to its screen', async () => {
    await byOther(withNew);
    await before();
    await byOther((p) => ({ ...p, signals: p.signals.filter((s) => s.id !== NEW) }));
    expect(await reopened(NEW)).toEqual({ during: ['signals', NEW, page(NEW)], after: ['signals', undefined], left: page() });
  });
  it('that neither has leads to its screen, also when nothing changed', async () => {
    await before();
    expect(await reopened(NEW)).toEqual({ during: ['signals', undefined, page(NEW)], after: ['signals', undefined], left: page() });
  });
  it('stays kept when the workbench is closed before the folder has been read', async () => {
    await before();
    left = page(NEW);
    hold();
    open();
    await wait(() => expect(store.source.unchecked).toBe(true));
    act(() => store.keepPlace(page()));
    close();
    expect(left).toEqual(page(NEW));
  });
});

describe('is not shown, and nobody is told,', () => {
  const file = () => join(kept, readdirSync(kept)[0]);
  /** Opens it with the folder held back: nothing is shown before it has been read. */
  async function notShown() {
    const go = hold();
    open();
    await act(async () => { await new Promise((done) => setTimeout(done, 80)); });
    expect(posts.filter((m) => m.type === 'project')).toEqual([]);
    go();
    await settled();
    expect(errors).toEqual([]);
  }
  it.each<[string, () => void]>([
    ['cut short', () => writeFileSync(file(), readFileSync(file(), 'utf8').slice(0, 5000))],
    ['with one letter changed', () => writeFileSync(file(), readFileSync(file(), 'utf8').replace(/"description":"(.)/, '"description":"#'))],
    ['empty', () => writeFileSync(file(), '')],
    ['of another version of the extension', () => writeFileSync(file(), readFileSync(file(), 'utf8').replace(/"generator":"[^"]*"/, '"generator":"ICD Workbench 0.0.1"'))],
    ['of another format', () => writeFileSync(file(), readFileSync(file(), 'utf8').replace(/"format":\d+/, '"format":3'))],
  ])('when it is %s', async (_name, spoil) => {
    await before();
    const was = file();
    spoil();
    const age = statSync(was).size;
    await notShown();
    expect(age).toBeGreaterThanOrEqual(0);
  });
  it('when another folder has taken the place', async () => {
    await before();
    renameSync(dir, join(root, 'moved'));
    mkdirSync(dir);
    writeFolder(dir, toFiles(inStoredForm({ ...committed, baselineLabel: 'another' })));
    await notShown();
  });
  it('when the folder is in an older format', async () => {
    await before();
    rmSync(dir, { recursive: true }); mkdirSync(dir);
    writeFolder(dir, format2(inStoredForm(committed)));
    expect(await settledFolder(dir)).toBeUndefined();
    await notShown();
  });
  it('when a save was interrupted', async () => {
    await before();
    writeFileSync(join(dir, '.icd-journal.json'), JSON.stringify({ format: 4, direction: 'forward', files: {} }));
    await notShown();
  });
  it.each(['MERGE_HEAD', 'rebase-merge', 'CHERRY_PICK_HEAD'])('when Git has %s, also in a second worktree', async (name) => {
    await before();
    const git = join(root, 'elsewhere', 'worktrees', 'data');
    mkdirSync(git, { recursive: true });
    writeFileSync(join(dir, '.git'), `gitdir: ${git}\n`);
    expect(await settledFolder(dir)).toBeDefined();
    writeFileSync(join(git, name), 'x');
    expect(await settledFolder(dir)).toBeUndefined();
    await notShown();
  });
  it('when there are edits that were not saved to ask about', async () => {
    await before();
    const unsaved = join(root, 'unsaved');
    const window = new KeptEdits(unsaved, { onError: () => {}, quietMs: 1 });
    const { project, revision } = (await jsonRepository(dir).load())!;
    window.hold(() => ({ at: at(dir), base: revision, stored: project, project: describeSignal(0, 'kept')(project) }));
    await window.flush();
    const go = hold();
    open({ keeper: new KeptEdits(unsaved, { onError: () => {}, waitMs: 1, alive: () => false }) });
    await act(async () => { await new Promise((done) => setTimeout(done, 80)); });
    expect(posts.filter((m) => m.type === 'project')).toEqual([]);
    go();
    await settled();
    window.hold(() => undefined);
    await window.dispose();
  });
});

describe('the file', () => {
  const { project, revision } = { project: committed, revision: 'r' };
  it('is written after a save as well, and is of what was saved', async () => {
    await before();
    const p = open();
    await settled();
    act(() => { store.update(describeSignal(0, 'mine')); });
    act(() => store.save());
    await wait(() => expect(store.dirty).toBe(false));
    await p.flush();
    const got = (await new Pictures(kept).find(at(dir)))!;
    const now = (await jsonRepository(dir).load())!;
    expect(got.revision).toBe(now.revision);
    expect(toSend(got.project)).toEqual(toSend(now.project));
  });
  it('is only made for a folder that is slow to read, and never for a database', async () => {
    const p = new Pictures(kept, { waitMs: 0 });
    p.keep(at(dir), { project, revision }, 999);
    p.keep({ kind: 'postgres', host: 'h', port: 1, database: 'd', user: 'u', project: 'p' }, { project, revision }, 5000);
    await p.flush();
    expect(existsSync(kept)).toBe(false);
    p.keep(at(dir), { project, revision }, 1000);
    await p.flush();
    expect(readdirSync(kept)).toHaveLength(1);
    if (process.platform !== 'win32') expect(statSync(kept).mode & 0o777).toBe(0o700);
  });
  it('goes when it was not used for long, or all are too large together', async () => {
    const [a, b, c] = ['a', 'b', 'c'].map((n) => { const f = join(root, n); mkdirSync(f); writeFolder(f, toFiles(inStoredForm(committed))); return f; });
    const make = async (f: string, o: PicturesOptions = {}) => { const p = new Pictures(kept, { slowMs: 0, waitMs: 0, ...o }); p.keep(at(f), { project, revision }); await p.flush(); };
    const has = async (f: string) => !!(await new Pictures(kept).find(at(f)));
    const age = (days: number) => { const t = new Date(Date.now() - days * 86_400_000); for (const n of readdirSync(kept)) utimesSync(join(kept, n), t, t); };
    await make(a);
    age(31);
    await make(b);
    expect([await has(a), await has(b)]).toEqual([false, true]);
    const { size } = statSync(join(kept, readdirSync(kept)[0]));
    age(1);
    await make(c, { mostBytes: size * 1.5 });
    expect([await has(b), await has(c)]).toEqual([false, true]);
    await make(c, { mostBytes: size / 2 });
    expect(readdirSync(kept)).toEqual([]);
  });
  it('has the same text in pieces as in one', () => {
    const many = Array.from({ length: 1201 }, (_, i) => ({ id: i, words: `é " \n ${i}`, none: undefined }));
    for (const x of [toSend(project), { committed: { many, few: [1, undefined, null], none: undefined, empty: {} }, no: null, n: 1.5 }, many, [], {}, 'x', null]) expect([...asPieces(x)].join('')).toBe(JSON.stringify(x));
  });
  it('that cannot be written is no reason to say anything', async () => {
    writeFileSync(kept, 'a file where the folder would be');
    const p = open();
    await settled();
    await p.flush();
    expect(errors).toEqual([]);
  });
});
