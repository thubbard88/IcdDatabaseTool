import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SaveBar } from '../src/webview/components/SaveBar';
import { discreteRows } from '../src/webview/lib/bindings/discretes';
import { pathRows, valueRows } from '../src/webview/lib/bindings/rows';
import { deviceMessages } from '../src/webview/lib/coverage';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import { sampleProject } from '../src/webview/model/sample';
import { redundantExample } from '../src/webview/model/sampleRedundant';
import type { Project } from '../src/webview/model/types';
import { Software } from '../src/webview/screens/Software';
import { named } from '../src/storage/names';
import { fromFiles, toFiles } from './present';

const CAS = '[Calibrated Airspeed]';
let now: Project;
let saved: Project;
function Spy() {
  const at = useProject();
  now = at.project;
  saved = at.saved;
  return null;
}
const setup = (p: Project = sampleProject(), param = 'FCC-A', message?: string) =>
  render(<ProjectProvider initial={p}><Spy /><SaveBar /><Software param={param} target={message ? { message } : undefined} /></ProjectProvider>);
beforeEach(() => { window.location.hash = ''; });
afterEach(cleanup);

const cell = (signal: string, column = 'Flight software') => screen.getByLabelText(new RegExp(`^${column} for ${signal.replace(/[[\]]/g, '\\$&')}: `));
const enter = (el: Element, value: string, label = /^Software variable for /) => {
  fireEvent.keyDown(el, { key: 'Enter' });
  const box = screen.getByLabelText(label) as HTMLInputElement;
  box.focus();
  fireEvent.change(box, { target: { value } });
  fireEvent.keyDown(box, { key: 'Enter' });
};
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
const unbound = () => document.querySelector('[data-head="fsw"] .bd-count')!.textContent;
/** The files of flight software variables, one for each LRU. */
const bytes = (p: Project) => Object.entries(toFiles(p)).filter(([n]) => n.startsWith('software/')).map(([n, text]) => `${n}\n${text}`).join('\n');

