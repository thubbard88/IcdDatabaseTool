import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Pictures } from '../src/extension/pictures';
import { SessionHost } from '../src/extension/session';
import { Sidebar } from '../src/extension/sidebar';
import type { ToHost, ToWebview } from '../src/storage/messages';
import { designOf } from '../src/core/stored/migrate';
import { named, stored } from '../src/core/stored/names';
import { toSend } from '../src/core/stored/records';
import { DeviceCatalogue } from '../src/webview/components/devices/DeviceCatalogue';
import { DEFAULT_DEVICE_VIEW } from '../src/webview/lib/deviceCatalogue';
import type { Analysis } from '../src/webview/lib/analyst';
import { commitChanges, pendingChanges } from '../src/core/changes';
import { checkedHistory, historySum, historyWaits, runChecks, stepHistory } from '../src/core/checks';
import { historyProblems, longHistory } from '../src/core/commits';
import { changeId } from '../src/core/diff';
import { sha256, sumLaterWith } from '../src/core/sha256';
import * as shared from '../src/core/shared';
import { browserSum } from '../src/webview/lib/browserSum';
import { useAnalysis } from '../src/webview/model/analysis';
import { sampleProject } from '../src/webview/model/sample';
import type { ProjectRepository } from '../src/storage/repository';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/core/model/types';
import { writeFolder } from './folder';
import { largeProject } from './largeProject';
import { jsonRepository, toFiles } from './present';

/** Holding a long history against the design takes seconds. It is done in parts, and finds all that it found in one go, at the same opening. */

const COMMITS = 24;
const at = (path: string) => ({ kind: 'folder' as const, path });
let files: Record<string, string>;
let root: string;
let dir: string;
let errors: string[];
let seen: Analysis[];
let store: ReturnType<typeof useProject>;
let host: SessionHost | undefined;
let link: (m: ToHost) => void;
vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage: (m: ToHost) => link(m) }));

const describeSignal = (i: number, description: string) => (p: Project): Project => ({ ...p, signals: p.signals.map((s, k) => (k === i ? { ...s, description } : s)) });
const commit = (p: Project, n: number) => named(stored(commitChanges(p, pendingChanges(p).map(changeId), { author: 'A', message: `m${n}`, date: `2026-02-01T08:${10 + n}:00.000Z` })));

beforeAll(() => {
  const l = largeProject(80);
  let p = named(stored({ ...l, history: [], committed: designOf(stored(l)), commitDraft: '' } as Project));
  for (let i = 0; i < COMMITS; i++) p = commit(describeSignal(i, `step ${i}`)(p), i);
  expect(longHistory(p)).toBe(true);
  expect(historyProblems(p)).toEqual([]);
  files = toFiles(stored(p));
}, 60_000);
// Writing and removing a folder of this size takes more than the ten seconds of a hook on the build server with Windows.
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'icd-long-'));
  dir = join(root, 'data');
  mkdirSync(dir);
  writeFolder(dir, files);
}, 60_000);
afterEach(() => { cleanup(); void host?.closed(); host = undefined; rmSync(root, { recursive: true, force: true, maxRetries: 5 }); }, 60_000);

const read = async () => (await jsonRepository(dir).load())!.project;
const change = (name: string, from: string, to: string) => {
  const text = readFileSync(join(dir, name), 'utf8');
  expect(text).toContain(from);
  writeFileSync(join(dir, name), text.replace(from, to));
};
/** The file of the commit with this message. */
const commitFile = (n: number) => 'history/' + readdirSync(join(dir, 'history')).find((f) => readFileSync(join(dir, 'history', f), 'utf8').includes(`"message": "m${n}"`))!;
const committedFile = (text: string) => Object.keys(files).find((name) => name.startsWith('committed/') && files[name].includes(text))!;

const BY_HAND: Record<string, () => void> = {
  // The checksums only go back 20 commits. This one is older.
  'a value in an old commit': () => change(commitFile(1), '"after": "step 1"', '"after": "by hand"'),
  'a value in a new commit': () => change(commitFile(COMMITS - 2), '"after": "step 22"', '"after": "by hand"'),
  'the checksum of the design in a commit that is not the newest': () => change(commitFile(COMMITS - 15), '"design": "', '"design": "0'),
  'the committed design, where a commit speaks of it': () => change(committedFile('step 5'), 'step 5', 'by hand'),
  'the committed design, where no commit does': () => change(committedFile('ICD-SIG-790613'), 'ICD-SIG-790613', 'ICD-SIG-790613'.replace('79', '99')),
  'a commit that is gone': () => rmSync(join(dir, commitFile(COMMITS - 10))),
};

