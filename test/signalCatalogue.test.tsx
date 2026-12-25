import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Shell } from '../src/webview/App';
import { DEFAULT_VIEW, arrange, catalogueRows, groupOrder, scaling, signalTrace, type View } from '../src/webview/lib/signalCatalogue';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { named } from '../src/storage/names';
import { fromFiles, toFiles } from './present';

const p = sampleProject();
const rows = catalogueRows(p);
const names = (view: Partial<View>) => arrange(rows, { ...DEFAULT_VIEW, group: 'none', ...view }).flatMap((g) => g.rows.map((r) => r.signal.name));
const ids = (view: Partial<View>) => arrange(rows, { ...DEFAULT_VIEW, group: 'none', ...view }).flatMap((g) => g.rows.map((r) => r.signal.id));

describe('catalogue rows', () => {
  it('knows each signal\'s status, buses and publisher', () => {
    const cas = rows.find((r) => r.signal.id === 'ICD-SIG-0611')!;
    expect(cas.status).toBe('Current');
    expect(cas.subsystems).toEqual(['Air data']);
    expect(cas.publishers).toEqual(['ADC-1']);
    expect(cas.buses).toEqual(['CAN-A', 'A429-TX3']); // example layouts are left out
    expect(rows.find((r) => r.signal.id === 'ICD-SIG-0614')!.status).toBe('Retired');
  });

  it('lists a signal\'s open problems', () => {
    expect(rows.find((r) => r.signal.id === 'ICD-SIG-0611')!.problems).toEqual([
      'Can arrive 1.3 ms past its 40 ms end-to-end limit on CAN-A.',
      'Can arrive 1.4 ms past its 40 ms end-to-end limit on A429-TX3.',
    ]);
    expect(rows.find((r) => r.signal.id === 'ICD-SIG-0613')!.problems).toContain('Not mapped to software in FCC-A.');
    expect(rows.find((r) => r.signal.id === 'ICD-SIG-0614')!.problems).toEqual([]);
  });
});

describe('arrange', () => {
  it('sorts names without their brackets, ties broken by ID', () => {
    const sorted = names({});
    expect(sorted.slice(0, 3)).toEqual(['[Air Data Rates Valid]', '[Air Data Valid]', '[Airspeed Rate]']);
    expect(ids({}).filter((id) => /061[48]/.test(id))).toEqual(['ICD-SIG-0614', 'ICD-SIG-0618']);
  });

  it('sorts numbers both ways and keeps signals without a value last', () => {
    const up = ids({ sort: 'latency' });
    const down = ids({ sort: 'latency', descending: true });
    expect(rows.find((r) => r.signal.id === up[0])!.signal.latencyMs).toBe(20);
    expect(down.slice(0, 2).sort()).toEqual(['ICD-SIG-0614', 'ICD-SIG-0618']); // 200 ms
    const noLimit = rows.filter((r) => r.signal.latencyMs === undefined).length;
    expect(noLimit).toBeGreaterThan(0);
    for (const list of [up, down]) {
      expect(list.slice(-noLimit).every((id) => rows.find((r) => r.signal.id === id)!.signal.latencyMs === undefined)).toBe(true);
    }
  });

  it('puts the most problems first when sorted by problems', () => {
    const first = arrange(rows, { ...DEFAULT_VIEW, group: 'none', sort: 'problems' })[0].rows[0];
    expect(first.problems.length).toBe(Math.max(...rows.map((r) => r.problems.length)));
  });

  it('groups by subsystem in project order, with unplaced signals last', () => {
    const groups = arrange(rows, DEFAULT_VIEW, groupOrder(p, 'subsystem'));
    expect(groups.map((g) => g.title)).toEqual(['Air data', 'Flight controls', 'Not in a message']);
    expect(groups[2].rows.map((r) => r.signal.id)).toEqual(['ICD-SIG-0614']);
  });

  it('lists a signal under every bus that carries it', () => {
    const groups = arrange(rows, { ...DEFAULT_VIEW, group: 'bus' }, groupOrder(p, 'bus'));
    expect(groups.map((g) => g.title)).toEqual(['CAN-A', 'A429-TX3', 'ANA-SPL', 'ANA-TRIM', 'Not on a bus']);
    const on = (bus: string) => groups.find((g) => g.title === bus)!.rows.map((r) => r.signal.id);
    expect(on('CAN-A')).toContain('ICD-SIG-0611');
    expect(on('A429-TX3')).toContain('ICD-SIG-0611');
  });

  it('searches across name, ID, unit, message, LRU and bus, needing every word', () => {
    // [Static Air Temp] is found too: its description mentions the Mach number.
    expect(names({ search: 'mach' })).toEqual(['[Mach]', '[Static Air Temp]']);
    expect(names({ search: 'mach 0613' })).toEqual(['[Mach]']);
    expect(ids({ search: '0650' })).toEqual(['ICD-SIG-0650']);
    expect(names({ search: 'surfacepos_left' })).toEqual(['[Left Surface Position]', '[Left Surface Valid]']);
    expect(names({ search: 'dcu valid' })).toEqual(['[Left Surface Valid]', '[Right Surface Valid]']);
    expect(names({ search: 'no such thing' })).toEqual([]);
  });

  it('filters by status', () => {
    expect(ids({ status: 'retired' })).toEqual(['ICD-SIG-0614']);
    expect(ids({ status: 'unused' })).toEqual([]);
    expect(ids({ status: 'problems' }).length).toBe(rows.filter((r) => r.problems.length).length);
  });
});

