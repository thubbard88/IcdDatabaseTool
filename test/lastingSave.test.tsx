import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { chmodSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Unsaved } from '../src/extension/keptEdits';
import { SessionHost } from '../src/extension/session';
import { replaceFile } from '../src/storage/jsonRepository';
import type { ToHost, ToWebview } from '../src/storage/messages';
import { stored } from '../src/storage/names';
import { historyProblems } from '../src/webview/lib/commits';
import type { Project } from '../src/webview/model/types';
import { editDefinition } from '../src/webview/lib/instances/revisions';
import type { InstanceDesign } from '../src/webview/lib/instances/types';
import { onTopOf } from '../src/webview/lib/lasting';
import { keptDesign } from '../src/storage/records';
import { writeFolder } from './folder';
import { threeAdcs, type Scenario } from './instances/fixtures';
import { projectOf } from './instances/project';
import { checked, jsonRepository, toFiles } from './present';
import { releasable } from './releaseFixture';

/* Issue #253: Commit and Confirm release are stored at once or not at all, and are never an edit. The page, the host and a real folder together. */

let dir: string;
let posted: ToHost[];
let asked: { message: string; choices: string[] }[];
let errors: string[];
/** What is shown first the next time, while the folder is read. */
let pictured: string[];
let answer: string | undefined;
/** What stands in the way of the next write of a file. */
let onWrite: (() => Promise<void> | void) | undefined;
let held: () => Unsaved | undefined;
let host: SessionHost;
/** Ends what a host of this test can still tell. A test that fails leaves one at work, which would answer the page of the next one. */
let leave: () => void;
let running: Promise<unknown>[];
let now: ReturnType<typeof import('../src/webview/model/store').useProject>;
let view: import('../src/webview/lib/instances/view').InstanceView;

const repository = () => jsonRepository(dir, { settleMs: 5, replace: async (file, text) => { await onWrite?.(); await replaceFile(file, text); } });
const onDisk = async () => (await jsonRepository(dir).load())!;
const label = (p: { history: { rev: string }[]; baselines: { label: string }[] }) => `${p.history[0]?.rev} ${p.baselines[0]?.label}`;
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement;
const type = (name: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
const bar = () => screen.getByRole('region', { name: 'Project and unsaved changes' }).textContent!;
const main = () => document.querySelector('.work-main')!.textContent!;
const describeSignal = (text: string, i = 0) => (p: Project): Project => ({ ...p, signals: p.signals.map((s, k) => (k === i ? { ...s, description: text } : s)) });
const settled = async () => { await act(async () => { while (running.length) await running.shift(); }); };
const save = async () => { press('Save'); await settled(); };

async function mount(screenId: 'changes' | 'baselines' | 'devices' | 'messages', target?: import('../src/webview/lib/router').Target) {
  vi.resetModules();
  now = undefined!;
  const { navigate } = await import('../src/webview/lib/router');
  const { ProjectProvider, useProject } = await import('../src/webview/model/store');
  const { Shell } = await import('../src/webview/App');
  const { useInstances } = await import('../src/webview/model/instances');
  const Spy = () => { now = useProject(); view = useInstances(); return null; };
  navigate(screenId, undefined, target);
  render(<ProjectProvider><Spy /><Shell /></ProjectProvider>);
  // The host has answered once the folder is read. That takes as long as the disk takes: the workbench promises no time for it.
  await settled();
  await waitFor(() => expect(now).toBeTruthy());
  return navigate;
}

/** Somebody else saves meanwhile. */
async function other(change: (p: Project) => Project) {
  const r = jsonRepository(dir);
  const { project, revision } = (await r.load())!;
  await r.save(change(project as unknown as Project) as never, revision);
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'icd-lasting-'));
  writeFolder(dir, toFiles(stored(releasable())));
  [posted, asked, errors, running, pictured] = [[], [], [], [], []];
  [answer, onWrite] = [undefined, undefined];
  held = () => undefined;
  let here = true;
  leave = () => { here = false; };
  host = new SessionHost(() => checked(repository()), {
    post: (m: ToWebview) => { if (here) act(() => void window.dispatchEvent(new MessageEvent('message', { data: structuredClone(m) }))); },
    ask: async (message, _detail, ...choices) => { if (!here) return 'Discard'; asked.push({ message, choices }); return answer; },
    error: (m) => { if (here) errors.push(m); }, show: () => {}, reopen: () => {},
  }, { known: 'Ann', need: async () => 'Ann' }, undefined, { hold: (of) => { held = of; }, any: async () => false, find: async () => [], adopt: async () => true, drop: async () => {} }, undefined, { find: async () => undefined, keep: (_at, stored) => void pictured.push(label(stored.project)) });
  vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage: (m: ToHost) => {
    posted.push(m);
    running.push(m.type === 'ready' ? host.start({ kind: 'folder', path: dir }) : host.receive(structuredClone(m)));
  } }));
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});
afterEach(async () => {
  leave();
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true, maxRetries: 20 });
});

