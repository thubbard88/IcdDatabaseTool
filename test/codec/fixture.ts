import { emptyProject } from '../../src/webview/model/empty';
import type { CodeField, Edited, Layout, LayoutField, Message, Project, Realization, Signal } from '../../src/webview/model/types';

/** Small designs for the wire codecs, written as a project holds them. */

export interface FrameSketch {
  name: string;
  address: string;
  bytes?: number;
  order?: Layout['byteOrder'];
  numbering?: Layout['bitNumbering'];
  fields: FieldSketch[];
}
export interface FieldSketch {
  name: string;
  start: number;
  len: number;
  /** Without one it is a field that only the wire has. */
  code?: Omit<CodeField, 'name'>;
  signal?: Partial<Signal>;
  tag?: string;
}

const field = (f: FieldSketch): LayoutField => ({ tag: f.tag ?? f.name, name: f.name, start: f.start, len: f.len, color: '', detail: '', ...(f.signal ? { signalId: `SIG-${f.name}` } : {}), ...(f.code ? { code: { name: f.name, ...f.code } } : {}) });

export function design(bus: { name: string; protocol: string; settings?: [string, string][] }, frames: FrameSketch[]): Project {
  const word = bus.protocol === 'ARINC 429';
  const signals = frames.flatMap((f) => f.fields).filter((f) => f.signal).map((f): Signal => ({ id: `SIG-${f.name}`, name: f.signal!.name ?? f.name, type: 'float', ...f.signal }));
  const messages = frames.map((f): Message => ({ id: `MSG-${f.name}`, name: f.name, subsystemId: '', signalIds: f.fields.filter((x) => x.signal).map((x) => `SIG-${x.name}`), requirements: [] }));
  const realizations = frames.map((f): Realization => ({
    id: `PHY-${f.name}`, messageId: `MSG-${f.name}`, bus: bus.name, title: '',
    frames: [{
      id: `PHY-${f.name}-F1`, address: f.address, ...(word ? { label: f.address.replace(/^0/, '') } : {}), rateHz: 10, ...(f.bytes === undefined ? {} : { payloadBytes: f.bytes }),
      layout: { unit: 'bit', total: word ? 32 : (f.bytes ?? 8) * 8, perRow: 8, major: 8, reversed: true, origin: word ? 1 : 0, ...(f.order ? { byteOrder: f.order } : {}), ...(f.numbering ? { bitNumbering: f.numbering } : {}), colLeft: '', colRight: '', tickNote: '', fields: f.fields.map(field) },
      code: { bytes: word ? 4 : f.bytes ?? 8 },
    }],
  }));
  return {
    ...emptyProject(), baseline: '1.0', signals, messages: messages as Edited<Message[]>, realizations: realizations as Edited<Realization[]>,
    buses: [{ name: bus.name, id: 'ICD-BUS-0001', protocol: bus.protocol, kind: bus.protocol, bitRate: 100_000, settings: bus.settings ?? (word ? [['Parity', 'Odd']] : []), color: '', fill: '', diagram: { kind: 'bar', x: 0, y: 0, w: 1 } }],
  };
}

/** The parts of an ARINC 429 word that are not data. */
export const wordParts: FieldSketch[] = [
  { name: 'Label', start: 0, len: 8 }, { name: 'sdi', start: 8, len: 2, code: { value: 'u8', raw: 'u8' } }, { name: 'ssm', start: 29, len: 2, code: { value: 'u8', raw: 'u8' } }, { name: 'Parity', start: 31, len: 1 },
];
export const colours = { name: 'Lamp Colour', type: 'enum' as const, enumValues: [{ value: 0, name: 'RED', meaning: '' }, { value: 1, name: 'GREEN', meaning: '' }, { value: 5, name: 'BLUE', meaning: '' }, { value: 7, name: 'SPARE', meaning: '', reserved: true }] };

