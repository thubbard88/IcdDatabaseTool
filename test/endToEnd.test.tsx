import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from '../src/webview/App';
import { endToEnd, isComplete } from '../src/webview/lib/endToEnd';
import { fillMappings, missingMappings, suggestFor } from '../src/webview/lib/suggestMappings';
import { catalogueRows, signalTrace } from '../src/webview/lib/signalCatalogue';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';

const chain = (p: Project, id: string) => Object.fromEntries(endToEnd(p, signalTrace(p, id)!).map((x) => [x.key, x]));

describe('end-to-end completeness', () => {
  const p = sampleProject();

  it('reports each stage of a signal, with what is missing', () => {
    const cas = chain(p, 'ICD-SIG-0611');
    expect(cas.definition.state).toBe('complete');
    expect(cas.logical.state).toBe('complete');
    expect(cas.physical.state).toBe('partial');
    expect(cas.physical.gaps).toContain('Misses its end-to-end limit on CAN-A.');
    // One variable per LRU: FCC-A has one, the other three do not.
    expect(cas.software).toMatchObject({ state: 'partial', done: 1, total: 4 });
    expect(cas.software.gaps).toEqual(['No software variable in ADC-1.', 'No software variable in FCC-B.', 'No software variable in EICAS.']);
    expect(cas.simulation).toMatchObject({ done: 1, total: 4 });
    expect(chain(p, 'ICD-SIG-0650').physical.gaps).toContain('EICAS receives FCC_ModeCmd but no bus carries it there.');
    expect(chain(p, 'ICD-SIG-0621').definition.gaps).toEqual(['No description of what the signal is.', 'No functional range.', 'No required resolution.', 'No specified delay.']);
  });

  it('two LRUs can hold different variables for the same signal, and both count', () => {
    const q: Project = { ...p, mappings: [...p.mappings, { device: 'FCC-B', signalId: 'ICD-SIG-0611', variable: 'adc_b.cas', type: 'float64', requirement: '', simulation: 'sim/cas' }] };
    const cas = chain(q, 'ICD-SIG-0611');
    expect(cas.software.done).toBe(2);
    expect(cas.simulation.done).toBe(2);
    const uses = signalTrace(q, 'ICD-SIG-0611')!.software;
    expect(uses.find((u) => u.device === 'FCC-A')!.mapping!.variable).toBe('adc_in.cas_kt');
    expect(uses.find((u) => u.device === 'FCC-B')!.mapping!.variable).toBe('adc_b.cas');
  });

  it('a retired signal is not applicable and an unused one is missing from the logical stage on', () => {
    expect(Object.values(chain(p, 'ICD-SIG-0614')).every((x) => x.state === 'na')).toBe(true);
    const q: Project = { ...p, signals: [...p.signals, { id: 'ICD-SIG-0999', name: '[Spare]', type: 'bool' }] };
    const spare = chain(q, 'ICD-SIG-0999');
    expect(spare.logical.gaps).toEqual(['Not in any logical message.']);
    expect(spare.software.state).toBe('missing');
  });

  it('nothing in the sample is complete yet, and the catalogue can show just the incomplete', () => {
    expect(catalogueRows(p).filter((r) => isComplete(r.chain))).toEqual([]);
    window.location.hash = '#/signals';
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /^Incomplete 17$/ }));
    expect(screen.queryByText('ICD-SIG-0614')).toBeNull();
    expect(screen.getAllByLabelText('Software variable partly done').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: /End to end/ })).toBeTruthy();
  });

  it('the signal page shows the chain and it completes as variables are mapped', () => {
    window.location.hash = '#/signals/ICD-SIG-0613';
    render(<App />);
    const panel = screen.getByRole('heading', { name: 'End to end' }).closest('section')!;
    expect(within(panel).getByText('2 of 5 stages complete')).toBeTruthy();
    expect(within(panel).getByText('No software variable in FCC-B.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Map variables' }));
    for (const d of ['ADC-1', 'FCC-A', 'FCC-B', 'EICAS']) {
      fireEvent.change(screen.getByLabelText(`Software variable for [Mach] in ${d}`), { target: { value: `${d.toLowerCase()}.mach` } });
      fireEvent.change(screen.getByLabelText(`Simulation signal for [Mach] in ${d}`), { target: { value: 'sim/adc1/mach' } });
    }
    fireEvent.click(within(screen.getByRole('heading', { name: 'Software variables' }).closest('section')!).getByRole('button', { name: 'Apply' }));
    expect(within(panel).getByText('4 of 5 stages complete')).toBeTruthy();
    expect(within(panel).queryByText('No software variable in FCC-B.')).toBeNull();
  });
});

describe('suggested software names', () => {
  const p = sampleProject();

  it('gives each LRU its own variable and one shared simulation signal, keeping what exists', () => {
    const cas = suggestFor(p, 'ICD-SIG-0611');
    expect(cas.map((x) => [x.device, x.variable])).toEqual([
      ['ADC-1', 'adc_out.calibrated_airspeed_kt'], ['FCC-A', 'adc_in.cas_kt'], ['FCC-B', 'adc_in.calibrated_airspeed_kt'], ['EICAS', 'adc_in.calibrated_airspeed_kt'],
    ]);
    expect(new Set(cas.map((x) => x.simulation))).toEqual(new Set(['sim/adc1/cas_kt']));
    expect(suggestFor(p, 'ICD-SIG-0613')[0]).toMatchObject({ variable: 'adc_out.mach', type: 'float32', simulation: 'sim/adc1/mach' });
    expect(suggestFor(p, 'ICD-SIG-0614')).toEqual([]);
  });

  it('filling the project completes the software and simulation stages for every signal in use', () => {
    const q = fillMappings(p);
    expect(missingMappings(p)).toBeGreaterThan(0);
    expect(missingMappings(q)).toBe(0);
    for (const r of catalogueRows(q).filter((x) => x.status === 'Current')) {
      expect(r.chain.find((x) => x.key === 'software')!.state).toBe('complete');
      expect(r.chain.find((x) => x.key === 'simulation')!.state).toBe('complete');
    }
    // Existing mappings keep their variable, type and requirement.
    expect(q.mappings.find((m) => m.device === 'FCC-A' && m.signalId === 'ICD-SIG-0611')).toMatchObject({ variable: 'adc_in.cas_kt', requirement: 'SRS-FCC-0457' });
    expect(fillMappings(q)).toBe(q);
    // No LRU ends up with the same variable for two signals.
    for (const d of q.devices) {
      const names = q.mappings.filter((m) => m.device === d.id).map((m) => m.variable);
      expect(new Set(names).size).toBe(names.length);
    }
  });

  it('the catalogue button fills them in the working copy', () => {
    window.location.hash = '#/signals';
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /^Fill \d+ missing software names$/ }));
    expect((screen.getByRole('button', { name: 'Software names complete' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Unsaved changes/)).toBeTruthy();
    expect(screen.queryByLabelText('Software variable partly done')).toBeNull();
    expect(screen.queryByLabelText('Simulation signal missing')).toBeNull();
  });
});
