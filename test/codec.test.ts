import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { generateHeader } from '../src/webview/lib/codegen';
import { defaultTemplate } from '../src/webview/lib/codeTemplates';
import { renderTemplate } from '../src/webview/lib/jinja';
import { DEFAULT_CODEC, type CodecOptions } from '../src/webview/lib/codec/cCodec';
import { codecFor, dataText } from '../src/webview/lib/codec/codecFiles';
import { encodeModel, vectorsOf, type Values, type Vector } from '../src/webview/lib/codec/vectors';
import { wireFrames } from '../src/webview/lib/codec/wireFrames';
import { sampleProject } from '../src/webview/model/sample';
import type { CodeField, Project } from '../src/webview/model/types';
import { build, cleanup, compilers, folder, runner } from './codec/compile';
import { colours, design, kinds, wordParts, words, type FieldSketch, type FrameSketch } from './codec/fixture';
import { referenceBytes, roundOff } from './codec/reference';

afterAll(() => { const dir = cleanup(); if (dir) rmSync(dir, { recursive: true, force: true }); });
const SLOW = 180_000;
const ok = /^\d+ checked, 0 wrong\n$/;

const hexBytes = (text: string) => text.trim().split(/\s+/).map((x) => parseInt(x, 16));
const wordBytes = (n: number) => [0, 8, 16, 24].map((s) => (n >>> s) & 255);
const frameOf = (p: Project, name: string) => p.realizations.find((r) => r.messageId === `MSG-${name}`)!.frames[0];
const wireOf = (p: Project, bus: string, name: string) => wireFrames(p, bus).frames.find((f) => f.name === name)!;

/** Encodes with results from somewhere else, and decodes them back. */
const given = (name: string, values: Values, data: number[], back: Values = values): Vector => ({ name, kind: 'nominal', values, encode: { status: 'OK', data }, data, decode: { status: 'OK', values: back } });

