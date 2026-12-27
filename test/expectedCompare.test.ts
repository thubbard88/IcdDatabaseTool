import { describe, expect, it } from 'vitest';
import { compareOnWire, differsText } from '../src/webview/lib/expected/compare';
import { asBus } from '../src/webview/lib/eligibility';
import type { CodeField, Frame, Layout, Signal } from '../src/webview/model/types';

/* What a sender sends against what a receiver expects, field by field (issue #370). */

const alt: Signal = { id: 'S1', name: '[Baro Altitude]', type: 'float', unit: 'ft', min: -2000, max: 60000 };
const mode: Signal = { id: 'S2', name: '[Mode]', type: 'enum', enumValues: [{ value: 0, name: 'OFF', meaning: '' }, { value: 1, name: 'ON', meaning: '' }] };
const signals = [alt, mode];
interface Values { address?: string; bytes?: number; rate?: number; start?: number; len?: number; raw?: string; scale?: number; offset?: number; order?: 'little' | 'big'; mode?: number }
const layout = (v: Values): Layout => ({
  unit: 'bit', total: 64, perRow: 8, major: 8, reversed: true, origin: 0, byteOrder: v.order ?? 'little', bitNumbering: v.order === 'big' ? 'msb0' : 'lsb0', colLeft: '', colRight: '', tickNote: '',
  fields: [
    { tag: 'A', name: 'Altitude', start: v.start ?? 0, len: v.len ?? 16, color: '', detail: '', signalId: 'S1', code: { name: 'alt', value: 'float', raw: v.raw ?? 'u16', scale: v.scale ?? 4, offset: v.offset ?? -2000 } },
    { tag: 'M', name: 'Mode', start: v.mode ?? 32, len: 2, color: '', detail: '', signalId: 'S2', code: { name: 'mode', value: 'mode_t', raw: 'u8' } },
  ],
});
const frame = (v: Values = {}): Frame => ({ id: `F${v.address}`, address: v.address ?? '0x320', rateHz: v.rate ?? 20, payloadBytes: v.bytes ?? 8, layout: layout(v) });
const can = { bus: asBus('CAN'), signals };
const against = (v: Values) => compareOnWire([frame(v)], [frame()], can);

describe('two frames on CAN', () => {
  it('are equal whatever their records are called, and however the ID is written', () => {
    expect(against({}).equal).toBe(true);
    expect(against({ address: '0x0320' })).toMatchObject({ equal: true });
    expect(against({ rate: 50 }).equal).toBe(true);
  });
  it.each<[string, Values, string]>([
    ['ID', { address: '0x321' }, 'ID 0x321, expected 0x320.'],
    ['length', { bytes: 7 }, 'Length 7 bytes, expected 8 bytes.'],
    ['rate', { rate: 10 }, 'Rate 10 Hz, expected 20 Hz.'],
    ['first bit', { start: 1 }, '[Baro Altitude]: bits 1–16, expected bits 0–15.'],
    ['length in bits', { len: 15 }, '[Baro Altitude]: bits 0–14, expected bits 0–15.'],
    ['sign', { raw: 'i16' }, '[Baro Altitude]: Raw value signed, expected unsigned.'],
    ['scale', { scale: 2 }, '[Baro Altitude]: Scale 2 ft per count, expected 4 ft per count.'],
    ['offset', { offset: 0 }, '[Baro Altitude]: Offset 0 ft, expected −2000 ft.'],
    ['byte order', { order: 'big' }, '[Baro Altitude]: Byte order big-endian, expected little-endian. [Mode]: Bit 0 of a byte highest, expected lowest.'],
    ['bits of another signal', { mode: 40 }, '[Mode]: bits 40–41, expected bits 32–33.'],
  ])('differ in the %s, and in nothing else', (_what, v, text) => {
    const c = against(v);
    expect(c.equal).toBe(false);
    expect(differsText(c)).toBe(text);
  });
  it('take a signal and a frame that the receiver does not expect as no harm, and miss one that it does', () => {
    const only: Frame = { ...frame(), layout: { ...layout({}), fields: layout({}).fields.slice(0, 1) } };
    expect(compareOnWire([frame(), frame({ address: '0x500' })], [only], can).equal).toBe(true);
    expect(differsText(compareOnWire([only], [frame()], can))).toBe('[Mode] is expected and not sent.');
    expect(differsText(compareOnWire([], [frame()], can))).toBe('0x320 is expected and not sent.');
  });
  it('tell what raw counts say apart, where codes that are not valid differ', () => {
    const other = frame();
    other.layout!.fields[1] = { ...other.layout!.fields[1], code: { name: 'mode', value: 'mode_t', raw: 'u8', invalid: [3] } };
    expect(differsText(compareOnWire([other], [frame()], can))).toBe('[Mode]: Values 0 OFF, 1 ON, 3 not valid, expected 0 OFF, 1 ON.');
  });
  it('do not tell a byte order where a value is in one byte', () => {
    const small = (order: 'little' | 'big', start = 0, len = 8): Frame => { const l = layout({ order, start, len, raw: 'u8' }); return { ...frame(), layout: { ...l, fields: l.fields.slice(0, 1) } }; };
    expect(compareOnWire([small('big')], [small('little')], can).equal).toBe(true);
    // Half a byte is another half when bits are counted from the other end, and the same one under another number.
    expect(differsText(compareOnWire([small('big', 0, 4)], [small('little', 0, 4)], can))).toBe('[Baro Altitude]: Bit 0 of a byte highest, expected lowest.');
    expect(compareOnWire([small('big', 4, 4)], [small('little', 0, 4)], can).equal).toBe(true);
  });
  it('tell an ID of 29 bits, and take signals in another order as the same', () => {
    const long = { bus: { ...asBus('CAN'), settings: [['Identifier length', '29-bit']] } as typeof can.bus, signals };
    expect(compareOnWire([frame({ address: '0x18FF0320' })], [frame({ address: '0x18ff0320' })], long).equal).toBe(true);
    expect(differsText(compareOnWire([frame({ address: '0x18FF0320' })], [frame()], long))).toBe('ID 0x18FF0320, expected 0x320.');
    const other = frame();
    other.layout!.fields.reverse();
    expect(compareOnWire([other], [frame()], can).equal).toBe(true);
  });
  it('tell a float from counts, and a count that is not valid in a number', () => {
    expect(differsText(compareOnWire([frame({ len: 32, raw: 'float', mode: 40 })], [frame({ len: 32, raw: 'u32', mode: 40 })], can))).toBe('[Baro Altitude]: Raw value float, expected unsigned.');
    const lost = frame();
    lost.layout!.fields[0].code = { ...(lost.layout!.fields[0].code as CodeField), invalid: [65535] };
    expect(differsText(compareOnWire([frame()], [lost], can))).toBe('[Baro Altitude]: Values not stated, expected 65535 not valid.');
  });
  it('do not say that a signal is missing where the sender does not say what is in the frame', () => {
    const { layout: _l, ...bare } = frame();
    expect(differsText(compareOnWire([bare], [frame()], can))).toContain('[Mode]: not stated, expected bits 32–33.');
  });
  it('are paired by ID first, so that a frame that is missing does not take one that belongs to another', () => {
    const [a, b] = [frame({ address: '0x320' }), frame({ address: '0x321' })];
    expect(compareOnWire([b, a], [a, b], can).equal).toBe(true);
    expect(differsText(compareOnWire([b], [a, b], can))).toBe('0x320 is expected and not sent.');
  });
});

