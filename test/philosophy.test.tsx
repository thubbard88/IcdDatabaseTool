import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LAYERS, linesFor } from '../src/webview/lib/philosophy';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider } from '../src/webview/model/store';
import { Shell } from '../src/webview/App';
import type { Project } from '../src/webview/model/types';

const CAS = 'ICD-SIG-0611';
const open = (p: Project = sampleProject()) => render(<ProjectProvider initial={p}><Shell /></ProjectProvider>);

describe('Philosophy', () => {
  it('is what the workbench opens on, and defines the four layers', () => {
    open();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Philosophy');
    const items = within(screen.getByRole('list', { name: 'Layers' })).getAllByRole('listitem').map((x) => x.textContent);
    expect(items).toHaveLength(4);
    LAYERS.forEach((l, i) => { expect(items[i]).toContain(l.name); expect(items[i]).toContain(l.states); });
    expect(LAYERS.map((l) => l.states)).toEqual([
      'What must be true', 'What is true', 'What the software team thinks is needed', 'What the software team thinks a requirement is, in a formal language',
    ]);
  });
  it('follows a signal of the open project, and marks where the design falls short of the need', () => {
    const p = sampleProject();
    const at = linesFor(p, CAS)!;
    expect(at.logical.map((x) => x.text)).toContain('Used within 40 ms');
    expect(at.physical.some((x) => x.text.startsWith('CAN-A: sent 50 times a second'))).toBe(true);
    p.realizations.find((r) => r.id === 'ICD-PHY-0301')!.frames[0].rateHz = 10;
    expect(linesFor(p, CAS)!.physical.find((x) => x.text.startsWith('CAN-A'))).toMatchObject({ tone: 'error' });
  });
  it('shows the picked signal', () => {
    open();
    fireEvent.change(screen.getByRole('combobox', { name: 'Signal' }), { target: { value: 'ICD-SIG-0613' } });
    expect(screen.getByRole('columnheader', { name: 'What it says about [Mach]' })).toBeTruthy();
  });
  it('explains several LRUs of one kind in four words and one drawing', () => {
    open();
    const panel = screen.getByRole('heading', { name: 'Several LRUs of one kind' }).closest('section, .panel') as HTMLElement;
    expect(within(panel).getAllByRole('rowheader').map((x) => x.textContent)).toEqual(['Message definition', 'Interface', 'Installation', 'Source', 'Subscription']);
    expect(within(panel).getByRole('img').getAttribute('aria-label')).toContain('FCC-2 takes Air data 1 from ADC-L and Air data 2 from ADC-C');
  });
  it('does not let a shared bus pass for a subscription', () => {
    open();
    const yes = screen.getByText('Yes · Reuse the existing path').parentElement!;
    expect(yes.textContent).toContain('Sharing a bus does not make an LRU a receiver.');
  });
  it('says where to start when there are no signals', () => {
    const p = sampleProject();
    open({ ...p, signals: [], messages: [], realizations: [], mappings: [], roles: {} });
    expect(screen.getByRole('link', { name: 'define the first signal' })).toBeTruthy();
  });
});
