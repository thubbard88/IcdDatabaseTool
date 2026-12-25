import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { designOfStored, kept } from '../src/storage/records';
import { Shell } from '../src/webview/App';
import { runChecks } from '../src/webview/lib/checks';
import { DEFAULT_CODEC } from '../src/webview/lib/codec/cCodec';
import { encodeModel } from '../src/webview/lib/codec/vectors';
import { wireFrames } from '../src/webview/lib/codec/wireFrames';
import { exportDbc } from '../src/webview/lib/dbc/export';
import { parseDbc } from '../src/webview/lib/dbc/parse';
import { benchBus } from '../src/webview/lib/descriptions/entry';
import { waitWarning } from '../src/webview/lib/endToEndDelay';
import { navigate } from '../src/webview/lib/router';
import { emptyProject } from '../src/webview/model/empty';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { entered } from './enteredFixture';

/* The forms of a word and of a frame: what a supplier sends is saved as it is, and little is typed twice (#370). */

let store: ReturnType<typeof useProject>;
function Spy() { store = useProject(); return null; }
const show = (p: Project) => { act(() => navigate('descriptions')); return render(<ProjectProvider initial={p}><Spy /><Shell /></ProjectProvider>); };
const design = () => designOfStored(kept(store.project));
/** Clicks and choices. What is typed is a figure that only the person knows, and is not counted. */
let clicks = 0;
const press = (name: string | RegExp) => { clicks += 1; fireEvent.click(screen.getByRole('button', { name })); };
const form = () => screen.getByRole('form', { name: /^Add a (word|frame) on/ });
const box = (label: string | RegExp) => within(form()).getByLabelText(label) as HTMLInputElement;
const type = (label: string | RegExp, value: string) => fireEvent.change(box(label), { target: { value } });
const choose = (label: string | RegExp, value: string) => { clicks += 1; type(label, value); };
const save = () => press(/^Save (word|frame)$/);

beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); window.location.hash = ''; clicks = 0; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function begin(protocol: string, port: string) {
  show(emptyProject());
  press('Add a description');
  press('Start with the part and its ports');
  const t = screen.getByRole('form', { name: 'New LRU type' });
  fireEvent.change(within(t).getByLabelText('Name'), { target: { value: 'Air data computer' } });
  fireEvent.click(within(t).getByRole('button', { name: 'Add port' }));
  fireEvent.change(within(t).getByLabelText(/^ID of port 1/), { target: { value: port } });
  fireEvent.change(within(t).getByLabelText(/^Protocol of/), { target: { value: protocol } });
  fireEvent.change(within(t).getByLabelText(/^Direction of/), { target: { value: 'Transmit' } });
  fireEvent.click(within(t).getByRole('button', { name: 'Preview changes' }));
  fireEvent.click(within(t).getByRole('button', { name: 'Apply' }));
  press(/^Sends/);
  press(protocol === 'CAN' ? `Add frame on ${port}` : `Add word on ${port}`);
  clicks = 0;
}
function newMessage() {
  type('Name of the new message', 'AirData');
  if (within(form()).queryByLabelText('Name of the new subsystem')) type('Name of the new subsystem', 'Air data');
}
function number(name: string, extra: { unit?: string; max?: string } = {}) {
  type('Name of the new signal', name);
  type('Unit, if it has one', extra.unit ?? 'kt');
  type('Minimum', '0');
  type('Maximum', extra.max ?? '512');
}

