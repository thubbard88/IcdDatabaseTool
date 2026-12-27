import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionHost } from '../src/extension/session';
import { replaceFile } from '../src/storage/jsonRepository';
import type { Handover, ToHost, ToWebview } from '../src/storage/messages';
import { stored } from '../src/storage/names';
import { keptDesign } from '../src/storage/records';
import { historyProblems } from '../src/webview/lib/commits';
import { fromText } from '../src/webview/lib/delta';
import type { Project } from '../src/webview/model/types';
import { writeFolder } from './folder';
import { threeAdcs, type Scenario } from './instances/fixtures';
import { projectOf } from './instances/project';
import { checked, jsonRepository, toFiles } from './present';
import { releasable } from './releaseFixture';

/* Issues #296 and #253: a page that is cut off while a commit or a release is being stored. The page, the host and a real folder together. */

/** What the watch would call. The watch itself is tested in cutOff.test.tsx. */
let gone: () => void;
vi.mock('../src/webview/model/cutOff', async (original) => ({ ...await original<object>(), watchHost: (_run: unknown, then: () => void) => { gone = then; return () => {}; } }));

let dir: string;
let posted: ToHost[];
let errors: string[];
/** Nothing that the host says reaches the page any more. */
let deaf: boolean;
let onWrite: (() => Promise<void> | void) | undefined;
let host: SessionHost;
let running: Promise<unknown>[];
let now: ReturnType<typeof import('../src/webview/model/store').useProject>;
let scenario: Scenario;

const onDisk = async () => (await jsonRepository(dir).load())!.project;
const label = (p: { history: { rev: string }[]; baselines: { label: string }[] }) => `${p.history[0]?.rev} ${p.baselines[0]?.label}`;
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const type = (name: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
const bar = () => screen.getByRole('region', { name: 'Project and unsaved changes' }).textContent!;
const main = () => document.querySelector('.work-main')!.textContent!;
const describeSignal = (text: string, i = 0) => (p: Project): Project => ({ ...p, signals: p.signals.map((s, k) => (k === i ? { ...s, description: text } : s)) });
const descriptions = (p: { signals: { description?: string }[] }) => [p.signals[0].description, p.signals[1].description];
const settled = async () => { await act(async () => { while (running.length) await running.shift(); }); };

const newHost = () => new SessionHost(() => checked(jsonRepository(dir, { settleMs: 5, replace: async (file, text) => { await onWrite?.(); await replaceFile(file, text); } })), {
  post: (m: ToWebview) => { if (!deaf) act(() => void window.dispatchEvent(new MessageEvent('message', { data: structuredClone(m) }))); },
  ask: async () => undefined, error: (m) => void errors.push(m), show: () => {}, reopen: () => {},
}, { known: 'Ann', need: async () => 'Ann' });

async function mount(screenId: 'changes' | 'baselines' | 'devices', target?: import('../src/webview/lib/router').Target) {
  vi.resetModules();
  now = undefined!;
  const { navigate } = await import('../src/webview/lib/router');
  const { ProjectProvider, useProject } = await import('../src/webview/model/store');
  const { Shell } = await import('../src/webview/App');
  const Spy = () => { now = useProject(); return null; };
  navigate(screenId, undefined, target);
  render(<ProjectProvider><Spy /><Shell /></ProjectProvider>);
  await waitFor(() => expect(now).toBeTruthy());
}

beforeEach(() => {
  scenario = threeAdcs({ released: false });
  [posted, errors, running, deaf, onWrite] = [[], [], [], false, undefined];
  host = newHost();
  vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage: (m: ToHost) => {
    posted.push(m);
    running.push(m.type === 'ready' ? host.start({ kind: 'folder', path: dir }) : host.receive(structuredClone(m)));
  } }));
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  document.head.innerHTML = '<meta name="icd-run" content="0badc0de" data-mark="m" data-control="c">';
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.head.innerHTML = '';
  rmSync(dir, { recursive: true, force: true, maxRetries: 20 });
});

const folderWith = (p: Parameters<typeof stored>[0]) => { dir = mkdtempSync(join(tmpdir(), 'icd-cut-')); writeFolder(dir, toFiles(stored(p))); };
const releaseRevision = () => {
  press('Release revision 1.2');
  const by = screen.getByLabelText('Released by') as HTMLInputElement;
  if (!by.readOnly) fireEvent.change(by, { target: { value: 'A. Reviewer' } });
  fireEvent.submit(by.closest('form')!);
};
const states = (p: Project) => { const d = keptDesign(p); return [d.definitions[0], d.interfaces[0]].map((x) => x.revisions[0].state); };

const ACTS = [
  {
    act: 'commit', unsure: 'It is not known whether the commit was stored.', where: 'history',
    open: async () => { folderWith(releasable()); await mount('changes'); act(() => void now.update(describeSignal('mine'))); },
    go: () => { type(/Change message, required/, 'why'); press(/^Commit \d+ changes?$/); },
    /** How often it is in a project. */
    times: (p: Project) => p.history.filter((c) => c.message === 'why').length,
    mine: 'mine',
  },
  {
    act: 'release', unsure: 'It is not known whether the release was stored.', where: 'list of baselines',
    open: async () => { folderWith(releasable()); await mount('baselines'); },
    go: () => { press('Release baseline 2.4'); press('Confirm release'); },
    times: (p: Project) => p.baselines.filter((b) => b.label === '2.4').length,
    mine: undefined,
  },
  {
    act: 'revision', unsure: 'It is not known whether the release was stored.', where: 'list of revisions',
    open: async () => { folderWith(projectOf(scenario.d)); await mount('devices', { interface: scenario.d.interfaces[0].id }); act(() => void now.update(describeSignal('mine'))); },
    go: releaseRevision,
    times: (p: Project) => (states(p).every((s) => s === 'released') ? 1 : 0),
    mine: 'mine',
  },
];