describe('against bytes worked out by hand', () => {
  const intel = given('hand', { speed: 1, temp: 0, temp_valid: true, lamp: 5n, lamp_valid: true, flag: true, wide_flag: true, wide_flag_valid: true, counter: 9n, steps: 25n, slope: 0 },
    // speed 10 << 3; temp 40; lamp 5 << 3, flag 1 << 6, wide_flag 1 << 7; steps 2; slope 2 << 1; counter 9 << 4
    hexBytes('50 00 28 E8 00 02 04 90'));
  const motorola = given('hand', { m_speed: 300.5, m_temp: -0.25, m_level: 5e-7, m_nibble: -3n },
    // 4808 = 0x12C8; -1 in 11 bits, then 3 bits of the next; 5; 11101 one bit up
    hexBytes('12 C8 FF E0 00 00 05 3A'), { m_speed: 300.5, m_temp: -0.25, m_level: 5 * 1e-7, m_nibble: -3n });
  const reals = given('hand', { pressure: 1, height: 5 }, hexBytes('3F 80 00 00 40 80 00 00'));
  const byName: Record<string, Vector[]> = {
    Intel: [intel], Motorola: [motorola], Reals: [reals],
    Long: [given('hand', { ticks: -2n }, hexBytes('FE FF FF FF FF FF FF FF'))],
    Longer: [given('hand', { uticks: 0x0123456789abcdefn, uticks_valid: true }, hexBytes('01 23 45 67 89 AB CD EF'))],
    Exact: [given('hand', { exact: -2 }, hexBytes('C0 00 00 00 00 00 00 00'))],
  };
  it('CAN: the workings', () => {
    const p = kinds();
    for (const [name, [v]] of Object.entries(byName)) expect(encodeModel(wireOf(p, 'CAN-T', name), v.values!, DEFAULT_CODEC), name).toEqual({ status: 'OK', data: v.data });
  });
  it.skipIf(!compilers.length)('CAN: the C code', () => {
    const codec = codecFor(kinds(), 'CAN-T', DEFAULT_CODEC, 'test');
    for (const said of build(codec, runner(codec, DEFAULT_CODEC, (f) => byName[f.name]))) expect(said).toBe('12 checked, 0 wrong\n');
  }, SLOW);

  // 250 kt is 4000 counts from bit 15, SSM 11, SDI 01, label 206. Those are 12 ones, so odd parity adds bit 32.
  const cas = { sdi: 1n, ssm: 3n, airspeed: 250 };
  // Colour BLUE from bit 11, door in bit 14, label 270 = 10111000, sent as 00011101. With the label that is 7 ones, so only even parity adds bit 32.
  const flags = { sdi_2: 0n, ssm_2: 0n, colour: 5n, colour_valid: true, door: true };
  it.skipIf(!compilers.length)('ARINC 429, with both kinds of parity and of label', () => {
    for (const [parity, label, a, b] of [['Odd', 'sent', 0xe3e80161, 0x0000341d], ['Even', 'number', 0x63e80186, 0x800034b8]] as const) {
      const options: CodecOptions = { ...DEFAULT_CODEC, label };
      const codec = codecFor(words(parity), 'A429-T', options, 'test');
      const by: Record<string, Vector[]> = { Airspeed: [given('hand', cas, wordBytes(a))], Flags: [given('hand', flags, wordBytes(b))] };
      for (const said of build(codec, runner(codec, options, (f) => by[f.name]))) expect(said, parity).toBe('4 checked, 0 wrong\n');
    }
  }, SLOW);

  it.skipIf(!compilers.length)('rounds to the nearest count, a tie away from zero, and refuses what does not fit after that', () => {
    const p = design({ name: 'CAN-R', protocol: 'CAN' }, [{ name: 'R', address: '1', bytes: 8, order: 'little', numbering: 'lsb0', fields: [
      { name: 'x', start: 0, len: 16, code: { value: 'double', raw: 'i16' }, signal: { min: -100, max: 100 } }, { name: 'q', start: 16, len: 48, code: { value: 'double', raw: 'i64', scale: 0.25 } },
    ] }]);
    const codec = codecFor(p, 'CAN-R', DEFAULT_CODEC, 'test');
    const at = (x: number, q: number, cx: number, cq: number): Vector => given(`${x} ${q}`, { x, q }, [...Array.from({ length: 2 }, (_, i) => Number((BigInt.asUintN(16, BigInt(cx)) >> BigInt(8 * i)) & 255n)), ...Array.from({ length: 6 }, (_, i) => Number((BigInt.asUintN(48, BigInt(cq)) >> BigInt(8 * i)) & 255n))], { x: cx, q: cq * 0.25 });
    const no = (x: number, status: 'RANGE' | 'NAN'): Vector => ({ name: `${x}`, kind: 'error', values: { x, q: 0 }, encode: { status, field: 0 } });
    const vectors = [
      at(2.5, 0.125, 3, 1), at(-2.5, -0.125, -3, -1), at(2.4999999999999996, 0.1249, 2, 0), at(0.49999999999999994, -0.1249, 0, 0), at(-0.5, 0.375, -1, 2), at(1.5, -0.375, 2, -2),
      at(100.49, 35184372088831.75, 100, 2 ** 47 - 1), at(-100.49, -35184372088832, -100, -(2 ** 47)), no(100.5, 'RANGE'), no(-100.5, 'RANGE'), no(1e300, 'RANGE'), no(-Infinity, 'RANGE'), no(NaN, 'NAN'),
    ];
    for (const said of build(codec, runner(codec, DEFAULT_CODEC, () => vectors))) expect(said).toBe('21 checked, 0 wrong\n');
  }, SLOW);
});

