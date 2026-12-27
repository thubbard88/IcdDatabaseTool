import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ToHost, ToWebview } from '../src/storage/messages';
import { emptyProject } from '../src/core/model/empty';
import { sampleProject } from '../src/webview/model/sample';
import { pendingOf } from '../src/core/shared';
import type { Project } from '../src/core/model/types';

let posted: ToHost[];
let now: { project: Project; dirty: boolean; edits: number; update: (change: (p: Project) => Project) => void };
const post = (m: ToWebview) => act(() => void window.dispatchEvent(new MessageEvent('message', { data: m })));

async function mount(link = true) {
  posted = [];
  if (link) vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage: (m: ToHost) => void posted.push(m) }));
  vi.resetModules();
  const store = await import('../src/webview/model/store');
  const { SaveBar } = await import('../src/webview/components/SaveBar');
  const Spy = () => { now = store.useProject(); return null; };
  render(<store.ProjectProvider><Spy /><SaveBar /></store.ProjectProvider>);
}
const load = (folder: string | undefined, more: object = {}) =>
  post({ type: 'project', reason: 'load', session: 1, revision: 'r1', project: sampleProject(), folder, ...(folder ? { name: folder.split('/').pop(), kind: 'folder' } : {}), user: 'Ann', ...more } as ToWebview);
const edit = (text = '!') => act(() => now.update((p) => ({ ...p, commitDraft: p.commitDraft + text, nextRelease: p.nextRelease + text })));
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const click = (name: string | RegExp) => fireEvent.click(button(name));
const bar = () => screen.getByRole('region', { name: 'Project and unsaved changes' });
const why = (name: string) => document.getElementById(button(name).getAttribute('aria-describedby')!)!.textContent;
const saves = () => posted.filter((m) => m.type === 'save');

