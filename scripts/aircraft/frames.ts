import { detailOf, codeOf, newLayout, orderFor } from '../../src/webview/lib/addSignalFrames';
import { bnrFields, sizeBnr } from '../../src/core/bnr';
import { makeTag, SIGNAL_COLORS } from '../../src/core/autoAssign';
import { asBus } from '../../src/core/eligibility';
import type { Frame, Layout, LayoutField, Signal } from '../../src/core/model/types';

/** Packing the signals of one message into the frames or words of one protocol. */

export interface Counters {
  /** Next free number of each kind of address. */
  can: number; eth: number; serial: number; slot: number;
}
export const counters = (): Counters => ({ can: 0x080, eth: 0x0100, serial: 0x0010, slot: 1 });

/** An address no frame has had, on any bus, so that two messages can never clash. */
export function address(c: Counters, protocol: string): string {
  if (protocol === 'CAN' || protocol === 'CAN FD') {
    if (c.can > 0x7ff) throw new Error('Out of 11-bit CAN IDs.');
    return `0x${(c.can++).toString(16).toUpperCase().padStart(3, '0')}`;
  }
  if (protocol === 'Ethernet') return `0x${(c.eth++).toString(16).toUpperCase().padStart(4, '0')}`;
  if (protocol === 'RS-422') return `0x${(c.serial++).toString(16).toUpperCase().padStart(2, '0')}`;
  return `${((c.slot++ - 1) % 60) + 1}, 0/1, A`;
}

const MOST: Record<string, number> = { CAN: 8, 'CAN FD': 64, Ethernet: 1400, 'RS-422': 64, FlexRay: 32 };
const FD_SIZES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 12, 16, 20, 24, 32, 48, 64];
const ORDER: Record<string, 'little' | 'big'> = { CAN: 'little', 'CAN FD': 'little', Ethernet: 'big', 'RS-422': 'little', FlexRay: 'big' };

/** Bits an unsigned count of this signal takes. */
function bitsOf(s: Signal): number {
  if (s.type === 'bool') return 1;
  if (s.type === 'enum') return Math.max(1, Math.ceil(Math.log2(s.enumValues!.length)));
  return Math.ceil(Math.log2((s.max! - s.min!) / Number(s.resolution) + 1) - 1e-9);
}
const rawFor = (bits: number) => (bits <= 8 ? 'u8' : bits <= 16 ? 'u16' : 'u32');

/** Signals by the rate they are sent at, fastest first. */
function byRate(signals: Signal[], rateOf: (s: Signal) => number): [number, Signal[]][] {
  const out = new Map<number, Signal[]>();
  for (const s of signals) {
    const rate = rateOf(s);
    out.set(rate, [...(out.get(rate) ?? []), s]);
  }
  return [...out].sort((a, b) => b[0] - a[0]);
}

interface Placed { signal: Signal; bits: number }

/** One frame of bits, on any protocol but ARINC 429. */
function bitFrame(protocol: string, placed: Placed[], rateHz: number, addr: string, name: string): Frame {
  const bus = asBus(protocol);
  const bits = placed.reduce((n, x) => n + x.bits, 0);
  let bytes = Math.ceil(bits / 8);
  if (protocol === 'CAN FD') bytes = FD_SIZES.find((n) => n >= bytes)!;
  if (protocol === 'FlexRay') bytes += bytes % 2;
  const drawn = newLayout(bus, bytes, '', false);
  const layout: Layout = { ...drawn, unit: 'bit', total: bytes * 8, perRow: 8, major: 8, reversed: true, origin: 0, colLeft: 'bit 7', colRight: 'bit 0', tickNote: 'One row per byte, thin lines between bits.', fields: [] };
  Object.assign(layout, orderFor(layout, ORDER[protocol]));
  const tags = new Set<string>();
  const names = new Set<string>();
  let at = 0;
  for (const [i, { signal: s, bits: len }] of placed.entries()) {
    const numeric = s.type === 'float' || s.type === 'uint';
    const a = { raw: rawFor(len), scale: numeric ? s.resolution! : '1', offset: numeric ? String(s.min) : '0', invalid: '', reserved: '' } as const;
    const tag = makeTag(s.name, tags);
    const code = codeOf(s, a, len, names);
    tags.add(tag);
    names.add(code.name);
    layout.fields.push({ tag, name: s.name, start: at, len, color: SIGNAL_COLORS[i % SIGNAL_COLORS.length], detail: detailOf(s, layout, a, { start: at, len }), signalId: s.id, code });
    at += len;
  }
  return { id: '', address: addr, rateHz, payloadBytes: bytes, signalIds: placed.map((x) => x.signal.id), layout, code: { name, bytes } };
}