describe('against cantools', () => {
  const file = JSON.parse(readFileSync('test/fixtures/codec/cantools.json', 'utf8')) as { source: string; vectors: { frame: string; values: Record<string, string>; bytes: string }[] };
  /** test/fixtures/codec/reference.dbc, written by hand as this project holds it. A DBC file places a Motorola value by its highest bit, which is msb0 position 8 × byte + 7 − bit. */
  const p = design({ name: 'CANFD-1', protocol: 'CAN FD', settings: [['Identifier length', '29-bit']] }, [
    { name: 'IntelMix', address: '0x100', bytes: 8, order: 'little', numbering: 'lsb0', fields: [
      { name: 'i_speed', start: 3, len: 13, code: { value: 'double', raw: 'u16', scale: 0.0625 } }, { name: 'i_temp', start: 16, len: 11, code: { value: 'double', raw: 'i16', scale: 0.25, offset: -10 } },
      { name: 'i_level', start: 27, len: 29, code: { value: 'double', raw: 'i32', scale: 0.5 } }, { name: 'i_count', start: 60, len: 4, code: { value: 'u8', raw: 'u8' } },
    ] },
    { name: 'MotorolaMix', address: '0x101', bytes: 8, order: 'big', numbering: 'msb0', fields: [
      { name: 'm_speed', start: 3, len: 13, code: { value: 'double', raw: 'u16', scale: 0.0625 } }, { name: 'm_temp', start: 16, len: 11, code: { value: 'double', raw: 'i16', scale: 0.25, offset: -10 } },
      { name: 'm_level', start: 29, len: 29, code: { value: 'double', raw: 'i32', scale: 0.5 } }, { name: 'm_count', start: 60, len: 4, code: { value: 'u8', raw: 'u8' } },
    ] },
    { name: 'IntelLong', address: '0x18FF0001', bytes: 64, order: 'little', numbering: 'lsb0', fields: [
      { name: 'f_first', start: 0, len: 64, code: { value: 'i64', raw: 'i64' } }, { name: 'f_real', start: 96, len: 32, code: { value: 'float', raw: 'float' } },
      { name: 'f_across', start: 250, len: 37, code: { value: 'u64', raw: 'u64' } }, { name: 'f_last', start: 501, len: 11, code: { value: 'double', raw: 'i16', scale: 0.125 } },
    ] },
  ]);
  it.skipIf(!compilers.length)('makes the same bytes for Intel, Motorola and 64-byte frames, and reads them back', () => {
    const codec = codecFor(p, 'CANFD-1', DEFAULT_CODEC, 'test');
    expect(codec.wire.refused).toEqual([]);
    const integers = new Set(['i_count', 'm_count', 'f_first', 'f_across']);
    const by = (name: string) => file.vectors.filter((v) => v.frame === name).map((v, i) => given(`cantools ${i}`, Object.fromEntries(Object.entries(v.values).map(([k, x]) => [k, integers.has(k) ? BigInt(x) : Number(x)])), v.bytes.match(/../g)!.map((x) => parseInt(x, 16))));
    expect(file.vectors).toHaveLength(13);
    for (const said of build(codec, runner(codec, DEFAULT_CODEC, (f) => by(f.name)))) expect(said).toBe('26 checked, 0 wrong\n');
  }, SLOW);
});

/** The counts of a frame from its engineering values, by the rules in docs/wire-codecs.md and the stored code entries. */
function countsOf(p: Project, name: string, v: Values): Record<string, bigint> {
  const entries = frameOf(p, name).layout!.fields.flatMap((f) => (f.code ? [f.code as CodeField] : []));
  return Object.fromEntries(entries.map((c) => {
    const x = v[c.name];
    if (v[`${c.name}_valid`] === false) return [c.name, BigInt(c.invalid![0])];
    if (typeof x !== 'number') return [c.name, typeof x === 'boolean' ? (x ? 1n : 0n) : c.scale ? BigInt(roundOff((Number(x) - (c.offset ?? 0)) / c.scale)) : (x as bigint)];
    const raw = (x - (c.offset ?? 0)) / (c.scale ?? 1);
    if (c.raw === 'float') return [c.name, BigInt(new Uint32Array(new Float32Array([raw]).buffer)[0])];
    if (c.raw === 'double') return [c.name, new BigUint64Array(new Float64Array([raw]).buffer)[0]];
    return [c.name, BigInt(roundOff(raw))];
  }));
}