describe('signalTrace', () => {
  it('follows [Static Air Temp] to each bus', () => {
    const trace = signalTrace(p, 'ICD-SIG-0618')!;
    const real = trace.implementations.filter((i) => !i.realization.example);
    expect(real.map((i) => [i.bus.name, i.where, i.sentHz])).toEqual([['CAN-A', 'bits 42–51', 50], ['A429-TX3', 'label 213', 5]]);
    const can = real[0];
    expect(can.bits).toBe(10);
    expect(scaling(can.code, trace.signal.unit)).toBe('0.25 °C per count, offset −100 °C');
    expect(can.publishers).toEqual([{ device: 'ADC-1', port: 'CAN1', connector: undefined, variable: undefined }]);
    expect(can.receivers.map((e) => [e.device, e.port, e.connector])).toEqual([['FCC-A', 'CAN1', 'J1'], ['FCC-B', 'CAN1', undefined]]);
    // The receivers' sampling is not configured, so there is no margin to claim (#21).
    expect(can.timing).toMatchObject({ status: 'incomplete', late: false });
    expect(can.timing!.marginMs).toBeUndefined();
    expect(can.timing!.knownMarginMs).toBeGreaterThan(0);
    expect(real[1].receivers.map((e) => e.device)).toEqual(['EICAS']);
    // The A429 layout drawn is for label 206, so it says nothing about label 213.
    expect(real[1].field).toBeUndefined();
  });

  it('gives the bit position on the label that has a layout', () => {
    const a429 = signalTrace(p, 'ICD-SIG-0611')!.implementations.find((i) => i.bus.name === 'A429-TX3')!;
    expect(a429.where).toBe('label 206, bits 11–28');
    expect(a429.receivers[0]).toMatchObject({ device: 'EICAS', port: 'A429 RX1' });
  });

  it('shows software variables at both ends', () => {
    const mode = signalTrace(p, 'ICD-SIG-0650')!.implementations[0];
    expect(mode.publishers[0].variable).toBe('fcc_out.mode_cmd');
    const cas = signalTrace(p, 'ICD-SIG-0611')!.implementations[0];
    expect(cas.receivers.find((e) => e.device === 'FCC-A')?.variable).toBe('adc_in.cas_kt');
  });

  it('marks a frame sent slower than the signal needs', () => {
    const slow = { ...p, realizations: p.realizations.map((r) => (r.id === 'ICD-PHY-0301' ? { ...r, frames: [{ ...r.frames[0], rateHz: 10 }] } : r)) };
    const trace = signalTrace(slow, 'ICD-SIG-0611')!;
    expect(trace.implementations[0].rateOk).toBe(false);
    expect(trace.problems).toContain('Sent at 10 Hz on CAN-A, slower than the 50 Hz it needs.');
  });

  it('handles a retired signal and an unknown ID', () => {
    expect(signalTrace(p, 'ICD-SIG-0614')).toMatchObject({ status: 'Retired', implementations: [], problems: [] });
    expect(signalTrace(p, 'nope')).toBeUndefined();
  });
});

