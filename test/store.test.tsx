import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ToHost, ToWebview } from '../src/storage/messages';
import { emptyProject } from '../src/core/model/empty';
import { sampleProject } from '../src/webview/model/sample';
import { wholeOf } from './handedOver';

/** Stands in for the extension host. */
const posted: ToHost[] = [];
let revision = 0;
const post = (message: ToWebview) => act(() => { window.dispatchEvent(new MessageEvent('message', { data: message })); });

/** Fills in the session and a new revision, for tests that are not about them. */
type Loose<T> = T extends { type: 'project' } ? Partial<T> & { type: 'project' } : T extends { type: 'restore' } ? Omit<T, 'session'> : T;
const fromHost = (m: Loose<ToWebview>) => post((m.type === 'project' ? { reason: 'load', session: 1, revision: `d${++revision}`, ...m } : m.type === 'restore' ? { session: 1, ...m } : m) as ToWebview);
/** The host says the last save worked. */
const confirm = (rev = 's1') => {
  const last = posted.filter((m) => m.type === 'save').pop()!;
  post({ type: 'saved', session: 1, version: last.type === 'save' ? last.version : 0, revision: rev });
};

async function mount() {
  vi.resetModules();
  const { ProjectProvider, useProject } = await import('../src/webview/model/store');
  function Probe() {
    const { project, source, update, save, discard, undo, dirty, notice, failed, conflicts, resolve } = useProject();
    return (
      <div>
        <p data-testid="label">{project.baselineLabel}</p>
        <p data-testid="source">{source.folder ?? 'none'} {String(source.stored)}</p>
        <p data-testid="dirty">{String(dirty)}</p>
        <p data-testid="notice">{notice ?? ''}</p>
        <p data-testid="failed">{failed ?? ''}</p>
        <p data-testid="next">{project.nextRelease}</p>
        <p data-testid="blocked">{conflicts.map((c) => `${c.path.join('/')}: ${c.base} / ${c.local} / ${c.disk}`).join('; ')}</p>
        <button onClick={() => update((p) => ({ ...p, nextRelease: p.nextRelease + '+' }))}>other edit</button>
        <button onClick={() => resolve({ baselineLabel: 'local' })}>keep mine</button>
        <button onClick={() => update((p) => ({ ...p, baselineLabel: p.baselineLabel + '!' }))}>edit</button>
        <button onClick={() => update((p) => ({ ...p, signals: p.signals.map((s, i) => (i ? s : { ...s, latencyMs: NaN })) }))}>bad number</button>
        <button onClick={save}>save</button>
        <button onClick={discard}>discard</button>
        <button onClick={undo}>undo</button>
      </div>
    );
  }
  render(<ProjectProvider><Probe /></ProjectProvider>);
}

