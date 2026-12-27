import type { Bus, Frame, Message, Project, Realization } from './model/types';
import { sendersOf } from './connections';
import { frameName, frameSignals } from './frames';
import { frameFaults, isPositive, type InputFault } from './inputFaults';
import { addressProblem, addressWords, delayRule, loadOf, loadText, notAssessed, payloadRule, valueOf, wireBits, withBusTypes, type Load } from './protocols';
import { transmittersOn } from './ports';
import { list, messageById, plural, publishersOf, realizationsOn } from './routing';

export { loadAssumption } from './framing';

/** Bits one frame occupies on the wire, including protocol overhead. NaN when a setting it rests on cannot be read. */
export const frameBits = (bus: Bus, f: Frame): number => wireBits(bus, f);

/** The numbers of a frame that its time on the bus rests on and that cannot be used. A schedule, or a fixed size, leaves the payload out of it. */
export function invalidInputs(bus: Bus, f: Frame): InputFault[] {
  const kind = valueOf(delayRule(bus.protocol))?.kind;
  const unused = new Set([...(kind === 'schedule' || valueOf(payloadRule(bus.protocol))?.fixed ? ['payloadBytes'] : []), ...(kind === 'priority' ? [] : ['priority'])]);
  const name = frameName(bus, f);
  return frameFaults(f, name ? `${name} (${f.id})` : f.id).filter((x) => !unused.has(x.field));
}

/**
 * What a frame lacks for its share of the bus to be known. A CAN frame may
 * carry no data, but not when it has signals to carry: that is a frame whose
 * size nobody has set yet. Where a schedule decides, the size does not matter
 * and the place in the schedule does.
 */
export function frameGap(p: Project, bus: Bus, r: Realization, f: Frame): string | undefined {
  if (!isPositive(f.rateHz)) return 'no valid rate';
  if (valueOf(delayRule(bus.protocol))?.kind === 'schedule') return valueOf(addressProblem(bus, f.address)) ? `no usable ${addressWords(bus).noun}` : undefined;
  const size = valueOf(payloadRule(bus.protocol));
  if (invalidInputs(bus, f).some((x) => x.field === 'payloadBytes')) return 'no valid payload size';
  if (size?.fixed || (f.payloadBytes ?? 0) > 0) return undefined;
  const members = frameSignals(p, r, f);
  return size?.mayBeEmpty && f.payloadBytes === 0 && !members.signalIds.length && !members.ambiguous ? undefined : 'no payload size';
}