describe('Signal bindings', () => {
  it.each([['the sample', sampleProject()], ['the redundant example', redundantExample()]])('shows the variables that Software showed, on %s', (_, p) => {
    const pairs = (all: [string, string][]) => [...new Set(all.map((x) => JSON.stringify(x)))].sort();
    for (const d of p.devices) {
      const before = deviceMessages(p, d.id).flatMap((m) => m.signals.map(({ signal, mapping }): [string, string] => [signal.id, mapping?.variable ?? '']));
      const after = valueRows(p, d.id).map((r): [string, string] => [r.signal.id, r.mapping?.variable ?? '']);
      expect(pairs(after)).toEqual(pairs(before));
    }
  });

  it('has a row for each path of each value, with its role and source', () => {
    setup();
    expect(document.querySelectorAll('tbody tr[data-row]')).toHaveLength(pathRows(now, 'FCC-A').length + discreteRows(now, 'FCC-A').length);
    expect(cell(`${CAS} from ADC-1`).textContent).toContain('adc_in.cas_kt');
    expect(cell(`${CAS} from ADC-1`).textContent).toContain('float32 · SRS-FCC-0457');
    cleanup();
    setup(sampleProject(), 'ADC-1');
    // It sends the airspeed in a label and in a CAN frame.
    expect(screen.getAllByLabelText(/^Flight software for \[Calibrated Airspeed\] by /)).toHaveLength(2);
  });

  it('has one row for a value that is sent in two messages', () => {
    const p = sampleProject();
    const two = { ...p, messages: p.messages.map((m) => (m.name === 'AirData_Rates' ? { ...m, signalIds: [...m.signalIds, 'ICD-SIG-0611'] } : m)) };
    const rows = valueRows(two, 'ADC-1').filter((r) => r.signal.id === 'ICD-SIG-0611');
    expect(rows.map((r) => r.messages.map((m) => m.name))).toEqual([['AirData_Status', 'AirData_Rates']]);
  });

  it('counts what is unbound, and shows only that', () => {
    setup();
    expect(unbound()).toBe('11 unbound');
    fireEvent.click(screen.getByLabelText('Unbound only'));
    expect(document.querySelectorAll('tbody tr[data-row]')).toHaveLength(11);
    enter(cell('[Mach] from ADC-1'), 'adc_in.mach');
    // The row that was just bound stays until something else is done.
    expect(document.querySelectorAll('tbody tr[data-row]')).toHaveLength(11);
    expect(unbound()).toBe('10 unbound');
  });

  it('says what was filtered for when nothing is left, and clears', () => {
    setup(sampleProject(), 'DCU');
    fireEvent.click(screen.getByRole('button', { name: 'Sends' }));
    fireEvent.click(screen.getByRole('button', { name: 'Receives' }));
    cleanup();
    setup(sampleProject(), 'ADC-1');
    fireEvent.click(screen.getByRole('button', { name: 'Receives' }));
    expect(screen.getByText('No path of ADC-1 matches: Receives.')).toBeTruthy();
    fireEvent.click(button('Clear filters'));
    expect(screen.getByRole('grid')).toBeTruthy();
  });

  it('keeps the files of variables to the byte after an edit is undone', () => {
    const p = sampleProject();
    setup(p);
    for (const [signal, value] of [['[Mach] from ADC-1', 'x'], [`${CAS} from ADC-1`, 'renamed'], [`${CAS} from ADC-1`, '']]) {
      enter(cell(signal), value);
      expect(bytes(now)).not.toBe(bytes(p));
      fireEvent.click(button('Undo'));
      expect(bytes(now)).toBe(bytes(p));
    }
    expect(button('Save').getAttribute('aria-disabled')).toBe('true');
  });

  it('keeps the files of variables to the byte through save and reopen', () => {
    setup();
    enter(cell('[Mach] from ADC-1'), 'adc_in.mach');
    fireEvent.click(button('Save'));
    const reopened = named(fromFiles(toFiles(saved)));
    expect(bytes(reopened)).toBe(bytes(saved));
    cleanup();
    setup(reopened);
    expect(cell('[Mach] from ADC-1').textContent).toContain('adc_in.mach');
    expect(bytes(now)).toBe(bytes(saved));
  });

  it('applies on Enter and on leaving, and leaves it alone on Escape', () => {
    setup();
    const mach = () => cell('[Mach] from ADC-1');
    mach().focus();
    fireEvent.keyDown(mach(), { key: 'F2' });
    fireEvent.change(screen.getByLabelText(/^Software variable for /), { target: { value: 'never' } });
    fireEvent.keyDown(screen.getByLabelText(/^Software variable for /), { key: 'Escape' });
    expect(mach().textContent).toBe('+ Bind');
    expect(document.activeElement).toBe(mach());
    fireEvent.click(mach());
    const box = screen.getByLabelText(/^Software variable for /);
    expect(now.mappings.length).toBe(sampleProject().mappings.length);
    fireEvent.change(box, { target: { value: 'adc_in.mach' } });
    fireEvent.blur(box);
    expect(mach().textContent).toContain('adc_in.mach');
  });

  it('moves with the arrows, gives the focus back to the cell, and undoes one edit at a time', () => {
    setup();
    const first = cell(`${CAS} from ADC-1`);
    first.focus();
    fireEvent.keyDown(first, { key: 'ArrowDown' });
    const second = document.activeElement as HTMLElement;
    expect(second.getAttribute('aria-label')).toMatch(/^Flight software for \[Baro Altitude\]/);
    fireEvent.keyDown(second, { key: 'ArrowRight' });
    expect((document.activeElement as HTMLElement).dataset.col).toBe('simulation');
    fireEvent.keyDown(document.activeElement!, { key: 'Home' });
    expect((document.activeElement as HTMLElement).dataset.col).toBe('signal');
    expect(document.querySelectorAll('tbody [tabindex="0"]')).toHaveLength(1);
    enter(cell('[Mach] from ADC-1'), 'one');
    expect(document.activeElement).toBe(cell('[Mach] from ADC-1'));
    // The box of the inspector: two edits of one box are two steps.
    const type = () => screen.getByLabelText('Software type of [Mach] from ADC-1') as HTMLInputElement;
    for (const value of ['float32', 'float64']) {
      type().focus();
      fireEvent.change(type(), { target: { value } });
      fireEvent.keyDown(type(), { key: 'Enter' });
      expect(document.activeElement).toBe(cell('[Mach] from ADC-1'));
    }
    fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
    expect(type().value).toBe('float32');
    fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
    expect(type().value).toBe('');
    expect(cell('[Mach] from ADC-1').textContent).toContain('one');
  });

  it('saves what is still being typed on Ctrl+S', () => {
    setup();
    fireEvent.keyDown(cell('[Mach] from ADC-1'), { key: 'Enter' });
    const box = screen.getByLabelText(/^Software variable for /);
    box.focus();
    fireEvent.change(box, { target: { value: 'typed' } });
    fireEvent.keyDown(box, { key: 's', ctrlKey: true });
    expect(saved.mappings.some((m) => m.variable === 'typed')).toBe(true);
  });

  it('tells each state by an icon and words', () => {
    const p = sampleProject();
    const bare = { ...p, mappings: p.mappings.map((m) => (m.device === 'FCC-A' && m.variable === 'adc_in.cas_kt' ? { ...m, type: '' } : m)) };
    setup(bare);
    expect(cell('[Mach] from ADC-1').textContent).toBe('+ Bind');
    expect(cell(`${CAS} from ADC-1`).textContent).toMatch(/^\? adc_in\.cas_kt.*type not stated$/);
    expect(cell('[Baro Altitude] from ADC-1').textContent).toMatch(/^✓ adc_in\.baro_alt_ft/);
    expect(cell('[Mach] from ADC-1', 'Simulation').textContent).toBe('—Not bound');
    cleanup();
    // EICAS is on no bus that carries the mode command to it.
    setup({ ...p, mappings: [...p.mappings, { device: 'EICAS', signalId: 'ICD-SIG-0650', variable: 'm', type: 'u8', requirement: '' }] }, 'EICAS');
    const lost = document.querySelector('tr[data-signal="ICD-SIG-0650"] [data-col="fsw"]')!;
    expect(lost.textContent).toMatch(/^— m.*no path yet$/);
  });

  it('shows the simulation column only while some LRU has a name, and offers the box in the inspector otherwise', () => {
    const p = sampleProject();
    setup({ ...p, mappings: p.mappings.map(({ simulation: _, ...m }) => m) });
    expect(screen.queryByRole('columnheader', { name: /Simulation/ })).toBeNull();
    act(() => cell('[Mach] from ADC-1').focus());
    const box = screen.getByLabelText('Simulation signal of [Mach] from ADC-1');
    fireEvent.change(box, { target: { value: 'sim/x' } });
    fireEvent.blur(box);
    expect(cell('[Mach] from ADC-1', 'Simulation').textContent).toContain('sim/x');
  });

  it('arrives at the row of an old link, with an LRU or an LRU and a signal', () => {
    setup(sampleProject(), 'ADC-1');
    expect(screen.getByRole('grid').getAttribute('aria-label')).toBe('Signal bindings of ADC-1');
    cleanup();
    setup(sampleProject(), 'FCC-A~ICD-SIG-0613');
    const row = document.querySelector('tr.selected')!;
    expect(row.getAttribute('data-signal')).toBe('ICD-SIG-0613');
    expect(document.activeElement).toBe(row.querySelector('[data-col="fsw"]'));
    expect(screen.getByRole('region', { name: 'Path' }).textContent).toContain('CAN-A');
  });

  it('says where a value is sent', () => {
    setup(sampleProject(), 'ADC-1');
    act(() => screen.getByLabelText(/^Flight software for \[Calibrated Airspeed\] by .*A429-TX3/).focus());
    const sent = screen.getByRole('region', { name: 'Path' }).textContent!;
    expect(sent).toContain('A429-TX3');
    expect(sent).toMatch(/label \d+/);
    expect(sent).toMatch(/bits \d+ to \d+ of 32/);
    expect(sent).toContain('50 Hz');
    expect(sent).toContain('kt/LSB');
    expect(sent).not.toContain('CAN-A');
  });

  it('has its own words where there is nothing to show', () => {
    const p = sampleProject();
    setup({ ...p, devices: [], roles: {}, mappings: [] }, '');
    expect(screen.getByText(/Add an LRU first/)).toBeTruthy();
    cleanup();
    setup({ ...p, roles: {}, discreteLinks: [] });
    expect(screen.getByText(/Nothing is routed to or from FCC-A/)).toBeTruthy();
  });
});
