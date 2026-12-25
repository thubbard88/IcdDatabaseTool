import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { designOfStored, kept } from '../src/storage/records';
import { Shell } from '../src/webview/App';
import { asBus } from '../src/webview/lib/eligibility';
import { frameAddress } from '../src/webview/lib/frames';
import { meaningRows, resembling, usesOf } from '../src/webview/lib/descriptions/resembles';
import { navigate } from '../src/webview/lib/router';
import { emptyProject } from '../src/webview/model/empty';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project, Signal } from '../src/webview/model/types';
import { emptyForm } from '../src/webview/lib/newSignal';
import { ADAHRS, described, installed } from './lruFirstFixture';

/* A signal that resembles the one typed: compare, reuse, or make an independent definition (#318). */

let store: ReturnType<typeof useProject>;
function Spy() { store = useProject(); return null; }
const design = (p = store.project) => designOfStored(kept(p));
const show = (p: Project, ...to: Parameters<typeof navigate>) => { act(() => navigate(...to)); return render(<ProjectProvider initial={p}><Spy /><Shell /></ProjectProvider>); };
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const form = () => screen.getByRole('form', { name: /^Add a (word|frame) on/ });
const box = (label: string | RegExp, at = 0) => within(form()).getAllByLabelText(label)[at] as HTMLInputElement;
const set = (label: string | RegExp, value: string, at = 0) => fireEvent.change(box(label, at), { target: { value } });
const button = (name: string | RegExp) => within(form()).getByRole('button', { name });
const save = () => fireEvent.click(button(/^Save (word|frame)$/));
const alerts = () => within(form()).queryAllByRole('alert').map((x) => x.textContent).join(' ');
const comparison = () => screen.queryByRole('region', { name: /^Compare with/ });
const names = () => store.project.signals.map((s) => s.name);
const words = () => design().definitions.flatMap((x) => x.revisions.at(-1)!.encodings.flatMap((e) => e.frames));

beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); window.location.hash = ''; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

/** A part with one port of a protocol, made as a person makes it. */
function begin(protocol = 'ARINC 429', port = 'A429-TX3', direction = 'Transmit') {
  show(emptyProject(), 'descriptions');
  press('Add a description');
  press('Start with the part and its ports');
  const type = screen.getByRole('form', { name: 'New LRU type' });
  fireEvent.change(within(type).getByLabelText('Name'), { target: { value: 'Air data computer' } });
  fireEvent.click(within(type).getByRole('button', { name: 'Add port' }));
  fireEvent.change(within(type).getByLabelText(/^ID of port 1/), { target: { value: port } });
  fireEvent.change(within(type).getByLabelText(/^Protocol of/), { target: { value: protocol } });
  fireEvent.change(within(type).getByLabelText(/^Direction of/), { target: { value: direction } });
  fireEvent.click(within(type).getByRole('button', { name: 'Preview changes' }));
  fireEvent.click(within(type).getByRole('button', { name: 'Apply' }));
  press(/^Sends/);
}

function word(label: string, name: string, more: { unit?: string; min?: string; max?: string; scale?: string; rate?: string; message?: string } = {}) {
  const w = { unit: 'kt', min: '0', max: '512', scale: '0.125', rate: '20', ...more };
  set('Label, octal', label);
  set('Rate (Hz)', w.rate);
  set('Name of the new signal', name);
  set('Unit, if it has one', w.unit);
  set('Minimum', w.min);
  set('Maximum', w.max);
  set('First data bit', '11');
  set('Scale, per count', w.scale);
  if (w.message) {
    set('Message it belongs to', '');
    set('Name of the new message', w.message);
    if (within(form()).queryByLabelText('Name of the new subsystem')) set('Name of the new subsystem', 'Air data');
  }
}
/** One supplier's airspeed is in the project, and the form for the next word is open. */
function entered() {
  begin();
  press('Add word on A429-TX3');
  word('206', 'Airspeed', { message: 'Supplier_A' });
  fireEvent.click(button('Save and add another'));
}

