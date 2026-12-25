import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { markRun } from '../src/extension/alive';
import { SessionHost } from '../src/extension/session';
import { fromText } from '../src/webview/lib/delta';
import type { Handover, ToHost, ToWebview } from '../src/storage/messages';
import { received, toSend } from '../src/storage/records';
import { handoverLink, watchHost } from '../src/webview/model/cutOff';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';
import { memoryStorage } from './storages';

/* Issue #296: after a restart of the extensions an open tab stays, and nothing answers it. */

const MARK = 'https://host.example/alive';
const CONTROL = 'https://host.example/control';
const labelled = (baselineLabel: string): Project => ({ ...sampleProject(), baselineLabel });
const handedOver = (link: string) => fromText((JSON.parse(decodeURIComponent(link.slice(link.indexOf('?') + 1))) as string[])[0]) as Handover;

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); document.head.innerHTML = ''; });

const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe('the watch on the run that made a page', () => {
  const watch = (read: (address: string) => Promise<number>) => {
    const gone = vi.fn();
    const stop = watchHost({ run: 'r', mark: MARK, control: CONTROL }, gone, read);
    return { gone, stop };
  };

  it('says it once the file has gone, within a few seconds', async () => {
    let there = true;
    const { gone } = watch(async (a) => (a === CONTROL || there ? 200 : 404));
    await pass(60_000);
    expect(gone).not.toHaveBeenCalled();
    there = false;
    await pass(3000);
    expect(gone).toHaveBeenCalledOnce();
    await pass(60_000);
    expect(gone).toHaveBeenCalledOnce();
  });

  it('takes no time, however long, for a sign: no answer, an error, or a computer that slept', async () => {
    const never = watch(() => new Promise(() => {}));
    const failing = watch(async () => { throw new Error('no'); });
    const there = watch(async () => 200);
    await pass(3_600_000);
    vi.setSystemTime(Date.now() + 86_400_000);
    await pass(10_000);
    for (const w of [never, failing, there]) expect(w.gone).not.toHaveBeenCalled();
  });

  it('is not misled when nothing can be read, when the file was never there, or by one miss', async () => {
    let down = false;
    const cut = watch(async () => (down ? 404 : 200));
    const unseen = watch(async (a) => (a === CONTROL ? 200 : 404));
    let reads = 0;
    const once = watch(async (a) => (a === MARK && ++reads === 2 ? 404 : 200));
    await pass(2000);
    down = true;
    await pass(60_000);
    for (const w of [cut, unseen, once]) expect(w.gone).not.toHaveBeenCalled();
  });
});

describe('the file of a run', () => {
  it('is there until the run removes it, and the next run removes those of runs that ended', () => {
    const dir = mkdtempSync(join(tmpdir(), 'icd-alive-'));
    try {
      const host = 'here';
      const first = markRun(dir, 'aaaaaaaa', { host, pid: 11 });
      markRun(dir, 'bbbbbbbb', { host, pid: 12 });
      writeFileSync(join(dir, 'elsewhere.11.cccccccc'), '');
      const third = markRun(dir, 'dddddddd', { host, pid: 13, alive: (pid) => pid !== 11 });
      expect(readdirSync(dir).sort()).toEqual(['control', 'elsewhere.11.cccccccc', 'here.12.bbbbbbbb', 'here.13.dddddddd']);
      third.remove();
      first.remove();
      expect(readdirSync(dir).sort()).toEqual(['control', 'elsewhere.11.cccccccc', 'here.12.bbbbbbbb']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('a page whose host has gone', () => {
  let posted: ToHost[];
  let there: boolean;
  let now: ReturnType<typeof useProject>;
  const Grab = () => { now = useProject(); return <button type="button">inside</button>; };
  const say = (m: ToWebview) => act(async () => { window.dispatchEvent(new MessageEvent('message', { data: m })); });

  const api = { postMessage: (m: ToHost) => { posted.push(m); } };
  const open = async () => {
    posted = [];
    there = true;
    vi.stubGlobal('acquireVsCodeApi', () => api);
    vi.stubGlobal('fetch', async (a: string) => ({ status: a.startsWith(CONTROL) || there ? 200 : 404 }));
    document.head.innerHTML = `<meta name="icd-run" content="0badc0de" data-mark="${MARK}" data-control="${CONTROL}">`;
    const view = render(<ProjectProvider><Grab /></ProjectProvider>);
    await say({ type: 'project', reason: 'load', session: 1, revision: 'r1', project: toSend(labelled('A')), folder: '/data/icd' });
    return view;
  };
  const edit = () => act(() => { now.update((p) => ({ ...p, baselineLabel: 'A edited' })); });

  it('says so at the top, takes no more edits, ends a save, and hands over what was not saved', async () => {
    const view = await open();
    edit();
    act(() => now.save());
    expect(now.saving).toBe(true);
    await pass(10_000);
    expect(screen.queryByRole('alert')).toBeNull();
    there = false;
    await pass(3000);
    const notice = screen.getByRole('alert');
    expect(notice.textContent).toContain('cut off');
    expect(notice.textContent).toContain('1 unsaved edit');
    expect(notice.textContent).toContain('A save was under way');
    expect(view.container.firstElementChild).toBe(notice);
    expect(screen.getByText('inside').closest('[inert]')).toBeTruthy();
    expect(now.saving).toBe(false);
    const before = now.project;
    act(() => { expect(now.update((p) => ({ ...p, baselineLabel: 'later' }))).toBe(false); });
    act(() => now.undo());
    act(() => now.discard());
    act(() => now.save());
    expect(now.project).toBe(before);
    expect(posted.filter((m) => m.type === 'save')).toHaveLength(1);

    const link = screen.getByRole('link', { name: 'Open again with my edits' }).getAttribute('href')!;
    expect(link.startsWith('command:icdWorkbench.takeOver?')).toBe(true);
    const sent = handedOver(link);
    expect(sent).toMatchObject({ run: '0badc0de', folder: '/data/icd', base: 'r1' });

    // The run that came after it: the edits are put back, on the version they were made on, as unsaved ones.
    const store = memoryStorage();
    store.put(labelled('A'));
    const posts: ToWebview[] = [];
    const host = new SessionHost(() => store.open(), { post: (m) => posts.push(m), ask: async () => undefined, error: () => {}, show: () => {}, reopen: () => {} }, { known: 'me', need: async () => 'me' });
    host.takeOver({ kind: 'folder', path: store.path }, sent);
    expect(host.unsaved).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    await host.start({ kind: 'folder', path: store.path });
    const restore = posts.find((m) => m.type === 'restore')!;
    expect(received((restore as Extract<ToWebview, { type: 'restore' }>).project).baselineLabel).toBe('A edited');
    store.dispose();
  });

  it('with nothing unsaved only offers to open again, and hands over no project', async () => {
    await open();
    there = false;
    await pass(3000);
    expect(screen.getByRole('alert').textContent).toContain('There was nothing unsaved');
    expect(handedOver(screen.getByRole('link', { name: 'Open again' }).getAttribute('href')!).changes).toBeUndefined();
  });

  it('hands over the whole of a project that is stored nowhere yet', () => {
    const sent = handedOver(handoverLink('r', { stored: false, base: '', saved: labelled('empty'), working: labelled('A') }));
    expect(sent.stored).toBeUndefined();
    expect(sent.changes).toBeDefined();
  });
});