/** From the second file on nothing can be written, so the save can neither go on nor be put back. */
const breaks = () => { let writes = 0; onWrite = () => { if (++writes > 1) { chmodSync(dir, 0o555); throw new Error('disk gone'); } }; };
const commit = (message = 'why') => { type(/Change message, required/, message); press(/^Commit \d+ changes?$/); };
const release = () => { press('Release baseline 2.4'); press('Confirm release'); };

const AWAY = 'The server did not answer in time.';
const away = () => act(() => void window.dispatchEvent(new MessageEvent('message', { data: { type: 'storage', session: now.session, trouble: { offline: true, message: AWAY } } })));

describe('Commit', () => {
  it('stores the edits and the commit in one save, and Undo and Discard do not reach it', async () => {
    await mount('changes');
    act(() => void now.update(describeSignal('mine')));
    commit();
    await settled();
    expect(posted.filter((m) => m.type === 'save')).toHaveLength(1);
    expect(main()).toMatch(/Committed 1 change as r119, and saved\./);
    expect(bar()).toContain('No unsaved changes');
    expect([now.edits, now.dirty, now.project.commitDraft]).toEqual([0, false, '']);
    const { project } = await onDisk();
    expect(label(project)).toBe('r119 2.3');
    expect(project.signals[0].description).toBe('mine');
    expect(historyProblems(project)).toEqual([]);
    act(() => now.undo());
    act(() => now.discard());
    expect(label(now.project)).toBe('r119 2.3');
    expect(now.project.signals[0].description).toBe('mine');
    // An edit after it: Undo goes back to the commit, and no further.
    act(() => void now.update(describeSignal('later')));
    act(() => now.undo());
    act(() => now.undo());
    expect([label(now.project), now.project.signals[0].description, now.dirty]).toEqual(['r119 2.3', 'mine', false]);
  });

  it('that cannot be written is not there, on screen or in the files, and the edits still are', async () => {
    await mount('changes');
    act(() => void now.update(describeSignal('mine')));
    const before = await onDisk();
    onWrite = () => { throw new Error('disk full'); };
    commit();
    await settled();
    expect(main()).toMatch(/Nothing was committed\. .*disk full/);
    expect(bar()).toMatch(/Nothing was committed\. .*disk full/);
    expect(bar()).toContain('Unsaved changes · 2 edits');
    expect([label(now.project), now.project.signals[0].description, now.project.commitDraft]).toEqual(['r118 2.3', 'mine', 'why']);
    expect((await onDisk()).project).toEqual(before.project);
    expect(label(held()!.project)).toBe('r118 2.3');
    onWrite = undefined;
    press(/^Commit 1 change$/);
    await settled();
    expect(label((await onDisk()).project)).toBe('r119 2.3');
  });

  it.skipIf(process.platform === 'win32')('that may have been stored all the same is not called lost, and shows once the folder is read', async () => {
    await mount('changes');
    act(() => void now.update(describeSignal('mine')));
    breaks();
    commit();
    await settled();
    expect(main()).toMatch(/It is not known whether the commit was stored\. .*disk gone/);
    expect(main()).not.toMatch(/Nothing was committed/);
    expect([label(now.project), now.dirty]).toEqual(['r118 2.3', true]);
    onWrite = undefined;
    chmodSync(dir, 0o755);
    // It is given up by itself half a minute later.
    rmSync(join(dir, '.icd-lock'));
    await act(() => host.refresh());
    expect([label(now.project), now.project.history.length, now.dirty]).toEqual([label((await onDisk()).project), (await onDisk()).project.history.length, false]);
    expect(label(now.project)).toBe('r119 2.3');
  });

  it('is not made of what somebody else stored meanwhile: it comes in, and it says so', async () => {
    await mount('changes');
    act(() => void now.update(describeSignal('mine')));
    await other(describeSignal('theirs', 1));
    commit();
    await settled();
    expect(main()).toMatch(/Nothing was committed\. The stored files changed meanwhile/);
    expect(label((await onDisk()).project)).toBe('r118 2.3');
    expect([now.project.signals[0].description, now.project.signals[1].description]).toEqual(['mine', 'theirs']);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Review 2 changed items');
    press(/^Commit 2 changes$/);
    await settled();
    expect(label((await onDisk()).project)).toBe('r119 2.3');
  });

  it('stops at a value that both changed', async () => {
    await mount('changes');
    act(() => void now.update(describeSignal('mine')));
    await other(describeSignal('theirs'));
    commit();
    await settled();
    expect(main()).toMatch(/Nothing was committed\. Someone else changed the same values meanwhile/);
    expect(now.conflicts).toHaveLength(1);
    expect((await onDisk()).project.signals[0].description).toBe('theirs');
  });

  it('can be edited over while it is stored: the edits stay, on top of it', async () => {
    await mount('changes');
    act(() => void now.update(describeSignal('mine')));
    let go!: () => void;
    const waits = new Promise<void>((done) => { go = done; });
    onWrite = () => waits;
    commit();
    expect(bar()).toContain('Saving…');
    expect(button(/^Commit 1 change$/).disabled).toBe(true);
    expect(label(now.project)).toBe('r118 2.3');
    act(() => void now.update(describeSignal('later', 1)));
    type(/Change message, required/, 'the next one');
    // What is kept, should the window end now, holds no commit.
    expect(label(held()!.project)).toBe('r118 2.3');
    go();
    await settled();
    expect([label(now.project), now.project.commitDraft, now.edits]).toEqual(['r119 2.3', 'the next one', 2]);
    expect([now.project.signals[0].description, now.project.signals[1].description]).toEqual(['mine', 'later']);
    expect(historyProblems(now.project)).toEqual([]);
    act(() => { now.undo(); now.undo(); now.undo(); });
    expect([label(now.project), now.project.signals[0].description, now.dirty]).toEqual(['r119 2.3', 'mine', false]);
    act(() => void now.update(describeSignal('later', 1)));
    await save();
    expect(label((await onDisk()).project)).toBe('r119 2.3');
  });

  it('takes its message along when something else was edited meanwhile', async () => {
    await mount('changes');
    act(() => void now.update(describeSignal('mine')));
    commit();
    act(() => void now.update(describeSignal('later', 1)));
    await settled();
    expect([label(now.project), now.project.commitDraft, now.edits]).toEqual(['r119 2.3', '', 1]);
  });

  it('is what the next opening shows first, and waits while the folder is being checked', async () => {
    await mount('changes');
    act(() => void now.update(describeSignal('mine')));
    commit();
    await settled();
    expect(pictured.at(-1)).toBe('r119 2.3');
    const { session, project } = now;
    act(() => void window.dispatchEvent(new MessageEvent('message', { data: { type: 'project', reason: 'load', session, revision: 'x', project: stored(project), folder: dir, unchecked: true } })));
    const said: unknown[] = [];
    act(() => now.settle({ act: 'release', seen: now.project, change: (p) => ({ ...p, nextRelease: 'x' }), done: (how) => said.push(how) }));
    expect(said).toEqual([{ ok: false, why: 'Nothing was released. The folder is still being checked. Try again once that is done.' }]);
  });

  it('is made only of the project that was on screen', async () => {
    await mount('changes');
    const seen = now.project;
    act(() => void now.update(describeSignal('mine')));
    const said: unknown[] = [];
    act(() => now.settle({ act: 'commit', seen, change: (p) => ({ ...p, nextRelease: 'x' }), done: (how) => said.push(how) }));
    expect(said).toEqual([{ ok: false, why: 'Nothing was committed. The project changed just now. Look at it as it is, and try again.' }]);
    expect(posted.some((m) => m.type === 'save')).toBe(false);
  });
});

