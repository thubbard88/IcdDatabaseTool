import type { Bus, Frame, Message, Project } from '../model/types';
import { messageById, plural, publishersOf, realizationsOn } from './routing';

/** Bits one frame occupies on the wire, including protocol overhead. */
export function frameBits(bus: Bus, f: Frame): number {
  const n = f.payloadBytes ?? 0;
  switch (bus.protocol) {
    case 'CAN':
      // 11-bit identifier, worst-case bit stuffing.
      return 8 * n + 47 + Math.floor((34 + 8 * n - 1) / 4);
    case 'ARINC 429':
      // 32-bit word plus the 4-bit minimum gap.
      return 36;
    case 'Ethernet':
      // UDP 8, IPv4 20, Ethernet 14, FCS 4, preamble 8, inter-frame gap 12.
      return (n + 66) * 8;
    case 'RS-422':
      // Start bit, 8 data bits, stop bit.
      return n * 10;
    default:
      return 0;
  }
}

export interface LoadRow {
  message: Message;
  publisher: string;
  rate: string;
  wire: string;
  bitsPerSecond: number;
  pct: number;
}

export interface BusLoad {
  bitsPerSecond: number;
  pct: number;
  over: boolean;
  /** "9.8%" */
  text: string;
  detail: string;
  basis: string;
  rows: LoadRow[];
}

const hz = (n: number) => `${n} Hz`;

export function busLoad(p: Project, bus: Bus): BusLoad {
  const rate = bus.bitRate ?? 0;
  const rows: LoadRow[] = [];
  let frames = 0;
  let wordsPerSecond = 0;
  for (const r of realizationsOn(p, bus.name)) {
    const message = messageById(p, r.messageId);
    if (!message) continue;
    const bps = r.frames.reduce((sum, f) => sum + frameBits(bus, f) * f.rateHz, 0);
    frames += r.frames.length;
    wordsPerSecond += r.frames.reduce((sum, f) => sum + f.rateHz, 0);
    const rates = r.frames.map((f) => f.rateHz);
    const lo = Math.min(...rates);
    const hi = Math.max(...rates);
    const first = r.frames[0];
    let wire = '';
    if (bus.protocol === 'ARINC 429') wire = `${plural(r.frames.length, 'label')}, 32 bits each`;
    else if (bus.protocol === 'Ethernet') wire = `${first.payloadBytes}-byte payload, ${frameBits(bus, first) / 8} on wire`;
    else wire = `${plural(first.payloadBytes ?? 0, 'byte')}, ${frameBits(bus, first)} bits`;
    rows.push({
      message,
      publisher: publishersOf(p, message)[0] ?? 'None',
      rate: lo === hi ? hz(lo) : `${lo} to ${hi} Hz by label`,
      wire,
      bitsPerSecond: bps,
      pct: rate ? (bps / rate) * 100 : 0,
    });
  }
  const bitsPerSecond = rows.reduce((sum, r) => sum + r.bitsPerSecond, 0);
  const pct = rate ? (bitsPerSecond / rate) * 100 : 0;
  const publishers = new Set(rows.map((r) => r.publisher)).size;

  let detail = '';
  if (bus.protocol === 'CAN') detail = `${kbit(bitsPerSecond)} of ${kbit(rate)} kbit/s, worst-case bit stuffing`;
  else if (bus.protocol === 'ARINC 429') detail = `${wordsPerSecond} words/s × 36 bit times of ${kbit(rate)} kbit/s`;
  else if (bus.protocol === 'Ethernet') detail = `${kbit(bitsPerSecond)} kbit/s of ${rate / 1e6} Mbit/s, including headers and frame gap`;
  else if (bus.protocol === 'RS-422') detail = `of ${(rate / 10).toLocaleString('en-US').replace(/,/g, ' ')} bytes/s at 10 bit times per byte`;

  let basis = 'No messages';
  if (rows.length) {
    basis = bus.protocol === 'ARINC 429'
      ? `${plural(rows.length, 'message')}, ${plural(frames, 'label')}`
      : `${plural(rows.length, 'message')} from ${plural(publishers, 'publisher')}`;
  }

  return {
    bitsPerSecond, pct, rows, detail, basis,
    over: bus.loadLimitPct !== undefined && pct > bus.loadLimitPct,
    text: pct === 0 ? '0%' : pct < 0.1 ? 'under 0.1%' : pct.toFixed(1) + '%',
  };
}

function kbit(bps: number): string {
  // Round on integers: 49 150 bit/s is 49.2, which toFixed gets wrong in floating point.
  const k = Math.round(bps / 100) / 10;
  return Number.isInteger(k) ? String(k) : k.toFixed(1);
}