/** One ARINC 429 word: a number as BNR, or some discretes and enumerations together. */
function word(signals: Signal[], rateHz: number, label: string): Frame {
  const bus = asBus('ARINC 429');
  const numeric = signals[0].type === 'float' || signals[0].type === 'uint';
  const layout = newLayout(bus, 4, label, numeric);
  const tags = new Set(layout.fields.map((f) => f.tag).concat('PAD', 'SGN'));
  const names = new Set<string>();
  const fields: LayoutField[] = [];
  if (numeric) {
    const s = signals[0];
    const size = sizeBnr(s.min!, s.max!, Number(s.resolution));
    if (size.scale! > Number(s.resolution) * 1.000001) throw new Error(`${s.name} does not fit an ARINC 429 word at ${s.resolution}.`);
    const code = codeOf(s, { raw: 'u32', scale: s.resolution!, offset: '0', invalid: '', reserved: '' }, 20, names);
    fields.push(...bnrFields({ tag: makeTag(s.name, tags), name: s.name, color: SIGNAL_COLORS[0], signalId: s.id }, code, size, s.unit, s.min! < 0));
  } else {
    let at = 10;
    for (const [i, s] of signals.entries()) {
      const len = bitsOf(s);
      const a = { raw: rawFor(len), scale: '1', offset: '0', invalid: '', reserved: '' } as const;
      const tag = makeTag(s.name, tags);
      const code = codeOf(s, a, len, names);
      tags.add(tag);
      names.add(code.name);
      fields.push({ tag, name: s.name, start: at, len, color: SIGNAL_COLORS[i % SIGNAL_COLORS.length], detail: detailOf(s, layout, a, { start: at, len }), signalId: s.id, code });
      at += len;
    }
  }
  layout.fields = [...layout.fields, ...fields].sort((x, y) => x.start - y.start);
  return { id: '', label, address: `0${label}`, rateHz, signalIds: signals.map((s) => s.id), layout, code: { name: `Label_${label}`, bytes: 4 } };
}

/** The frames of a message on one protocol. `label` gives the next ARINC 429 label of the unit. */
export function pack(protocol: string, message: string, signals: Signal[], c: Counters, label: () => string, rateOf = (s: Signal) => s.rateHz ?? 10): Frame[] {
  const out: Frame[] = [];
  for (const [rateHz, group] of byRate(signals, rateOf)) {
    if (protocol === 'ARINC 429') {
      const numbers = group.filter((s) => s.type === 'float' || s.type === 'uint');
      for (const s of numbers) out.push(word([s], rateHz, label()));
      let held: Signal[] = [];
      let used = 0;
      for (const s of group.filter((x) => !numbers.includes(x))) {
        if (used + bitsOf(s) > 19) { out.push(word(held, rateHz, label())); held = []; used = 0; }
        held.push(s);
        used += bitsOf(s);
      }
      if (held.length) out.push(word(held, rateHz, label()));
      continue;
    }
    let held: Placed[] = [];
    let used = 0;
    const close = () => {
      if (held.length) out.push(bitFrame(protocol, held, rateHz, address(c, protocol), out.length ? `${message}_F${out.length + 1}` : message));
      held = [];
      used = 0;
    };
    for (const signal of group) {
      const bits = bitsOf(signal);
      if (used + bits > MOST[protocol] * 8) close();
      held.push({ signal, bits });
      used += bits;
    }
    close();
  }
  return out;
}