describe('closing right after', () => {
  const slow = () => { let go!: () => void; const waits = new Promise<void>((done) => { go = done; }); onWrite = () => waits; return () => go(); };
  it('waits for the commit, and asks nothing', async () => {
    await mount('changes');
    act(() => void now.update(describeSignal('mine')));
    const go = slow();
    commit();
    const closing = host.closed();
    expect(asked).toEqual([]);
    expect(held()!.project.signals[0].description).toBe('mine');
    go();
    await act(() => closing);
    expect(asked).toEqual([]);
    expect(held()).toBeUndefined();
    expect(label((await onDisk()).project)).toBe('r119 2.3');
  });
  it('says so when it fails, and then asks about the edits as ever', async () => {
    await mount('changes');
    act(() => void now.update(describeSignal('mine')));
    const go = slow();
    const wait = onWrite!;
    onWrite = async () => { await wait(); throw new Error('disk full'); };
    commit();
    const closing = host.closed();
    go();
    answer = 'Discard';
    await act(() => closing);
    expect(errors.join()).toMatch(/Nothing was committed\. .*disk full/);
    expect(asked.map((a) => a.message)).toEqual(['The ICD Workbench was closed with unsaved changes.']);
    expect(label((await onDisk()).project)).toBe('r118 2.3');
  });
  it.skipIf(process.platform === 'win32')('does not call it lost when that is not known', async () => {
    await mount('changes');
    act(() => void now.update(describeSignal('mine')));
    breaks();
    commit();
    const closing = host.closed();
    answer = 'Discard';
    await act(() => closing);
    chmodSync(dir, 0o755);
    expect(errors.join()).toMatch(/It is not known whether the commit was stored\. .*disk gone/);
    expect(errors.join()).not.toMatch(/Nothing was committed/);
  });
  it('keeps an edit made after the commit, on top of it', async () => {
    await mount('changes');
    act(() => void now.update(describeSignal('mine')));
    const go = slow();
    commit();
    act(() => void now.update(describeSignal('later', 1)));
    const closing = host.closed();
    answer = 'Save';
    go();
    await act(() => closing);
    expect(asked).toHaveLength(1);
    expect(errors).toEqual([]);
    const { project } = await onDisk();
    expect([label(project), project.signals[0].description, project.signals[1].description]).toEqual(['r119 2.3', 'mine', 'later']);
    expect(historyProblems(project)).toEqual([]);
  });
  it('a workbench that starts again meanwhile shows the commit, without old edits', async () => {
    await mount('changes');
    act(() => void now.update(describeSignal('mine')));
    const go = slow();
    commit();
    cleanup();
    const again = mount('changes');
    go();
    await again;
    await settled();
    await waitFor(() => expect(label(now.project)).toBe('r119 2.3'));
    expect(now.dirty).toBe(false);
  });
});

