import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ToHost, ToWebview } from '../src/storage/messages';
import { SCREENS } from '../src/webview/lib/screens';
import type { Route, Target } from '../src/webview/lib/router';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';

/** The screens of a project that can be read and not edited, and of one whose right comes and goes. */

const WHY = 'You can read this project. Editing needs the right to edit.';
const project = sampleProject();

let posted: ToHost[];
let now: { project: Project; dirty: boolean; edits: number; update: (change: (p: Project) => Project) => boolean; undo: () => void; save: () => void };
let go: (screen: Route['screen'], param?: string, target?: Target) => void;
let draw: () => void;

const post = (m: ToWebview) => act(() => void window.dispatchEvent(new MessageEvent('message', { data: m })));
const rights = (readOnly?: string) => post({ type: 'access', session: 1, ...(readOnly ? { readOnly } : {}) });

async function mount(readOnly?: string) {
  posted = [];
  vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage: (m: ToHost) => void posted.push(m) }));
  vi.resetModules();
  const store = await import('../src/webview/model/store');
  const { Shell } = await import('../src/webview/App');
  const router = await import('../src/webview/lib/router');
  const Spy = () => { now = store.useProject(); return null; };
  draw = () => {
    cleanup();
    render(<store.ProjectProvider><Spy /><Shell /></store.ProjectProvider>);
    post({ type: 'project', reason: 'load', session: 1, revision: 'r1', project, folder: '/work/icd', name: 'icd', kind: 'folder', user: 'Ann', ...(readOnly ? { readOnly } : {}) } as ToWebview);
  };
  go = (to, param, target) => { draw(); act(() => router.navigate(to, param, target)); };
  draw();
}

beforeEach(() => vi.spyOn(window, 'scrollTo').mockImplementation(() => {}));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

/** What can be pressed or typed in, on the screen and beside it. */
const open = () => [...document.querySelectorAll<HTMLElement>('.work button, .work input, .work select, .work textarea, .place button')]
  .filter((e) => !e.matches(':disabled, [readonly], [aria-disabled="true"]'));
const nameOf = (e: Element) => `${e.tagName.toLowerCase()} ${(e.getAttribute('aria-label') ?? (e.textContent || e.closest('label')?.textContent) ?? '').slice(0, 45)}`;
const refused = () => screen.queryAllByRole('alert').some((a) => a.textContent === WHY);

/** Presses it, or puts something else in it. */
function use(e: HTMLElement) {
  if (e instanceof HTMLSelectElement) {
    const other = [...e.options].find((o) => o.value !== e.value);
    if (other) fireEvent.change(e, { target: { value: other.value } });
  } else if (e instanceof HTMLTextAreaElement || (e instanceof HTMLInputElement && ['text', 'number', 'search'].includes(e.type))) {
    fireEvent.change(e, { target: { value: e.type === 'number' ? '7' : 'zz' } });
    fireEvent.blur(e);
  } else fireEvent.click(e);
}

const dev = project.devices[0];
const ROUTES: [Route['screen'], string?, Target?][] = [
  ...SCREENS.map((s): [Route['screen']] => [s.id]),
  ['signals', project.signals[0].id], ['signals', project.signals[3].id], ['messages', project.messages[1].id], ['routing', project.messages[1].id, { receiver: 'FCC-A' }],
  ['devices', dev.uid], ['devices', undefined, { show: 'interfaces' }], ['devices', undefined, { show: 'types' }], ['buses', 'A429-TX3'], ['connectors', 'FCC-A'],
  ['software', 'ADC-1'], ['software', `FCC-A~${project.signals[0].id}`], ['baselines', 'import:export'], ['timing', undefined, { tab: 'sampling' }],
];

