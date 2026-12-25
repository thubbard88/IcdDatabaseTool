import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { rmSync } from 'node:fs';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { designOfStored, kept } from '../src/storage/records';
import { Shell } from '../src/webview/App';
import { runChecks } from '../src/webview/lib/checks';
import { DEFAULT_CODEC } from '../src/webview/lib/codec/cCodec';
import { codecFor } from '../src/webview/lib/codec/codecFiles';
import { decodeModel, encodeModel } from '../src/webview/lib/codec/vectors';
import { wireFrames } from '../src/webview/lib/codec/wireFrames';
import { exportDbc } from '../src/webview/lib/dbc/export';
import { planImport } from '../src/webview/lib/dbc/import';
import { parseDbc } from '../src/webview/lib/dbc/parse';
import { benchBus } from '../src/webview/lib/descriptions/entry';
import { copyOfFrame } from '../src/webview/lib/descriptions/duplicate';
import { enterFrame, type FrameDraft, type FrameRow } from '../src/webview/lib/descriptions/frameEntry';
import { NEW_SUBSYSTEM } from '../src/webview/lib/editMessage';
import { assessFrame } from '../src/webview/lib/encoding';
import { waitWarning } from '../src/webview/lib/endToEndDelay';
import { emptyForm } from '../src/webview/lib/newSignal';
import { navigate } from '../src/webview/lib/router';
import { emptyProject } from '../src/webview/model/empty';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { DeviceType, Project } from '../src/webview/model/types';
import { build, cleanup as builds, compilers } from './codec/compile';
import { entered } from './enteredFixture';
import { giver } from './instances/fixtures';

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

afterAll(() => { const at = builds(); if (at) rmSync(at, { recursive: true, force: true }); });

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
    expect(form().textContent).toContain('00 = all receivers');
    type(/^SSM/, '11');
    number('Airspeed');
    type('First data bit', '11');
    type('Scale, per count', '0.125');
    press('Save and add another');
    expect(box('Rate (Hz)').value).toBe('20');
    expect(box(/^SDI/).value).toBe('00');
    // A bare code is taken with its usual meaning.
    expect(box(/^SSM/).value).toBe('11 = normal operation');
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
    type('Name of the new signal', 'Heater On');
    type('Type', 'bool');
    expect([box('Rate (Hz)').value, box(/^SDI/).value, box(/^SSM/).value]).toEqual(['', '', '']);
    type('First data bit', '12');
    save();
    expect(design().definitions[0].revisions[0].encodings[0].frames[0].signalIds).toHaveLength(2);
  });
});

describe('the SSM of a word', () => {
  const ssm = () => box(/^SSM/).value;
  function first(kind: 'float' | 'bool', code: string) {
    begin('ARINC 429', 'A429-TX1');
    newMessage();
    type('Label, octal', '203');
    type('Rate (Hz)', '20');
    type(/^SSM/, code);
    if (kind === 'float') { number('Airspeed'); type('Scale, per count', '0.125'); } else { type('Name of the new signal', 'Valid'); type('Type', 'bool'); }
    type('First data bit', '11');
    press('Save and add another');
  }
  it('keeps its meaning, not its bits, when the next word is of the other kind', () => {
    first('float', '11');
    expect(ssm()).toBe('11 = normal operation');
    type('Type', 'bool');
    expect(ssm()).toBe('00 = normal operation');
    type('Type', 'float');
    expect(ssm()).toBe('11 = normal operation');
    type('Type', 'bool');
    type('Label, octal', '270');
    type('Name of the new signal', 'Valid');
    type('First data bit', '11');
    // Kept once more, from a word that never had it typed.
    press('Save and add another');
    expect(ssm()).toBe('11 = normal operation');
    const details = design().definitions[0].revisions[0].encodings[0].frames.map((f) => f.layout!.fields.find((x) => x.tag === 'SSM')!.detail);
    expect(details).toEqual(['bits 30–31 · 11 = normal operation', 'bits 30–31 · 00 = normal operation']);
  });
  it('goes the other way too, and one with a meaning of its own is not carried to the other kind', () => {
    first('bool', '11');
    expect(ssm()).toBe('00 = failure warning');
    cleanup();
    first('float', '01 = degraded');
    expect(ssm()).toBe('01 = degraded');
    type('Type', 'bool');
    expect(ssm()).toBe('');
  });
  it('stays as typed for this word, and bits typed alone say what they mean for it', () => {
    first('float', '11');
    type(/^SSM/, '11');
    expect(form().textContent).toContain('11 = normal operation');
    type('Type', 'bool');
    expect(ssm()).toBe('11');
    expect(form().textContent).toContain('11 = failure warning');
  });
});