describe('Confirm release', () => {
  it('stores the baseline at once, cannot be taken back, and offers no next one of the same', async () => {
    await mount('baselines');
    release();
    await settled();
    expect(main()).toMatch(/Released 2\.4 from r118, and saved\./);
    expect(bar()).toContain('No unsaved changes');
    expect(label((await onDisk()).project)).toBe('r118 2.4');
    act(() => now.undo());
    act(() => now.discard());
    expect(label(now.project)).toBe('r118 2.4');
    expect(button('Release baseline 2.5').disabled).toBe(true);
    expect(main()).toContain('Nothing has changed since 2.4');
    expect(main()).not.toContain('Ready to release');
  });

  it('that cannot be written is not there, and says why, with nothing unsaved', async () => {
    await mount('baselines');
    onWrite = () => { throw new Error('disk full'); };
    release();
    await settled();
    expect(screen.getByRole('form', { name: 'Release' }).textContent).toMatch(/Nothing was released\. .*disk full/);
    expect([label(now.project), now.dirty, now.project.nextRelease]).toEqual(['r118 2.3', false, '2.4']);
    expect(held()).toBeUndefined();
    expect(label((await onDisk()).project)).toBe('r118 2.3');
  });

  it('is not made of content that changed under it', async () => {
    await mount('baselines');
    press('Release baseline 2.4');
    await other(describeSignal('theirs'));
    press('Confirm release');
    await settled();
    expect(main() + bar()).toMatch(/Nothing was released\. The stored files changed meanwhile/);
    expect(label((await onDisk()).project)).toBe('r118 2.3');
    expect(now.project.signals[0].description).toBe('theirs');
    expect(main()).toMatch(/Blocked by 1 uncommitted change/);
  });

  it('confirms no release while storage cannot be reached, also one whose question was open', async () => {
    await mount('baselines');
    await settled();
    press('Release baseline 2.4');
    away();
    expect(button('Confirm release').disabled).toBe(true);
    expect(main()).toContain(AWAY);
  });

  it('commit, release, close: both are there on opening again', async () => {
    const navigate = await mount('changes');
    act(() => void now.update(describeSignal('mine')));
    commit();
    await settled();
    act(() => navigate('baselines'));
    release();
    await act(async () => { await host.closed(); });
    cleanup();
    expect(asked).toEqual([]);
    await mount('baselines');
    await settled();
    expect(label(now.project)).toBe('r119 2.4');
  });
});

