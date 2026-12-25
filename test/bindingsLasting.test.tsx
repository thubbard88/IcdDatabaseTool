import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionHost } from '../src/extension/session';
import { replaceFile } from '../src/storage/jsonRepository';
import type { Handover, ToHost, ToWebview } from '../src/storage/messages';
import { stored } from '../src/storage/names';
import { addConfiguration } from '../src/webview/lib/bindings/edit';
import { fromText } from '../src/webview/lib/delta';
import type { Project } from '../src/webview/model/types';
import { writeFolder } from './folder';
import { made, seeded } from './integrationFixture';
import { checked, jsonRepository, toFiles } from './present';
import { releasable } from './releaseFixture';

/* Issue #276 with #253 and #296: integration data that is not saved, when a commit saves at once and when a tab is cut off. The page, the host and a real folder together. */

let gone: () => void;
vi.mock('../src/webview/model/cutOff', async (original) => ({ ...await original<object>(), watchHost: (_run: unknown, then: () => void) => { gone = then; return () => {}; } }));

let dir: string;
let deaf: boolean;
let onWrite: (() => Promise<void> | void) | undefined;
let host: SessionHost;
let running: Promise<unknown>[];
let now: ReturnType<typeof import('../src/webview/model/store').useProject>;

const onDisk = async () => (await jsonRepository(dir).load())!.project;
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const bar = () => screen.getByRole('region', { name: 'Project and unsaved changes' }).textContent!;
const settled = async () => { await act(async () => { while (running.length) await running.shift(); }); };
const describeSignal = (p: Project): Project => ({ ...p, signals: p.signals.map((s, k) => (k ? s : { ...s, description: 'mine' })) });
const configure = (name: string) => act(() => void now.update((p) => made(addConfiguration(p, { name, default: 'off', lrus: {} }, seeded(name.length * 1000))).project));
const names = (p: Project) => (p.configurations ?? []).map((c) => c.name).sort();
const commit = () => { fireEvent.change(screen.getByLabelText(/Change message, required/), { target: { value: 'why' } }); press(/^Commit \d+ changes?$/); };
const commits = (p: Project) => p.history.filter((c) => c.message === 'why');

const newHost = () => new SessionHost(() => checked(jsonRepository(dir, { settleMs: 5, replace: async (file, text) => { await onWrite?.(); await replaceFile(file, text); } })), {
  post: (m: ToWebview) => { if (!deaf) act(() => void window.dispatchEvent(new MessageEvent('message', { data: structuredClone(m) }))); },
  ask: async () => undefined, error: () => {}, show: () => {}, reopen: () => {},
}, { known: 'Ann', need: async () => 'Ann' });

async function mount() {
  vi.resetModules();
  now = undefined!;
  const { navigate } = await import('../src/webview/lib/router');
  const { ProjectProvider, useProject } = await import('../src/webview/model/store');
  const { Shell } = await import('../src/webview/App');
  const Spy = () => { now = useProject(); return null; };
  navigate('changes');
  render(<ProjectProvider><Spy /><Shell /></ProjectProvider>);
  await waitFor(() => expect(now).toBeTruthy());
}

beforeEach(async () => {
  [running, deaf, onWrite] = [[], false, undefined];
  dir = mkdtempSync(join(tmpdir(), 'icd-bind-'));
  writeFolder(dir, toFiles(stored(releasable())));
  host = newHost();
  vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage: (m: ToHost) => void running.push(m.type === 'ready' ? host.start({ kind: 'folder', path: dir }) : host.receive(structuredClone(m))) }));
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  document.head.innerHTML = '<meta name="icd-run" content="0badc0de" data-mark="m" data-control="c">';
  await mount();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.head.innerHTML = '';
  rmSync(dir, { recursive: true, force: true, maxRetries: 20 });
});

/** A commit that waits at its first file, and then is written or fails. */
function held() {
  let finish!: () => void;
  let fail = false;
  const waits = new Promise<void>((done) => { finish = done; });
  onWrite = async () => { await waits; if (fail) throw new Error('killed'); };
  return async (store: boolean) => { fail = !store; finish(); await settled(); onWrite = undefined; };
}

describe('a commit with integration data that is not saved', () => {
  beforeEach(() => {
    act(() => void now.update(describeSignal));
    configure('SIL');
    expect(bar()).toContain('1 configuration not saved');
  });

  it('stores it beside the commit, which does not hold it', async () => {
    commit();
    await settled();
    const disk = await onDisk();
    expect(names(disk)).toEqual(['SIL']);
    expect(commits(disk)).toHaveLength(1);
    expect(JSON.stringify([commits(disk), disk.committed])).not.toContain('SIL');
    expect([now.dirty, bar().includes('not saved')]).toEqual([false, false]);
  });

  it('leaves it unsaved, and says so, when the commit cannot be stored', async () => {
    const end = held();
    commit();
    await end(false);
    const disk = await onDisk();
    expect([names(disk), commits(disk)]).toEqual([[], []]);
    expect([names(now.project), now.dirty]).toEqual([['SIL'], true]);
    expect(bar()).toContain('1 configuration not saved');
  });

  it('keeps what is made while it is stored as not saved', async () => {
    const end = held();
    commit();
    configure('Later bench');
    await end(true);
    expect(names(await onDisk())).toEqual(['SIL']);
    expect(names(now.project)).toEqual(['Later bench', 'SIL']);
    expect(bar()).toContain('1 configuration not saved');
    press('Save');
    await settled();
    expect(names(await onDisk())).toEqual(['Later bench', 'SIL']);
  });
});

/** The link of the page that is cut off, followed by the run of the extension that comes next. */
async function again(end?: () => Promise<void>) {
  deaf = true;
  act(() => gone());
  const href = screen.getByRole('link', { name: /^Open again/ }).getAttribute('href')!;
  await end?.();
  const sent = fromText((JSON.parse(decodeURIComponent(href.slice(href.indexOf('?') + 1))) as string[])[0]) as Handover;
  cleanup();
  deaf = false;
  host = newHost();
  host.takeOver({ kind: 'folder', path: dir }, sent);
  await mount();
  await settled();
}

describe('a tab that is cut off with integration data that is not saved', () => {
  it('hands it over also with no edit of the design beside it', async () => {
    configure('SIL');
    await again();
    await waitFor(() => expect(names(now.project)).toEqual(['SIL']));
    expect([now.dirty, bar().includes('1 configuration not saved'), now.conflicts.length]).toEqual([true, true, 0]);
    press('Save');
    await settled();
    expect(names(await onDisk())).toEqual(['SIL']);
  });

  it.each([['was not stored', false], ['was stored after all', true]])('hands it over after a commit that was cut off and %s', async (_how, store) => {
    act(() => void now.update(describeSignal));
    configure('SIL');
    const end = held();
    commit();
    configure('Later bench');
    await again(() => end(store));
    await waitFor(() => expect(names(now.project)).toEqual(['Later bench', 'SIL']));
    expect([now.conflicts.length, now.dirty, commits(now.project).length]).toEqual([0, true, store ? 1 : 0]);
    expect(bar()).toContain(`${store ? '1 configuration' : '2 configurations'} not saved`);
    press('Save');
    await settled();
    const disk = await onDisk();
    expect([names(disk), commits(disk).length, disk.signals[0].description]).toEqual([['Later bench', 'SIL'], store ? 1 : 0, 'mine']);
  });
});
