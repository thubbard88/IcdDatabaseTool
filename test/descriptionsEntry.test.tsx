import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { named } from '../src/storage/names';
import { designOfStored, kept } from '../src/storage/records';
import { Shell } from '../src/webview/App';
import { asBus, definitionState } from '../src/webview/lib/eligibility';
import { releaseTogether } from '../src/webview/lib/instances/interfaceEdit';
import { editRecords } from '../src/webview/lib/editRecords';
import { frameAddress } from '../src/webview/lib/frames';
import { navigate } from '../src/webview/lib/router';
import { emptyProject } from '../src/webview/model/empty';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { ADAHRS, described, installed } from './lruFirstFixture';
import { fromFiles, toFiles } from './present';

/* A supplier ICD entered word by word, or frame by frame, on a port of a description, with no bus (#317). */

let store: ReturnType<typeof useProject>;
function Spy() { store = useProject(); return null; }
const saved = (p: Project) => named(fromFiles(toFiles(p)));
const design = (p = store.project) => designOfStored(kept(p));
const show = (p: Project, ...to: Parameters<typeof navigate>) => { act(() => navigate(...to)); return render(<ProjectProvider initial={p}><Spy /><Shell /></ProjectProvider>); };
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const form = () => screen.getByRole('form', { name: /^Add a (word|frame) on/ });
const set = (label: string | RegExp, value: string) => fireEvent.change(within(form()).getByLabelText(label), { target: { value } });
const preview = () => [...within(form()).getByRole('region', { name: 'What will be created' }).querySelectorAll('li')].map((x) => x.textContent!);
const save = () => fireEvent.click(within(form()).getByRole('button', { name: /^Save (word|frame)$/ }));
const alerts = () => within(form()).queryAllByRole('alert').map((x) => x.textContent);

beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); window.location.hash = ''; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

interface Word { label: string; rate?: string; first: string; last?: string; scale?: string; name?: string; type?: string; unit?: string; min?: string; max?: string; values?: string; message?: string }
function fill(w: Word) {
  set('Label, octal', w.label);
  if (w.rate !== undefined) set('Rate (Hz)', w.rate);
  if (w.name !== undefined) set('Name of the new signal', w.name);
  if (w.type) set('Type', w.type);
  if (w.unit) set('Unit, if it has one', w.unit);
  if (w.min !== undefined) set('Minimum', w.min);
  if (w.max !== undefined) set('Maximum', w.max);
  if (w.values) set('Values', w.values);
  set('First data bit', w.first);
  if (w.last) set('Last data bit', w.last);
  if (w.scale) set('Scale, per count', w.scale);
  if (w.message) {
    set('Message it belongs to', '');
    set('Name of the new message', w.message);
    if (within(form()).queryByLabelText('Name of the new subsystem')) set('Name of the new subsystem', 'Air data');
  }
}

const num = (label: string, name: string, extra: Partial<Word> = {}): Word => ({ label, name, rate: '20', first: '11', scale: '0.125', unit: 'kt', min: '0', max: '512', ...extra });
const flag = (label: string, name: string, first: string, extra: Partial<Word> = {}): Word => ({ label, name, type: 'bool', rate: '10', first, ...extra });
const TEN: Word[] = [
  num('203', 'Baro Altitude', { min: '-2000', max: '60000', scale: '1', message: 'AirData_Status' }),
  num('205', 'Mach', { unit: '', max: '1', scale: '0.001' }),
  num('206', 'Calibrated Airspeed', { scale: '0.0625' }),
  num('213', 'Static Air Temp', { min: '-100', max: '60', scale: '0.25' }),
  num('210', 'True Airspeed'),
  num('212', 'Altitude Rate', { min: '-30000', max: '30000', scale: '1' }),
  flag('270', 'Air Data Valid', '11'),
  { label: '270', name: 'Source Select', type: 'enum', values: 'ADC1, ADC2, STBY', first: '12', last: '13' },
  flag('270', 'Heater On', '14', { rate: '' }),
  flag('271', 'Test Mode', '11', { message: 'AirData_Test' }),
];

/** A part with one ARINC 429 transmit port, made as a person makes it. */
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