/** Every kind of field there is, on CAN. */
export const kinds = () => design({ name: 'CAN-T', protocol: 'CAN' }, [
  { name: 'Intel', address: '0x100', bytes: 8, order: 'little', numbering: 'lsb0', fields: [
    { name: 'speed', start: 3, len: 13, code: { value: 'float', raw: 'u16', scale: 0.1, unit: 'kt' }, signal: { min: 0, max: 512 } },
    { name: 'temp', start: 16, len: 11, code: { value: 'double', raw: 'i16', scale: 0.25, offset: -10, invalid: [-1024], reserved: [{ from: 1000, to: 1023 }] }, signal: { min: -100, max: 60 } },
    { name: 'lamp', start: 27, len: 3, code: { value: 'LampColour', raw: 'u8' }, signal: colours },
    { name: 'flag', start: 30, len: 1, code: { value: 'bool', raw: 'u8' } },
    { name: 'wide_flag', start: 31, len: 2, code: { value: 'bool', raw: 'u8', invalid: [3] } },
    { name: 'counter', start: 60, len: 4, code: { value: 'u8', raw: 'u8' } },
    { name: 'steps', start: 40, len: 9, code: { value: 'i32', raw: 'i16', scale: 10, offset: 5 } },
    { name: 'slope', start: 49, len: 8, code: { value: 'float', raw: 'i8', scale: -0.5, offset: 1 } },
  ] },
  { name: 'Motorola', address: '0x101', bytes: 8, order: 'big', numbering: 'msb0', fields: [
    { name: 'm_speed', start: 3, len: 13, code: { value: 'float', raw: 'u16', scale: 0.0625 } },
    { name: 'm_temp', start: 16, len: 11, code: { value: 'float', raw: 'i16', scale: 0.25 } },
    { name: 'm_level', start: 29, len: 27, code: { value: 'double', raw: 'i32', scale: 1e-7 } },
    { name: 'm_nibble', start: 58, len: 5, code: { value: 'i8', raw: 'i8' }, signal: { type: 'uint', min: -3, max: 9 } },
  ] },
  { name: 'Reals', address: '0x102', bytes: 8, order: 'big', fields: [
    { name: 'pressure', start: 0, len: 32, code: { value: 'float', raw: 'float' }, signal: { min: -0.1, max: 1013.3 } },
    { name: 'height', start: 32, len: 32, code: { value: 'double', raw: 'float', scale: 0.5, offset: 3 } },
  ] },
  { name: 'Long', address: '0x103', bytes: 8, order: 'little', fields: [{ name: 'ticks', start: 0, len: 64, code: { value: 'i64', raw: 'i64' } }] },
  { name: 'Longer', address: '0x104', bytes: 8, order: 'big', fields: [{ name: 'uticks', start: 0, len: 64, code: { value: 'u64', raw: 'u64', invalid: [7] } }] },
  { name: 'Exact', address: '0x105', bytes: 8, order: 'big', fields: [{ name: 'exact', start: 0, len: 64, code: { value: 'double', raw: 'double' } }] },
]);

export const words = (parity = 'Odd') => design({ name: 'A429-T', protocol: 'ARINC 429', settings: [['Parity', parity]] }, [
  { name: 'Airspeed', address: '0206', fields: [...wordParts, { name: 'PAD', tag: 'PAD', start: 10, len: 4 }, { name: 'airspeed', start: 14, len: 14, code: { value: 'float', raw: 'i32', scale: 0.0625, bitLength: 15 }, signal: { min: 0, max: 1000 } }, { name: 'Sign', tag: 'SGN', start: 28, len: 1 }] },
  { name: 'Flags', address: '0270', fields: [...wordParts.map((x) => (x.code ? { ...x, name: `${x.name}_2` } : x)), { name: 'colour', start: 10, len: 3, code: { value: 'LampColour', raw: 'u8' }, signal: colours }, { name: 'door', start: 13, len: 1, code: { value: 'bool', raw: 'u8' } }] },
]);

/** Layouts at random, the same ones every time. */
export function randomDesign(seed: number, frames: number): Project {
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