describe('a signal that resembles the typed one', () => {
  it('is listed with why, and where it is used, and nothing is chosen', () => {
    entered();
    set('Name of the new signal', ' air_speed');
    expect(within(form()).queryByRole('button', { name: /Reuse existing/ })).toBeNull();
    set('Name of the new signal', 'AIRSPEED');
    expect(form().textContent).toContain('The name [Airspeed] is taken');
    expect(form().textContent).toContain('case, spacing, underscores and brackets do not count');
    expect(form().textContent).toContain('Descriptions: Air data computer 1.0 sends it.');
    expect(box('Choose one, or make a new one').value).toBe('');
    set('Name of the new signal', 'Airspeed rate');
    expect(form().textContent).toContain('The name you typed contains its name.');
  });

  it('two suppliers, one name, different quantities: two independent definitions with distinct names', () => {
    entered();
    const before = store.project;
    word('210', 'airspeed', { unit: 'm/s', max: '260' });
    fireEvent.click(button('Compare with [Airspeed]'));
    expect(comparison()!.textContent).toContain('differs in unit and range. That is a reason against reusing it.');
    fireEvent.click(button('Create independent definition'));
    // The form proposes no name: what was typed stays, and it is refused until the engineer gives another.
    expect(box('Name of the new signal').value).toBe('airspeed');
    expect(document.activeElement).toBe(box('Name of the new signal'));
    expect(form().textContent).toContain('needs a name of its own');
    save();
    expect(alerts()).toContain('already exists as');
    expect(store.project).toBe(before);
    for (const name of ['[AIRSPEED]', 'Airspeed ', ' [ airspeed ]']) { set('Name of the new signal', name); save(); expect(store.project, name).toBe(before); }
    set('Name of the new signal', 'Airspeed supplier B');
    save();
    expect(names()).toEqual(['[Airspeed]', '[Airspeed supplier B]']);
    expect(words()).toHaveLength(2);
  });

  it('one quantity encoded differently: one signal reused, two packings', () => {
    entered();
    word('310', 'Airspeed', { scale: '0.0625', message: 'Supplier_B', rate: '40' });
    fireEvent.click(button('Compare with [Airspeed]'));
    const wire = within(comparison()!).getByRole('table', { name: /^Encoding on the wire/ });
    expect(wire.textContent).toContain('Typed here: word, label 310');
    expect(wire.textContent).toContain('0.0625');
    expect(wire.textContent).toContain('word 0206 of Supplier_A 1.0, ARINC 429');
    expect(wire.textContent).toContain('0.125');
    expect(comparison()!.textContent).toContain('A difference here is no reason against reuse');
    expect(comparison()!.textContent).toContain('Nothing that can be compared differs in meaning.');
    fireEvent.click(button('Reuse existing definition [Airspeed]'));
    expect(comparison()).toBeNull();
    expect(box('Choose one, or make a new one').value).toBe(store.project.signals[0].id);
    expect(document.activeElement).toBe(box('Choose one, or make a new one'));
    save();
    expect(screen.queryByRole('form', { name: /^Add a word/ })).toBeNull();
    expect(names()).toEqual(['[Airspeed]']);
    expect(words().map((f) => [frameAddress(asBus('ARINC 429'), f), f.signalIds])).toEqual([['0206', [store.project.signals[0].id]], ['0310', [store.project.signals[0].id]]]);
    const scales = words().map((f) => f.layout!.fields.flatMap((x) => (Array.isArray(x.code) ? x.code : x.code ? [x.code] : [])).find((c) => c.scale)!.scale);
    expect(scales).toEqual([0.125, 0.0625]);
  });

  it('leaves the draft and the port as they are through a comparison, Escape and reuse', () => {
    entered();
    const before = store.project;
    word('310', 'Airspeed', { message: 'Supplier_B' });
    set('SSM, bits 30–31', '11 = normal');
    const opener = button('Compare with [Airspeed]');
    opener.focus();
    fireEvent.click(opener);
    expect(document.activeElement!.textContent).toBe('Compare with [Airspeed]');
    // Escape closes the comparison only.
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(comparison()).toBeNull();
    expect(document.activeElement).toBe(opener);
    fireEvent.click(opener);
    fireEvent.click(button('Close the comparison'));
    expect(document.activeElement).toBe(opener);
    fireEvent.click(button('Reuse existing definition [Airspeed]'));
    fireEvent.click(button('Define a new signal instead'));
    expect([box('Label, octal').value, box('SSM, bits 30–31').value, box('Name of the new signal').value, box('Unit, if it has one').value, box('Maximum').value, box('Name of the new message').value])
      .toEqual(['310', '11 = normal', 'Airspeed', 'kt', '512', 'Supplier_B']);
    expect(within(form()).getByRole('heading', { level: 2 }).textContent).toBe('Add a word on A429-TX3');
    expect(store.project).toBe(before);
  });

  it('in a frame keeps the other signals, and two new ones of one name are refused', () => {
    begin('CAN', 'CAN1', 'Bidirectional');
    press('Add frame on CAN1');
    set('Frame ID', '0x18F');
    set('Rate (Hz)', '50');
    const fill = (i: number, name: string, start: string) => {
      set('Name of the new signal', name, i);
      set('Minimum', '0', i); set('Maximum', '100', i); set('Start bit, from 0', start, i); set('Length in bits', '16', i); set('Scale, per count', '1', i);
    };
    fill(0, 'Air speed', '0');
    fireEvent.click(button('Add another signal to this frame'));
    fill(1, 'Air_Speed', '16');
    set('Message it belongs to', '');
    set('Name of the new message', 'Status');
    set('Name of the new subsystem', 'Air data');
    save();
    expect(alerts()).toContain('is in this frame already');
    expect(names()).toEqual([]);
    fill(1, 'Pitch', '16');
    save();
    press('Add frame on CAN1');
    set('Frame ID', '0x190');
    set('Rate (Hz)', '50');
    set('Name of the new signal', 'Pitch');
    set('Start bit, from 0', '0');
    fireEvent.click(button('Add another signal to this frame'));
    fill(0, 'Pitch', '0');
    fill(1, 'Roll', '16');
    fireEvent.click(button('Compare with [Pitch]'));
    expect(comparison()!.textContent).toContain('frame 0x18F of Status 1.0, CAN');
    fireEvent.click(button('Reuse existing definition [Pitch]'));
    expect([box('Frame ID').value, box('Name of the new signal').value, box('Start bit, from 0', 1).value]).toEqual(['0x190', 'Roll', '16']);
    set('Message it belongs to', '');
    set('Name of the new message', 'Status2');
    if (within(form()).queryByLabelText('Name of the new subsystem')) set('Name of the new subsystem', 'Air data 2');
    save();
    expect(screen.queryByRole('form', { name: /^Add a frame/ })).toBeNull();
    expect(names()).toEqual(['[Air speed]', '[Pitch]', '[Roll]']);
  });

  it('that is retired is not offered, and says that its name is taken', () => {
    const p = described();
    const [first, ...rest] = p.signals;
    show({ ...p, signals: [{ ...first, retiredBy: rest[0].id }, ...rest] }, 'descriptions', undefined, { type: ADAHRS, tab: 'sends' });
    press('Add word on A429-TX1');
    set('Name of the new signal', first.name);
    expect(form().textContent).toContain('it is not offered. Its name is still taken.');
    expect(within(form()).queryByRole('button', { name: `Reuse existing definition ${first.name}` })).toBeNull();
    expect([...box('Choose one, or make a new one').querySelectorAll('option')].map((o) => o.getAttribute('value'))).not.toContain(first.id);
  });

  it('where LRUs are installed, a preview is taken back when the signals change under it', () => {
    show(installed(), 'descriptions', undefined, { type: ADAHRS, tab: 'sends' });
    press('Add word on A429-TX1');
    word('310', 'Sideslip', { message: 'Extra' });
    set('Subsystem', design().subsystems[0].id);
    save();
    expect(screen.queryByRole('region', { name: 'Preview of the change' })).not.toBeNull();
    act(() => store.update((p) => ({ ...p, signals: [...p.signals, { id: 'ICD-SIG-0900', name: '[Sideslip]', type: 'float' }] })));
    expect(screen.queryByRole('region', { name: 'Preview of the change' })).toBeNull();
    save();
    expect(alerts()).toContain('already exists as ICD-SIG-0900');
  });
});