/** Everything is defined, and nothing of an aircraft was made to make it so. */
function whole(p: Project) {
  expect([p.buses, p.devices, p.realizations]).toEqual([[], [], []]);
  const d = design(p);
  expect([d.buses, d.devices, d.realizations, d.messages, d.subscriptions]).toEqual([[], [], [], [], []]);
  for (const def of d.definitions) {
    const r = def.revisions.at(-1)!;
    for (const e of r.encodings) expect(definitionState(p, r, { definition: r.id, encoding: e.id }).missing).toEqual([]);
  }
}

describe('words of a specification', () => {
  it('are entered from an empty project, saved, reopened and complete, with no bus, LRU or transmission', () => {
    begin();
    press('Add word on A429-TX3');
    TEN.forEach((w, i) => {
      fill(w);
      // What the list says is what is then there.
      const said = preview();
      expect(said.length, w.name).toBeGreaterThan(0);
      expect(alerts()).toEqual([]);
      const before = design();
      if (i === TEN.length - 1) save(); else press('Save and add another');
      const after = design();
      expect(after.signals.length, w.name).toBe(before.signals.length + 1);
      for (const s of after.signals.slice(before.signals.length)) expect(said).toContain(`the signal ${s.name}`);
      for (const x of after.definitions.slice(before.definitions.length)) expect(said).toContain(`the message ${x.revisions[0].name}`);
      if (i < TEN.length - 1) {
        expect(document.activeElement).toBe(within(form()).getByLabelText('Label, octal'));
        expect(within(form()).getByRole('heading', { level: 2 }).textContent).toBe('Add a word on A429-TX3');
      }
    });
    expect(screen.queryByRole('form', { name: /^Add a word/ })).toBeNull();
    const reopened = saved(store.project);
    whole(reopened);
    const d = design(reopened);
    expect(d.signals).toHaveLength(10);
    const words = d.definitions.flatMap((x) => x.revisions.at(-1)!.encodings.flatMap((e) => e.frames));
    expect(words.map((f) => frameAddress(asBus('ARINC 429'), f)).sort()).toEqual(['0203', '0205', '0206', '0210', '0212', '0213', '0270', '0271']);
    expect(words.find((f) => f.label === '270')!.signalIds).toHaveLength(3);
    expect(d.interfaces[0].revisions[0].outputs.map((o) => o.ports)).toEqual([['A429-TX3'], ['A429-TX3']]);
    cleanup();
    show(reopened, 'descriptions', undefined, { type: d.deviceTypes![0].id, tab: 'sends' });
    expect(document.querySelector('.desc-tiles')!.textContent).toContain('2 of 2');
  }, 60_000);

  it('are taken back one by one, each with all that it made', () => {
    begin();
    press('Add word on A429-TX3');
    const empty = store.project;
    fill(TEN[0]);
    press('Save and add another');
    const one = design();
    expect([one.signals.length, one.definitions.length, one.interfaces.length, one.subsystems.length]).toEqual([1, 1, 1, 1]);
    fill(TEN[1]);
    save();
    act(() => store.undo());
    expect(design()).toEqual(one);
    act(() => store.undo());
    expect(design()).toEqual(design(empty));
  });

  it('are refused by the rules of a word, and nothing is changed', () => {
    begin();
    press('Add word on A429-TX3');
    fill({ ...TEN[2], message: 'AirData_Status' });
    press('Save and add another');
    const before = store.project;
    const refused = (w: Word, text: RegExp) => { fill(w); save(); expect(alerts().join(' ')).toMatch(text); expect(preview()).toEqual([]); expect(store.project).toBe(before); };
    refused(num('206', 'Second number'), /A number needs an ARINC 429 word of its own/);
    refused(num('207', 'Calibrated Airspeed'), /already exists as/);
    refused(num('999', 'Other'), /is not a label/);
    refused(num('207', 'Wide', { max: '100000', scale: '0.001' }), /does not work|do not fit|width/);
    refused(num('207', 'Late', { first: '40' }), /data bit|width|sign/);
    set('Type', 'bool');
    refused(flag('206', 'A flag', '11'), /carries a number/);
    refused(flag('207', 'A flag', '9'), /bits 11 to 29/);
  });

  it('keep flags of one word apart', () => {
    begin();
    press('Add word on A429-TX3');
    fill({ ...TEN[6], message: 'AirData_Status' });
    press('Save and add another');
    fill(flag('270', 'Heater On', '11'));
    save();
    expect(alerts().join(' ')).toMatch(/overlaps/);
    expect(design().signals).toHaveLength(1);
  });

  it('record what the SDI and SSM mean', () => {
    begin();
    press('Add word on A429-TX3');
    fill({ ...TEN[2], message: 'AirData_Status' });
    set('SDI, bits 9–10', '01 = this unit');
    set('SSM, bits 30–31', '11 = normal');
    save();
    const fields = design().definitions[0].revisions[0].encodings[0].frames[0].layout!.fields;
    expect(fields.find((f) => f.tag === 'SDI')!.detail).toBe('bits 9–10 · 01 = this unit');
    expect(fields.find((f) => f.tag === 'SSM')!.detail).toBe('bits 30–31 · 11 = normal');
  });

  it('can carry a signal that exists, and list exactly what that adds', () => {
    show(described(), 'descriptions', undefined, { type: ADAHRS, tab: 'sends' });
    press('Add word on A429-TX1');
    const before = design();
    const mine = before.definitions.find((x) => x.revisions[0].name === 'AirData')!.revisions[0];
    set('Choose one, or make a new one', mine.signalIds[0]);
    set('Label, octal', '310');
    set('Rate (Hz)', '40');
    set('First data bit', '11');
    set('Message it belongs to', '');
    set('Name of the new message', 'Again');
    set('Subsystem', before.subsystems[0].id);
    expect(preview()).not.toContain(expect.stringContaining('the signal'));
    save();
    expect(design().signals).toEqual(before.signals);
    expect(design().definitions).toHaveLength(before.definitions.length + 1);
  });
});

