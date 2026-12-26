import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { named } from '../src/storage/names';
import { SaveBar } from '../src/webview/components/SaveBar';
import { designSum as unsavedDesign } from '../src/webview/lib/commits';
import { columnOfTarget } from '../src/webview/lib/bindings/columns';
import { addBinding, addConfiguration, addTarget } from '../src/webview/lib/bindings/edit';
import { connectionPlan } from '../src/webview/lib/bindings/plan/build';
import { pathRows } from '../src/webview/lib/bindings/rows';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';
import { Devices } from '../src/webview/screens/Devices';
import { Software } from '../src/webview/screens/Software';
import { twoPaths } from './lruFirstFixture';
import { fromFiles, toFiles } from './present';

/* The panel Software variables on the page of an installed LRU (issue 373, A1, A2 and B3). */

let store: ReturnType<typeof useProject>;
function Watch() { store = useProject(); return null; }
beforeEach(() => { window.location.hash = ''; });
afterEach(cleanup);

const reopened = (p: Project) => named(fromFiles(toFiles(p)));
const uid = (p: Project, name: string) => p.devices.find((d) => d.id === name)!.uid!;
const VALID = '[Air Data Valid]';

/** The sample, where ADC-1 sends Air Data Valid in a label of its own as well, so that it goes out on both buses. */
function sample(): Project {
  const s = sampleProject();
  const valid = s.signals.find((x) => x.name === VALID)!.id;
  return reopened({ ...s, realizations: s.realizations.map((r) => (r.id === 'ICD-PHY-0302' ? { ...r, frames: [...r.frames, { id: 'ICD-PHY-0302-F5', label: '270', address: '0270', rateHz: 25, signalIds: [valid] }] } : r)) });
}
function withSil(p: Project, configured = true): { p: Project; sil: string; configuration: string } {
  const sil = addTarget(p, { key: 'sil', name: 'SIL', kind: 'software', names: 'lru' });
  if (!configured) return { p: sil.project!, sil: sil.id!, configuration: '' };
  const c = addConfiguration(sil.project!, { name: 'Desktop SIL', default: 'hardware', lrus: { [uid(p, 'ADC-1')]: sil.id! } });
  return { p: c.project!, sil: sil.id!, configuration: c.id! };
}
const page = (p: Project, name: string) => render(<ProjectProvider initial={p}><Watch /><SaveBar /><Devices param={uid(p, name)} target={undefined} /></ProjectProvider>);
const panel = () => within(document.getElementById('lru-variables')!);
const grid = (name: string) => screen.getByRole('table', { name: `Software variables of ${name}` });
const button = (name: string | RegExp) => panel().getByRole('button', { name });
const press = (el: HTMLElement) => act(() => { el.focus(); fireEvent.click(el); });
const enter = (text: string, key = 'Enter') => {
  const box = document.activeElement as HTMLInputElement;
  expect(box.tagName).toBe('INPUT');
  act(() => { fireEvent.change(box, { target: { value: text } }); });
  act(() => { fireEvent.keyDown(box, { key }); });
};
const said = () => panel().queryByText(/ICD changed|waits for a commit/, { selector: '.ep-said' })?.textContent;
const bindings = () => (store.project.signalBindings ?? []).map((b) => [b.path, b.type, b.frameId]);
const choose = (name: string) => act(() => { fireEvent.change(panel().getByLabelText('Configuration'), { target: { value: store.project.configurations!.find((c) => c.name === name)!.id } }); });

