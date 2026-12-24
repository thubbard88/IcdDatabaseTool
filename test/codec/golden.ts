import { readFileSync } from 'node:fs';
import { DEFAULT_CODEC, type CodecOptions } from '../../src/webview/lib/codec/cCodec';
import type { Values, Vector } from '../../src/webview/lib/codec/vectors';
import { design } from './fixture';

/** Bytes that no code of the workbench made: worked out by hand, or by the Python package cantools. For every language. */

const hexBytes = (text: string) => text.trim().split(/\s+/).map((x) => parseInt(x, 16));
const wordBytes = (n: number) => [0, 8, 16, 24].map((s) => (n >>> s) & 255);

/** Encodes with results from somewhere else, and decodes them back. */
export const given = (name: string, values: Values, data: number[], back: Values = values): Vector => ({ name, kind: 'nominal', values, encode: { status: 'OK', data }, data, decode: { status: 'OK', values: back } });

const intel = given('hand', { speed: 1, temp: 0, temp_valid: true, lamp: 5n, lamp_valid: true, flag: true, wide_flag: true, wide_flag_valid: true, counter: 9n, steps: 25n, slope: 0 },
  // speed 10 << 3; temp 40; lamp 5 << 3, flag 1 << 6, wide_flag 1 << 7; steps 2; slope 2 << 1; counter 9 << 4
  hexBytes('50 00 28 E8 00 02 04 90'));
const motorola = given('hand', { m_speed: 300.5, m_temp: -0.25, m_level: 5e-7, m_nibble: -3n },
  // 4808 = 0x12C8; -1 in 11 bits, then 3 bits of the next; 5; 11101 one bit up
  hexBytes('12 C8 FF E0 00 00 05 3A'), { m_speed: 300.5, m_temp: -0.25, m_level: 5 * 1e-7, m_nibble: -3n });
const reals = given('hand', { pressure: 1, height: 5 }, hexBytes('3F 80 00 00 40 80 00 00'));
export const handFrames: Record<string, Vector[]> = {
  Intel: [intel], Motorola: [motorola], Reals: [reals],
  Long: [given('hand', { ticks: -2n }, hexBytes('FE FF FF FF FF FF FF FF'))],
  Longer: [given('hand', { uticks: 0x0123456789abcdefn, uticks_valid: true }, hexBytes('01 23 45 67 89 AB CD EF'))],
  Exact: [given('hand', { exact: -2 }, hexBytes('C0 00 00 00 00 00 00 00'))],
};

// 250 kt is 4000 counts from bit 15, SSM 11, SDI 01, label 206. Those are 12 ones, so odd parity adds bit 32.
const cas = { sdi: 1n, ssm: 3n, airspeed: 250 };
// Colour BLUE from bit 11, door in bit 14, label 270 = 10111000, sent as 00011101. With the label that is 7 ones, so only even parity adds bit 32.
const flags = { sdi_2: 0n, ssm_2: 0n, colour: 5n, colour_valid: true, door: true };
export const handWords = ([['Odd', 'sent', 0xe3e80161, 0x0000341d], ['Even', 'number', 0x63e80186, 0x800034b8]] as const).map(([parity, label, a, b]) => ({
  parity, options: { ...DEFAULT_CODEC, label } as CodecOptions,
  by: { Airspeed: [given('hand', cas, wordBytes(a))], Flags: [given('hand', flags, wordBytes(b))] } as Record<string, Vector[]>,
}));

const file = JSON.parse(readFileSync('test/fixtures/codec/cantools.json', 'utf8')) as { source: string; vectors: { frame: string; values: Record<string, string>; bytes: string }[] };
/** test/fixtures/codec/reference.dbc, written by hand as this project holds it. A DBC file places a Motorola value by its highest bit, which is msb0 position 8 × byte + 7 − bit. */
export const cantoolsDesign = () => design({ name: 'CANFD-1', protocol: 'CAN FD', settings: [['Identifier length', '29-bit']] }, [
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
const integers = new Set(['i_count', 'm_count', 'f_first', 'f_across']);
export const cantoolsVectors = (name: string) => file.vectors.filter((v) => v.frame === name).map((v, i) => given(`cantools ${i}`, Object.fromEntries(Object.entries(v.values).map(([k, x]) => [k, integers.has(k) ? BigInt(x) : Number(x)])), hexBytes(v.bytes.match(/../g)!.join(' '))));