/** Layouts at random, the same ones every time. */
function randomDesign(seed: number, frames: number): Project {
  let s = seed;
  const next = (n: number) => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return (s >>> 8) % n; };
  return design({ name: 'CANFD-X', protocol: 'CAN FD' }, Array.from({ length: frames }, (_, k): FrameSketch => {
    const bytes = [1, 2, 3, 5, 8, 12, 24][next(7)];
    const order = next(2) ? 'little' as const : 'big' as const;
    const fields: FieldSketch[] = [];
    for (let at = next(4); at < bytes * 8;) {
      const len = Math.min(1 + next(next(3) ? 14 : 52), bytes * 8 - at);
      const type = `${next(2) ? 'i' : 'u'}${[8, 16, 32, 64].find((n) => n >= len)}`;
      fields.push({ name: `f${k}_${fields.length}`, start: at, len, code: { value: 'double', raw: type, scale: [1, 0.5, -0.125, 0.1][next(4)], offset: [0, -40, 7.5][next(3)] } });
      at += len + (next(3) ? 0 : next(9));
    }
    if (!fields.length) fields.push({ name: `f${k}_0`, start: 0, len: 8, code: { value: 'double', raw: 'u8' } });
    return { name: `F${k}`, address: String(k), bytes, order, numbering: order === 'little' ? 'lsb0' : 'msb0', fields };
  }));
}

describe('against a reference that shares nothing with the generator', () => {
  const cases: [string, Project, string][] = [['every kind of field', kinds(), 'CAN-T'], ['words', words(), 'A429-T'], ['words with even parity', words('Even'), 'A429-T'], ['200 random layouts', randomDesign(7, 200), 'CANFD-X']];
  for (const [title, p, bus] of cases) it(title, () => {
    const wire = wireFrames(p, bus);
    expect(wire.refused).toEqual([]);
    let seen = 0;
    for (const f of wire.frames) for (const v of vectorsOf(f, DEFAULT_CODEC)) {
      if (!v.values || !v.data) continue;
      seen++;
      expect(dataText(f, v.data), `${f.name}, ${v.name}`).toBe(dataText(f, referenceBytes(p, frameOf(p, f.name), countsOf(p, f.name, v.values))));
    }
    expect(seen).toBeGreaterThan(wire.frames.length * 3);
  }, SLOW);
});