describe("the owner's example", () => {
  it('sets the SIL variable of a bool that is sent on CAN and ARINC 429, both paths, with 3 clicks and one typing', () => {
    const { p, sil, configuration } = withSil(sample());
    page(p, 'ADC-1');
    const before = unsavedDesign(store.project);
    let clicks = 0;
    const click = (el: HTMLElement) => { clicks += 1; press(el); };

    click(button(`+ Add variable, SIL for ${VALID}`));
    enter('sil.adc1.air_data_valid');
    expect(said()).toBe('✓ sil.adc1.air_data_valid is the variable of [Air Data Valid] in SIL on CAN-A. One path of it is still open. Nothing in the ICD changed. Undo');
    // The next thing to do has the focus, so that it is Enter again.
    const too = button(/^Use sil\.adc1\.air_data_valid here too/);
    expect(document.activeElement).toBe(too);
    click(too);
    expect(said()).toBe('✓ sil.adc1.air_data_valid is the variable of [Air Data Valid] in SIL on CAN-A and A429-TX3. Nothing in the ICD changed. Undo');
    expect(clicks).toBeLessThanOrEqual(3);

    const rows = pathRows(store.project, 'ADC-1').filter((r) => r.signal.name === VALID);
    expect(rows).toHaveLength(2);
    expect(bindings()).toEqual(rows.map((r) => ['sil.adc1.air_data_valid', 'boolean', r.path!.frameId]));
    expect(unsavedDesign(store.project)).toBe(before);
    expect(screen.getByRole('region', { name: 'Project and unsaved changes' }).textContent).toContain('2 signal bindings not saved');
    // One row again, with the name once.
    expect(grid('ADC-1').textContent!.match(/sil\.adc1\.air_data_valid, SIL/g)).toHaveLength(1);
    expect(grid('ADC-1').textContent).toContain('same name on both paths');

    press(screen.getByRole('button', { name: 'Save' }));
    const again = reopened(store.saved);
    cleanup();

    // The same record in Signal bindings and in the connection plan.
    render(<ProjectProvider initial={again}><Watch /><Software param="ADC-1" target={undefined} /></ProjectProvider>);
    for (const r of rows) expect(document.querySelector(`tr[data-row="${CSS.escape(r.key)}"] [data-col="${sil}"]`)!.textContent).toContain('sil.adc1.air_data_valid');
    expect(connectionPlan(store.project, configuration).plan.variables.map((v) => [v.path, v.target, v.frame]).sort()).toEqual(rows.map((r) => ['sil.adc1.air_data_valid', sil, r.path!.frameId]).sort());
  });

  it('takes back one act with each Undo', () => {
    page(withSil(sample()).p, 'ADC-1');
    press(button(`+ Add variable, SIL for ${VALID}`));
    enter('valid');
    press(button(/^Use valid here too/));
    expect(bindings()).toHaveLength(2);
    press(button('Undo'));
    expect(bindings()).toHaveLength(1);
    expect(said()).toBeUndefined();
    act(() => store.undo());
    expect(bindings()).toHaveLength(0);
  });

  it('leaves the cell as it was on Escape, and changes or clears both paths in one edit', () => {
    page(withSil(sample()).p, 'ADC-1');
    press(button(`+ Add variable, SIL for ${VALID}`));
    enter('typed', 'Escape');
    expect(bindings()).toEqual([]);
    expect(document.activeElement).toBe(button(`+ Add variable, SIL for ${VALID}`));
    press(document.activeElement as HTMLElement);
    enter('valid');
    press(button(/^Use valid here too/));
    press(button(`valid, SIL for ${VALID}`));
    enter('ok');
    expect(bindings().map(([name, type]) => [name, type])).toEqual([['ok', 'boolean'], ['ok', 'boolean']]);
    act(() => store.undo());
    expect(bindings().map(([name]) => name)).toEqual(['valid', 'valid']);
    press(button(`valid, SIL for ${VALID}`));
    enter('');
    expect(bindings()).toEqual([]);
    expect(said()).toContain('[Air Data Valid] has no variable in SIL on CAN-A and A429-TX3 now.');
  });

  it('takes another name for the second path, and then says each', () => {
    page(withSil(sample()).p, 'ADC-1');
    press(button(`+ Add variable, SIL for ${VALID}`));
    enter('valid_can');
    press(button(/^Another name here…/));
    enter('valid_429');
    expect(bindings().map(([name]) => name).sort()).toEqual(['valid_429', 'valid_can']);
    expect(grid('ADC-1').textContent!.match(/a name for each path/g)).toHaveLength(2);
  });

  it('opens the box with the letter that is typed on the cell, and changes the type that was taken from the ICD', () => {
    page(withSil(sample()).p, 'ADC-1');
    const cell = button('+ Add variable, SIL for [Mach]');
    act(() => { cell.focus(); fireEvent.keyDown(cell, { key: 'm' }); });
    expect((document.activeElement as HTMLInputElement).value).toBe('m');
    enter('mach');
    press(button(/^Use mach here too/));
    press(button(/^float32, the type of mach in SIL/));
    enter('float64');
    expect(bindings().map(([, type]) => type)).toEqual(['float64', 'float64']);
    expect(said()).toContain('mach in SIL on CAN-A and A429-TX3 has the type float64 now.');
  });
});

