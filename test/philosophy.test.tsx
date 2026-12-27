import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LAYERS, linesFor } from '../src/webview/lib/philosophy';
import { STEPS } from '../src/webview/lib/steps';
import { navigate } from '../src/webview/lib/router';
import { emptyProject } from '../src/webview/model/empty';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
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
    expect(within(panel).getAllByRole('rowheader').map((x) => x.textContent)).toEqual(['Message definition', 'LRU description', 'Installed LRU', 'Source', 'Subscription']);
    expect(within(panel).getByRole('img').getAttribute('aria-label')).toContain('FCC-2 takes Air data 1 from ADC-L and Air data 2 from ADC-C');
  });
  it('does not let a shared bus pass for a subscription', () => {
    open();
    expect(screen.getByRole('list', { name: 'The four steps' }).textContent).toContain('Sharing a bus does not make an LRU a receiver.');
  });
  it('names the four steps in the words of the screens, in order', () => {
    open();
    const steps = within(screen.getByRole('list', { name: 'The four steps' })).getAllByRole('listitem');
    expect(steps.map((x) => within(x).getByRole('heading', { level: 3 }).textContent)).toEqual(Object.values(STEPS).map((name, i) => `${i + 1} ${name}`));
  });
  it.each([['an empty project', emptyProject], ['a project with LRUs', sampleProject]])('says where to start in %s, and its links only open screens', (_, project) => {
    let store!: ReturnType<typeof useProject>;
    const Spy = () => { store = useProject(); return null; };
    render(<ProjectProvider initial={project()}><Shell /><Spy /></ProjectProvider>);
    const panel = () => screen.getByRole('heading', { name: 'Where do I start?' }).closest('section, .panel') as HTMLElement;
    expect(panel().textContent).toContain(project === emptyProject ? 'Start with step 1: Describe an LRU.' : 'A new kind of LRU starts at step 1');
    const count = within(panel()).getAllByRole('link').length;
    expect(count).toBeGreaterThan(6);
    for (let i = 0; i < count; i++) {
      act(() => navigate('philosophy'));
      const link = within(panel()).getAllByRole('link')[i];
      const to = link.getAttribute('href')!;
      fireEvent.click(link);
      expect(window.location.hash).toBe(to);
    }
    expect([store.dirty, store.edits]).toEqual([false, 0]);
  });
  it('says where to start when there are no signals', () => {
    const p = sampleProject();
    open({ ...p, signals: [], messages: [], realizations: [], mappings: [], roles: {} });
    expect(screen.getByText(/This project has no signals yet/).textContent).toContain('Describe an LRU');
  });
});