describe('every vector, in C and C++', () => {
  const all: [string, Project, string, CodecOptions][] = [
    ['CAN', kinds(), 'CAN-T', DEFAULT_CODEC], ['CAN, clipped', kinds(), 'CAN-T', { ...DEFAULT_CODEC, outOfRange: 'clip' }],
    ['ARINC 429', words(), 'A429-T', DEFAULT_CODEC], ['ARINC 429, even parity, label as a number, clipped', words('Even'), 'A429-T', { outOfRange: 'clip', label: 'number' }],
    ['random layouts', randomDesign(11, 15), 'CANFD-X', DEFAULT_CODEC],
  ];
  for (const [title, p, bus, options] of all) it.skipIf(!compilers.length)(title, () => {
    const codec = codecFor(p, bus, options, 'test');
    expect(codec.ready).toBe(true);
    for (const said of build(codec, runner(codec, options))) expect(said).toMatch(ok);
  }, SLOW);

  it('has nominal values, limits, and each kind of error', () => {
    const said = [...wireFrames(kinds(), 'CAN-T').frames, ...wireFrames(words(), 'A429-T').frames].flatMap((f) => vectorsOf(f, DEFAULT_CODEC));
    const statuses = new Set(said.flatMap((v) => [v.encode?.status, v.decode?.status]));
    for (const s of ['OK', 'LENGTH', 'PARITY', 'LABEL', 'RANGE', 'NAN', 'UNDEFINED', 'RESERVED', 'NO_INVALID'] as const) expect(statuses, s).toContain(s);
    expect(new Set(said.map((v) => v.kind))).toEqual(new Set(['nominal', 'limit', 'error']));
  });

  it.skipIf(!compilers.length)('the raw layer never cuts a count, null pointers are refused, and nothing is written then', () => {
    const codec = codecFor(kinds(), 'CAN-T', { ...DEFAULT_CODEC, outOfRange: 'clip' }, 'test');
    const main = `#include <stdio.h>
#include <string.h>
int main(void) {
  icd_can_t_Motorola_raw_t r; icd_can_t_Motorola_eng_t e; uint8_t d[9]; uint16_t at = 5; int i, s;
  memset(d, 0x11, sizeof d);
  r.m_speed = 8192; r.m_temp = 0; r.m_level = 0; r.m_nibble = 0;
  s = (int)icd_can_t_Motorola_pack(&r, d, 8, &at); printf("%d %u,", s, (unsigned)at);
  r.m_speed = 0; r.m_temp = -1025;
  s = (int)icd_can_t_Motorola_pack(&r, d, 8, &at); printf("%d %u,", s, (unsigned)at);
  r.m_temp = 1023;
  printf("%d,", (int)icd_can_t_Motorola_pack(&r, d, 7, NULL));
  printf("%d,", (int)icd_can_t_Motorola_pack(NULL, d, 8, NULL));
  printf("%d,", (int)icd_can_t_Motorola_pack(&r, NULL, 8, NULL));
  printf("%d,", (int)icd_can_t_Motorola_encode(NULL, d, 8, NULL));
  printf("%d,", (int)icd_can_t_Motorola_decode(NULL, 8, &e, NULL));
  printf("%d,", (int)icd_can_t_Motorola_decode(d, 8, NULL, NULL));
  for (i = 0; i < 9; i++) if (d[i] != 0x11) printf("written");
  printf("%d,", (int)icd_can_t_Motorola_pack(&r, d, 9, NULL));
  printf("%d", (int)d[8]);
  /* A raw struct filled by hand with a count that no field of that size has. */
  r.m_speed = 8192;
  s = (int)icd_can_t_Motorola_from_raw(&r, &e, &at); printf(",%d %u", s, (unsigned)at);
  return 0;
}
`;
    for (const said of build(codec, main)) expect(said).toBe('5 0,5 1,2,1,1,1,1,1,0,17,5 0');
  }, SLOW);

  it.skipIf(!compilers.length)('codecs of two buses and their headers of decoded values go into one program', () => {
    const [a, b] = [codecFor(kinds(), 'CAN-T', DEFAULT_CODEC, 'x'), codecFor(words(), 'A429-T', DEFAULT_CODEC, 'x')];
    const both = { ...a, files: [...a.files, ...b.files.map((f) => (f.name.endsWith('.c') ? { ...f, name: 'other.inc' } : f))] };
    expect(build(both, '#include "other.inc"\n#include <stdio.h>\nint main(void) { icd_a429_t_Flags_raw_t w; icd_can_t_Long_raw_t c; const uint8_t d[8] = { 1, 0, 0, 0, 0, 0, 0, 0 }; printf("%d %d", (int)icd_a429_t_Flags_unpack(UINT32_C(0x341D), &w), (int)icd_can_t_Long_unpack(d, 8, &c)); return 0; }\n')[0]).toBe('0 0');
  }, SLOW);

  it.skipIf(!compilers.length)('does not compile with arithmetic that ignores NaN, or when a frame is missing unless that is asked for', () => {
    const codec = codecFor(kinds(), 'CAN-T', DEFAULT_CODEC, 'test');
    expect(() => build(codec, 'int main(void) { return 0; }\n', ['-ffast-math'])).toThrow(/without -ffast-math/);
    const p = kinds();
    frameOf(p, 'Motorola').layout!.byteOrder = undefined;
    const part = codecFor(p, 'CAN-T', DEFAULT_CODEC, 'test');
    expect(part.ready).toBe(false);
    expect(part.files[0].text).toMatch(/^\/\*\n \* INCOMPLETE\. NOT FOR INTEGRATION\.\n \* Left out:\n \* {3}Motorola \(PHY-Motorola-F1\): No byte order is recorded for m_speed\./);
    expect(part.files[1].text).not.toContain('Motorola_encode');
    expect(() => build(part, 'int main(void) { return 0; }\n')).toThrow(/incomplete and not for integration/);
    expect(build(part, 'int main(void) { return 0; }\n', ['-DICD_WIRE_ALLOW_INCOMPLETE'])).not.toHaveLength(0);
  }, SLOW);
});