describe('an account that may only read', () => {
  it('sees every screen, and why nothing can be changed', async () => {
    await mount(WHY);
    const errors = vi.spyOn(console, 'error');
    for (const [to, param, target] of ROUTES) {
      go(to, param, target);
      expect(document.querySelector('.work h1, .work h2'), to).not.toBeNull();
      expect(document.querySelector('.read-only-bar')!.textContent, to).toContain(WHY);
      expect(screen.queryByRole('button', { name: /^Save( to a folder…)?$/ }), to).toBeNull();
      // Opening a screen edits nothing, and tries nothing.
      expect(refused(), to).toBe(false);
      expect(now.dirty, to).toBe(false);
    }
    expect(errors.mock.calls).toEqual([]);
  }, 60_000);

  // A control that is on and whose edit the store has to refuse was missed: it should be off.
  it('has no control that would edit', async () => {
    await mount(WHY);
    const tried = new Set<string>();
    const missed: string[] = [];
    for (const [to, param, target] of ROUTES) {
      go(to, param, target);
      const count = open().length;
      for (let i = 0; i < count; i++) {
        const before = open()[i];
        if (!before) break;
        const key = `${to} ${nameOf(before).replace(/\[[^\]]*\]|\d+/g, '#')}`;
        if (tried.has(key)) continue;
        tried.add(key);
        go(to, param, target);
        const e = open()[i];
        if (!e) continue;
        use(e);
        if (refused() || now.dirty) missed.push(`${to} ${param ?? ''}: ${nameOf(e)}`);
      }
    }
    expect(missed).toEqual([]);
    expect(tried.size).toBeGreaterThan(200);
  }, 300_000);

  it('can ask for no edit by another way', async () => {
    await mount(WHY);
    act(() => void now.update((p) => ({ ...p, nextRelease: '9' })));
    expect(now.dirty).toBe(false);
    expect(refused()).toBe(true);
    post({ type: 'action', action: 'add', kind: 'signal' });
    expect(document.querySelector('form')).toBeNull();
    go('signals', 'add-signal');
    expect(screen.getByRole('heading', { name: 'This cannot be done here now' }).closest('section')!.textContent).toContain(WHY);
  });

  it('can export, and is offered no commit and no release', async () => {
    await mount(WHY);
    go('checks');
    fireEvent.click(screen.getByRole('button', { name: 'Export report' }));
    expect(posted.some((m) => m.type === 'export')).toBe(true);
    go('changes');
    expect(screen.queryByRole('button', { name: /^Commit \d/ })).toBeNull();
    expect(screen.getByText(/Nothing can be committed/).textContent).toContain(WHY);
    go('baselines');
    expect(screen.queryByRole('button', { name: /^(Prepare a release|Release )/ })).toBeNull();
    expect(screen.getByText(/Nothing can be released/).textContent).toContain(WHY);
  });
});

describe('an account that may edit', () => {
  it('sees nothing of this', async () => {
    await mount();
    for (const [to] of ROUTES) {
      go(to);
      expect(document.querySelector('.read-only-bar'), to).toBeNull();
      expect(document.querySelector('fieldset:disabled'), to).toBeNull();
      expect(screen.getByRole('button', { name: 'Save' }), to).toBeTruthy();
    }
    go('baselines');
    expect(screen.getByRole('button', { name: 'Prepare a release' })).toBeTruthy();
  }, 60_000);
});

describe('a right that is taken away', () => {
  const edit = () => act(() => void now.update((p) => ({ ...p, nextRelease: 'kept' })));

  it('leaves the edits, which can be copied out, and saved once it is back', async () => {
    await mount();
    edit();
    rights(WHY);
    expect(now.project.nextRelease).toBe('kept');
    expect(now.dirty).toBe(true);
    // Neither saved nor taken back.
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
    act(() => { now.save(); now.undo(); });
    expect(posted.filter((m) => m.type === 'save')).toEqual([]);
    expect(now.project.nextRelease).toBe('kept');
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    const undo = screen.getByRole('button', { name: 'Undo' });
    expect(undo.getAttribute('aria-disabled')).toBe('true');
    expect(document.getElementById(undo.getAttribute('aria-describedby')!)!.textContent).toBe(WHY);
    fireEvent.click(screen.getByRole('button', { name: 'Save a list of the edits…' }));
    const list = posted.find((m): m is Extract<ToHost, { type: 'export' }> => m.type === 'export')!;
    expect(list.name).toBe('unsaved-edits.txt');
    expect(list.text).toContain(`Next release: ${project.nextRelease} -> kept`);

    rights();
    expect(document.querySelector('.read-only-bar')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(posted.filter((m) => m.type === 'save')).toMatchObject([{ project: { nextRelease: 'kept' } }]);
  });

  it('keeps what is typed in an open form, switched off', async () => {
    await mount();
    go('signals');
    fireEvent.click(screen.getByRole('button', { name: 'Quick add: basics only' }));
    const name = screen.getByRole<HTMLInputElement>('textbox', { name: 'Name' });
    fireEvent.change(name, { target: { value: 'Typed before' } });
    rights(WHY);
    expect(name.isConnected && name.value).toBe('Typed before');
    expect(name.matches(':disabled')).toBe(true);
  });
});
