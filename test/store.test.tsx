import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ToHost, ToWebview } from '../src/storage/messages';
import { sampleProject } from '../src/webview/model/sample';

/** Stands in for the extension host. */
const posted: ToHost[] = [];
const fromHost = (message: ToWebview) => act(() => { window.dispatchEvent(new MessageEvent('message', { data: message })); });

async function mount() {
  vi.resetModules();
  const { ProjectProvider, useProject } = await import('../src/webview/model/store');
  function Probe() {
    const { project, source, update, save, cancel, undo, dirty, notice } = useProject();
    return (
      <div>
        <p data-testid="label">{project.baselineLabel}</p>
        <p data-testid="source">{source.folder ?? 'none'} {String(source.stored)}</p>
        <p data-testid="dirty">{String(dirty)}</p>
        <p data-testid="notice">{notice ?? ''}</p>
        <button onClick={() => update((p) => ({ ...p, baselineLabel: p.baselineLabel + '!' }))}>edit</button>
        <button onClick={save}>save</button>
        <button onClick={cancel}>cancel</button>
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
    expect(posted[0]).toEqual({ type: 'ready' });
    fromHost({ type: 'project', project: { ...sampleProject(), baselineLabel: 'from disk' }, folder: '/data/icd' });
    expect(screen.getByTestId('label').textContent).toBe('from disk');
    expect(screen.getByTestId('source').textContent).toBe('/data/icd true');
  });

  const click = (name: string) => act(() => { screen.getByText(name).click(); });
  const saves = () => posted.filter((m) => m.type === 'save');
  const label = () => screen.getByTestId('label').textContent;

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
    expect(sent.type === 'save' && sent.project.baselineLabel).toBe('x!!');
    expect(screen.getByTestId('dirty').textContent).toBe('false');
    click('save');
    expect(saves()).toHaveLength(1);
  });

  it('undoes one edit at a time and cancels back to what was saved', async () => {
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
    click('edit');
    click('edit');
    click('cancel');
    expect(label()).toBe('x!');
    expect(saves()).toHaveLength(1);
  });

  it('starts from the sample when the folder is empty and marks it stored after the first save', async () => {
    await mount();
    fromHost({ type: 'project', folder: '/data/icd' });
    expect(label()).toBe(sampleProject().baselineLabel);
    expect(screen.getByTestId('source').textContent).toBe('/data/icd false');
    click('edit');
    expect(screen.getByTestId('source').textContent).toBe('/data/icd false');
    click('save');
    expect(screen.getByTestId('source').textContent).toBe('/data/icd true');
  });

  it('tells the host about unsaved edits, and that they are gone after Save or Cancel', async () => {
    await mount();
    fromHost({ type: 'project', project: { ...sampleProject(), baselineLabel: 'x' }, folder: '/data/icd' });
    const drafts = () => posted.filter((m) => m.type === 'draft');
    const last = () => drafts()[drafts().length - 1];
    click('edit');
    act(() => { vi.advanceTimersByTime(1000); });
    expect(last()).toMatchObject({ type: 'draft', project: { baselineLabel: 'x!' } });
    click('save');
    act(() => { vi.advanceTimersByTime(1000); });
    expect(last()).toEqual({ type: 'draft' });
    click('edit');
    act(() => { vi.advanceTimersByTime(1000); });
    click('cancel');
    act(() => { vi.advanceTimersByTime(1000); });
    expect(last()).toEqual({ type: 'draft' });
  });

  it('puts back unsaved edits from a closed panel, still unsaved', async () => {
    await mount();
    fromHost({ type: 'project', project: { ...sampleProject(), baselineLabel: 'x' }, folder: '/data/icd' });
    fromHost({ type: 'restore', project: { ...sampleProject(), baselineLabel: 'x, edited before closing' } });
    expect(label()).toBe('x, edited before closing');
    expect(screen.getByTestId('dirty').textContent).toBe('true');
    expect(saves()).toEqual([]);
    click('cancel');
    expect(label()).toBe('x');
  });

  it('keeps unsaved edits when the files change on disk, and Cancel loads the new files', async () => {
    await mount();
    fromHost({ type: 'project', project: { ...sampleProject(), baselineLabel: 'x' }, folder: '/data/icd' });
    click('edit');
    fromHost({ type: 'project', project: { ...sampleProject(), baselineLabel: 'disk' }, folder: '/data/icd' });
    expect(label()).toBe('x!');
    expect(screen.getByTestId('notice').textContent).toMatch(/changed while you have unsaved edits/);
    click('cancel');
    expect(label()).toBe('disk');
    expect(screen.getByTestId('notice').textContent).toBe('');
  });

  it('shows a reload from the host without saving it back', async () => {
    await mount();
    fromHost({ type: 'project', project: sampleProject(), folder: '/data/icd' });
    fromHost({ type: 'project', project: { ...sampleProject(), baselineLabel: 'changed on disk' }, folder: '/data/icd' });
    act(() => { vi.advanceTimersByTime(2000); });
    expect(screen.getByTestId('label').textContent).toBe('changed on disk');
    expect(posted.filter((m) => m.type === 'save')).toEqual([]);
  });

  it('switches screen when the side bar asks for one', async () => {
    vi.resetModules();
    const { ProjectProvider } = await import('../src/webview/model/store');
    const { Shell } = await import('../src/webview/App');
    render(<ProjectProvider><Shell /></ProjectProvider>);
    fromHost({ type: 'project', project: sampleProject(), folder: '/data/icd' });
    fromHost({ type: 'navigate', screen: 'buses', param: 'A429-TX3' });
    expect(screen.getByRole('link', { name: 'Buses', current: 'page' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: /A429-TX3/ })).toBeTruthy();
    fromHost({ type: 'navigate', screen: 'not-a-screen' });
    expect(screen.getByRole('link', { name: 'Messages', current: 'page' })).toBeTruthy();
  });
});