describe('what is refused', () => {
  const one = (fields: FieldSketch[], more: Partial<FrameSketch> = {}, bus = { name: 'CAN-T', protocol: 'CAN' } as Parameters<typeof design>[0]) => design(bus, [{ name: 'M', address: '0x10', bytes: 8, order: 'little', numbering: 'lsb0', ...more, fields }]);
  const why = (p: Project, bus = 'CAN-T') => { const c = codecFor(p, bus, DEFAULT_CODEC, 'test'); expect(c.files).toEqual([]); expect(c.ready).toBe(false); return [...c.wire.problems, ...c.wire.refused.flatMap((r) => r.reasons)].join(' '); };
  const u8: FieldSketch = { name: 'x', start: 0, len: 8, code: { value: 'u8', raw: 'u8' } };
  const with_ = (code: Partial<FieldSketch['code']>, len = 16, signal?: FieldSketch['signal']): Project => one([{ name: 'x', start: 0, len, code: { value: 'float', raw: 'u16', ...code }, signal }]);

  it.each<[string, () => Project, RegExp]>([
    ['no byte order', () => one([{ ...u8, len: 16, code: { value: 'u16', raw: 'u16' } }], { order: undefined }), /No byte order is recorded for x/],
    ['no bit numbering across bytes', () => one([{ ...u8, len: 12, code: { value: 'u16', raw: 'u16' } }], { numbering: undefined }), /How bits are numbered/],
    ['no bit numbering inside a byte', () => one([{ ...u8, len: 4 }], { numbering: undefined }), /How bits are numbered/],
    ['order against numbering', () => one([{ ...u8, len: 12, code: { value: 'u16', raw: 'u16' } }], { order: 'big' }), /does not agree/],
    ['no size', () => one([u8], { bytes: undefined }), /size of the payload is not set/],
    ['a payload that takes several classic frames', () => one([u8], { bytes: 16 }), /at most 8/],
    ['a size that CAN FD does not have', () => one([u8], { bytes: 9 }, { name: 'CAN-T', protocol: 'CAN FD' }), /not a CAN FD length/],
    ['a payload over CAN FD', () => one([u8], { bytes: 100 }, { name: 'CAN-T', protocol: 'CAN FD' }), /at most 64/],
    ['a layout larger than the frame', () => { const p = one([{ ...u8, start: 32 }], { bytes: 8 }); frameOf(p, 'M').payloadBytes = 4; frameOf(p, 'M').code!.bytes = 4; return p; }, /outside the 4 bytes that one frame carries/],
    ['a bus that is not known to be classic CAN', () => one([u8], {}, { name: 'CAN-T', protocol: 'CAN', settings: [['Variant', 'CAN XL']] }), /Variant of CAN-T cannot be read/],
    ['an ID of a length that cannot be read', () => one([u8], {}, { name: 'CAN-T', protocol: 'CAN', settings: [['Identifier length', 'long']] }), /Identifier length/],
    ['two values on one bit', () => one([u8, { name: 'y', start: 16, len: 8, code: { value: 'u8', raw: 'u8', startBit: 7 } }]), /x and y use the same bit/],
    ['a checksum nobody described', () => one([u8, { name: 'CRC', start: 56, len: 8 }]), /CRC has no code entry, so what is sent there is not known/],
    ['a raw type that is too small', () => one([{ ...u8, len: 9 }]), /more than its raw type u8 holds/],
    ['a raw bool', () => one([{ ...u8, code: { value: 'bool', raw: 'bool' } }]), /raw type bool on 8 bits is not supported/],
    ['a float of another size', () => with_({ raw: 'float' }), /raw type float on 16 bits is not supported/],
    ['an integer that cannot hold the counts', () => with_({ value: 'u8' }), /engineering type u8 cannot hold every value/],
    ['an unsigned value with a negative offset', () => with_({ value: 'u16', offset: -5 }), /cannot hold every value/],
    ['an integer with a fractional scale', () => with_({ value: 'i32', scale: 0.5 }), /cannot hold steps of 0.5/],
    ['a scale of zero', () => with_({ scale: 0 }), /scale 0 and offset 0 cannot be used/],
    ['64 bits through a double', () => with_({ value: 'double', raw: 'u64' }, 64), /not held exactly/],
    ['a scale that no float holds', () => with_({ scale: 1e38 }), /engineering type float cannot hold/],
    ['a range that does not fit', () => with_({ scale: 0.001 }, 16, { min: 0, max: 100 }), /highest it can hold/],
    ['an invalid count that does not fit', () => with_({ invalid: [65536] }), /count 65536 does not fit/],
    ['an invalid count that is also a value', () => with_({ invalid: [7] }, 16, { min: 0, max: 100 }), /also stands for a value/],
    ['an enumeration that is not in Signals', () => with_({ value: 'Nothing' }), /neither a basic type nor an enumeration/],
    ['two enumerations of one name', () => one([{ name: 'x', start: 0, len: 8, code: { value: 'LampColour', raw: 'u8' }, signal: colours }, { name: 'y', start: 8, len: 8, code: { value: 'LampColour', raw: 'u8' }, signal: { ...colours, enumValues: [{ value: 0, name: 'OFF', meaning: '' }] } }]), /two enumerations with different values/],
    ['a name that C++ keeps', () => one([{ ...u8, name: 'class' }]), /class cannot be used as a name in C and C\+\+/],
    ['a name that the C library has', () => one([{ ...u8, name: 'NULL' }]), /macro of the C library/],
    ['a member called like one that is added', () => one([{ ...u8, code: { ...u8.code!, invalid: [255] } }, { ...u8, name: 'x_valid', start: 8 }]), /Two members would be named x_valid/],
  ])('%s', (_title, make, reason) => { expect(why(make())).toMatch(reason); });

  const word = (fields: FieldSketch[], settings: [string, string][] = [['Parity', 'Odd']]) => design({ name: 'A', protocol: 'ARINC 429', settings }, [{ name: 'M', address: '0206', fields }]);
  const data: FieldSketch = { name: 'd', start: 10, len: 18, code: { value: 'i32', raw: 'i32' } };
  it.each<[string, () => Project, RegExp]>([
    ['parity that is not set', () => word([...wordParts, data], []), /Parity of A is not set to Odd or Even/],
    ['parity in other words', () => word([...wordParts, data], [['Parity', 'as usual']]), /Parity of A/],
    ['no parity bit', () => word([...wordParts.slice(0, 3), data]), /no parity in bit 32/],
    ['no label', () => word([...wordParts.slice(1), data]), /no label in bits 1 to 8/],
    ['data over the parity', () => word([...wordParts, { ...data, code: { ...data.code!, startBit: 12, bitLength: 20 } }]), /use the same bit/],
    ['more than one word', () => { const p = word([...wordParts, data]); frameOf(p, 'M').payloadBytes = 8; return p; }, /always 4/],
    ['a layout of another size', () => { const p = word([...wordParts, data]); frameOf(p, 'M').layout!.total = 24; return p; }, /24 bits, but a word has 32/],
    ['a sign that the value does not read', () => word([...wordParts, data, { name: 'Sign', tag: 'SGN', start: 28, len: 1 }]), /Sign has no code entry/],
  ])('ARINC 429: %s', (_title, make, reason) => { expect(why(make(), 'A')).toMatch(reason); });

  it('another protocol, and a bus that is not there', () => {
    expect(why(sampleProject(), 'ETH-AV1')).toBe('Wire codecs are made for CAN, CAN FD and ARINC 429. ETH-AV1 is Ethernet.');
    expect(why(sampleProject(), 'nowhere')).toMatch(/no bus nowhere/);
  });
  it('the sample, whose CAN layout does not record its byte order', () => {
    expect(why(sampleProject(), 'CAN-A')).toMatch(/No byte order is recorded for \[Calibrated Airspeed\]/);
    expect(codecFor(sampleProject(), 'A429-TX3', DEFAULT_CODEC, 'x').wire.frames.map((f) => f.name)).toEqual(['Label_206']);
  });
});