describe('what is listed', () => {
  const signal = (name: string, more: Partial<Signal> = {}): Signal => ({ id: name, name: `[${name}]`, type: 'float', ...more });
  const p = { ...emptyProject(), signals: [signal('AP'), signal('Indicated airspeed'), signal('Old', { retiredBy: 'AP' }), signal('Old airspeed', { retiredBy: 'AP' })] };

  it('includes a short name that is taken, and no retired signal that only resembles', () => {
    expect(resembling(p, 'ap').map((x) => x.signal.id)).toEqual(['AP']);
    expect(resembling(p, 'a')).toEqual([]);
    expect(resembling(p, 'airspeed').map((x) => x.signal.id)).toEqual(['Indicated airspeed']);
    expect(resembling(p, 'computed indicated airspeed')[0].why).toBe('The name you typed contains its name.');
    expect(resembling(p, 'airspeed indicated')[0].why).toBe('Its name shares the words airspeed and indicated with yours.');
  });

  it('judges a step and a rate by whether what is typed serves what the signal asks', () => {
    const s = signal('X', { unit: 'kt', resolution: '0.5', rateHz: 20, min: 0, max: 10 });
    const of = (rate: string, step: string) => meaningRows(s, { ...emptyForm(), unit: 'kt', min: '0', max: '10' }, '', rate, step).filter((x) => x.label === 'Step sent' || x.label === 'Rate sent').map((x) => [x.verdict, x.said]);
    expect(of('40', '0.25')).toEqual([['same', 'Fine enough'], ['same', 'Fast enough']]);
    expect(of('10', '1')).toEqual([['differs', 'Differs: the step typed is coarser'], ['differs', 'Differs: too slow']]);
    expect(of('', '')).toEqual([['none', 'Not compared'], ['none', 'Not compared']]);
  });

  it('names the installed LRUs that send and read a signal, as well as the description', () => {
    const d = design(installed());
    const all = usesOf(d, 'ICD-SIG-0001');
    expect(all.filter((x) => x.installed && x.does === 'sends').map((x) => x.who).sort()).toEqual(['ADAHRS-C', 'ADAHRS-L', 'ADAHRS-R']);
    expect(all.filter((x) => x.installed && x.does === 'reads').length).toBeGreaterThan(0);
    expect(all.some((x) => !x.installed && x.does === 'sends')).toBe(true);
  });
});