describe('two words on ARINC 429', () => {
  const word = (label: string, sdi: string, first: number, scale: number): Frame => ({
    id: label + sdi, label, address: `0${label}`, rateHz: 20,
    layout: { unit: 'bit', total: 32, perRow: 32, major: 8, reversed: true, origin: 1, colLeft: '', colRight: '', tickNote: '', fields: [
      { tag: 'SDI', name: 'SDI', start: 8, len: 2, color: '', detail: `bits 9–10 · ${sdi} = system` },
      { tag: 'VAL', name: 'Height', start: first - 1, len: 30 - first, color: '', detail: '', signalId: 'S1', code: { name: 'h', value: 'float', raw: 'i32', scale } },
    ] },
  });
  it('tell label, SDI, bits and scale, as in the trial', () => {
    const c = compareOnWire([word('164', '00', 14, 0.125)], [word('164', '01', 13, 0.0625)], { bus: asBus('ARINC 429'), signals });
    expect(c.rows.filter((x) => x.same).map((x) => `${x.label} ${x.sent}`)).toEqual(['Label 164', 'Rate 20 Hz', 'Raw value signed']);
    expect(differsText(c)).toBe('SDI 00, expected 01. [Baro Altitude]: bits 14–29, expected bits 13–29. [Baro Altitude]: Scale 0.125 ft per count, expected 0.0625 ft per count.');
  });
  it('tell the codes of the status matrix, and not the words for them', () => {
    const status = (detail: string): Frame => { const w = word('164', '01', 13, 1); return { ...w, layout: { ...w.layout!, fields: [...w.layout!.fields, { tag: 'SSM', name: 'SSM', start: 29, len: 2, color: '', detail: `bits 30–31 · ${detail}` }] } }; };
    const at = { bus: asBus('ARINC 429'), signals };
    expect(differsText(compareOnWire([status('00 = normal operation')], [status('11 = normal operation')], at))).toBe('SSM 00 normal operation, expected 11 normal operation.');
    expect(compareOnWire([status('11 = valid')], [status('11 = normal operation')], at).equal).toBe(true);
    expect(differsText(compareOnWire([word('165', '01', 13, 0.0625)], [word('164', '01', 13, 0.0625)], at))).toBe('Label 165, expected 164.');
  });
  it('are paired by label and SDI where there are several', () => {
    const both = [word('164', '01', 13, 0.0625), word('164', '10', 13, 0.0625)];
    expect(compareOnWire([...both].reverse(), both, { bus: asBus('ARINC 429'), signals }).equal).toBe(true);
  });
});
