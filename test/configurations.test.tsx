// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AskLeave } from '../src/webview/components/Unapplied';
import { SaveBar } from '../src/webview/components/SaveBar';
import { columnMarks, runsAs } from '../src/webview/lib/bindings/configurations';
import { integrationChecksum } from '../src/webview/lib/bindings/data';
import { addConfiguration, addTarget, changeTarget } from '../src/webview/lib/bindings/edit';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';
import { Software } from '../src/webview/screens/Software';
import { named } from '../src/storage/names';
import { lru, made, seeded } from './integrationFixture';
import { fromFiles, toFiles } from './present';

const n = seeded();
/** The sample with a desktop SIL, a bench and a recorder. */
function withTargets(): { p: Project; sil: string; hil: string; fti: string } {
  const sil = made(addTarget(named(sampleProject()), { key: 'sil', name: 'Desktop SIL', kind: 'software', names: 'lru' }, n));
  const hil = made(addTarget(sil.project, { key: 'hil', name: 'Bench HIL', kind: 'software', names: 'target' }, n));
  const fti = made(addTarget(hil.project, { key: 'fti', name: 'FTI', kind: 'observer', names: 'target' }, n));
  return { p: fti.project, sil: sil.id, hil: hil.id, fti: fti.id };
}
const uid = (p: Project, name: string) => lru(p, p.devices.findIndex((d) => d.id === name));
const FSW = 'ICD-TGT-0001';

let now: Project;
let edits: number;
let change: (f: (p: Project) => Project) => void;
function Spy() {
  const at = useProject();
  now = at.project;
  edits = at.edits;
  change = at.update;
  return null;
}
const setup = (p: Project, param = 'FCC-A') => render(<ProjectProvider initial={p}><Spy /><SaveBar /><Software param={param} /></ProjectProvider>);
beforeEach(() => { window.location.hash = ''; });
afterEach(cleanup);

const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement;
const box = (name: string | RegExp) => screen.getByRole('combobox', { name }) as HTMLSelectElement;
const open = () => fireEvent.click(button('Edit configurations'));
const dialog = () => within(screen.getByRole('dialog'));
const set = (label: string | RegExp, text: string) => {
  const s = dialog().getByRole('combobox', { name: label }) as HTMLSelectElement;
  const option = [...s.options].find((o) => o.text === text);
  if (!option) throw new Error(`no ${text}`);
  fireEvent.change(s, { target: { value: option.value } });
};
const make = (name: string, other: string) => {
  fireEvent.change(dialog().getByLabelText('Name of a new configuration'), { target: { value: name } });
  set('Its LRUs run as', other);
  fireEvent.click(dialog().getByRole('button', { name: 'Make configuration' }));
};
const offered = (name: string | RegExp) => [...(dialog().getByRole('combobox', { name }) as HTMLSelectElement).options].filter((o) => !o.disabled).map((o) => o.text);
const marks = () => [...document.querySelectorAll('th[data-head] .bd-mark.runs')].map((x) => `${x.closest('th')!.getAttribute('data-head')}: ${x.textContent}`);
const status = () => document.querySelector('.bd-config [role="status"]')!.textContent;
const byName = (p: Project, name: string) => p.configurations!.find((c) => c.name === name)!;