describe('Requirements', () => {
  const part = () => form().querySelector<HTMLDetailsElement>('details.entry-required')!;
  it('is closed at the start, says what is in it, and stays open while a box is put right', () => {
    begin('CAN', 'CAN1');
    expect(part().open).toBe(false);
    expect(part().querySelector('summary')!.textContent).toBe('Requirements (optional)');
    type('Unit, if it has one', 'kt');
    type('Required rate (Hz)', '20');
    type('Required resolution', '0.1');
    type('Specified delay (ms)', 'x');
    expect(part().querySelector('summary')!.textContent).toBe('Requirements (optional): 20 Hz, steps of 0.1 kt, delay x ms');
    type('Rate (Hz)', '10');
    // Seen also while it is closed.
    expect(part().open).toBe(false);
    expect(screen.getAllByRole('status').filter((x) => !part().contains(x)).map((x) => x.textContent).join(' ')).toContain('10 Hz is slower than the 20 Hz required');
    save();
    expect(part().open).toBe(true);
    type('Specified delay (ms)', '100');
    expect(box('Specified delay (ms)').getAttribute('aria-invalid')).toBe('false');
    expect(part().open).toBe(true);
  });
});

describe('a figure coarser than the requirement', () => {
  it('is saved, said in the form, and found in Checks with both figures and who receives it', () => {
    show(entered({ resolution: '0.01', rateHz: '100' }));
    const p = store.project;
    const found = runChecks(p).findings.filter((f) => f.rule === 'encoding' || f.rule === 'rate');
    expect(found.map((f) => f.text).join(' ')).toMatch(/carries \[.+\] in steps of 0\.0625 kt; required is 0\.01 kt\. FCC-A receives it\./);
    expect(found.map((f) => f.text).join(' ')).toMatch(/Sent at 50 Hz in .+, slower than the 100 Hz it needs\. FCC-A receives it\./);
    // What a decision to accept rests on is as it was before the wording changed.
    expect(found.find((f) => f.rule === 'encoding')!.evidence).toMatch(/^.*The field does not hold it: it needs steps of 0\.01 kt but each count is 0\.0625 kt\.$/);
    expect(found.find((f) => f.rule === 'rate')!.evidence).toMatch(/slower than the 100 Hz it needs\. \| 50 Hz \| 100 Hz or faster$/);
    // Once for each frame that is sent, never twice. 
    expect(new Set(found.map((f) => f.id)).size).toBe(found.length);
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
   * By hand, big-endian, every value over a byte edge. AA: 12 bits signed, 0.5 per count, low half of byte 0 and byte 1: -1 is
   * count -2, FFE. BB: 16 bits in bytes 2 and 3: 1234. CC: 12 bits signed, byte 4 and the high half of byte 5: -1365 is AAB.
   * DD: 10 bits signed, the two lowest bits of byte 5 and byte 6: -511 is 201, so 10 and 01.
   */
  const BYTES = [0x0f, 0xfe, 0x12, 0x34, 0xaa, 0xb2, 0x01, 0x00];
  const STARTS = { dbc: [3, 23, 39, 41], top: [4, 16, 32, 46] };
  const LENGTHS = [12, 16, 12, 10];
  const lru: DeviceType = { id: 'ICD-LRU-0001', name: 'X', partNumber: 'P', revision: 'A', ports: [{ id: 'CAN1', protocol: 'CAN', direction: 'Transmit' }] };
  function byHand(numbering: 'dbc' | 'top') {
    const row = (i: number, name: string, min: string, max: string, scale: string): FrameRow =>
      ({ signal: { id: '', form: { ...emptyForm(), name, min, max }, values: '' }, start: String(STARTS[numbering][i]), width: String(LENGTHS[i]), raw: '', scale, offset: '' });
    const x: FrameDraft = {
      address: '0x100', rate: '50', bytes: '8', byteOrder: 'big', numbering, message: { output: '', name: 'M', subsystem: 'air', newSubsystem: '' },
      rows: [row(0, 'AA', '-1024', '1023.5', '0.5'), row(1, 'BB', '0', '65535', '1'), row(2, 'CC', '-2048', '2047', '1'), row(3, 'DD', '-512', '511', '1')],
    };
    const p = { ...emptyProject(), subsystems: [{ id: 'air', name: 'Air' }], deviceTypes: [lru] } as Project;
    const [give, signals] = [giver(0), giver(9000)];
    const got = enterFrame(p, designOfStored(kept(p)), { type: lru, port: lru.ports[0] }, x, (kind, within) => (kind === 'signal' ? signals('message').replace('MSG', 'SIG') : give(kind, within)));
    expect([got.problems, got.result.problems]).toEqual([{}, []]);
    const d = got.result.design;
    const frame = d.definitions[0].revisions[0].encodings[0].frames[0];
    const bus = { ...benchBus(lru.ports[0]), name: 'B' };
    const made: Project = {
      ...emptyProject(), signals: d.signals, buses: [bus], messages: [{ id: 'M', name: 'M', subsystemId: '', signalIds: d.signals.map((s) => s.id), requirements: [] }],
      realizations: [{ id: 'R', messageId: 'M', bus: 'B', title: '', frames: [frame] }],
    };
    return { made, frame, bus };
  }
  it.each(['dbc', 'top'] as const)('is the same however the start bits are counted: %s', (numbering) => {
    const { made, frame, bus } = byHand(numbering);
    expect(frame.layout!.fields.map((f) => f.start)).toEqual(STARTS.top);
    expect(assessFrame(made, frame).filter((x) => x.got.status === 'fails')).toEqual([]);
    const read = parseDbc(exportDbc(made, bus, 'x').text);
    expect(read.messages[0].signals.map((s) => [s.start, s.length, s.intel])).toEqual(STARTS.dbc.map((s, i) => [s, LENGTHS[i], false]));
    const back = planImport({ ...emptyProject(), buses: [bus] }, 'B', read, { answers: {}, without: [], subsystem: NEW_SUBSYSTEM, newSubsystem: 'Air' }).project;
    expect(back.realizations[0].frames[0].layout!.fields.map((f) => [f.start, f.len])).toEqual(frame.layout!.fields.map((f) => [f.start, f.len]));
    // A duplicate begins with the same places, counted as in a DBC file.
    const copy = copyOfFrame(made, lru.ports[0], frame, made.signals.map((s) => s.id)) as { draft: Partial<FrameDraft> };
    expect([copy.draft.byteOrder, copy.draft.rows!.map((r) => [r.start, r.width])]).toEqual(['big', STARTS.dbc.map((s, i) => [String(s), String(LENGTHS[i])])]);
    const decoded = decodeModel(wireFrames(made, 'B').frames[0], BYTES, DEFAULT_CODEC);
    expect(Object.values(decoded.values!).map(Number)).toEqual([-1, 0x1234, -1365, -511]);
  });
  it('is refused where a value goes past its end, and says which bits it speaks of', () => {
    begin('CAN', 'CAN1');
    choose('Byte order', 'big');
    newMessage();
    type('Frame ID', '0x100');
    type('Rate (Hz)', '50');
    number('Airspeed');
    type(/^Start bit \(/, '57');
    type('Length in bits', '12');
    type('Scale, per count', '1');
    save();
    expect(form().textContent).toContain('The field ends at bit 73, past the last one, 63. Move it, narrow it, or make the payload longer. These are the bits of the picture.');
    expect(design().definitions).toHaveLength(0);
  });
  it.skipIf(!compilers.length)('is packed and unpacked by the generated C', () => {
    const { made } = byHand('dbc');
    const main = `#include <stdio.h>
int main(void) {
  icd_b_M_eng_t in, out; uint8_t d[8]; int i;
  in.aa = -1; in.bb = 4660; in.cc = -1365; in.dd = -511;
  if (icd_b_M_encode(&in, d, sizeof d, 0) != ICD_WIRE_OK || icd_b_M_decode(d, sizeof d, &out, 0) != ICD_WIRE_OK) return 1;
  for (i = 0; i < 8; i++) printf("%02x", d[i]);
  printf(" %g %g %g %g", (double)out.aa, (double)out.bb, (double)out.cc, (double)out.dd);
  return 0;
}
`;
    for (const out of build(codecFor(made, 'B', DEFAULT_CODEC, 'x'), main)) expect(out).toBe('0ffe1234aab20100 -1 4660 -1365 -511');
  }, 60_000);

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