describe('store inside the extension', () => {
  beforeEach(() => {
    posted.length = 0;
    vi.useFakeTimers();
    vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage: (m: ToHost) => posted.push(m) }));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('asks the host for the project and shows what it sends', async () => {
    await mount();
    expect(screen.getByRole('status').textContent).toBe('Loading project…');
    expect(posted[0]).toEqual({ type: 'ready', sets: true });
    fromHost({ type: 'project', project: { ...sampleProject(), baselineLabel: 'from disk' }, folder: '/data/icd' });
    expect(screen.getByTestId('label').textContent).toBe('from disk');
    expect(screen.getByTestId('source').textContent).toBe('/data/icd true');
  });

  const click = (name: string) => act(() => { screen.getByText(name).click(); });
  const saves = () => posted.filter((m) => m.type === 'save');
  const label = () => screen.getByTestId('label').textContent;

  it('does not send off a number that would arrive as null, and names the record', async () => {
    await mount();
    fromHost({ type: 'project', project: sampleProject() });
    click('bad number');
    click('save');
    expect(saves()).toEqual([]);
    expect(screen.getByTestId('failed').textContent).toMatch(/Nothing was written.*signals ICD-SIG-0611, latencyMs is NaN/);
    expect(screen.getByTestId('dirty').textContent).toBe('true');
    click('undo');
    click('edit');
    click('save');
    expect(saves()).toHaveLength(1);
  });

  it('writes nothing until Save, then writes the working copy once', async () => {
    await mount();
    fromHost({ type: 'project', project: { ...sampleProject(), baselineLabel: 'x' }, folder: '/data/icd' });
    click('edit');
    click('edit');
    act(() => { vi.advanceTimersByTime(5000); });
    expect(saves()).toEqual([]);
    expect(screen.getByTestId('dirty').textContent).toBe('true');
    click('save');
    expect(saves()).toHaveLength(1);
    const sent = saves()[0];
    expect(sent.type === 'save' && wholeOf(sent, { ...sampleProject(), baselineLabel: 'x' }).baselineLabel).toBe('x!!');
    expect(screen.getByTestId('dirty').textContent).toBe('true');
    confirm();
    expect(screen.getByTestId('dirty').textContent).toBe('false');
    click('save');
    expect(saves()).toHaveLength(1);
  });

  it('undoes one edit at a time and discards back to what was saved', async () => {
    await mount();
    fromHost({ type: 'project', project: { ...sampleProject(), baselineLabel: 'x' }, folder: '/data/icd' });
    click('edit');
    click('edit');
    click('undo');
    expect(label()).toBe('x!');
    click('undo');
    expect(label()).toBe('x');
    expect(screen.getByTestId('dirty').textContent).toBe('false');
    click('edit');
    click('save');
    confirm();
    click('edit');
    click('edit');
    click('discard');
    expect(label()).toBe('x!');
    expect(saves()).toHaveLength(1);
  });

  it('starts empty when the folder is empty and marks it stored after the first save', async () => {
    await mount();
    fromHost({ type: 'project', folder: '/data/icd' });
    expect(label()).toBe(emptyProject().baselineLabel);
    expect(screen.getByTestId('source').textContent).toBe('/data/icd false');
    click('edit');
    expect(screen.getByTestId('source').textContent).toBe('/data/icd false');
    click('save');
    confirm();
    expect(screen.getByTestId('source').textContent).toBe('/data/icd true');
  });

  it('tells the host about unsaved edits, and that they are gone after Save or Discard changes', async () => {
    await mount();
    fromHost({ type: 'project', project: { ...sampleProject(), baselineLabel: 'x' }, folder: '/data/icd' });
    const drafts = () => posted.filter((m) => m.type === 'draft');
    const last = () => drafts()[drafts().length - 1];
    click('edit');
    act(() => { vi.advanceTimersByTime(1000); });
    expect(wholeOf(last(), { ...sampleProject(), baselineLabel: 'x' }).baselineLabel).toBe('x!');
    click('save');
    expect(wholeOf(last(), { ...sampleProject(), baselineLabel: 'x' }).baselineLabel).toBe('x!');
    confirm();
    expect(last()).toMatchObject({ type: 'draft', base: 's1' });
    expect([last().project, last().set]).toEqual([undefined, undefined]);
    click('edit');
    act(() => { vi.advanceTimersByTime(1000); });
    click('discard');
    act(() => { vi.advanceTimersByTime(1000); });
    expect([last().project, last().set]).toEqual([undefined, undefined]);
  });

  it('puts back unsaved edits from a closed panel, still unsaved', async () => {
    await mount();
    fromHost({ type: 'project', project: { ...sampleProject(), baselineLabel: 'x' }, folder: '/data/icd' });
    fromHost({ type: 'restore', project: { ...sampleProject(), baselineLabel: 'x, edited before closing' } });
    expect(label()).toBe('x, edited before closing');
    expect(screen.getByTestId('dirty').textContent).toBe('true');
    expect(saves()).toEqual([]);
    click('discard');
    expect(label()).toBe('x');
  });

  it('keeps unsaved edits when the files change on disk, and Discard changes loads the new files', async () => {
    await mount();
    fromHost({ type: 'project', project: { ...sampleProject(), baselineLabel: 'x' }, folder: '/data/icd' });
    click('edit');
    fromHost({ type: 'project', reason: 'external', project: { ...sampleProject(), baselineLabel: 'disk' }, folder: '/data/icd' });
    expect(label()).toBe('x!');
    expect(screen.getByTestId('blocked').textContent).toBe('baselineLabel: x / x! / disk');
    click('discard');
    expect(label()).toBe('disk');
    expect(screen.getByTestId('blocked').textContent).toBe('');
  });

  it('shows a reload from the host without saving it back', async () => {
    await mount();
    fromHost({ type: 'project', project: sampleProject(), folder: '/data/icd' });
    fromHost({ type: 'project', project: { ...sampleProject(), baselineLabel: 'changed on disk' }, folder: '/data/icd' });
    act(() => { vi.advanceTimersByTime(2000); });
    expect(screen.getByTestId('label').textContent).toBe('changed on disk');
    expect(posted.filter((m) => m.type === 'save')).toEqual([]);
  });

  const load = (label: string, rev: string, session = 1) => fromHost({ type: 'project', project: { ...sampleProject(), baselineLabel: label }, folder: '/data/icd', session, revision: rev });
  const external = (change: object, rev: string) => fromHost({ type: 'project', reason: 'external', project: { ...sampleProject(), baselineLabel: 'x', ...change }, folder: '/data/icd', revision: rev });
  const dirty = () => screen.getByTestId('dirty').textContent;

  it('keeps the edits, and Save, when a save fails', async () => {
    await mount();
    load('x', 'r1');
    click('edit');
    click('save');
    post({ type: 'saveFailed', session: 1, version: 1, message: 'Disk full.' });
    expect(dirty()).toBe('true');
    expect(label()).toBe('x!');
    expect(screen.getByTestId('failed').textContent).toBe('Disk full.');
    click('save');
    expect(saves()).toHaveLength(2);
    expect(saves()[1]).toMatchObject({ base: 'r1', version: 1 });
    confirm();
    expect(dirty()).toBe('false');
    expect(screen.getByTestId('failed').textContent).toBe('');
  });

  it('keeps an edit made during a save unsaved, and Undo goes back to what was saved', async () => {
    await mount();
    load('x', 'r1');
    click('edit');
    click('save');
    click('edit');
    click('save');
    expect(saves()).toHaveLength(1);
    confirm('r2');
    expect(label()).toBe('x!!');
    expect(dirty()).toBe('true');
    click('undo');
    expect(label()).toBe('x!');
    expect(dirty()).toBe('false');
  });

  it('goes on in the folder that a project without one was saved to', async () => {
    await mount();
    fromHost({ type: 'project', revision: 'empty' });
    click('edit');
    const stored = { ...emptyProject(), baselineLabel: label()!, lastChanged: { baselineLabel: { by: 'T', at: '2026-01-01T00:00:00.000Z' } } };
    click('save');
    post({ type: 'saveFailed', session: 1, version: 1, message: 'No data folder is set.' });
    post({ type: 'savedAs', session: 1, version: 1, revision: 'r1', project: stored, folder: '/new' });
    expect([dirty(), label(), screen.getByTestId('failed').textContent, screen.getByTestId('source').textContent]).toEqual(['false', stored.baselineLabel, '', '/new true']);
    click('edit');
    click('save');
    expect(saves().pop()).toMatchObject({ session: 1, base: 'r1' });
  });
  it('keeps edits made while a project was saved to its first folder, but not ones that were given up', async () => {
    await mount();
    fromHost({ type: 'project', revision: 'empty' });
    click('edit');
    const stored = { ...emptyProject(), baselineLabel: label()! };
    click('edit');
    post({ type: 'savedAs', session: 1, version: 1, revision: 'r1', project: stored, folder: '/new' });
    expect([dirty(), label()]).toEqual(['true', stored.baselineLabel + '!']);
    expect(posted.pop()).toMatchObject({ type: 'draft', version: 2, base: 'r1' });
    click('undo');
    expect([dirty(), label()]).toEqual(['false', stored.baselineLabel]);

    fromHost({ type: 'project', revision: 'empty', session: 2 });
    click('edit');
    click('discard');
    post({ type: 'savedAs', session: 2, version: 1, revision: 'r1', project: stored, folder: '/new' });
    expect([dirty(), label()]).toEqual(['false', stored.baselineLabel]);
  });

  it('ignores answers about another save or another folder', async () => {
    await mount();
    load('x', 'r1');
    click('edit');
    click('save');
    post({ type: 'saved', session: 1, version: 99, revision: 'zz' });
    post({ type: 'saved', session: 7, version: 1, revision: 'zz' });
    expect(dirty()).toBe('true');
    load('b', 'b1', 2);
    expect(label()).toBe('b');
    post({ type: 'saved', session: 1, version: 1, revision: 'zz' });
    load('late a', 'r1', 1);
    expect(label()).toBe('b');
    expect(dirty()).toBe('false');
  });

  it('adds changes from outside to unsaved edits when they do not overlap', async () => {
    await mount();
    load('x', 'r1');
    click('edit');
    external({ nextRelease: '9.9' }, 'r2');
    expect(label()).toBe('x!');
    expect(screen.getByTestId('next').textContent).toBe('9.9');
    expect(screen.getByTestId('notice').textContent).toMatch(/added to yours/);
    click('save');
    expect(saves()[0]).toMatchObject({ base: 'r2' });
    expect(wholeOf(saves()[0], { ...sampleProject(), baselineLabel: 'x', nextRelease: '9.9' })).toMatchObject({ baselineLabel: 'x!', nextRelease: '9.9' });
    confirm('r3');
    click('edit');
    click('undo');
    expect(screen.getByTestId('next').textContent).toBe('9.9');
  });

  it('shows a conflict found at save time, blocks saving, and combines once it is settled', async () => {
    await mount();
    load('x', 'r1');
    click('edit');
    click('other edit');
    click('save');
    post({ type: 'conflict', session: 1, version: 2, revision: 'r2', project: { ...sampleProject(), baselineLabel: 'theirs', baseline: '7' } });
    expect(screen.getByTestId('blocked').textContent).toBe('baselineLabel: x / x! / theirs');
    click('save');
    expect(saves()).toHaveLength(1);
    click('keep mine');
    expect(label()).toBe('x!');
    click('save');
    expect(saves()[1]).toMatchObject({ base: 'r2' });
    expect(wholeOf(saves()[1], { ...sampleProject(), baselineLabel: 'theirs', baseline: '7' })).toMatchObject({ baselineLabel: 'x!', baseline: '7', nextRelease: sampleProject().nextRelease + '+' });
  });

  it('opens the form the side bar menu asks for: Add, Edit and Delete, each on its own screen', async () => {
    vi.resetModules();
    const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(500); });
    const { ProjectProvider } = await import('../src/webview/model/store');
    const { Shell } = await import('../src/webview/App');
    render(<ProjectProvider><Shell /></ProjectProvider>);
    fromHost({ type: 'project', project: sampleProject(), folder: '/data/icd' });
    fromHost({ type: 'action', action: 'quick', kind: 'device' });
    await settle();
    expect(screen.getByRole('button', { name: 'Create LRU' })).toBeTruthy();
    fromHost({ type: 'action', action: 'delete', kind: 'device', param: 'ADC-1' });
    await settle();
    expect(screen.getByRole('heading', { name: /ADC-1 cannot be deleted yet|Delete ADC-1\?/ })).toBeTruthy();
    fromHost({ type: 'action', action: 'edit', kind: 'message', param: 'ICD-MSG-0142' });
    await settle();
    expect(screen.getByRole('button', { name: 'Apply' })).toBeTruthy();
    fromHost({ type: 'action', action: 'delete', kind: 'message', param: 'ICD-MSG-0142' });
    await settle();
    expect(screen.getByRole('heading', { name: /Delete AirData_Status\?|AirData_Status cannot be deleted/ })).toBeTruthy();
    // A form that is open already stays open, and a bus has no delete to ask for.
    fromHost({ type: 'action', action: 'delete', kind: 'message', param: 'ICD-MSG-0142' });
    await settle();
    expect(screen.getByRole('heading', { name: /Delete AirData_Status\?|AirData_Status cannot be deleted/ })).toBeTruthy();
    fromHost({ type: 'action', action: 'delete', kind: 'bus', param: 'CAN-A' });
    await settle();
    expect(screen.getByRole('heading', { name: /Delete AirData_Status\?|AirData_Status cannot be deleted/ })).toBeTruthy();
  });

  it('switches screen when the side bar asks for one', async () => {
    vi.resetModules();
    const { ProjectProvider } = await import('../src/webview/model/store');
    const { Shell } = await import('../src/webview/App');
    render(<ProjectProvider><Shell /></ProjectProvider>);
    fromHost({ type: 'project', project: sampleProject(), folder: '/data/icd' });
    fromHost({ type: 'navigate', screen: 'buses', param: 'A429-TX3' });
    expect(screen.getByRole('link', { name: 'Connections', current: 'page' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: /A429-TX3/ })).toBeTruthy();
    fromHost({ type: 'navigate', screen: 'messages', param: 'ICD-MSG-0142', target: { realization: 'ICD-PHY-0302' } });
    expect(screen.getAllByRole('link', { name: 'Messages', current: 'page' })[0]).toBeTruthy();
    expect(document.body.textContent).toContain('ICD-PHY-0302');
    fromHost({ type: 'navigate', screen: 'not-a-screen' });
    expect(screen.getAllByRole('link', { name: 'Messages', current: 'page' })[0]).toBeTruthy();
  });
});