describe.each(ACTS)('a page that is cut off while a $act is being stored', ({ unsure, where, open, go, times, mine }) => {
  /** Up to the cut, with one more edit made while it is stored. */
  async function cutOff() {
    await open();
    let finish!: () => void;
    let fail = false;
    const waits = new Promise<void>((done) => { finish = done; });
    onWrite = async () => { await waits; if (fail) throw new Error('killed'); };
    go();
    expect(bar()).toContain('Saving…');
    act(() => void now.update(describeSignal('later', 1)));
    deaf = true;
    act(() => gone());
    const end = async (store: boolean) => { fail = !store; finish(); await settled(); onWrite = undefined; };
    return { end };
  }
  const link = () => screen.getByRole('link', { name: 'Open again with my edits' }).getAttribute('href')!;

  /** The run that comes next, and the page it makes. */
  async function again(href: string) {
    const sent = fromText((JSON.parse(decodeURIComponent(href.slice(href.indexOf('?') + 1))) as string[])[0]) as Handover;
    cleanup();
    deaf = false;
    host = newHost();
    host.takeOver({ kind: 'folder', path: dir }, sent);
    await mount('changes');
    await settled();
    await waitFor(() => expect(now.project.signals[1].description).toBe('later'));
    return sent;
  }

  it('says that it is not known, stops waiting, and hands over the edits without it', async () => {
    const { end } = await cutOff();
    expect(main()).toContain(`${unsure} This tab was cut off before the answer came. What is opened again shows it in the ${where}.`);
    expect(screen.getAllByRole('alert')[0].textContent).toContain(`${unsure} What is opened again shows it in the ${where}.`);
    expect([now.saving, bar().includes('Saving…'), times(now.project)]).toEqual([false, false, 0]);
    const said: { ok: boolean; why?: string }[] = [];
    act(() => now.settle({ act: 'commit', seen: now.project, change: (p) => p, done: (how) => said.push(how) }));
    expect(said).toEqual([{ ok: false, why: expect.stringContaining('This tab is cut off') }]);
    await end(false);
  });

  it('loses no edit when it was not stored, and it is then made once', async () => {
    const { end } = await cutOff();
    const href = link();
    await end(false);
    expect(times(await onDisk() as unknown as Project)).toBe(0);
    await again(href);
    expect([now.conflicts.length, now.dirty, times(now.project), descriptions(now.project)]).toEqual([0, true, 0, [mine ?? descriptions(now.project)[0], 'later']]);
    press('Save');
    await settled();
    const disk = await onDisk();
    expect(descriptions(disk)).toEqual(descriptions(now.project));
    expect(times(disk as unknown as Project)).toBe(0);
    if (mine) expect(disk.signals[0].description).toBe(mine);
  });

  it('is not made twice when it was stored after all, and the edits meet no conflict with it', async () => {
    const { end } = await cutOff();
    const href = link();
    await end(true);
    const written = await onDisk();
    expect(times(written as unknown as Project)).toBe(1);
    await again(href);
    await waitFor(() => expect(times(now.project)).toBe(1));
    expect([now.conflicts.length, now.dirty, now.project.signals[1].description]).toEqual([0, true, 'later']);
    if (mine) expect(now.project.signals[0].description).toBe(mine);
    expect(now.project.commitDraft).toBe(written.commitDraft);
    press('Save');
    await settled();
    const disk = await onDisk();
    expect([times(disk as unknown as Project), disk.signals[1].description]).toEqual([1, 'later']);
    expect([label(disk), historyProblems(disk)]).toEqual([label(written), []]);
    expect(errors).toEqual([]);
  });
});

describe('a commit that was stored, with nothing edited since', () => {
  it('opens again as it was stored: nothing unsaved, and nothing to settle', async () => {
    folderWith(releasable());
    await mount('changes');
    act(() => void now.update(describeSignal('mine')));
    let finish!: () => void;
    const waits = new Promise<void>((done) => { finish = done; });
    onWrite = () => waits;
    type(/Change message, required/, 'why');
    press(/^Commit 1 change$/);
    deaf = true;
    act(() => gone());
    const href = screen.getByRole('link', { name: 'Open again with my edits' }).getAttribute('href')!;
    finish();
    await settled();
    onWrite = undefined;
    cleanup();
    deaf = false;
    host = newHost();
    host.takeOver({ kind: 'folder', path: dir }, fromText((JSON.parse(decodeURIComponent(href.slice(href.indexOf('?') + 1))) as string[])[0]) as Handover);
    await mount('changes');
    await settled();
    await waitFor(() => expect(label(now.project)).toBe('r119 2.3'));
    expect([now.dirty, now.conflicts.length, now.project.commitDraft, now.project.signals[0].description]).toEqual([false, 0, '', 'mine']);
    expect(now.project.history.filter((c) => c.message === 'why')).toHaveLength(1);
    expect(bar()).toContain('they hold every edit that you had here. Nothing is unsaved.');
    expect(bar()).not.toContain('Undo goes back');
  });
});