describe('save and add another', () => {
  it('keeps the message, rate, SDI and SSM, with the cursor in Label', () => {
    begin('ARINC 429', 'A429-TX1');
    newMessage();
    type('Label, octal', '203');
    type('Rate (Hz)', '20');
    type(/^SDI/, '00');
    fireEvent.blur(box(/^SDI/));
    expect(box(/^SDI/).value).toBe('00 = all receivers');
    type(/^SSM/, '11');
    number('Airspeed');
    type('First data bit', '11');
    type('Scale, per count', '0.125');
    press('Save and add another');
    expect(box('Rate (Hz)').value).toBe('20');
    expect(box(/^SDI/).value).toBe('00 = all receivers');
    // A bare code is taken with its usual meaning.
    expect(box(/^SSM/).value).toBe('11');
    expect(box('Label, octal').value).toBe('');
    expect(document.activeElement).toBe(box('Label, octal'));
    // The second word: its own figures, and Save. No choice is asked for again.
    clicks = 0;
    type('Label, octal', '206');
    number('Mach', { unit: '', max: '1' });
    type('First data bit', '11');
    type('Scale, per count', '0.001');
    save();
    expect(clicks).toBe(1);
    const frames = design().definitions[0].revisions[0].encodings[0].frames;
    expect(frames).toHaveLength(2);
    for (const f of frames) expect(f.layout!.fields.find((x) => x.tag === 'SSM')!.detail).toBe('bits 30–31 · 11 = normal operation');
  });

  it('does not put a kept SDI on a word that is joined, which has its own', () => {
    begin('ARINC 429', 'A429-TX1');
    newMessage();
    type('Label, octal', '270');
    type('Rate (Hz)', '10');
    type(/^SDI/, '00');
    type('Name of the new signal', 'Valid');
    type('Type', 'bool');
    type('First data bit', '11');
    press('Save and add another');
    type('Label, octal', '270');
    expect(box(/^SDI/).value).toBe('');
    type('Name of the new signal', 'Heater On');
    type('Type', 'bool');
    type('First data bit', '12');
    save();
    expect(design().definitions[0].revisions[0].encodings[0].frames[0].signalIds).toHaveLength(2);
  });
});

describe('a figure coarser than the requirement', () => {
  it('is saved, said in the form, and found in Checks with both figures and who receives it', () => {
    show(entered({ resolution: '0.01', rateHz: '100' }));
    const p = store.project;
    const found = runChecks(p).findings.filter((f) => f.rule === 'encoding' || f.rule === 'rate');
    expect(found.map((f) => f.text).join(' ')).toMatch(/carries \[.+\] in steps of 0\.0625 kt; required is 0\.01 kt\./);
    expect(found.map((f) => f.text).join(' ')).toMatch(/Sent at 50 Hz in .+, slower than the 100 Hz it needs\./);
    // Once for each frame that is sent, never twice. A step that is too coarse names who receives it.
    expect(new Set(found.map((f) => f.id)).size).toBe(found.length);
    for (const f of found.filter((x) => x.rule === 'encoding')) expect(f.devices).toHaveLength(1);
  });

  it('with a signal that exists: choose it and save', () => {
    begin('CAN', 'CAN1');
    newMessage();
    type('Frame ID', '0x100');
    type('Rate (Hz)', '50');
    number('Baro Altitude', { unit: 'ft' });
    type('Required resolution', '1');
    type('Start bit, from 0', '0');
    type('Length in bits', '16');
    type('Scale, per count', '1');
    press('Save and add another');
    const signal = design().signals[0];
    clicks = 0;
    type('Frame ID', '0x101');
    choose('Message it belongs to', '');
    type('Name of the new message', 'Coarse');
    choose('Choose one, or make a new one', signal.id);
    type('Start bit, from 0', '0');
    type('Length in bits', '8');
    type('Scale, per count', '4');
    expect(form().textContent).toContain('steps of 4 ft are coarser than the 1 ft required. It can be saved');
    save();
    expect(clicks).toBe(3);
    expect(design().signals).toHaveLength(1);
    expect(design().definitions).toHaveLength(2);
  });
});