describe('Configurations', () => {
  it('makes the three of the issue, and reads them again', () => {
    const { p, sil, hil } = withTargets();
    setup(p);
    expect(status()).toBe('Choose or make a configuration');
    open();
    make('Desktop SIL', 'Flight software');
    set('ADC-1 runs as', 'Desktop SIL');
    make('HIL bench 01', 'Hardware');
    set('ADC-1 runs as', 'Bench HIL');
    make('Aircraft', 'Hardware');
    fireEvent.click(dialog().getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();

    const read = fromFiles(toFiles(now));
    const adc = uid(p, 'ADC-1');
    const fcc = uid(p, 'FCC-A');
    expect(['Desktop SIL', 'HIL bench 01', 'Aircraft'].map((name) => [runsAs(byName(read, name), adc), runsAs(byName(read, name), fcc)]))
      .toEqual([[sil, FSW], [hil, 'hardware'], ['hardware', 'hardware']]);
    expect(byName(read, 'Aircraft').lrus).toEqual({});
  });

  it('marks what the shown LRU runs as, and the recorders that are on', () => {
    const { p, hil, fti } = withTargets();
    const q = made(addConfiguration(p, { name: 'Bench', default: FSW, lrus: { [uid(p, 'ADC-1')]: hil }, observers: [fti] }, n)).project;
    setup(q);
    expect(marks()).toEqual([]);
    fireEvent.change(box('Configuration'), { target: { value: q.configurations![0].id } });
    expect(marks()).toEqual(['fsw: Runs here', `${fti}: Records`]);
    expect(status()).toBe('FCC-A runs as Flight software. FTI records.');
    expect(columnMarks(q.configurations![0], uid(q, 'ADC-1'))).toEqual({ [hil]: 'Runs here', [fti]: 'Records' });
    expect(columnMarks(q.configurations![0], uid(q, 'FCC-A')).fsw).toBe('Runs here');
  });

  it('writes nothing to the project when another is chosen, and keeps the choice while the workbench is open', () => {
    const { p } = withTargets();
    const one = made(addConfiguration(p, { name: 'One', default: 'hardware', lrus: {} }, n));
    const two = made(addConfiguration(one.project, { name: 'Two', default: 'off', lrus: {} }, n));
    const at = render(<ProjectProvider initial={two.project}><Spy /><Software param="FCC-A" /></ProjectProvider>);
    const before = now;
    const sum = integrationChecksum(now);
    fireEvent.change(box('Configuration'), { target: { value: one.id } });
    expect(status()).toBe('FCC-A is real hardware.');
    fireEvent.change(box('Configuration'), { target: { value: two.id } });
    expect(status()).toBe('FCC-A is off.');
    open();
    set('Configuration to edit', 'One');
    expect(now).toBe(before);
    expect(edits).toBe(0);
    expect(integrationChecksum(now)).toBe(sum);
    // Another screen in between.
    at.rerender(<ProjectProvider initial={two.project}><Spy /></ProjectProvider>);
    at.rerender(<ProjectProvider initial={two.project}><Spy /><Software param="FCC-A" /></ProjectProvider>);
    expect(box('Configuration').value).toBe(one.id);
  });

  it('gives an LRU that is added later the default, without an edit', () => {
    const { p, hil } = withTargets();
    const made1 = made(addConfiguration(p, { name: 'Bench', default: 'hardware', lrus: { [uid(p, 'ADC-1')]: hil } }, n));
    setup(made1.project);
    const before = byName(now, 'Bench');
    act(() => change((x) => ({ ...x, devices: [...x.devices, { id: 'NEW-1', title: 'New unit', ports: [], diagram: x.devices[0].diagram }] })));
    expect(byName(now, 'Bench')).toEqual(before);
    fireEvent.change(box('Configuration'), { target: { value: made1.id } });
    open();
    const s = dialog().getByRole('combobox', { name: 'NEW-1 runs as' }) as HTMLSelectElement;
    expect(s.selectedOptions[0].text).toBe('Default (Hardware)');
    expect(runsAs(byName(now, 'Bench'), uid(now, 'NEW-1'))).toBe('hardware');
  });

  it('offers no retired target, and keeps the one an LRU has until another is chosen', () => {
    const { p, hil, fti } = withTargets();
    const q = made(addConfiguration(p, { name: 'Bench', default: 'hardware', lrus: { [uid(p, 'ADC-1')]: hil } }, n)).project;
    const retired = made(changeTarget(q, hil, { retired: true })).project;
    setup(made(changeTarget(retired, fti, { retired: true })).project);
    fireEvent.change(box('Configuration'), { target: { value: q.configurations![0].id } });
    open();
    for (const name of ['Default', 'Its LRUs run as', 'Set the selected to', 'FCC-A runs as', 'ADC-1 runs as']) {
      expect(offered(name)).toContain('Desktop SIL');
      expect(offered(name).join()).not.toMatch(/Bench HIL|FTI/);
    }
    const adc = dialog().getByRole('combobox', { name: 'ADC-1 runs as' }) as HTMLSelectElement;
    expect(adc.selectedOptions[0].text).toBe('Bench HIL (retired)');
    // Nor a recorder that is retired and off.
    expect(dialog().queryByRole('region', { name: 'Recorders' })).toBeNull();
    expect(dialog().queryByRole('checkbox', { name: /FTI/ })).toBeNull();
  });

  it('sets several LRUs at once, only those that the search shows, as one step of Undo', () => {
    const { p, sil } = withTargets();
    const one = made(addConfiguration(p, { name: 'One', default: 'hardware', lrus: {} }, n));
    setup(one.project);
    fireEvent.change(box('Configuration'), { target: { value: one.id } });
    open();
    fireEvent.click(dialog().getByLabelText('Select ADC-1'));
    fireEvent.change(dialog().getByLabelText('Find an LRU'), { target: { value: 'fcc' } });
    expect(dialog().queryByLabelText('ADC-1 runs as')).toBeNull();
    fireEvent.click(dialog().getByLabelText('Select all LRUs shown'));
    const shown = document.querySelectorAll('.bd-configs tbody tr').length;
    set('Set the selected to', 'Desktop SIL');
    fireEvent.click(dialog().getByRole('button', { name: /^Set \d+ LRUs?$/ }));
    expect(Object.values(byName(now, 'One').lrus)).toEqual(Array(shown).fill(sil));
    expect(byName(now, 'One').lrus[uid(now, 'ADC-1')]).toBeUndefined();
    expect(edits).toBe(1);
    // Back to the default takes the entry out, so that the LRU follows it.
    set('FCC-A runs as', 'Default (Hardware)');
    expect(byName(now, 'One').lrus[uid(now, 'FCC-A')]).toBeUndefined();
  });

  it('shows entries for an LRU or a target that is gone, and removes them', () => {
    const { p, fti } = withTargets();
    const one = made(addConfiguration(p, { name: 'One', default: 'hardware', lrus: { 'ICD-DEV-9999': 'off', [uid(p, 'ADC-1')]: 'ICD-TGT-999999' }, observers: ['ICD-TGT-888888', fti] }, n));
    setup(one.project);
    fireEvent.change(box('Configuration'), { target: { value: one.id } });
    open();
    expect(dialog().getByText('Not in this design')).toBeTruthy();
    expect((dialog().getByRole('combobox', { name: 'ADC-1 runs as' }) as HTMLSelectElement).selectedOptions[0].text).toBe('ICD-TGT-999999 (gone)');
    fireEvent.click(dialog().getByRole('button', { name: 'Remove the entry of ICD-DEV-9999' }));
    fireEvent.click(dialog().getByRole('button', { name: 'Remove the entry of ADC-1' }));
    fireEvent.click(dialog().getByRole('button', { name: 'Remove ICD-TGT-888888' }));
    expect(byName(now, 'One')).toMatchObject({ lrus: {}, observers: [fti] });
    // A recorder is switched off and on where it is.
    const recorder = () => dialog().getByRole('checkbox', { name: 'FTI' }) as HTMLInputElement;
    expect(recorder().checked).toBe(true);
    fireEvent.click(recorder());
    expect(byName(now, 'One')).not.toHaveProperty('observers');
    fireEvent.click(recorder());
    expect(byName(now, 'One').observers).toEqual([fti]);
  });

  it('renames and removes one, says why a name is refused, and takes a removal back', () => {
    const { p } = withTargets();
    const one = made(addConfiguration(p, { name: 'One', default: 'hardware', lrus: {} }, n));
    const two = made(addConfiguration(one.project, { name: 'Two', default: 'off', lrus: {} }, n));
    setup(two.project);
    open();
    set('Configuration to edit', 'Two');
    const name = dialog().getByLabelText('Name') as HTMLInputElement;
    name.focus();
    fireEvent.change(name, { target: { value: 'One' } });
    fireEvent.keyDown(name, { key: 'Enter' });
    expect(dialog().getByRole('alert').textContent).toBe('Another configuration is called One.');
    expect(name.value).toBe('Two');
    fireEvent.change(name, { target: { value: 'Three' } });
    fireEvent.keyDown(name, { key: 'Enter' });
    expect(byName(now, 'Three').id).toBe(two.id);
    fireEvent.click(dialog().getByRole('button', { name: 'Remove configuration' }));
    expect(now.configurations).toHaveLength(1);
    expect(status()).toBe('Choose or make a configuration');
    fireEvent.click(dialog().getByRole('button', { name: 'Undo' }));
    expect(byName(now, 'Three')).toBeTruthy();
  });

  it('asks before a name that is typed and not made into a configuration is lost', () => {
    render(<ProjectProvider initial={withTargets().p}><Spy /><Software param="FCC-A" /><AskLeave /></ProjectProvider>);
    open();
    const type = () => fireEvent.change(screen.getByLabelText('Name of a new configuration'), { target: { value: 'Half' } });
    const close = () => fireEvent.click(button('Close'));
    type();
    close();
    fireEvent.click(button('Keep editing'));
    expect((screen.getByLabelText('Name of a new configuration') as HTMLInputElement).value).toBe('Half');
    fireEvent.click(button('Make configuration'));
    close();
    expect(screen.queryByRole('dialog')).toBeNull();
    open();
    type();
    close();
    fireEvent.click(button('Discard the edits'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(now.configurations).toHaveLength(1);
  });

  it('can only be looked at where the data is from a newer version', () => {
    setup({ ...withTargets().p, integrationNewer: 2 });
    open();
    expect(dialog().getByText(/newer version/)).toBeTruthy();
    expect(dialog().queryByRole('button', { name: 'Make configuration' })).toBeNull();
  });
});