function Probe() { store = useProject(); seen.push(useAnalysis()); return null; }

function open(pictures?: Pictures) {
  errors = []; seen = [];
  const post = (m: ToWebview) => {
    const now = JSON.parse(JSON.stringify('project' in m && m.project ? { ...m, project: toSend(m.project as Project) } : m)) as ToWebview;
    act(() => { window.dispatchEvent(new MessageEvent('message', { data: now })); });
  };
  const mine = host = new SessionHost(() => jsonRepository(dir), { post, ask: async () => 'Discard', error: (e) => errors.push(e), show: () => {}, reopen: () => {} }, { known: 'me', need: async () => 'me' }, undefined, undefined, undefined, pictures);
  link = (m) => { void (m.type === 'ready' ? mine.start(at(dir)) : mine.receive(JSON.parse(JSON.stringify(m)) as ToHost)); };
  render(<ProjectProvider><Probe /><DeviceCatalogue view={DEFAULT_DEVICE_VIEW} onView={() => {}} /></ProjectProvider>);
}
const wait = (check: () => void) => waitFor(check, { timeout: 20_000 });
const found = (a: Analysis) => a.results!.report.findings.filter((f) => f.rule === 'history').map((f) => f.text);

describe('changed by hand in the files:', () => {
  it.each(Object.entries(BY_HAND))('%s is found by the page and by the message, at the first opening', async (_name, byHand) => {
    byHand();
    const texts = historyProblems(await read()).map((x) => x.text);
    expect(texts).not.toEqual([]);
    open();
    await wait(() => { expect(store.source.folder).toBe(dir); expect(seen.at(-1)!.state).toBe('current'); });
    expect(found(seen.at(-1)!)).toEqual(texts);
    // Never results that leave out the history.
    for (const a of seen) if (a.results?.project.history.length) expect(found(a)).toEqual(texts);
    await wait(() => expect(errors.join()).toContain(texts.join(' ')));
    expect(errors.filter((e) => e.includes('do not agree'))).toHaveLength(1);
  }, 60_000);

  it('while the workbench was closed: found although the picture from before is shown first', async () => {
    const pictures = new Pictures(join(root, 'pictures'), { slowMs: 0, waitMs: 0 });
    open(pictures);
    await wait(() => expect(seen.at(-1)!.state).toBe('current'));
    await wait(() => expect(store.source.folder).toBe(dir));
    await pictures.flush();
    cleanup(); void host?.closed();
    BY_HAND['a value in an old commit']();
    const texts = historyProblems(await read()).map((x) => x.text);
    open(pictures);
    await wait(() => { expect(store.source.folder).toBe(dir); expect(store.source.unchecked).toBeFalsy(); expect(seen.at(-1)!.state).toBe('current'); expect(found(seen.at(-1)!)).toEqual(texts); });
    await wait(() => expect(errors.join()).toContain(texts.join(' ')));
  }, 60_000);
});

describe('while a save is under way', () => {
  it('the host does not go on with the history, as others wait for the lock meanwhile, and finds the same after it', async () => {
    BY_HAND['a value in an old commit']();
    const texts = historyProblems(await read()).map((x) => x.text);
    const told: string[] = [];
    let opened: Project | undefined;
    let [waits, later]: (boolean | undefined)[] = [];
    let saved: (() => void) | undefined;
    const end = new Promise<void>((done) => { saved = done; });
    const inner = jsonRepository(dir);
    const repository: ProjectRepository = { ...inner, watch: undefined, change: async (work, options) => {
      waits = historyWaits(opened!);
      await new Promise((done) => setTimeout(done, 1000));
      later = historyWaits(opened!);
      return inner.change!(work, options);
    } };
    const mine = host = new SessionHost(() => repository, { post: (m) => {
      if (m.type === 'project') {
        opened = named(m.project as Project);
        void mine.receive({ type: 'save', session: m.session, version: 1, base: m.revision, project: toSend(describeSignal(3, 'mine')(opened)) } as ToHost);
      } else if (m.type === 'saved') saved!();
      else if (m.type === 'saveFailed') told.push(m.message);
    }, ask: async () => undefined, error: (e) => told.push(e), show: () => {}, reopen: () => {} }, { known: 'me', need: async () => 'me' });
    await mine.start(at(dir));
    await end;
    expect([waits, later]).toEqual([true, true]);
    await wait(() => expect(told.join()).toContain(texts.join(' ')));
    expect((await read()).signals[3].description).toBe('mine');
  }, 60_000);
});

