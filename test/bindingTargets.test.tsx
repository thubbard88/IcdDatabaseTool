import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SaveBar } from '../src/webview/components/SaveBar';
import { addBinding, addTarget } from '../src/webview/lib/bindings/edit';
import { pathRows } from '../src/webview/lib/bindings/rows';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';
import { Endpoints } from '../src/webview/screens/Endpoints';
import { addEndpoint as add } from './addEndpoint';
import { Software } from '../src/webview/screens/Software';
import { named } from '../src/storage/names';
import { fromFiles, toFiles } from './present';

const CAS = '[Calibrated Airspeed]';
const FROM = `${CAS} from ADC-1`;
let now: Project;
let saved: Project;
function Spy() {
  const at = useProject();
  now = at.project;
  saved = at.saved;
  return null;
}
/** The page of the endpoints beside Signal bindings, in the same project: '' is the list, an ID the page of one. */
let show: (page?: string) => void;
function Beside() {
  const [page, setPage] = useState<string>();
  show = (to) => act(() => setPage(to));
  return page === undefined ? null : <section aria-label="Endpoints page"><Endpoints param={page || undefined} /></section>;
}
const manage = (name?: string) => {
  show(name === undefined ? '' : now.targets!.find((t) => t.name === name)!.id);
  // Closed, unless the endpoint is retired.
  const details = screen.queryByRole('button', { name: `Details of ${name}`, expanded: false });
  if (details) fireEvent.click(details);
};
const setup = (p: Project = sampleProject(), param = 'FCC-A') => render(<ProjectProvider initial={p}><Spy /><SaveBar /><Software param={param} /><Beside /></ProjectProvider>);
beforeEach(() => { window.location.hash = ''; });
afterEach(cleanup);

/** ADC-1 sends the airspeed by two paths, and this is the first. */
const sent = pathRows(sampleProject(), 'ADC-1').find((r) => r.signal.name === CAS)!;
const SENT = `${CAS} by ${sent.where}`;

const esc = (s: string) => s.replace(/[[\]]/g, '\\$&');
const cell = (signal: string, column: string) => screen.getByLabelText(new RegExp(`^${column} for ${esc(signal)}: `));
const boxIn = () => document.querySelector('tbody input') as HTMLInputElement;
const type = (el: HTMLElement, value: string, key = 'Enter') => {
  el.focus();
  fireEvent.change(el, { target: { value } });
  fireEvent.keyDown(el, { key });
};
const enter = (signal: string, column: string, value: string, key = 'Enter') => {
  fireEvent.keyDown(cell(signal, column), { key: 'Enter' });
  type(boxIn(), value, key);
};
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const field = (label: string, signal = FROM) => screen.getByLabelText(`${label} of ${signal}`) as HTMLInputElement;
const inspect = (signal: string, column: string) => act(() => cell(signal, column).focus());
const paths = (p: Project = now) => (p.signalBindings ?? []).map((b) => `${p.targets!.find((t) => t.id === b.target)!.key}:${b.path}`).sort();
const reopen = () => named(fromFiles(toFiles(saved)));

/** The sample with targets, made as the page makes them. */
function withTargets(...keys: string[]): Project {
  return keys.reduce((p, key) => addTarget(p, { key, name: key.toUpperCase(), kind: 'software', names: 'lru' }).project!, sampleProject());
}