describe('Flight software', () => {
  it('is entered the same way, and the page says that it is a change of the ICD', () => {
    page(withSil(sample()).p, 'ADC-1');
    press(button(`+ Add variable, Flight software for ${VALID}`));
    enter('adc_out.valid');
    expect(said()).toBe('● The variable of [Air Data Valid] in Flight software on CAN-A will be adc_out.valid. One path of it is still open. Flight software is part of the ICD: this is a change that waits for a commit. Undo');
    press(button(/^Use adc_out\.valid here too/));
    expect(store.project.mappings.filter((m) => m.device === 'ADC-1').map((m) => [m.variable, m.type])).toEqual([['adc_out.valid', 'boolean'], ['adc_out.valid', 'boolean']]);
    expect(store.project.signalBindings).toBeUndefined();
  });
});

describe('the panel', () => {
  it('is on the page of an LRU with a description and of one without, and says what is missing', () => {
    page(withSil(sample()).p, 'ADC-1');
    expect(panel().getByText(/^ADC-1 receives no message and has no discrete, so there is nothing under Receives or Discretes\./)).toBeTruthy();
    expect(grid('ADC-1').textContent).toContain('Sends AirData_Status · 6 signals');
    expect(grid('ADC-1').textContent).toContain('Sends AirData_Rates · 3 signals on CAN-A');
    cleanup();
    page(reopened(twoPaths()), 'ADAHRS-L');
    expect(grid('ADAHRS-L').textContent).toContain('Sends AirData · 6 signals, each on A429-TX3 and on CAN-A');
    expect(grid('ADAHRS-L').textContent).toContain('CAN1 · CAN-A · 0x18F · bit 56');
    cleanup();
    page(reopened(twoPaths()), 'FCC-A');
    // A receiver has a row for each path.
    expect(panel().getAllByRole('button', { name: /^\+ Add variable, Flight software for \[Mach\] from ADAHRS-L by / })).toHaveLength(2);
    expect(grid('FCC-A').textContent).toContain('A receiver needs a name for each path');
  });

  it('shows Flight software and the first endpoint beside the ICD, takes one off, and keeps the choice for every LRU', () => {
    const { p } = withSil(sample());
    const q = addTarget(p, { key: 'hil', name: 'HIL', kind: 'software', names: 'lru' }).project!;
    const view = page(q, 'ADC-1');
    // The name and the tag, without the count below them.
    const heads = () => within(document.getElementById('lru-variables')!).getAllByRole('columnheader').map((x) => (x.querySelector('.ep-of') ? x.textContent!.replace(x.querySelector('.ep-of')!.textContent!, '') : x.textContent!).trim()).slice(2, 5);
    expect(heads().slice(0, 2)).toEqual(['Flight software in the ICD', 'SIL beside the ICD']);
    expect(document.querySelector('.ep-shown')!.textContent).toMatch(/^Software endpoints shown, 2 of 4/);
    press(button('Take Flight software off this page'));
    press(button('Choose endpoints'));
    press(panel().getByRole('checkbox', { name: 'HIL' }));
    expect(heads().slice(0, 2)).toEqual(['SIL beside the ICD', 'HIL beside the ICD']);
    expect(store.dirty).toBe(false);
    // The page of another LRU, in the same project.
    view.rerender(<ProjectProvider initial={q}><Watch /><SaveBar /><Devices param={uid(q, 'EICAS')} target={undefined} /></ProjectProvider>);
    expect(grid('EICAS')).toBeTruthy();
    expect(heads().slice(0, 2)).toEqual(['SIL beside the ICD', 'HIL beside the ICD']);
  });

  it('counts what is open in the configuration, lists it alone, and has a row in Status for each endpoint', () => {
    const { p } = withSil(sample());
    page(p, 'ADC-1');
    choose('Desktop SIL');
    expect(panel().getByText(/^SIL: 0 of 9 signals have a variable\.$/)).toBeTruthy();
    expect(document.getElementById('lru-variables')!.textContent).toContain('ADC-1 runs as SIL. ADC-1: 9 signals open. Whole aircraft: 9 open.');
    press(button(`+ Add variable, SIL for ${VALID}`));
    enter('valid');
    press(button(/^Use valid here too/));
    press(button(/^Show the 8 open/));
    expect(grid('ADC-1').textContent).not.toContain(VALID);
    // What is filled in while only the open ones are listed stays in its place.
    press(button('+ Add variable, SIL for [Source Select]'));
    enter('source');
    expect(grid('ADC-1').textContent).toContain('source, SIL');
    press(button('Show all rows'));
    expect(grid('ADC-1').textContent).toContain(VALID);
    const status = screen.getByRole('heading', { name: 'Status' }).closest('section')!;
    expect(within(status).getByText('SIL').parentElement!.textContent).toBe('SIL2 of 9 signals');
    cleanup();
    page(p, 'EICAS');
    choose('Desktop SIL');
    const there = screen.getByRole('heading', { name: 'Status' }).closest('section')!;
    expect(within(there).getByText('SIL').parentElement!.textContent).toBe('SILHardware here');
    // No name is asked for where the LRU is hardware, and one can be typed all the same.
    const dash = panel().getAllByRole('button', { name: /^No variable\. EICAS is hardware there, SIL for/ });
    expect(dash).toHaveLength(5);
    press(dash[0]);
    enter('eicas.cas');
    expect(bindings()).toMatchObject([['eicas.cas', 'float32', expect.any(String)]]);
  });

  it('shows a name that waits for a path in the cell of its own column, with its choices', () => {
    const { p, sil } = withSil(sample());
    const mach = p.signals.find((s) => s.name === '[Mach]')!.id;
    const q = addBinding(p, { target: sil, device: uid(p, 'ADC-1'), signalId: mach, path: 'old.mach', unassigned: true }).project!;
    page(q, 'ADC-1');
    const cell = panel().getByText('old.mach').closest('td')!;
    expect(cell.dataset.col).toBe(sil);
    expect(cell.textContent).toContain('is not assigned to a path yet');
    // The choices are one press away, so that a page with many such names stays short.
    expect(within(cell).queryByRole('button', { name: /old\.mach on every path/ })).toBeNull();
    press(within(cell).getByRole('button', { name: 'Assign… old.mach' }));
    expect(screen.getByRole('region', { name: 'Names of ADC-1 to see to' }).textContent).toContain('1 signal binding of ADC-1 is not assigned to a path');
    press(within(cell).getByRole('button', { name: 'Use old.mach on every path' }));
    expect(bindings().map(([name]) => name)).toEqual(['old.mach', 'old.mach']);
    expect(screen.queryByRole('region', { name: 'Names of ADC-1 to see to' })).toBeNull();
  });

  it('shows what was entered in Signal bindings, and keeps what was refused', () => {
    const { p, sil } = withSil(sample());
    const fti = addTarget(p, { key: 'fti', name: 'Recorder', kind: 'observer', names: 'target' });
    const c = columnOfTarget(fti.project!, sil)!;
    const [row] = pathRows(fti.project!, 'ADC-1').filter((r) => r.signal.name === '[Source Select]');
    page(c.write(fti.project!, row, 'path', 'from.bindings').project!, 'ADC-1');
    expect(button('from.bindings, SIL for [Source Select]')).toBeTruthy();
    press(button('Choose endpoints'));
    press(panel().getByRole('checkbox', { name: 'Recorder' }));
    press(button('+ Add variable, Recorder for [Source Select]'));
    enter('REC');
    press(button(`+ Add variable, Recorder for ${VALID}`));
    enter('REC');
    // A recorder has one channel for each name.
    expect(panel().getByRole('alert').textContent).toContain('Another binding of this recorder uses the name REC.');
    enter('REC_VALID');
    expect(panel().queryByRole('button', { name: /here too/ })).toBeNull();
    expect(grid('ADC-1').textContent).toContain('A recorder needs a name for each path');
  });

  it('takes a name for another endpoint by its key, and shows that endpoint', () => {
    const { p } = withSil(sample());
    page(addTarget(p, { key: 'hil', name: 'HIL', kind: 'software', names: 'lru' }).project!, 'ADC-1');
    press(button('+ Add variable, SIL for [Source Select]'));
    enter('hil:bench.source');
    expect(button('bench.source, HIL for [Source Select]')).toBeTruthy();
  });
});

describe('Fill many on the page of an LRU', () => {
  it('opens with the endpoint beside the ICD, goes with Close, and gives the focus back', () => {
    const { p, sil } = withSil(sample());
    page(p, 'ADC-1');
    press(button('Fill many…'));
    const form = screen.getByRole('region', { name: 'Fill many variables of ADC-1' });
    expect((within(form).getByLabelText('For the software endpoint') as HTMLSelectElement).value).toBe(sil);
    press(within(form).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('region', { name: 'Fill many variables of ADC-1' })).toBeNull();
    expect(document.activeElement).toBe(button('Fill many…'));
    expect(grid('ADC-1')).toBeTruthy();
  });
});