describe('Release of a revision', () => {
  let s: Scenario;
  const states = (d: InstanceDesign) => [d.definitions[0], d.interfaces[0]].map((x) => x.revisions[0].state);
  const stateOnDisk = async () => states(keptDesign((await onDisk()).project as unknown as Project));
  const shown = () => states(view.design);
  const rate = (d: InstanceDesign) => d.definitions[0].revisions[0].encodings[0].frames[0].rateHz;
  const faster = () => view.run((d, newId) => editDefinition(d, d.definitions[0].revisions[0].id, (c) => { c.encodings[0].frames[0].rateHz = 100; return c; }, newId));
  const openInterface = async () => { await mount('devices', { interface: s.d.interfaces[0].id }); };
  const releaseIt = () => {
    press('Release revision 1.2');
    const by = screen.getByLabelText('Released by') as HTMLInputElement;
    if (!by.readOnly) fireEvent.change(by, { target: { value: 'A. Reviewer' } });
    fireEvent.submit(by.closest('form')!);
  };
  const slow = (then?: () => never) => { let go!: () => void; const waits = new Promise<void>((done) => { go = done; }); onWrite = async () => { await waits; then?.(); }; return () => go(); };
  const elsewhere = () => act(() => void now.update(describeSignal('later')));

  beforeEach(() => {
    s = threeAdcs({ released: false });
    rmSync(dir, { recursive: true, force: true });
    dir = mkdtempSync(join(tmpdir(), 'icd-lasting-'));
    writeFolder(dir, toFiles(stored(projectOf(s.d))));
  });

  it('cannot be confirmed while storage cannot be reached', async () => {
    await openInterface();
    await settled();
    press('Release revision 1.2');
    away();
    const form = screen.getByRole('form', { name: /^Release ADC-500/ });
    expect(form.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(true);
    expect(form.textContent).toContain(AWAY);
  });

  it('is saved at once with the edits and the definitions it names, and Undo and Discard do not reach it', async () => {
    await openInterface();
    act(() => void now.update(describeSignal('mine')));
    press('Release revision 1.2');
    expect(main()).toContain('Confirming saves the project at once, with every unsaved edit in it. A release cannot be undone.');
    press('Cancel');
    releaseIt();
    // Nothing on screen changes before storage has said so.
    expect(shown()).toEqual(['working', 'working']);
    await settled();
    expect(posted.filter((m) => m.type === 'save')).toHaveLength(1);
    expect(main()).toMatch(/Released (AirData_Status 1\.2 and ADC-500 air data 1\.2|ADC-500 air data 1\.2 and AirData_Status 1\.2), and saved\./);
    expect([shown(), now.edits, now.dirty]).toEqual([['released', 'released'], 0, false]);
    expect(await stateOnDisk()).toEqual(['released', 'released']);
    expect((await onDisk()).project.signals[0].description).toBe('mine');
    act(() => now.undo());
    act(() => now.discard());
    expect(shown()).toEqual(['released', 'released']);
    let problems: string[] = [];
    act(() => { problems = faster().problems; });
    expect(problems.join()).toContain('is released and cannot be changed');
  });

  it('of a message definition, on its page', async () => {
    await mount('messages', { definition: s.d.definitions[0].id });
    releaseIt();
    await settled();
    expect(main()).toContain('Released AirData_Status 1.2, and saved.');
    expect(await stateOnDisk()).toEqual(['released', 'working']);
  });

  it('that cannot be written releases nothing, keeps the edits, and says why', async () => {
    await openInterface();
    act(() => void now.update(describeSignal('mine')));
    onWrite = () => { throw new Error('disk full'); };
    releaseIt();
    await settled();
    expect(screen.getByRole('form', { name: /^Release ADC-500/ }).textContent).toMatch(/Nothing was released\. .*disk full/);
    expect([shown(), now.dirty, now.project.signals[0].description]).toEqual([['working', 'working'], true, 'mine']);
    expect(await stateOnDisk()).toEqual(['working', 'working']);
    expect(states(keptDesign(held()!.project))).toEqual(['working', 'working']);
  });

  it.skipIf(process.platform === 'win32')('that may have been stored sends one to the list of revisions', async () => {
    await openInterface();
    breaks();
    releaseIt();
    await settled();
    chmodSync(dir, 0o755);
    expect(main()).toMatch(/It is not known whether the release was stored\. .*Look for it in the list of revisions/);
  });

  it('releases nothing when somebody else saved meanwhile', async () => {
    await openInterface();
    act(() => void now.update(describeSignal('mine')));
    await other(describeSignal('theirs', 1));
    releaseIt();
    await settled();
    expect(main()).toMatch(/Nothing was released\. The stored files changed meanwhile\. Look at what came in, and then release again\./);
    expect([shown(), now.project.signals[0].description, now.project.signals[1].description]).toEqual([['working', 'working'], 'mine', 'theirs']);
    expect(await stateOnDisk()).toEqual(['working', 'working']);
  });

  it('is waited for when the workbench is closed right after', async () => {
    await openInterface();
    const go = slow();
    releaseIt();
    const closing = host.closed();
    go();
    await act(() => closing);
    expect([asked, errors, held()]).toEqual([[], [], undefined]);
    expect(await stateOnDisk()).toEqual(['released', 'released']);
  });

  it('stays under an edit made elsewhere while it is stored, also when that is saved at closing', async () => {
    await openInterface();
    const go = slow();
    releaseIt();
    elsewhere();
    const closing = host.closed();
    answer = 'Save';
    go();
    await act(() => closing);
    expect(await stateOnDisk()).toEqual(['released', 'released']);
    expect((await onDisk()).project.signals[0].description).toBe('later');
    expect(errors).toEqual([]);
  });

  it('keeps an edit made elsewhere while it is stored, as an edit on top of it', async () => {
    await openInterface();
    const go = slow();
    releaseIt();
    elsewhere();
    go();
    await settled();
    expect([shown(), now.project.signals[0].description, now.edits, now.dirty]).toEqual([['released', 'released'], 'later', 1, true]);
    act(() => now.undo());
    expect([shown(), now.dirty]).toEqual([['released', 'released'], false]);
    act(() => void now.update(describeSignal('again')));
    await save();
    expect(await stateOnDisk()).toEqual(['released', 'released']);
  });

  it('is not altered by an edit of that revision while it is stored, and says so', async () => {
    await openInterface();
    const before = rate(view.design);
    const go = slow();
    releaseIt();
    let problems: string[] = [];
    act(() => { problems = faster().problems; });
    expect(problems.join()).toContain('AirData_Status 1.2 is being released, so it was not changed.');
    expect(bar()).toContain('is being released, so it was not changed');
    go();
    await settled();
    expect([shown(), rate(view.design), now.dirty]).toEqual([['released', 'released'], before, false]);
    expect(rate(keptDesign((await onDisk()).project as unknown as Project))).toBe(before);
  });

  it('is not altered by Undo while it is stored, and says so', async () => {
    await openInterface();
    act(() => void faster());
    const go = slow();
    releaseIt();
    act(() => now.undo());
    expect(bar()).toContain('AirData_Status 1.2 is being released, so it was not changed.');
    expect(rate(view.design)).toBe(100);
    go();
    await settled();
    expect([shown(), rate(view.design), now.dirty]).toEqual([['released', 'released'], 100, false]);
  });

  it('can be edited again when it was not stored', async () => {
    await openInterface();
    const go = slow(() => { throw new Error('disk full'); });
    releaseIt();
    go();
    await settled();
    let problems: string[] = ['x'];
    act(() => { problems = faster().problems; });
    expect(problems).toEqual([]);
  });

  it('is put back into a project that lacks it, content and all', async () => {
    await openInterface();
    const working = now.project;
    act(() => void faster());
    const changed = now.project;
    releaseIt();
    await settled();
    for (const behind of [working, changed]) {
      const d = keptDesign(onTopOf(now.project, behind));
      expect([states(d), rate(d)]).toEqual([['released', 'released'], 100]);
    }
  });
});