describe('Targets and their cells', () => {
  it('adds a target, binds by its key, hides and restores its column, and is there when reopened', () => {
    setup();
    expect(screen.getByText(/Add an endpoint to name these signals/)).toBeTruthy();
    add('Flight test', 'fti');
    expect(screen.getByRole('columnheader', { name: /Flight test/ })).toBeTruthy();
    expect(screen.queryByText(/Add an endpoint to name these signals/)).toBeNull();
    // Quick entry from the cell of another column.
    enter(FROM, 'Flight software', 'fti:ADC_L_CAS_KTS');
    expect(cell(FROM, 'Flight test').textContent).toContain('ADC_L_CAS_KTS');
    expect(cell(FROM, 'Flight software').textContent).toContain('adc_in.cas_kt');
    expect(now.signalBindings![0].subscriptionId).toMatch(/^ICD-SUB-/);
    const columns = () => within(screen.getByRole('group', { name: 'Columns' }));
    fireEvent.click(columns().getByRole('button', { name: 'Flight test' }));
    expect(screen.queryByRole('columnheader', { name: /Flight test/ })).toBeNull();
    fireEvent.click(columns().getByRole('button', { name: 'Flight test' }));
    expect(cell(FROM, 'Flight test').textContent).toContain('ADC_L_CAS_KTS');
    click('Save');
    const again = reopen();
    cleanup();
    setup(again);
    expect(cell(FROM, 'Flight test').textContent).toContain('ADC_L_CAS_KTS');
    expect(paths()).toEqual(['fti:ADC_L_CAS_KTS']);
    // What is hidden is no part of the project.
    expect(JSON.stringify(toFiles(again))).not.toContain('hidden');
  });

  it('keeps targets apart, and their bindings through a rename', () => {
    setup(withTargets('sil1', 'sil2', 'hil'));
    for (const t of ['SIL1', 'SIL2', 'HIL']) enter(FROM, t, `${t}_cas`);
    enter(FROM, 'SIL2', 'other');
    expect(paths()).toEqual(['hil:HIL_cas', 'sil1:SIL1_cas', 'sil2:other']);
    manage('SIL1');
    type(screen.getByLabelText('Name of SIL1') as HTMLInputElement, 'Desktop');
    type(screen.getByLabelText('Key of Desktop') as HTMLInputElement, 'desk');
    show();
    expect(cell(FROM, 'Desktop').textContent).toContain('SIL1_cas');
    expect(paths()).toEqual(['desk:SIL1_cas', 'hil:HIL_cas', 'sil2:other']);
  });

  it('takes a path with two colons as it is, and asks which target an unknown key means', () => {
    setup(withTargets('hil'));
    enter(FROM, 'HIL', 'model::cas');
    expect(paths()).toEqual(['hil:model::cas']);
    expect(screen.queryByRole('dialog', { name: 'Which endpoint' })).toBeNull();
    const before = now;
    enter('[Mach] from ADC-1', 'Flight software', 'bench:MACH');
    const picker = () => screen.getByRole('dialog', { name: 'Which endpoint' });
    expect(picker().textContent).toContain('No endpoint has the key bench');
    expect(now).toBe(before);
    fireEvent.click(within(picker()).getByRole('button', { name: 'HIL' }));
    expect(paths()).toEqual(['hil:MACH', 'hil:model::cas']);
    enter('[Baro Altitude] from ADC-1', 'HIL', 'ns:alt');
    fireEvent.click(within(picker()).getByRole('button', { name: 'Keep ns:alt as the name for HIL' }));
    expect(paths()).toContain('hil:ns:alt');
    enter('[Mach] from ADC-1', 'HIL', 'zz:x');
    fireEvent.keyDown(picker(), { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Which endpoint' })).toBeNull();
    expect(paths()).toContain('hil:MACH');
    expect(document.activeElement).toBe(cell('[Mach] from ADC-1', 'HIL'));
  });

  it('binds by the key of a built-in target, whatever its case', () => {
    setup(withTargets('hil'));
    enter('[Mach] from ADC-1', 'HIL', 'FSW:adc_in.mach');
    expect(cell('[Mach] from ADC-1', 'Flight software').textContent).toContain('adc_in.mach');
    expect(now.signalBindings).toBeUndefined();
  });

  it('starts an entry with what is typed in a cell', () => {
    setup(withTargets('hil'));
    const at = cell(FROM, 'HIL');
    at.focus();
    fireEvent.keyDown(at, { key: 'A', shiftKey: true });
    expect(boxIn().value).toBe('A');
    fireEvent.keyDown(boxIn(), { key: 'Enter' });
    expect(paths()).toEqual(['hil:A']);
  });

  it('leaves a cell as it was on Escape, and takes an edit back with Undo', () => {
    setup(withTargets('hil'));
    enter(FROM, 'HIL', 'never', 'Escape');
    expect(now.signalBindings).toBeUndefined();
    enter(FROM, 'HIL', 'one');
    enter(FROM, 'HIL', 'two');
    enter(FROM, 'HIL', 'three', 'Escape');
    expect(paths()).toEqual(['hil:two']);
    click('Undo');
    expect(paths()).toEqual(['hil:one']);
    click('Undo');
    expect(now.signalBindings).toBeUndefined();
  });

  it('refuses a second endpoint with a key or a name, and keeps what was typed', () => {
    setup(withTargets('hil', 'sil'));
    add('Another', 'HIL');
    expect(screen.getByRole('alert').textContent).toBe('The key HIL is used already.');
    const name = screen.getByLabelText('Name of new endpoint 1') as HTMLInputElement;
    const own = screen.getByLabelText('Key of new endpoint 1') as HTMLInputElement;
    fireEvent.change(own, { target: { value: 'x' } });
    fireEvent.change(name, { target: { value: 'HIL' } });
    expect(screen.getByRole('alert').textContent).toBe('An endpoint called HIL is there already.');
    fireEvent.change(name, { target: { value: 'Flight software' } });
    expect(screen.getByRole('alert').textContent).toBe('An endpoint called Flight software is there already.');
    expect(own.value).toBe('x');
    expect((screen.getByRole('button', { name: /^Add 1 endpoint/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(now.targets).toHaveLength(2);
    manage('SIL');
    const key = screen.getByLabelText('Key of SIL') as HTMLInputElement;
    type(key, 'hil');
    expect(key.value).toBe('hil');
    expect(key.getAttribute('aria-invalid')).toBe('true');
    fireEvent.blur(key);
    expect(key.value).toBe('hil');
    expect(now.targets!.map((t) => t.key).sort()).toEqual(['hil', 'sil']);
    fireEvent.keyDown(key, { key: 'Escape' });
    expect(key.value).toBe('sil');
  });

  it('retires an endpoint, which hides its bindings and says how many, and restores it', () => {
    setup(withTargets('hil'));
    enter(FROM, 'HIL', 'cas');
    manage('HIL');
    click('Retire, keeps 1 variable');
    expect(screen.queryByRole('columnheader', { name: /HIL/ })).toBeNull();
    expect(now.signalBindings).toHaveLength(1);
    enter('[Mach] from ADC-1', 'Flight software', 'hil:m');
    expect(screen.getByRole('alert').textContent).toBe('HIL is retired. Restore it on the page Endpoints.');
    fireEvent.keyDown(boxIn(), { key: 'Escape' });
    click('Restore');
    expect(cell(FROM, 'HIL').textContent).toContain('cas');
    show('ICD-TGT-0001');
    expect(screen.queryByRole('button', { name: /^Retire/ })).toBeNull();
  });

  it('orders the columns, built-in ones too', () => {
    setup(withTargets('hil'));
    const heads = () => [...document.querySelectorAll('thead [data-head]')].map((x) => x.getAttribute('data-head') === 'fsw' ? 'fsw' : x.textContent!.slice(0, 3));
    manage();
    click('Move HIL earlier');
    click('Move HIL earlier');
    expect(heads()[0]).toMatch(/^HIL/);
    expect(heads()[1]).toBe('fsw');
    click('Save');
    cleanup();
    setup(reopen());
    expect(heads()[0]).toMatch(/^HIL/);
  });

  it('adds a recorder, binds in its cell, and shows what only a recorder says', () => {
    setup();
    add('Recorder', 'rec', 'recorder');
    expect(now.targets![0]).toMatchObject({ kind: 'observer', names: 'target' });
    enter(FROM, 'Recorder', 'ADC_L_CAS');
    expect(now.signalBindings).toMatchObject([{ point: 'wire', sample: 'update', path: 'ADC_L_CAS' }]);
    inspect(FROM, 'Recorder');
    fireEvent.change(screen.getByLabelText(`Sampled, of ${FROM}`), { target: { value: 'rate' } });
    type(screen.getByLabelText(`Rate in Hz of ${FROM}`), '25');
    expect(now.signalBindings![0].sample).toEqual({ rateHz: 25 });
    type(screen.getByLabelText(`Rate in Hz of ${FROM}`), '0');
    expect(now.signalBindings![0].sample).toEqual({ rateHz: 25 });
    fireEvent.change(screen.getByLabelText(`Records from, of ${FROM}`), { target: { value: 'variable' } });
    fireEvent.click(screen.getByLabelText(/^Optional:/));
    expect(now.signalBindings![0]).toMatchObject({ point: 'variable', optional: true });
    // A target of software has none of these.
    add('Bench two', 'two');
    enter(FROM, 'Bench two', 'x');
    inspect(FROM, 'Bench two');
    expect(screen.queryByLabelText(/^Records from/)).toBeNull();
    expect(document.body.textContent).not.toContain('later version');
  });

  it('holds type, unit, a worked conversion, requirement and note in the inspector', () => {
    setup(withTargets('hil'));
    enter(FROM, 'HIL', 'cas');
    expect(cell(FROM, 'HIL').textContent).toMatch(/^\? cas.*unit not stated$/);
    inspect(FROM, 'HIL');
    type(field('Unit'), 'm/s');
    expect(cell(FROM, 'HIL').textContent).toMatch(/type not stated$/);
    type(field('Type'), 'float32');
    // FCC-A receives it: from the knots of the ICD to the variable.
    expect(document.querySelector('.bd-worked')!.textContent).toBe('100 kt is 51.4444 m/s, from the units');
    expect(cell(FROM, 'HIL').textContent).toMatch(/^✓ casfloat32 · m\/s$/);
    type(field('Requirement'), 'SRS-9');
    type(field('Note'), 'left side');
    expect(now.signalBindings![0]).toMatchObject({ type: 'float32', unit: 'm/s', requirement: 'SRS-9', note: 'left side' });
    expect(screen.getByText(/Your edits are not saved yet/)).toBeTruthy();
    type(field('Type'), 'int8');
    expect(cell(FROM, 'HIL').textContent).toContain('range too small for the type');
    click('Remove binding');
    expect(now.signalBindings).toBeUndefined();
    click('Undo');
    expect(now.signalBindings).toHaveLength(1);
  });

  it('shows the conversion of a value that is sent from the variable to the ICD', () => {
    setup(withTargets('hil'), 'ADC-1');
    enter(SENT, 'HIL', 'cas');
    inspect(SENT, 'HIL');
    type(field('Unit', SENT), 'm/s');
    expect(document.querySelector('.bd-worked')!.textContent).toBe('100 m/s is 194.384 kt, from the units');
    expect(now.signalBindings![0].subscriptionId).toBeUndefined();
  });

  it('asks for a conversion for a unit that is not known', () => {
    setup(withTargets('hil'));
    enter(FROM, 'HIL', 'cas');
    inspect(FROM, 'HIL');
    expect(screen.queryByRole('group', { name: 'State a conversion' })).toBeNull();
    type(field('Unit'), 'counts');
    expect(cell(FROM, 'HIL').textContent).toContain('unit not known');
    expect(screen.getByRole('group', { name: 'State a conversion' })).toBeTruthy();
    type(field('Scale'), 'half');
    expect(screen.getByRole('alert').textContent).toBe('A conversion needs a number for the scale and for the offset.');
    expect(field('Scale').value).toBe('half');
    type(field('Scale'), '0.5');
    type(field('Offset'), '1');
    expect(now.signalBindings![0].conversion).toEqual({ scale: 0.5, offset: 1 });
    expect(document.querySelector('.bd-worked')!.textContent).toBe('100 kt is 198 counts, stated');
    click('Remove the stated conversion');
    expect(now.signalBindings![0].conversion).toBeUndefined();
  });

  it('refuses a type without a path at its box, and keeps what was typed', () => {
    setup(withTargets('hil'));
    inspect(FROM, 'HIL');
    type(field('Type'), 'float32');
    expect(screen.getByRole('alert').textContent).toBe('Give a name: what the endpoint calls this signal.');
    expect(field('Type').value).toBe('float32');
    expect(now.signalBindings).toBeUndefined();
  });

  it('tells a value that is bound twice, as after a merge', () => {
    let p = withTargets('hil');
    const at = { target: p.targets![0].id, device: p.devices.find((d) => d.id === 'ADC-1')!.uid!, signalId: 'ICD-SIG-0611', frameId: sent.path!.frameId };
    for (const path of ['a', 'b']) p = addBinding(p, { ...at, path }).project!;
    setup(p, 'ADC-1');
    expect(cell(SENT, 'HIL').textContent).toContain('bound more than once');
  });

  it('asks before a half typed endpoint is closed', () => {
    setup();
    click('+ Add endpoint…');
    const own = screen.getByLabelText('Or a name of your own');
    fireEvent.change(own, { target: { value: 'fti' } });
    click('Close');
    expect(screen.getByRole('region', { name: 'Add software endpoints' })).toBeTruthy();
    fireEvent.change(own, { target: { value: '' } });
    click('Close');
    expect(screen.queryByRole('region', { name: 'Add software endpoints' })).toBeNull();
  });

  it('shows no endpoint controls on data of a newer version', () => {
    setup({ ...sampleProject(), integrationNewer: 2 });
    expect(screen.queryByRole('button', { name: '+ Add endpoint…' })).toBeNull();
    expect(screen.getByText(/made by a newer version/)).toBeTruthy();
  });
});