describe('a specification that is in use', () => {
  it('says that a released revision cannot be changed, with the way to Revisions', () => {
    const p = described();
    const owner = design(p).interfaces.find((x) => x.revisions[0].typeIds.includes(ADAHRS))!;
    const released = editRecords(p, (d) => releaseTogether(d, owner.revisions[0].id, 'A', '2026-01-01'));
    expect(released.result.problems).toEqual([]);
    show(released.project, 'descriptions', undefined, { type: ADAHRS, tab: 'sends' });
    expect((screen.getByRole('button', { name: 'Add word on A429-TX1' }) as HTMLButtonElement).disabled).toBe(true);
    expect(document.body.textContent).toContain('is released and cannot be changed');
    press('Open Revisions');
    expect(screen.getByRole('button', { name: /^Revisions ·/ }).getAttribute('aria-pressed')).toBe('true');
  });

  it('shows what a new word reaches before it is applied, where LRUs are installed', () => {
    const p = installed();
    show(p, 'descriptions', undefined, { type: ADAHRS, tab: 'sends' });
    press('Add word on A429-TX1');
    const before = store.project;
    fill(num('310', 'Another', { message: 'Extra' }));
    set('Subsystem', design().subsystems[0].id);
    const said = preview();
    save();
    expect(store.project).toBe(before);
    const reach = screen.getByRole('region', { name: 'Preview of the change' });
    fireEvent.click(within(reach).getByRole('button', { name: /^Change/ }));
    expect(design().signals.at(-1)!.name).toBe('[Another]');
    expect(design().buses).toEqual(design(before).buses);
    expect(design().realizations).toEqual(design(before).realizations);
    expect(design().messages.length - design(before).messages.length).toBe(said.filter((x) => x.includes('on no bus')).length);
  });
});