beforeEach(() => { vi.unstubAllGlobals(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('where the project is', () => {
  it('is shown in full, so that two folders with the same name are told apart, and follows only what was opened', async () => {
    await mount();
    load('/work/rev-a/icd');
    expect(bar().textContent).toContain('/work/rev-a/icd');
    expect(why('Save')).toBe('There are no unsaved edits.');
    edit();
    expect(why('Save')).toMatch(/^Saves to \/work\/rev-a\/icd/);
    load('/work/rev-b/icd', { session: 2 });
    expect(bar().textContent).toContain('/work/rev-b/icd');
    // A load that comes late, from the folder before.
    load('/work/rev-a/icd');
    expect(bar().textContent).not.toContain('rev-a');
  });
  it('is no folder at first, with a way to the first save', async () => {
    await mount();
    load(undefined, { project: undefined });
    expect(bar().textContent).toContain('No folder selected');
    expect(why('Save to a folder…')).toBe('There are no unsaved edits.');
    click('Save to a folder…');
    expect(posted.some((m) => m.type === 'chooseFolder')).toBe(false);
    edit();
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    click('Save to a folder…');
    expect(posted.filter((m) => m.type === 'chooseFolder')).toHaveLength(2);
    expect(saves()).toEqual([]);
    post({ type: 'savedAs', session: 1, version: 1, revision: 'r2', project: { ...emptyProject(), nextRelease: '1.0!' }, folder: '/new/icd', name: 'icd', kind: 'folder' });
    expect(bar().textContent).toContain('/new/icd');
    expect(button('Save')).toBeTruthy();
  });
  it('names a database, says when it cannot be reached, and when that is over', async () => {
    await mount();
    load('Aircraft in database icd on db.example', { name: 'Aircraft', kind: 'postgres' });
    edit();
    post({ type: 'storage', session: 1, trouble: { offline: true, message: 'No answer.' } });
    expect(within(bar()).getByText('Database cannot be reached')).toBeTruthy();
    // Trying again is how to find out, so Save stays.
    expect(button('Save').getAttribute('aria-disabled')).toBeNull();
    click('Details');
    expect(bar().textContent).toMatch(/A database.*No answer\. The last version read is shown/);
    post({ type: 'storage', session: 1 });
    expect(bar().textContent).not.toMatch(/cannot be reached/);
    post({ type: 'storage', session: 1, trouble: { offline: false, message: 'signals.json is damaged.' } });
    expect(within(bar()).getByText('Stored data cannot be read')).toBeTruthy();
  });
  it('is only the page in a browser', async () => {
    await mount(false);
    expect(bar().textContent).toContain('Sample data, not saved');
    expect(screen.queryByRole('button', { name: /Your name/ })).toBeNull();
  });
});

describe('Discard changes', () => {
  it('names the project and the number of edits, and keeps everything unless confirmed', async () => {
    await mount();
    load('/work/icd');
    edit(); edit();
    const before = now.project;
    for (const keep of [() => click('Keep editing'), () => fireEvent.keyDown(document.activeElement!, { key: 'Escape' })]) {
      click('Discard changes');
      const question = screen.getByRole('alertdialog', { name: 'Discard 2 unsaved edits in icd?' });
      expect(document.activeElement).toBe(within(question).getByRole('button', { name: 'Keep editing' }));
      keep();
      expect(screen.queryByRole('alertdialog')).toBeNull();
      expect(document.activeElement).toBe(button('Discard changes'));
      expect([now.project, now.edits]).toEqual([before, 2]);
    }
    click('Discard changes');
    click('Discard 2 unsaved edits');
    expect(now.dirty).toBe(false);
    expect(now.project.nextRelease).toBe(sampleProject().nextRelease);
    expect(why('Discard changes')).toBe('There are no unsaved edits.');
  });
  it('leaves what is saved but not committed', async () => {
    await mount();
    const changed = { ...sampleProject(), signals: sampleProject().signals.map((s, i) => (i ? s : { ...s, description: 'saved, not committed' })) };
    load('/work/icd', { project: changed });
    const pending = pendingOf(now.project).length;
    expect(pending).toBeGreaterThan(0);
    edit();
    click('Discard changes');
    click('Discard 1 unsaved edit');
    expect(now.project.signals[0].description).toBe('saved, not committed');
    expect(pendingOf(now.project)).toHaveLength(pending);
  });
  it('takes the question back when another project opens, or a save begins', async () => {
    await mount();
    load('/work/icd');
    edit();
    click('Discard changes');
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(why('Discard changes')).toBe('The save is under way.');
    post({ type: 'saveFailed', session: 1, version: 1, message: 'Disk full.' });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    click('Discard changes');
    load('/work/other', { session: 2 });
    edit();
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});

describe('a save', () => {
  it('that fails keeps the edits and their number, and can be repeated', async () => {
    await mount();
    load('/work/icd');
    edit(); edit();
    click('Save');
    expect(screen.getByRole('status').textContent).toBe('Saving…');
    post({ type: 'saveFailed', session: 1, version: 2, message: 'Disk full.' });
    expect(screen.getByRole('alert').textContent).toBe('Not saved. Disk full.');
    expect(screen.getByRole('status').textContent).toBe('Unsaved changes · 2 edits');
    click('Save');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(saves()).toHaveLength(2);
    edit();
    // The answer is about two edits; the third stays unsaved.
    post({ type: 'saved', session: 1, version: 2, revision: 'r2' });
    expect(screen.getByRole('status').textContent).toBe('Unsaved changes · 1 edit');
  });
  it('that went on top of others says who and what, in lines of their own, and leads there', async () => {
    await mount();
    load('/work/icd');
    edit();
    click('Save');
    const sent = now.project;
    const id = sent.signals[0].id;
    const saved = { type: 'saved' as const, session: 1, version: 1, revision: 'r3', over: ['r2'] } satisfies Partial<ToWebview>;
    const others = { by: ['Ben'], what: '1 signal', first: `signals/${id}` };
    // A set that does not fit is not used for anything. The save waits for the whole.
    post({ ...saved, onTop: { sent: 'sent-1', set: '{"v":1}', notes: [], others } });
    expect(posted.at(-1)).toEqual({ type: 'wanted', session: 1, version: 1 });
    expect(screen.getByRole('status').textContent).toMatch(/Saving/);
    post({ ...saved, onTop: { sent: 'sent-1', project: { ...sent, signals: sent.signals.map((x, i) => (i ? x : { ...x, description: 'theirs' })) } as never, notes: ['Both edited it.'], others } });
    expect([now.dirty, now.project.signals[0].description]).toEqual([false, 'theirs']);
    const said = within(bar()).getByRole('alert');
    expect([...said.querySelectorAll('p')].map((x) => x.textContent)).toEqual(['Saved. Ben stored changes meanwhile: 1 signal. They are in your project now. See what changed', 'Both edited it.']);
    const link = within(said).getByText('See what changed');
    link.focus();
    expect(document.activeElement).toBe(link);
    expect(decodeURIComponent(link.closest('a')!.getAttribute('href')!)).toBe(`#/changes/signals/${id}`);
  });
  it('waits for conflicts, which the bar counts and leads to', async () => {
    await mount();
    load('/work/icd');
    edit();
    post({ type: 'project', reason: 'external', session: 1, revision: 'r2', project: { ...sampleProject(), nextRelease: '9.9' }, folder: '/work/icd', name: 'icd', kind: 'folder' });
    expect(why('Save')).toBe('Settle the conflicts first.');
    click('Save');
    expect(saves()).toEqual([]);
    click('1 conflict to settle');
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: /Someone else changed the same value/ }));
    expect(screen.getByRole('rowheader', { name: 'Next release' }).closest('tr')!.textContent).toContain('9.9');
    expect(screen.getByRole('radiogroup', { name: 'Keep for Next release' })).toBeTruthy();
    click('Discard changes');
    expect(screen.getByRole('alertdialog', { name: /^Discard 1 unsaved edit/ }).textContent).toMatch(/The version stored now is shown instead/);
  });
});

it('has the rest in Details, and does not take the name for a login', async () => {
  await mount();
  load('/work/icd');
  expect(button('Details').getAttribute('aria-expanded')).toBe('false');
  click('Details');
  expect(button('Details').getAttribute('aria-expanded')).toBe('true');
  expect(bar().textContent).toMatch(new RegExp(`${sampleProject().history[0].rev}.*Baseline 2\\.3.*Ann\\. It is recorded as you gave it, and is not a login`));
  click('Change it');
  expect(posted.at(-1)).toEqual({ type: 'name' });
});

describe('a save that gets no answer', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('is not left at Saving without a word, and is not taken to have failed', async () => {
    await mount();
    load('/work/icd');
    edit();
    vi.useFakeTimers();
    click('Save');
    act(() => { vi.advanceTimersByTime(19_000); });
    expect(bar().textContent).not.toContain('no answer yet');
    act(() => { vi.advanceTimersByTime(2000); });
    expect(bar().textContent).toContain('Saving…');
    expect(bar().textContent).toContain('There is no answer yet');
    expect(now.dirty).toBe(true);
    post({ type: 'saveFailed', session: 1, version: saves()[0].version, message: 'Disk full.' });
    expect(bar().textContent).not.toContain('no answer yet');
  });
});
