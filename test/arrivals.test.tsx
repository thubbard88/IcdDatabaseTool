import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { currentDraft, editDraft, endDraft } from '../src/webview/lib/addSignalSession';
import { navigate, type Target } from '../src/webview/lib/router';
import type { ScreenId } from '../src/webview/lib/checks';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';

/** What the commands of the Command Palette ask the screens to show. */

const p = sampleProject();
const go = (to: ScreenId, param?: string, target?: Target) => act(() => navigate(to, param, target));
const show = (project: Project = p) => render(<ProjectProvider initial={project}><Shell /></ProjectProvider>);
beforeEach(() => { vi.spyOn(document, 'hasFocus').mockReturnValue(true); go('checks'); });
afterEach(() => { vi.restoreAllMocks(); endDraft(); });

describe('a link from the Command Palette', () => {
  it('shows only what an LRU publishes, with the way to the rest', () => {
    show();
    go('devices', 'FCC-A', { show: 'published' });
    const panel = screen.getByRole('heading', { name: 'Messages it publishes' }).closest('section')!;
    expect(within(panel).queryAllByText('receives')).toHaveLength(0);
    fireEvent.click(within(panel).getByText('Show those it receives too'));
    expect(within(screen.getByRole('heading', { name: 'Messages' }).closest('section')!).queryAllByText('receives').length).toBeGreaterThan(0);
  });

  it('goes to the exact port, and says when it is gone', () => {
    show();
    const port = p.devices.find((d) => d.id === 'FCC-A')!.ports[1].name;
    go('devices', 'FCC-A', { port });
    expect(document.activeElement!.className).toBe('selected');
    expect(within(document.activeElement as HTMLElement).getByRole('rowheader').textContent).toContain(port);
    go('devices', 'FCC-A', { port: 'NONE' });
    expect(screen.getByText('FCC-A has no port NONE.')).toBeTruthy();
  });

  it('waits for the panel to come to the front, and leaves the focus alone when it does not', () => {
    vi.useFakeTimers();
    try {
      show();
      vi.mocked(document.hasFocus).mockReturnValue(false);
      go('devices', 'ADC-1', { show: 'ports' });
      expect(document.activeElement).toBe(document.body);
      fireEvent.focus(window);
      expect(document.activeElement!.textContent).toMatch(/type/);
      (document.activeElement as HTMLElement).blur();
      go('devices', 'FCC-A', { show: 'ports' });
      vi.advanceTimersByTime(2000);
      fireEvent.focus(window);
      expect(document.activeElement).toBe(document.body);
    } finally { vi.useRealTimers(); }
  });

  it('goes to where an interface is defined', () => {
    show();
    go('devices', 'ADC-1', { show: 'ports' });
    expect(document.activeElement!.textContent).toMatch(/Define a type from these ports|Edit this type/);
  });

  it('goes to the exact requirement and clears a filter that hides it', () => {
    show();
    go('requirements');
    fireEvent.click(screen.getByRole('button', { name: 'LLR, physical layer and software' }));
    go('requirements', 'ICD-SIG-0611', { requirement: 'HLR-0611-020' });
    expect(document.activeElement!.textContent).toContain('HLR-0611-020');
    go('requirements', 'ICD-SIG-0611', { requirement: 'HLR-0611-999' });
    expect(screen.getByText('HLR-0611-999 is not among the generated requirements any more.')).toBeTruthy();
  });

  it('lists the signals in no message, and leaves the filter to be changed', () => {
    show({ ...p, signals: [...p.signals, { ...p.signals[0], id: 'ICD-SIG-9999', name: '[Loose]' }] });
    go('signals', undefined, { show: 'unused' });
    expect(screen.getByText('[Loose]')).toBeTruthy();
    expect(screen.queryByText('[Mach]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^All \d+/ }));
    expect(screen.getByText('[Mach]')).toBeTruthy();
  });

  it('opens the latency report, again after it was closed', () => {
    show();
    go('timing', undefined, { show: 'report' });
    const button = screen.getByRole('button', { name: 'Generate latency report' });
    expect(button.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('false');
    go('timing', undefined, { show: 'report' });
    expect(screen.getByRole('button', { name: 'Generate latency report' }).getAttribute('aria-expanded')).toBe('true');
  });

  it('compares with the baseline asked for, and not with another when it is gone', () => {
    show({ ...p, baselines: [...p.baselines, { ...p.baselines[0], label: 'Older' }] });
    go('baselines', 'Older', { show: 'compare' });
    expect(screen.getByRole('heading', { name: 'Compare · Older to working copy' })).toBeTruthy();
    go('baselines', 'Lost', { show: 'compare' });
    expect(screen.getByText('Lost is not a baseline in this project.')).toBeTruthy();
    go('baselines');
    expect(screen.getByRole('heading', { name: `Compare · ${p.baseline} to working copy` })).toBeTruthy();
  });

  it('starts adding an LRU and a bus, and begins a new one after the last was applied', () => {
    show();
    go('devices', 'add:lru', { show: 'new' });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Name the LRU and its hardware');
    go('buses', 'add:bus', { show: 'new' });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'CAN-H' } });
    for (const x of ['Continue', 'Continue', 'Continue to review']) fireEvent.click(screen.getByRole('button', { name: x }));
    const accept = screen.queryByRole('checkbox', { name: /^Apply with th/ });
    if (accept) fireEvent.click(accept);
    fireEvent.click(screen.getByRole('button', { name: 'Apply to working copy' }));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('CAN-H is in the working copy');
    go('buses', 'add:bus', { show: 'new' });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Choose the protocol and its settings');
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).not.toBe('CAN-H');
  });

  it('starts adding a message', () => {
    show();
    go('messages', 'add:message', { show: 'new' });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Name the message and choose its signals');
  });

  it('starts adding a signal, and goes on with one that is not finished', () => {
    show();
    go('signals', 'add-signal', { show: 'new' });
    expect(currentDraft()).toBeTruthy();
    act(() => editDraft((d) => ({ ...d, signal: { ...d.signal, name: 'Half done' } })));
    go('checks');
    go('signals', 'add-signal', { show: 'new' });
    expect(currentDraft()!.draft.signal.name).toBe('Half done');
  });
});
