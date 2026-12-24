import type { Bus, Frame, Message, Project, Realization } from '../model/types';
import { frameAddress, frameSignals, parseAddress } from './frames';
import { carriesFrames, isCanFd, notAssessed, unitBits, wireBits } from './framing';
import { list, messageById, plural, publishersOf, realizationsOn } from './routing';

export { loadAssumption } from './framing';

/** Bits one frame occupies on the wire, including protocol overhead. NaN when a setting it rests on cannot be read. */
export const frameBits = (bus: Bus, f: Frame): number => wireBits(bus, f.payloadBytes ?? 0, parseAddress(frameAddress(bus, f)));

/**
 * What a frame lacks for its share of the bus to be known. A CAN frame may
 * carry no data, but not when it has signals to carry: that is a frame whose
 * size nobody has set yet.
 */
export function frameGap(p: Project, bus: Bus, r: Realization, f: Frame): 'no payload size' | 'no valid rate' | undefined {
  if (!(f.rateHz > 0)) return 'no valid rate';
  if (bus.protocol === 'ARINC 429' || (f.payloadBytes ?? 0) > 0) return undefined;
  const members = frameSignals(p, r, f);
  return bus.protocol === 'CAN' && f.payloadBytes === 0 && !members.signalIds.length && !members.ambiguous ? undefined : 'no payload size';
}

export interface LoadRow {
  message: Message;
  /** Every device that publishes it, not only the first: with several, the wrong one would be named. "None" without any. */
  publisher: string;
  rate: string;
  wire: string;
  bitsPerSecond: number;
  pct: number;
}

/** "its 50% load limit", or what the bus can carry when it has no lower limit. */
export const limitText = (bus: Pick<Bus, 'loadLimitPct'>, l: Pick<BusLoad, 'ceilingPct'>) =>
  (bus.loadLimitPct === l.ceilingPct ? `its ${l.ceilingPct}% load limit` : 'what the bus can carry');

export interface BusLoad {
  /** Why there is no figure at all: "Speed of A429-TX3 cannot be read". The numbers are then 0 and mean nothing. */
  unassessed?: string;
  /** Why the figure is only part of the load: "ICD-PHY-0304 has a frame with no valid rate". */
  understated?: string;
  bitsPerSecond: number;
  pct: number;
  /** Above the load limit, or above what the bus can carry whatever the limit. */
  over: boolean;
  /** The limit it is held to: the bus's own, or 100% when that is higher or not set. */
  ceilingPct: number;
  /** "9.8%" */
  text: string;
  detail: string;
  basis: string;
  rows: LoadRow[];
}

const hz = (n: number) => `${n} Hz`;

export function busLoad(p: Project, bus: Bus): BusLoad {
  const unassessed = carriesFrames(bus) ? notAssessed(bus) : undefined;
  const rate = unassessed ? 0 : bus.bitRate ?? 0;
  const gaps = new Map<string, string[]>();
  const rows: LoadRow[] = [];
  const publishers = new Set<string>();
  let frames = 0;
  let wordsPerSecond = 0;
  for (const r of realizationsOn(p, bus.name)) {
    const message = messageById(p, r.messageId);
    if (!message) continue;
    if (!r.frames.length) continue;
    const sent = r.frames.filter((f) => f.rateHz > 0);
    const bps = unassessed ? 0 : sent.reduce((sum, f) => sum + frameBits(bus, f) * f.rateHz, 0);
    for (const gap of new Set(r.frames.map((f) => frameGap(p, bus, r, f)))) if (gap) gaps.set(gap, [...(gaps.get(gap) ?? []), r.id]);
    frames += r.frames.length;
    wordsPerSecond += sent.reduce((sum, f) => sum + f.rateHz, 0);
    const rates = r.frames.map((f) => f.rateHz);
    const lo = Math.min(...rates);
    const hi = Math.max(...rates);
    const first = r.frames[0];
    let wire = '';
    if (bus.protocol === 'ARINC 429') wire = `${plural(r.frames.length, 'label')}, 32 bits each`;
    else if (bus.protocol === 'Ethernet') wire = `${first.payloadBytes ?? 0}-byte payload${unassessed ? '' : `, ${frameBits(bus, first) / 8} on wire`}`;
    else wire = `${plural(first.payloadBytes ?? 0, 'byte')}${unassessed ? '' : `, ${frameBits(bus, first)} bits`}`;
    const senders = publishersOf(p, message);
    for (const d of senders) publishers.add(d);
    rows.push({
      message,
      publisher: list(senders) || 'None',
      rate: lo === hi ? hz(lo) : `${lo} to ${hi} Hz by label`,
      wire,
      bitsPerSecond: bps,
      pct: rate ? (bps / rate) * 100 : 0,
    });
  }
  const bitsPerSecond = rows.reduce((sum, r) => sum + r.bitsPerSecond, 0);
  const pct = rate ? (bitsPerSecond / rate) * 100 : 0;

  const ceilingPct = Math.min(bus.loadLimitPct ?? 100, 100);

  let detail = '';
  if (unassessed) detail = `${unassessed}.`;
  else if (bus.protocol === 'CAN') detail = `${kbit(bitsPerSecond)} of ${kbit(rate)} kbit/s, ${isCanFd(bus) ? 'estimated as classic CAN' : 'worst-case bit stuffing'}`;
  else if (bus.protocol === 'ARINC 429') detail = `${wordsPerSecond} words/s × ${unitBits(bus)} bit times of ${kbit(rate)} kbit/s`;
  else if (bus.protocol === 'Ethernet') detail = `${kbit(bitsPerSecond)} kbit/s of ${rate / 1e6} Mbit/s, including headers and frame gap`;
  else if (bus.protocol === 'RS-422') detail = `of ${Math.floor(rate / unitBits(bus)!).toLocaleString('en-US').replace(/,/g, ' ')} bytes/s at ${unitBits(bus)} bit times per byte`;

  let basis = 'No messages';
  if (rows.length) {
    basis = bus.protocol === 'ARINC 429'
      ? `${plural(rows.length, 'message')}, ${plural(frames, 'label')}`
      : `${plural(rows.length, 'message')} from ${plural(publishers.size, 'publisher')}`;
  }

  const understated = [...gaps].map(([gap, ids]) => `${list(ids)} ${ids.length === 1 ? 'has' : 'have'} a frame with ${gap}`).join('; ') || undefined;
  return {
    ...(unassessed ? { unassessed } : {}), ...(understated ? { understated } : {}),
    bitsPerSecond, pct, rows, detail, basis, ceilingPct,
    over: pct > ceilingPct,
    text: unassessed ? 'Not assessed' : pct === 0 ? '0%' : pct < 0.1 ? 'under 0.1%' : pct.toFixed(1) + '%',
  };
}

function kbit(bps: number): string {
  // Round on integers: 49 150 bit/s is 49.2, which toFixed gets wrong in floating point.
  const k = Math.round(bps / 100) / 10;
  return Number.isInteger(k) ? String(k) : k.toFixed(1);
}
