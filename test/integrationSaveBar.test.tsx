import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ToHost, ToWebview } from '../src/storage/messages';
import { kept } from '../src/core/stored/records';
import { stored } from '../src/core/stored/names';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/core/model/types';
import { pendingChanges } from '../src/core/changes';
import { wholeOf } from './handedOver';

let posted: ToHost[];
type Now = { project: Project; saved: Project; dirty: boolean; edits: number; update: (change: (p: Project) => Project) => void; undo: () => void };
let now: Now;
const post = (m: ToWebview) => act(() => void window.dispatchEvent(new MessageEvent('message', { data: m })));

async function mount(more: object = {}) {
  posted = [];
  vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage: (m: ToHost) => void posted.push(m) }));
  vi.resetModules();
  const store = await import('../src/webview/model/store');
  const { SaveBar } = await import('../src/webview/components/SaveBar');
  const fixture = await import('./integrationFixture');
  const edit = await import('../src/core/bindings/edit');
  const Spy = () => { now = store.useProject() as unknown as Now; return null; };
  render(<store.ProjectProvider><Spy /><SaveBar /></store.ProjectProvider>);
  const project = { ...fixture.withIntegration(stored(sampleProject())), ...more };
  post({ type: 'project', reason: 'load', session: 1, revision: 'r1', project: kept(project), folder: '/w/icd', name: 'icd', kind: 'folder', user: 'Ann' });
  return { fixture, edit, project };
}
const sentence = () => screen.queryByRole('button', { name: /not saved$/ });

beforeEach(() => vi.unstubAllGlobals());
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('integration data in the save bar', () => {
  it('says what is not saved, lists it, takes one back, and Undo covers both', async () => {
    const { fixture, edit } = await mount();
    expect(now.dirty).toBe(false);
    expect(sentence()).toBeNull();
    const pending = pendingChanges(now.project).length;
    const one = now.project.signalBindings!.find((b) => b.path === 'ADAHRS_L_CAS')!;
    act(() => now.update((p) => fixture.made(edit.changeBinding(p, one.id, { path: 'NEW' })).project));
    act(() => now.update((p) => fixture.made(edit.removeConfiguration(p, p.configurations![0].id)).project));
    expect(sentence()!.textContent).toBe('1 signal binding and 1 configuration not saved');
    // Never a pending change.
    expect(pendingChanges(now.project)).toHaveLength(pending);
    fireEvent.click(sentence()!);
    const row = screen.getByRole('row', { name: /Signal binding · .*Bench HIL/ });
    expect(row.textContent).toContain('path: ADAHRS_L_CASpath: NEW');
    // As the screens name an LRU, not by its ID.
    expect(row.textContent).not.toContain('ICD-DEV-');
    fireEvent.click(within(row).getByRole('button', { name: /^Take back/ }));
    expect(sentence()!.textContent).toBe('1 configuration not saved');
    act(() => now.undo());
    expect(sentence()!.textContent).toBe('1 signal binding and 1 configuration not saved');
    act(() => now.undo());
    act(() => now.undo());
    expect(sentence()).toBeNull();
    expect(now.dirty).toBe(false);
  });

  it('sends it with Save', async () => {
    const { fixture, edit, project } = await mount();
    act(() => now.update((p) => fixture.made(edit.addConfiguration(p, { name: 'SIL', default: 'off', lrus: {} })).project));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const sent = posted.find((m) => m.type === 'save') as Extract<ToHost, { type: 'save' }>;
    expect(wholeOf(sent, project).configurations!.map((c) => c.name)).toContain('SIL');
    post({ type: 'saved', session: 1, version: sent.version, revision: 'r2' });
    expect(sentence()).toBeNull();
    expect(now.dirty).toBe(false);
  });

  it('says in Details that integration data of a newer version is left alone', async () => {
    await mount({ targets: undefined, signalBindings: undefined, configurations: undefined, integrationNewer: 2 });
    fireEvent.click(screen.getByRole('button', { name: 'Details' }));
    expect(screen.getByRole('region', { name: 'Project and unsaved changes' }).textContent).toContain('Made by a newer version of ICD Workbench');
  });
});