it('lists the signals of this description first, and keeps the headings', () => {
  show(entered({}, 'description'));
  const p = store.project;
  const d = design();
  act(() => navigate('descriptions', undefined, { type: d.deviceTypes![0].id, tab: 'sends' }));
  press(/^Add (word|frame) on/);
  const chooser = box('Choose one, or make a new one') as unknown as HTMLSelectElement;
  const groups = [...chooser.querySelectorAll('optgroup')].map((g) => g.label);
  const mine = new Set(d.interfaces[0].revisions[0].outputs.flatMap((o) => d.definitions.flatMap((x) => x.revisions).find((r) => r.id === o.definition)!.signalIds));
  if (mine.size < p.signals.length) expect(groups[0]).toBe('Of this description');
  else expect(groups).toEqual([]);
});

describe('a Motorola frame', () => {
  /*
   * By hand. Bit 7 of byte n is DBC start bit 8n+7. A 16-bit value whose highest bit is DBC bit 15 fills bytes 1 and 2,
   * the high byte first: 0x1234 is 12 34. A 12-bit value from DBC bit 35 (bit 3 of byte 4) fills the low half of byte 4
   * and byte 5: 0xABC is 0A BC.
   */
  it('entered as in a DBC file, gives those bytes on the wire and the same start bits back', () => {
    begin('CAN', 'CAN1');
    newMessage();
    type('Frame ID', '0x100');
    type('Rate (Hz)', '50');
    choose('Byte order', 'big');
    const signal = (i: number, name: string, start: string, width: string, max: string) => {
      const row = () => within(form().querySelectorAll<HTMLElement>('.entry-row')[i]);
      const set = (label: string | RegExp, value: string) => fireEvent.change(row().getByLabelText(label), { target: { value } });
      set('Name of the new signal', name);
      set('Type', 'uint');
      set('Minimum', '0');
      set('Maximum', max);
      set(/^Start bit \(/, start);
      set('Length in bits', width);
      set('Scale, per count', '1');
    };
    signal(0, 'Word', '15', '16', '65535');
    press('Add another signal to this frame');
    signal(1, 'Part', '35', '12', '4095');
    expect(form().textContent).toContain('Bit 36 in the picture');
    save();
    const d = design();
    const frame = d.definitions[0].revisions[0].encodings[0].frames[0];
    expect(frame.layout).toMatchObject({ byteOrder: 'big', bitNumbering: 'msb0', reversed: false });
    const bus = { ...benchBus({ id: 'CAN1', protocol: 'CAN', direction: 'Transmit' }), name: 'B' };
    const p: Project = {
      ...emptyProject(), signals: d.signals, buses: [bus],
      messages: [{ id: 'M', name: 'M', subsystemId: '', signalIds: d.signals.map((s) => s.id), requirements: [] }],
      realizations: [{ id: 'R', messageId: 'M', bus: 'B', title: '', frames: [frame] }],
    };
    const wire = wireFrames(p, 'B').frames[0];
    const [first, second] = wire.fields.map((f) => f.name);
    expect(encodeModel(wire, { [first]: 0x1234, [second]: 0xabc }, DEFAULT_CODEC)).toEqual({ status: 'OK', data: [0, 0x12, 0x34, 0, 0x0a, 0xbc, 0, 0] });
    const read = parseDbc(exportDbc(p, bus, 'test').text).messages[0].signals;
    expect(read.map((s) => [s.start, s.length, s.intel])).toEqual([[15, 16, false], [35, 12, false]]);
  });
});

it('says at once that a delay is shorter than a period', () => {
  expect(waitWarning('10', [{ rateHz: 100 }, { rateHz: 25, bus: 'CAN-B' }])).toBe('25 Hz on CAN-B means up to 40 ms. Enter 40 ms or more, or send faster.');
  expect(waitWarning('40', [{ rateHz: 25 }])).toBe('');
  expect(waitWarning('', [{ rateHz: 25 }])).toBe('');
  begin('CAN', 'CAN1');
  type('Rate (Hz)', '25');
  type(/^Specified delay/, '10');
  expect(form().textContent).toContain('25 Hz means up to 40 ms. Enter 40 ms or more, or send faster.');
});
