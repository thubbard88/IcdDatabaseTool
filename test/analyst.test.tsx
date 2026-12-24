import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Analysis } from '../src/webview/lib/analyst';
import * as shared from '../src/webview/lib/shared';
import { AnalysisNote, useAnalysis } from '../src/webview/model/analysis';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import { largeProject } from './largeProject';

/* Issue #122: results of the checks never hold up typing, and never pass for those of the project on screen. */

let store: ReturnType<typeof useProject>;
let seen: Analysis[] = [];
const View = () => { store = useProject(); const a = useAnalysis(); seen.push(a); return <AnalysisNote />; };
const last = () => seen[seen.length - 1];
const show = (p = largeProject(60)) => render(<ProjectProvider initial={p}><View /></ProjectProvider>);
const title = (text: string) => act(() => store.update((p) => ({ ...p, devices: p.devices.map((d, i) => (i ? d : { ...d, title: text })) })));

beforeEach(() => { vi.useFakeTimers(); seen = []; });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('results of the checks', () => {
  it('are there on the first drawing', () => {
    show();
    expect(seen[0]).toMatchObject({ state: 'current', results: { project: store.project } });
    expect(screen.queryByText(/Checking/)).toBeNull();
  });
  it('are worked out on the spot in a project of ordinary size', () => {
    show(sampleProject());
    title('A');
    expect(seen.every((a) => a.state === 'current')).toBe(true);
    expect(last().results!.project).toBe(store.project);
  });
  it('in a large project say that they are older until typing has stopped, and are then of the project on screen', () => {
    show();
    const first = store.project;
    title('A');
    expect(last()).toMatchObject({ state: 'pending' });
    expect(last().results!.project).toBe(first);
    expect(screen.getByText(/Checking….*before your last edit/)).toBeTruthy();
    act(() => vi.advanceTimersByTime(250));
    title('AB');
    act(() => vi.advanceTimersByTime(250));
    expect(last().state).toBe('pending');
    act(() => vi.runAllTimers());
    expect(last().state).toBe('current');
    expect(last().results).toMatchObject({ project: store.project, report: shared.checksOf(store.project) });
    expect(screen.queryByText(/Checking/)).toBeNull();
    // At no point did results of another version call themselves current.
    for (const a of seen) if (a.state === 'current') expect([first, store.project]).toContain(a.results!.project);
  });
  it('are current at once when an edit is undone, and stay so', () => {
    show();
    title('A');
    act(() => store.undo());
    expect(last()).toMatchObject({ state: 'current', results: { project: store.project } });
    act(() => vi.runAllTimers());
    expect(last()).toMatchObject({ state: 'current', results: { project: store.project } });
  });
  it('that cannot be worked out keep the last good ones, say why, and can be tried again', () => {
    show();
    const first = store.project;
    const spy = vi.spyOn(shared, 'checksOf').mockImplementation(() => { throw new Error('No such bus.'); });
    title('A');
    act(() => vi.runAllTimers());
    expect(last()).toMatchObject({ state: 'failed', error: 'No such bus.', results: { project: first } });
    expect(screen.getByRole('status').textContent).toMatch(/could not be run: No such bus/);
    spy.mockRestore();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(last()).toMatchObject({ state: 'current', results: { project: store.project } });
  });
  it('never hold up a view that can wait, which hears of them when they are there', () => {
    const waits: string[] = [];
    const Patient = () => { store = useProject(); const a = useAnalysis(true); waits.push(a.state); return null; };
    const spy = vi.spyOn(shared, 'checksOf');
    const draw = (both: boolean) => <ProjectProvider initial={p}><Patient />{both && <View />}</ProjectProvider>;
    const p = largeProject(60);
    render(draw(false));
    expect(waits).toEqual(['pending']);
    expect(spy).not.toHaveBeenCalled();
    act(() => vi.runAllTimers());
    expect(waits.at(-1)).toBe('current');
    expect(spy).toHaveBeenCalledTimes(1);
    title('A');
    expect(waits.at(-1)).toBe('pending');
    cleanup();
    // Another view that cannot wait has them worked out, and this one is told.
    waits.length = 0;
    const again = render(draw(false));
    expect(waits).toEqual(['pending']);
    again.rerender(draw(true));
    expect(seen[0].state).toBe('current');
    expect(waits.at(-1)).toBe('current');
  });
});