describe('until the history has been gone through', () => {
  it('the page says that it is checking, and calls no device free of problems', async () => {
    const p = await read();
    seen = [];
    vi.useFakeTimers();
    try {
      render(<ProjectProvider initial={p}><Probe /><DeviceCatalogue view={DEFAULT_DEVICE_VIEW} onView={() => {}} /></ProjectProvider>);
      expect(seen.at(-1)).toMatchObject({ state: 'pending', results: undefined });
      expect(screen.getByText(/Checking…/)).toBeTruthy();
      expect(screen.getAllByText('Not known').length).toBe(p.devices.length);
      expect(screen.queryByText('None')).toBeNull();
      expect(screen.queryByText(/With problems \d/)).toBeNull();
      // It starts at once: nobody types yet. A key can be taken between any two parts.
      for (let i = 0; i < 10; i++) act(() => { vi.advanceTimersToNextTimer(); });
      expect(historyWaits(p)).toBe(true);
      expect(seen.at(-1)!.state).toBe('pending');
      act(() => vi.runAllTimers());
      expect(seen.at(-1)!.state).toBe('current');
      expect(seen.at(-1)!.results!.report).toEqual(runChecks(p));
      expect(screen.queryByText(/Checking…/)).toBeNull();
      expect(screen.queryByText('Not known')).toBeNull();
    } finally { vi.useRealTimers(); }
  }, 30_000);

  it('each part has one checksum of the design at most, and who asks for all of it goes on from there', async () => {
    const p = await read();
    expect(historyWaits(p)).toBe(true);
    for (let i = 0; i < 20; i++) expect(stepHistory(p)).toBe(false);
    expect(historyWaits(p)).toBe(true);
    expect(checkedHistory(p)).toEqual([]);
    expect(historyWaits(p)).toBe(false);
  }, 30_000);

  it('a list of LRUs with problems does not say that there are none', async () => {
    const p = await read();
    vi.useFakeTimers();
    try {
      render(<ProjectProvider initial={p}><DeviceCatalogue view={{ ...DEFAULT_DEVICE_VIEW, filter: 'problems' }} onView={() => {}} /></ProjectProvider>);
      expect(screen.getByText('Which LRUs have problems is not known yet.')).toBeTruthy();
      expect(screen.queryByText(/No LRUs match/)).toBeNull();
      act(() => vi.runAllTimers());
      expect(screen.queryByText(/not known yet/)).toBeNull();
    } finally { vi.useRealTimers(); }
  }, 30_000);

  it('an edit while it runs: it goes on where it was, and the results are of the edited project', async () => {
    BY_HAND['a value in an old commit']();
    const p = await read();
    const texts = historyProblems(p).map((x) => x.text);
    seen = [];
    vi.useFakeTimers();
    try {
      render(<ProjectProvider initial={p}><Probe /></ProjectProvider>);
      for (let i = 0; i < 5; i++) act(() => { vi.advanceTimersToNextTimer(); });
      expect(historyWaits(p)).toBe(true);
      act(() => store.update(describeSignal(100, 'typed meanwhile')));
      expect(seen.at(-1)!.state).toBe('pending');
      act(() => vi.runAllTimers());
      expect(seen.at(-1)!.state).toBe('current');
      expect(seen.at(-1)!.results!.project.signals[100].description).toBe('typed meanwhile');
      expect(found(seen.at(-1)!)).toEqual(texts);
      // Nothing is left to do: it was done for the committed design, which the edit does not touch.
      expect(historyWaits(p)).toBe(false);
    } finally { vi.useRealTimers(); }
  }, 30_000);

  it('whoever needs the answer before it is done, as a release does, gets all of it', async () => {
    BY_HAND['a value in an old commit']();
    const p = await read();
    const texts = historyProblems(p).map((x) => x.text);
    expect(stepHistory(p)).toBe(false);
    expect(runChecks(p).findings.filter((f) => f.rule === 'history').map((f) => f.text)).toEqual(texts);
    expect(historyWaits(p)).toBe(false);
  }, 30_000);

  describe('with checksums that are worked out beside it', () => {
    afterEach(() => sumLaterWith(undefined));
    const through = async (p: Project) => { while (!stepHistory(p)) await historySum(p); return checkedHistory(p); };
    it('finds the same, for a good history and for one that lost a change', async () => {
      let asked = 0;
      sumLaterWith((pieces, known) => { asked++; return browserSum!(pieces, known); });
      const p = await read();
      expect(await through(p)).toEqual([]);
      expect(asked).toBeGreaterThan(10);
      const bad = { ...p, committed: { ...p.committed, signals: p.committed.signals.map((s, i) => (i === 50 ? { ...s, description: 'by hand' } : s)) } };
      expect(await through(bad)).toEqual(historyProblems(bad));
      expect(checkedHistory(bad)).not.toEqual([]);
    });
    it('works them out itself where that way fails, and where nobody waited for the answer', async () => {
      const p = await read();
      sumLaterWith(() => Promise.reject(new Error('no')));
      expect(await through(p)).toEqual([]);
      let answer: (sum: string) => void = () => {};
      sumLaterWith(() => new Promise((done) => { answer = done; }));
      const again = { ...p, history: [...p.history] };
      stepHistory(again);
      const sum = historySum(again);
      expect(checkedHistory(again)).toEqual([]);
      // The answer comes when all is done, and changes nothing.
      answer('wrong');
      await sum;
      expect(checkedHistory(again)).toEqual([]);
    });
    it('an answer that comes after an edit, after closing, or not at all is not taken for one about what is on screen', async () => {
      BY_HAND['a value in an old commit']();
      const p = await read();
      const texts = historyProblems(p).map((x) => x.text);
      const waiting: { yes: () => void; no: () => void }[] = [];
      sumLaterWith((pieces) => new Promise((done, fail) => { waiting.push({ yes: () => done(sha256(pieces.join(''))), no: () => fail(new Error('no')) }); }));
      const next = async (how: 'yes' | 'no') => { await act(async () => { waiting.shift()?.[how](); await vi.advanceTimersByTimeAsync(400); }); };
      seen = [];
      vi.useFakeTimers();
      try {
        const page = render(<ProjectProvider initial={p}><Probe /></ProjectProvider>);
        act(() => vi.runAllTimers());
        expect(waiting).toHaveLength(1);
        act(() => store.update(describeSignal(100, 'typed meanwhile')));
        await next('yes');
        expect(seen.at(-1)!.state).toBe('pending');
        for (let i = 0; i < 100 && seen.at(-1)!.state === 'pending'; i++) await next(i % 2 ? 'yes' : 'no');
        expect(seen.at(-1)!.state).toBe('current');
        expect(seen.at(-1)!.results!.project.signals[100].description).toBe('typed meanwhile');
        expect(found(seen.at(-1)!)).toEqual(texts);
        page.unmount();

        // Closed while an answer is on its way.
        const other = { ...p, history: [...p.history] };
        waiting.length = 0;
        const second = render(<ProjectProvider initial={other}><Probe /></ProjectProvider>);
        act(() => vi.runAllTimers());
        expect(waiting).toHaveLength(1);
        second.unmount();
        const times = seen.length;
        await next('yes');
        expect(vi.getTimerCount()).toBe(0);
        expect(seen).toHaveLength(times);
        expect(historyWaits(other)).toBe(true);
        expect(checkedHistory(other).map((x) => x.text)).toEqual(texts);
      } finally { vi.useRealTimers(); }
    }, 30_000);
    it('the other parts of the checks go on meanwhile, and there are no results before the history is done', async () => {
      const p = await read();
      const waiting: (() => void)[] = [];
      sumLaterWith((pieces) => new Promise((done) => { waiting.push(() => done(sha256(pieces.join('')))); }));
      const paths = vi.spyOn(shared, 'deliveriesOf');
      vi.useFakeTimers();
      try {
        render(<ProjectProvider initial={p}><Probe /></ProjectProvider>);
        act(() => vi.runAllTimers());
        expect(paths).toHaveBeenCalled();
        expect(waiting).toHaveLength(1);
        expect(seen.at(-1)!).toMatchObject({ state: 'pending', results: undefined });
        for (let i = 0; i < 100 && historyWaits(p); i++) await act(async () => { waiting.shift()?.(); await vi.advanceTimersByTimeAsync(0); });
        expect(historyWaits(p)).toBe(false);
        expect(seen.at(-1)!).toMatchObject({ state: 'current', results: { report: runChecks(p) } });
      } finally { vi.useRealTimers(); paths.mockRestore(); }
    });
  });
  it('two histories of one committed design, asked about in turn, both come to an end', async () => {
    const p = await read();
    const other = { ...p, history: p.history.slice(1) };
    const todo = new Set<Project>([p, other]);
    for (let i = 0; i < 100 && todo.size; i++) for (const x of todo) if (stepHistory(x)) todo.delete(x);
    expect(todo.size).toBe(0);
    expect(checkedHistory(p)).toEqual(historyProblems(p));
    expect(checkedHistory(other)).toEqual(historyProblems(other));
    expect(checkedHistory(other)).not.toEqual([]);
  }, 30_000);

  it('a part that fails is not taken for a history without problems', async () => {
    const p = await read();
    const broken = { ...p, history: p.history.map((r, i) => (i === 3 ? { ...r, get changes(): never { throw new Error('Not readable.'); } } : r)) } as Project;
    expect(() => checkedHistory(broken)).toThrow('Not readable.');
    expect(() => checkedHistory(broken)).toThrow('Not readable.');
  }, 30_000);

  it('the extension goes on in between, and says nothing of a folder that was closed meanwhile', async () => {
    BY_HAND['a value in an old commit']();
    const said: string[] = [];
    const mine = new SessionHost(() => jsonRepository(dir), { post: () => {}, ask: async () => 'Discard', error: (e) => said.push(e), show: () => {}, reopen: () => {} }, { need: async () => 'me' });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      await mine.start(at(dir));
      const { project } = mine.shown!;
      for (let i = 0; i < 10; i++) vi.advanceTimersToNextTimer();
      expect(historyWaits(project)).toBe(true);
      expect(said.join()).not.toContain('do not agree');
      await mine.closed();
      vi.runAllTimers();
      expect(said.join()).not.toContain('do not agree');
    } finally { vi.useRealTimers(); }
  }, 30_000);

  it('the extension says so when a later part cannot be done', async () => {
    const said: string[] = [];
    const mine = new SessionHost(() => jsonRepository(dir), { post: () => {}, ask: async () => 'Discard', error: (e) => said.push(e), show: () => {}, reopen: () => {} }, { need: async () => 'me' });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      await mine.start(at(dir));
      const { project } = mine.shown!;
      Object.defineProperty(project.history[3], 'changes', { get: () => { throw new Error('Not readable.'); } });
      vi.runAllTimers();
      expect(said.filter((x) => x.includes('could not be held against'))).toEqual(['The commit history could not be held against the committed design. Not readable.']);
    } finally { vi.useRealTimers(); }
  }, 30_000);

  describe('with a second folder', () => {
    let otherDir: string;
    // Written here, within the time a hook has for that. On the build server with Windows the writing alone takes many seconds,
    // and with it the test below did not end in its own time (#357).
    beforeEach(() => {
      otherDir = join(root, 'other');
      mkdirSync(otherDir);
      writeFolder(otherDir, files);
    }, 60_000);

    it('a folder opened meanwhile gets its own answer, and nothing is said of the first', async () => {
      BY_HAND['a value in an old commit']();
      const said: string[] = [];
      const mine = new SessionHost((l) => jsonRepository((l as { path: string }).path), { post: () => {}, ask: async () => 'Discard', error: (e) => said.push(e), show: () => {}, reopen: () => {} }, { need: async () => 'me' });
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try {
        await mine.start(at(dir));
        const first = mine.shown!.project;
        for (let i = 0; i < 10; i++) vi.advanceTimersToNextTimer();
        expect(historyWaits(first)).toBe(true);
        await mine.start(at(otherDir));
        vi.runAllTimers();
        expect(historyWaits(mine.shown!.project)).toBe(false);
        expect(said.join()).not.toContain('do not agree');
      } finally { vi.useRealTimers(); void mine.closed(); }
    }, 30_000);
  });

  it('the side bar shows its tree, and what the checks found after it', async () => {
    BY_HAND['a value in an old commit']();
    const p = await read();
    const sidebar = new Sidebar(async () => p);
    const view = { badge: undefined as { value: number } | undefined };
    sidebar.view = view as never;
    vi.useFakeTimers();
    try {
      expect((await sidebar.getChildren()).length).toBeGreaterThan(3);
      vi.advanceTimersByTime(400);
      for (let i = 0; i < 10; i++) vi.advanceTimersToNextTimer();
      expect(historyWaits(p)).toBe(true);
      expect(view.badge).toBeUndefined();
      vi.runAllTimers();
    } finally { vi.useRealTimers(); }
    expect(view.badge?.value).toBeGreaterThan(0);
    expect(historyWaits(p)).toBe(false);
  }, 30_000);
});

it('a project of ordinary size is checked on the spot', () => {
  expect(longHistory(sampleProject())).toBe(false);
});