export interface LoadRow {
  message: Message;
  /** Every device that sends it on this bus. Who publishes it only elsewhere is not among them. */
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

const NO_LOAD: Load = { pct: 0, bitsPerSecond: 0, framesPerSecond: 0 };

/** The frames of a realization as often as they are really sent: by each of its senders. A place in a schedule is taken once, whoever sends in it. */
function sentWith(p: Project, bus: Bus, r: Realization): readonly Frame[] {
  const senders = sendersOf(p, r).length;
  return senders < 2 || valueOf(delayRule(bus.protocol))?.kind === 'schedule' ? r.frames : Array.from({ length: senders }, () => r.frames).flat();
}
/** Those of them that have a rate and a size to count with. */
export const framesOf = (p: Project, bus: Bus, r: Realization): Frame[] => sentWith(p, bus, r).filter((f) => !invalidInputs(bus, f).some((x) => x.field === 'rateHz' || x.field === 'payloadBytes'));
/** Every frame on a bus as often as it is sent. */
export const framesSent = (p: Project, bus: Bus): Frame[] => realizationsOn(p, bus.name).flatMap((r) => sentWith(p, bus, r));

/** Why the load of a bus is neither a pass nor a failure. Undefined when it is over a limit, or known and within the bus's own. */
export function loadOpen(bus: Pick<Bus, 'name' | 'loadLimitPct'>, load: BusLoad): string | undefined {
  if (load.over) return undefined;
  if (load.unassessed) return `${load.unassessed}, so its load is not judged.`;
  return bus.loadLimitPct === undefined ? `${bus.name} has no load limit, so its load of ${load.text} is not judged.` : undefined;
}
/** The same for a load that is only partly known. It is said even when the known part is over the limit. */
export const loadPartial = (load: BusLoad) => load.understated && `${load.understated}, so the load is understated.`;
/** What is wrong with a load that is too high. */
export const loadFault = (bus: Pick<Bus, 'loadLimitPct'>, load: BusLoad) =>
  (load.over ? (bus.loadLimitPct === load.ceilingPct ? `Load is ${load.text}, over the ${bus.loadLimitPct}% limit.` : `Load is ${load.text}, more than the bus can carry.`) : undefined);

export function busLoad(p: Project, bus: Bus): BusLoad {
  return withBusTypes(p.busTypes, () => loadOn(p, bus));
}

function loadOn(p: Project, bus: Bus): BusLoad {
  const on = realizationsOn(p, bus.name).filter((r) => r.frames.length && messageById(p, r.messageId));
  const sent = (r: Realization) => framesOf(p, bus, r);
  const answer = loadOf(bus, on.flatMap(sent));
  const unassessed = answer.status === 'unassessed' ? notAssessed(bus) ?? answer.reason.replace(/\.$/, '') : undefined;
  const load = valueOf(answer) ?? NO_LOAD;
  const words = loadText(bus.protocol);
  /** Two transmitters rule each other out, and then nobody is able to send. */
  const rivals = new Set(transmittersOn(p, bus).map((x) => x.device));
  const gaps = new Map<string, string[]>();
  const rows = on.map((r): LoadRow => {
    const message = messageById(p, r.messageId)!;
    for (const gap of new Set(r.frames.map((f) => frameGap(p, bus, r, f)))) if (gap) gaps.set(gap, [...(gaps.get(gap) ?? []), r.id]);
    const rates = r.frames.map((f) => f.rateHz);
    const [lo, hi] = [Math.min(...rates), Math.max(...rates)];
    const own = (!unassessed && valueOf(loadOf(bus, sent(r)))) || NO_LOAD;
    return {
      message,
      publisher: list(sendersOf(p, r)) || (rivals.size > 1 ? `Conflict: ${list([...rivals])} transmit here` : publishersOf(p, message).length ? `None: ${list(publishersOf(p, message))} cannot send here` : 'None'),
      rate: lo === hi ? hz(lo) : `${lo} to ${hi} Hz by ${words?.counts ?? 'frame'}`,
      wire: words?.row(r.frames, unassessed ? undefined : frameBits(bus, r.frames[0])) ?? '',
      bitsPerSecond: own.bitsPerSecond,
      pct: own.pct,
    };
  });
  const { pct } = load;
  const ceilingPct = Math.min(bus.loadLimitPct ?? 100, 100);
  const publishers = new Set(on.flatMap((r) => sendersOf(p, r))).size;
  const frames = on.reduce((n, r) => n + r.frames.length, 0);
  const basis = !rows.length ? 'No messages'
    : words?.counts ? `${plural(rows.length, 'message')}, ${plural(frames, words.counts)}` : `${plural(rows.length, 'message')} from ${plural(publishers, 'publisher')}`;
  const understated = [...gaps].map(([gap, ids]) => `${list(ids)} ${ids.length === 1 ? 'has' : 'have'} a frame with ${gap}`).join('; ') || undefined;
  return {
    ...(unassessed ? { unassessed } : {}), ...(understated ? { understated } : {}),
    bitsPerSecond: load.bitsPerSecond, pct, rows, basis, ceilingPct,
    detail: unassessed ? `${unassessed}.` : answer.status === 'known' ? words?.total(bus, load) ?? '' : '',
    // Written so that a limit that is not a number is never kept to.
    over: !(pct <= ceilingPct),
    text: unassessed ? 'Unassessed' : pct === 0 ? '0%' : pct < 0.1 ? 'under 0.1%' : pct.toFixed(1) + '%',
  };
}
