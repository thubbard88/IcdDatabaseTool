import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lostReferences } from '../src/extension/prepareSave';
import { keptDesign, withDesign } from '../src/storage/records';
import { Shell } from '../src/webview/App';
import { runChecks } from '../src/webview/lib/checks';
import { reviewDelete } from '../src/webview/lib/deleteLru';
import { navigate } from '../src/webview/lib/router';
import { applyCsv, mappingsToCsv } from '../src/webview/lib/softwareCsv';
import { mappingFor } from '../src/webview/lib/sources';
import { redundantExample } from '../src/webview/model/sampleRedundant';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';

/* The variables that a deleted LRU leaves without a source can be reached: cleared, or given another source. */

let now: ReturnType<typeof useProject>;
const Grab = () => { now = useProject(); return null; };
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const gone = () => runChecks(now.project).findings.filter((f) => f.text.endsWith('is for a source that is gone.'));
const of = (device: string, variable: string) => now.project.mappings.filter((m) => m.device === device && m.variable === variable);
const section = () => screen.getByRole('region', { name: 'Set aside' });
/** The button that removes a variable of FCC-3, by the name of its signal. */
const removal = (variable: string) => { const m = of('FCC-3', variable)[0]; return `Remove: FCC-3 · ${now.project.signals.find((s) => s.id === m.signalId)!.name} · Flight software`; };
const without = () => {
  act(() => navigate('devices', 'ADC-R'));
  render(<ProjectProvider initial={redundantExample()}><Grab /><Shell /></ProjectProvider>);
  press('Delete ADC-R');
  press('Confirm delete');
};

beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); vi.spyOn(document, 'hasFocus').mockReturnValue(true); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('variables whose source is gone', () => {
  it('are reached from Checks, cleared or given another source, and Undo takes each back', async () => {
    without();
    expect(gone()).toHaveLength(6);
    const finding = gone().find((f) => f.text.includes('air_2.valid of FCC-3'))!;
    expect(finding.targets).toEqual([{ label: 'FCC-3', action: 'Open', screen: 'software', param: 'FCC-3', target: { show: 'lost' } }]);
    const before = of('FCC-3', 'air_2.valid')[0];

    act(() => navigate('checks', undefined, { finding: finding.id }));
    fireEvent.click(screen.getAllByRole('link', { name: 'Open in Signal bindings: FCC-3' })[0]);
    expect(document.activeElement).toBe(section());
    expect(screen.getByRole('grid').compareDocumentPosition(section()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(section()).getAllByRole('button', { name: /^Remove: FCC-3 / })).toHaveLength(3);
    // ADC-C brings all three, and each has a variable from it, so none is offered to press but the swap.
    expect(within(section()).queryByRole('button', { name: /^Use the one from/ })).toBeNull();
    expect(within(section()).getByText('Another variable is in its place: air_1.cas_kt')).toBeTruthy();

    press(removal('air_2.cas_kt'));
    expect(of('FCC-3', 'air_2.cas_kt')).toEqual([]);
    expect(gone()).toHaveLength(5);
    press('Undo');
    expect(gone()).toHaveLength(6);
    press(removal('air_2.cas_kt'));

    // Without the variable from ADC-C, the signal can take the one that lost its source.
    const signal = now.project.signals.find((s) => s.id === before.signalId)!.name;
    act(() => void now.update((p) => ({ ...p, mappings: p.mappings.filter((m) => !(m.device === 'FCC-3' && m.signalId === before.signalId && m.variable !== 'air_2.valid')) })));
    const cell = () => screen.getByRole('cell', { name: (n) => n.startsWith(`Flight software for ${signal}`) });
    expect(cell().getAttribute('aria-label')).toMatch(/: not bound$/);
    press(/^Use the one from ADC-C.*: FCC-3 /);
    const after = of('FCC-3', 'air_2.valid')[0];
    // It has the path of the new source, and nothing of the old one.
    expect(after).toEqual({ ...before, subscriptionId: expect.not.stringMatching(before.subscriptionId!), frameId: expect.not.stringMatching(before.frameId!), port: expect.any(String) });
    expect(mappingFor(now.project, { device: 'FCC-3', signalId: after.signalId, subscriptionId: after.subscriptionId, frameId: after.frameId!, port: after.port })).toBe(after);
    expect(cell().getAttribute('aria-label')).toContain('air_2.valid');
    expect(gone()).toHaveLength(4);
    press('Undo');
    expect(of('FCC-3', 'air_2.valid')[0]).toEqual(before);
    press(/^Use the one from ADC-C.*: FCC-3 /);

    press(removal('air_2.baro_alt_ft'));
    // Those of every LRU are in the one list.
    expect(within(section()).queryByRole('button', { name: /^Remove: FCC-3 / })).toBeNull();
    act(() => navigate('software', 'FCC-4', { show: 'lost' }));
    expect(document.activeElement).toBe(section());
    expect(within(section()).getAllByRole('button', { name: /^Remove: FCC-4 / })).toHaveLength(3);
    press('Remove all 3');
    press('Remove 3');
    expect(gone()).toEqual([]);
  });

  it('are still led to once the LRU is deleted', () => {
    without();
    const links = screen.getAllByRole('link', { name: 'Open on Signal bindings' });
    expect(links).toHaveLength(2);
    fireEvent.click(links[0]);
    expect(document.activeElement).toBe(section());
    expect(screen.queryByRole('link', { name: 'Open on Signal bindings' })).toBeNull();
  });

  it('are what the preview of the delete leads to', () => {
    const p = redundantExample();
    const design = keptDesign(p);
    const lines = reviewDelete(p, design, design.devices.find((d) => d.name === 'ADC-R')!.id).loses;
    expect(lines.map((x) => [x.screen, x.param, x.target])).toEqual([['software', 'FCC-3', { show: 'lost' }], ['software', 'FCC-4', { show: 'lost' }]]);
  });

  it('are neither written to CSV nor changed by reading it', () => {
    without();
    const lost = () => now.project.mappings.filter((m) => m.device === 'FCC-3' && m.variable.startsWith('air_2.'));
    const before = lost();
    const csv = mappingsToCsv(now.project, 'FCC-3');
    expect(csv).not.toContain('air_2.');
    for (const text of [csv, mappingsToCsv(redundantExample(), 'FCC-3')]) {
      const read = applyCsv(now.project, 'FCC-3', text).mappings;
      for (const m of before) expect(read).toContain(m);
    }
  });

  it('are listed when the LRU no longer gets their signal at all', () => {
    const p = redundantExample();
    const stray: Project = { ...p, mappings: [...p.mappings.filter((m) => m.device !== 'FCC-4'), { device: 'ADC-L', signalId: 'ICD-SIG-NONE', variable: 'left_over', type: '', requirement: '' }] };
    act(() => navigate('software', 'ADC-L'));
    render(<ProjectProvider initial={stray}><Grab /><Shell /></ProjectProvider>);
    expect(within(section()).getByText('left_over')).toBeTruthy();
    press(/^Remove: ADC-L /);
    expect(of('ADC-L', 'left_over')).toEqual([]);
  });
});

describe('the question at saving', () => {
  const p = redundantExample();
  const design = keptDesign(p);
  it('does not come for a variable whose source is gone', () => {
    const after = withDesign(p, { ...design, mappings: design.mappings.map((m, i) => (i ? m : { ...m, subscriptionId: 'ICD-SUB-GONE' })) });
    expect(lostReferences(p, after)).toEqual([]);
  });
  it('still comes for every other reference that leads nowhere', () => {
    const after = withDesign(p, { ...design, mappings: design.mappings.map((m, i) => (i ? m : { ...m, signalId: 'ICD-SIG-GONE' })) });
    expect(lostReferences(p, after)).toEqual([expect.stringMatching(/Refers to signal ICD-SIG-GONE/)]);
  });
});