describe('the files', () => {
  it('are the same to the byte each time, and name source, version and options', () => {
    const make = (o: CodecOptions = DEFAULT_CODEC) => codecFor(words(), 'A429-T', o, 'baseline B, checksum 1234').files;
    expect(make()).toEqual(make());
    for (const f of make()) for (const x of ['baseline B, checksum 1234', 'ICD Workbench', 'wire codecs 1']) expect(f.text, f.name).toContain(x);
    expect(make()[1].text).toContain('Options: values out of range are refused, label as sent');
    expect(make({ outOfRange: 'clip', label: 'number' })[1].text).toContain('Options: values out of range are clipped, label as a number');
    expect(make().map((f) => f.name)).toEqual(['icd_a429_t_codec.h', 'icd_a429_t_codec.c', 'icd_a429_t_codec_vectors.json']);
  });
  it('hold vectors that another program can read', () => {
    const v = JSON.parse(codecFor(kinds(), 'CAN-T', DEFAULT_CODEC, 'x').files[2].text);
    const long = v.frames.find((f: { name: string }) => f.name === 'Long');
    expect(long.fields[0].bits).toHaveLength(64);
    expect(long.vectors.find((x: { name: string }) => x.name === 'ticks lowest')).toMatchObject({ kind: 'limit', data: '00 00 00 00 00 00 00 80', encode: { status: 'OK', values: { ticks: '-9223372036854775808' } } });
  });
  it.skipIf(!compilers.length)('text of the design cannot end a comment', () => {
    const p = kinds();
    (frameOf(p, 'Intel').layout!.fields[0].code as CodeField).unit = '*/ #error /* ??/';
    expect(build(codecFor(p, 'CAN-T', DEFAULT_CODEC, 'x */ y'), 'int main(void) { return 0; }\n')).not.toHaveLength(0);
  }, SLOW);
  it.skipIf(!compilers.length)('go beside the header of decoded values', () => {
    const p = kinds();
    const h = generateHeader(p, 'CAN-T', 'c', 'values');
    expect(h.ready).toBe(true);
    const dir = folder();
    for (const f of codecFor(p, 'CAN-T', DEFAULT_CODEC, 'x').files) writeFileSync(join(dir, f.name), f.text);
    writeFileSync(join(dir, 'icd_can_t.h'), renderTemplate(defaultTemplate('c').text, { ...h.context }));
    writeFileSync(join(dir, 'm.c'), '#include "icd_can_t.h"\n#include "icd_can_t_codec.h"\nint main(void) { return ICD_CAN_T_INTEL_EXTENDED; }\n');
    execFileSync(compilers[0].c, ['-std=c99', '-O2', '-Wall', '-Wextra', '-Wpedantic', '-Werror', '-o', join(dir, 'm'), join(dir, 'm.c'), join(dir, 'icd_can_t_codec.c')], { stdio: 'pipe' });
  }, SLOW);
});