describe('Signals screen', () => {
  const open = (hash: string) => {
    window.location.hash = hash;
    return render(<ProjectProvider initial={sampleProject()}><Shell /></ProjectProvider>);
  };

  it('sorts when a column heading is clicked, and reverses on a second click', () => {
    open('#/signals');
    fireEvent.change(screen.getByLabelText('Group by'), { target: { value: 'none' } });
    const firstSignal = () => within(screen.getAllByRole('row')[1]).getByRole('button').textContent;
    expect(firstSignal()).toBe('[Air Data Rates Valid]');
    fireEvent.click(screen.getByRole('button', { name: /^Specified delay/ }));
    expect(screen.getByRole('columnheader', { name: /^Specified delay/ }).getAttribute('aria-sort')).toBe('ascending');
    expect(firstSignal()).toBe('[Air Data Valid]');
    fireEvent.click(screen.getByRole('button', { name: /^Specified delay/ }));
    expect(screen.getByRole('columnheader', { name: /^Specified delay/ }).getAttribute('aria-sort')).toBe('descending');
    expect(firstSignal()).toBe('[Static Air Temp]');
  });

  it('filters as you type and says how many are shown', () => {
    open('#/signals');
    fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'surface' } });
    expect(screen.getByText('5 of 18 signals')).toBeTruthy();
  });

  it('opens a signal, shows where it is implemented, and comes back with the view kept', () => {
    open('#/signals');
    fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'mach 0613' } });
    fireEvent.click(screen.getByRole('button', { name: '[Mach]' }));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('[Mach]');
    expect(screen.getByText('2 places on the physical layer')).toBeTruthy();
    expect(screen.getAllByText('bits 32–41').length).toBeGreaterThan(0);
    expect(screen.getAllByText('label 205').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('link', { name: 'Signal catalogue' }));
    expect((screen.getByLabelText('Search') as HTMLInputElement).value).toBe('mach 0613');
  });

  it('says so when the address names a signal that does not exist', () => {
    open('#/signals/ICD-SIG-9999');
    expect(screen.getByText('No signal has the ID ICD-SIG-9999.')).toBeTruthy();
  });

  it('lists every LRU\'s software variable and simulation signal, and links to the variable', () => {
    open('#/signals/ICD-SIG-0611');
    const panel = screen.getByRole('heading', { name: 'Software variables' }).closest('section')!;
    const rows = within(panel).getAllByRole('row').slice(1).map((r) => r.textContent);
    expect(rows[0]).toContain('ADC-1');
    expect(rows[0]).toContain('Publishes');
    expect(rows[1]).toMatch(/FCC-A.*Receives.*adc_in\.cas_kt.*float32.*SRS-FCC-0457.*sim\/adc1\/cas_kt/);
    expect(rows.length).toBe(4); // ADC-1, FCC-A, FCC-B, EICAS
    fireEvent.click(within(panel).getByRole('link', { name: 'adc_in.cas_kt' }));
    expect(screen.getByRole('link', { name: 'Signal bindings', current: 'page' })).toBeTruthy();
    const row = screen.getByLabelText(/^Flight software for \[Calibrated Airspeed\] from ADC-1: /).closest('tr')!;
    expect(row.classList.contains('selected')).toBe(true);
    expect(screen.getByLabelText(/^Simulation for \[Calibrated Airspeed\] from ADC-1: /).textContent).toContain('sim/adc1/cas_kt');
  });

  it('leaves the variables of every path, each with its source and path, when it changes the one it shows', () => {
    // As it is opened: with the records that say which source is which.
    const start = named(fromFiles(toFiles(sampleProject())));
    const [m] = start.mappings;
    const [can, label] = [{ ...m, subscriptionId: 'ICD-SUB-0142-0004', frameId: 'ICD-PHY-0301-F1', port: 'P1' }, { ...m, variable: 'by_a429', subscriptionId: 'ICD-SUB-0142-0004', frameId: 'ICD-PHY-0302-F1', port: 'P2' }];
    let now: Project = start;
    const Spy = () => { now = useProject().project; return null; };
    window.location.hash = `#/signals/${m.signalId}`;
    render(<ProjectProvider initial={{ ...start, mappings: [can, label, ...start.mappings.slice(1)] }}><Spy /><Shell /></ProjectProvider>);
    const panel = screen.getByRole('heading', { name: 'Software variables' }).closest('section')!;
    fireEvent.click(within(panel).getByRole('button', { name: 'Map variables' }));
    fireEvent.change(screen.getByLabelText('Software variable for [Calibrated Airspeed] in FCC-A'), { target: { value: 'changed' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Apply' }));
    const mine = now.mappings.filter((x) => x.signalId === m.signalId);
    expect(mine).toHaveLength(2);
    expect(mine).toEqual(expect.arrayContaining([{ ...can, variable: 'changed' }, label]));
  });

  it('maps software variables to the signal from its own page', () => {
    open('#/signals/ICD-SIG-0613');
    const panel = screen.getByRole('heading', { name: 'Software variables' }).closest('section')!;
    expect(within(panel).getByText('0 of 4 LRUs mapped')).toBeTruthy();
    fireEvent.click(within(panel).getByRole('button', { name: 'Map variables' }));
    fireEvent.change(screen.getByLabelText('Software variable for [Mach] in FCC-B'), { target: { value: 'adc_b.mach' } });
    fireEvent.change(screen.getByLabelText('Simulation signal for [Mach] in FCC-B'), { target: { value: 'sim/adc1/mach' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Apply' }));
    expect(within(panel).getByText('1 of 4 LRUs mapped')).toBeTruthy();
    expect(within(panel).getByRole('link', { name: 'adc_b.mach' })).toBeTruthy();
    expect(within(panel).getByText('sim/adc1/mach')).toBeTruthy();
    // Clearing the row unmaps it; Cancel changes nothing.
    fireEvent.click(within(panel).getByRole('button', { name: 'Map variables' }));
    fireEvent.change(screen.getByLabelText('Software variable for [Mach] in FCC-B'), { target: { value: 'x' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Cancel' }));
    expect(within(panel).getByRole('link', { name: 'adc_b.mach' })).toBeTruthy();
    fireEvent.click(within(panel).getByRole('button', { name: 'Map variables' }));
    fireEvent.change(screen.getByLabelText('Software variable for [Mach] in FCC-B'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Simulation signal for [Mach] in FCC-B'), { target: { value: '' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Apply' }));
    expect(within(panel).getByText('0 of 4 LRUs mapped')).toBeTruthy();
  });
});