interface Signal { name: string; type?: string; start: string; width?: string; scale?: string; min?: string; max?: string; unit?: string; values?: string }
const row = (i: number) => within(within(form()).getByRole('group', { name: `Signal ${i + 1}` }).parentElement!);
function signals(all: Signal[]) {
  all.forEach((s, i) => {
    if (i) fireEvent.click(within(form()).getByRole('button', { name: 'Add another signal to this frame' }));
    const at = (label: string, value?: string) => { if (value !== undefined) fireEvent.change(row(i).getByLabelText(label), { target: { value } }); };
    at('Name of the new signal', s.name);
    at('Type', s.type);
    at('Unit, if it has one', s.unit);
    at('Minimum', s.min);
    at('Maximum', s.max);
    at('Values', s.values);
    at('Start bit, from 0', s.start);
    at('Length in bits', s.width);
    at('Scale, per count', s.scale);
  });
}
function frameOf(address: string, message: string | undefined, all: Signal[]) {
  set('Frame ID', address);
  set('Rate (Hz)', '50');
  signals(all);
  if (message) {
    set('Message it belongs to', '');
    set('Name of the new message', message);
    if (within(form()).queryByLabelText('Name of the new subsystem')) set('Name of the new subsystem', 'Air data');
  }
}
const speed: Signal = { name: 'Airspeed', start: '0', width: '16', scale: '0.0625', min: '0', max: '512', unit: 'kt' };
const temperature: Signal = { name: 'Static Air Temp', start: '16', width: '10', scale: '0.25', min: '-100', max: '60', unit: 'degC' };
const valid: Signal = { name: 'Air Data Valid', type: 'bool', start: '26' };
const source: Signal = { name: 'Source Select', type: 'enum', values: 'ADC1, ADC2, STBY', start: '27', width: '2' };
const rates: Signal = { name: 'Pitch Rate', start: '0', width: '16', scale: '0.01', min: '-100', max: '100' };

describe('frames of a specification', () => {
  it.each(['CAN', 'CAN FD'])('two %s frames are entered from an empty project, saved, reopened and complete', (protocol) => {
    begin(protocol, 'CAN1', 'Bidirectional');
    press('Add frame on CAN1');
    frameOf('0x18F', 'AirData_Status', [speed, temperature, valid, source]);
    expect(alerts()).toEqual([]);
    const said = preview();
    expect(within(form()).getByRole('img', { name: /^Payload of the frame: / })).toBeTruthy();
    press('Save and add another');
    for (const s of design().signals) expect(said).toContain(`the signal ${s.name}`);
    expect(said).toContain('the frame 0x18F of AirData_Status, at 50 Hz');
    expect(document.activeElement).toBe(within(form()).getByLabelText('Frame ID'));
    frameOf('0x18DAF110', undefined, [rates]);
    save();
    const reopened = saved(store.project);
    whole(reopened);
    const d = design(reopened);
    expect(d.definitions).toHaveLength(1);
    const [e] = d.definitions[0].revisions[0].encodings;
    expect([e.name, e.frames.map((f) => f.address)]).toEqual([protocol, ['0x18F', '0x18DAF110']]);
    expect(e.frames[0].signalIds).toHaveLength(4);
    // Below zero and no offset: the raw value is signed.
    expect(e.frames[0].layout!.fields.map((f) => (Array.isArray(f.code) ? undefined : f.code?.raw))).toEqual(['u16', 'i16', 'u8', 'u8']);
    cleanup();
    show(reopened, 'descriptions', undefined, { type: d.deviceTypes![0].id, tab: 'sends' });
    expect(document.querySelector('.desc-tiles')!.textContent).toContain('1 of 1');
  }, 60_000);

  it('are taken back with all they made, and refused by the rules of a frame', () => {
    begin('CAN', 'CAN1', 'Bidirectional');
    press('Add frame on CAN1');
    const empty = design();
    frameOf('0x18F', 'AirData_Status', [speed]);
    press('Save and add another');
    const one = store.project;
    const cancel = () => fireEvent.click(within(form()).getByRole('button', { name: 'Cancel' }));
    cancel();
    const refused = (address: string, all: Signal[], text: RegExp) => {
      press('Add frame on CAN1');
      frameOf(address, undefined, all);
      save();
      expect(alerts().join(' ')).toMatch(text);
      expect(preview()).toEqual([]);
      expect(store.project).toBe(one);
      cancel();
    };
    refused('0x18F', [temperature], /already used by AirData_Status on CAN1/);
    refused('0x190', [{ ...temperature, start: '0' }, { ...valid, start: '4' }], /overlaps/);
    refused('0x191', [{ ...temperature, start: '60' }], /past the last one/);
    refused('', [temperature], /ID/);
    act(() => store.undo());
    expect(design()).toEqual(empty);
  });
});
