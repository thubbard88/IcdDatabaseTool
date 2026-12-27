import type { AnalogChannel, Bus, Discrete, Frame, Message, Project, Realization, Signal } from './model/types';
import { analogPaths, type AnalogDelay, type AnalogPath } from './analogDelay';
import { boundsFor } from './busBound';
import { connectionsOf } from './connections';
import type { Outcome, ReceiverDelay } from './endToEndDelay';
import { frameSignals } from './frames';
import { invalidInput, limitFaults } from './inputFaults';
import { joins } from './ports';
import { carriesChannels, withBusTypes } from './protocols';
import { busByName, deviceById, plural } from './routing';
import { sourceOf } from './sources';
import { timingPaths, untimed, type TimingPath } from './timing';

/**
 * What the design has to deliver, and what is known about each delivery. The
 * list comes from the messages and their roles alone: each signal of a message,
 * to each LRU that subscribes to it. A path that is missing from the timing is
 * therefore still in the list. Each wire of a discrete link is a delivery too.
 *
 *   disconnected  no bus that carries the message joins a publisher to the subscriber
 *   not carried   a bus does, but no frame or channel on it holds the signal
 *   overloaded    the wait for a bus has no limit
 *   late          over the end-to-end limit, also when only the known part is
 *   incomplete    an input is missing, so there is no whole delay
 *   estimated     within the limit, but by an estimate
 *   proven        within the limit, by a bound
 *   no limit      carried, and there is no end-to-end limit to hold it against
 *
 * Several routes to one subscriber: a route that does not join them or does not
 * hold the signal is passed over while another one does. Of the routes that do
 * carry it the worst one counts, because the subscriber may take the value from
 * any of them.
 */
export type DeliveryState = 'disconnected' | 'not carried' | 'overloaded' | 'late' | 'incomplete' | 'estimated' | 'proven' | 'no limit';

/** Worst first. */
const ORDER: readonly DeliveryState[] = ['disconnected', 'not carried', 'overloaded', 'late', 'incomplete', 'estimated', 'proven', 'no limit'];

/** One frame or channel that brings the signal to the subscriber. */
export interface DeliveryRoute {
  realization: Realization;
  bus: Bus;
  frame?: Frame;
  channel?: AnalogChannel;
  state: DeliveryState;
  /** Why the state is incomplete. */
  reasons: string[];
  /** Absent when the route has not been timed. */
  result?: ReceiverDelay | AnalogDelay;
}

interface Common {
  /** Normally one. All of them where a message has several, none where it has none. */
  publishers: string[];
  receiver: string;
  state: DeliveryState;
}
export interface SignalDelivery extends Common { kind: 'signal'; message: Message; /** Who sends it, where several LRUs send the same message definition. */ source?: string; signal: Signal; routes: DeliveryRoute[]; reasons: string[] }
/** A wire has no message, no rate and no limit. */
export interface DiscreteDelivery extends Common { kind: 'discrete'; link: string; discrete: Discrete }
export type Delivery = SignalDelivery | DiscreteDelivery;

/** The delays the states are read from, so that whoever has them already does not work them out again. */
export interface Delays { paths: TimingPath[]; untimed: ReturnType<typeof untimed>; analog: AnalogPath[] }
export interface Deliveries extends Delays {
  signals: SignalDelivery[];
  discretes: DiscreteDelivery[];
  /** Signals of a message that no frame or channel is known to carry, whether or not anyone subscribes. */
  unsent: { message: Message; signal: Signal }[];
  /** Each signal of each message, with the frames and channels that hold it. */
  placed: { message: Message; signal: Signal; carriers: Carrier[] }[];
}

export function delaysOf(p: Project): Delays {
  const boundsOf = boundsFor(p);
  return { paths: timingPaths(p, boundsOf), untimed: untimed(p, boundsOf), analog: analogPaths(p) };
}

export function requiredDeliveries(p: Project, delays = delaysOf(p)): Deliveries {
  return withBusTypes(p.busTypes, () => ({ ...delays, ...signalDeliveries(p, delays), discretes: discreteDeliveries(p) }));
}

const worst = (states: DeliveryState[]) => ORDER[Math.min(...states.map((s) => ORDER.indexOf(s)))];

export function stateOf(o: Pick<Outcome, 'status' | 'late' | 'limitMs'>): DeliveryState {
  if (o.status === 'overloaded') return 'overloaded';
  if (o.limitMs === undefined) return 'no limit';
  return o.late ? 'late' : o.status === 'bounded' ? 'proven' : o.status;
}

/** A frame or channel, and the signals it holds. `unclear` when a frame does not say which. */
export type Carrier = Pick<DeliveryRoute, 'realization' | 'bus' | 'frame' | 'channel'> & { holds: string[]; unclear?: boolean };

const keyOf = (...ids: string[]) => ids.join('\n');
const grouped = <T,>(xs: T[], key: (x: T) => string) => {
  const out = new Map<string, T[]>();
  for (const x of xs) { const have = out.get(key(x)); if (have) have.push(x); else out.set(key(x), [x]); }
  return out;
};

function signalDeliveries(p: Project, { paths, untimed: skipped, analog }: Delays): Pick<Deliveries, 'signals' | 'unsent' | 'placed'> {
  // Everything is looked up by key: nothing here goes through all paths for one signal.
  const signalOf = new Map(p.signals.map((s) => [s.id, s]));
  const realized = grouped(p.realizations.filter((r) => !r.example), (r) => r.messageId);
  /** By realization and carrier, then by signal, and then by receiver. */
  const results = new Map<string, Map<string, Map<string, ReceiverDelay | AnalogDelay>>>();
  // The paths of one carrier follow each other, so its key is not made for each of them.
  let last: { realization: string; carrier: string; of: Map<string, Map<string, ReceiverDelay | AnalogDelay>> } | undefined;
  const add = (realization: string, carrier: string, signal: string, all: readonly (ReceiverDelay | AnalogDelay)[]) => {
    if (last?.realization !== realization || last.carrier !== carrier) {
      const key = keyOf(realization, carrier);
      let of = results.get(key);
      if (!of) results.set(key, (of = new Map()));
      last = { realization, carrier, of };
    }
    let own = last.of.get(signal);
    if (!own) last.of.set(signal, (own = new Map()));
    for (const r of all) own.set(r.receiver, r);
  };
  for (const x of paths) add(x.realization.id, x.frame.id, x.signal.id, x.results);
  for (const x of analog) add(x.realization.id, x.channel.id, x.signal.id, x.results);
  const why = new Map(skipped.map((x) => [keyOf(x.realization.id, x.frame.id, x.signal.id), x.reason]));

  const signals: SignalDelivery[] = [];
  const unsent: Deliveries['unsent'] = [];
  const placed: Deliveries['placed'] = [];
  for (const message of p.messages) {
    // What each frame and channel of the message holds.
    const carriers = (realized.get(message.id) ?? []).flatMap((realization): Carrier[] => {
      const bus = busByName(p, realization.bus);
      if (!bus) return [];
      if (carriesChannels(bus)) return (realization.channels ?? []).map((channel) => ({ realization, bus, channel, holds: [channel.signalId] }));
      return realization.frames.map((frame) => {
        const { signalIds, ambiguous } = frameSignals(p, realization, frame);
        return { realization, bus, frame, holds: signalIds, unclear: ambiguous };
      });
    });
    const timed = new Map(carriers.map((c) => [c, results.get(keyOf(c.realization.id, (c.frame ?? c.channel)!.id))]));
    const source = sourceOf(p, message.id);
    const reached = connectionsOf(p, message.id).routes.map(({ sources, receiver, paths }) => ({ sources, receiver, by: new Set(paths.map((x) => x.realization)) }));
    for (const id of new Set(message.signalIds)) {
      const signal = signalOf.get(id);
      if (!signal) continue;
      const holding = carriers.filter((c) => c.holds.includes(id));
      placed.push({ message, signal, carriers: holding });
      if (!holding.length) unsent.push({ message, signal });
      const [bad] = signal.endToEndMs === undefined ? [] : limitFaults(signal);
      for (const { sources, receiver, by } of reached) {
        const common = { kind: 'signal' as const, message, ...(source === undefined ? {} : { source }), signal, publishers: sources, receiver };
        const here = holding.filter((c) => by.has(c.realization));
        const ends = here.filter((c) => !c.channel || c.channel.receivers.some((r) => r.device === receiver));
        if (!ends.length) {
          const unclear = !here.length && carriers.some((c) => c.unclear && by.has(c.realization));
          // A channel that has no input at the subscriber does not reach it.
          signals.push({ ...common, routes: [], state: unclear ? 'incomplete' : here.length || !by.size ? 'disconnected' : 'not carried', reasons: unclear ? ['No frame is known to carry it'] : [] });
          continue;
        }
        const routes = ends.map((c): DeliveryRoute => {
          const { realization, bus, frame, channel } = c;
          const result = timed.get(c)?.get(id)?.get(receiver);
          const at = { realization, bus, ...(frame ? { frame } : { channel }), ...(result ? { result } : {}) };
          if (bad) return { ...at, state: 'incomplete', reasons: [invalidInput(bad)] };
          if (result) { const state = stateOf(result); return { ...at, state, reasons: state === 'incomplete' ? result.missing : [] }; }
          if (signal.endToEndMs === undefined) return { ...at, state: 'no limit', reasons: [] };
          return { ...at, state: 'incomplete', reasons: [(frame && why.get(keyOf(realization.id, frame.id, id))) ?? 'No delay could be worked out'] };
        });
        signals.push({ ...common, routes, state: worst(routes.map((r) => r.state)), reasons: [...new Set(routes.flatMap((r) => r.reasons))] });
      }
    }
  }
  return { signals, unsent, placed };
}

function discreteDeliveries(p: Project): DiscreteDelivery[] {
  return p.discreteLinks.flatMap((l) => {
    const [from, to] = [deviceById(p, l.from), deviceById(p, l.to)];
    const joined = !!from && !!to && !!busByName(p, l.bus) && joins(p, from, to, l.bus).length > 0;
    return l.discretes.map((discrete): DiscreteDelivery => ({ kind: 'discrete', link: l.bus, discrete, publishers: from ? [from.id] : [], receiver: l.to, state: joined ? 'no limit' : 'disconnected' }));
  });
}

/** Deliveries that have an end-to-end limit to meet. */
export const limitedOf = (d: Deliveries) => d.signals.filter((x) => x.signal.endToEndMs !== undefined);

/** Whether each signal that has an end-to-end limit is required somewhere and every one of its deliveries is proven. */
export function provenInTime(p: Project, d: Deliveries): boolean {
  const limited = limitedOf(d);
  if (!limited.length || limited.some((x) => x.state !== 'proven')) return false;
  const asked = new Set(limited.map((x) => x.signal.id));
  const held = new Set(p.messages.flatMap((m) => m.signalIds));
  return p.signals.every((s) => s.endToEndMs === undefined || !held.has(s.id) || asked.has(s.id));
}

/** ", 1 late, 2 disconnected": the states that are there, worst first, without those left out. */
const others = (ds: Delivery[], without: DeliveryState) => ORDER.filter((s) => s !== without).flatMap((s) => { const n = ds.filter((x) => x.state === s).length; return n ? [`, ${n} ${s}`] : []; }).join('');

/** "1 of 2 required deliveries pass, 1 disconnected". The state is stored as proven; the screen does not say that word (review point 23). */
export const countText = (ds: Delivery[]) => {
  const n = ds.filter((x) => x.state === 'proven').length;
  return `${n} of ${plural(ds.length, 'required delivery', 'required deliveries')} ${n === 1 ? 'passes' : 'pass'}${others(ds, 'proven')}`;
};

/** The same for deliveries that no limit judges: "3 required deliveries without an end-to-end limit, 1 not carried" */
export const unlimitedText = (ds: Delivery[]) => `${plural(ds.length, 'required delivery', 'required deliveries')} without an end-to-end limit${others(ds, 'no limit')}`;

/**
 * Signals that need the receiver named: they arrive differently at different receivers, or do not arrive at all. In
 * the order of the list, with the receivers of each state together, worst first.
 */
export function unevenOf(d: Deliveries): { message: Message; signal: Signal; groups: { state: DeliveryState; receivers: string[] }[] }[] {
  return [...grouped(d.signals, (x) => keyOf(x.message.id, x.signal.id)).values()].flatMap((ds) => {
    const states = ORDER.filter((s) => ds.some((x) => x.state === s));
    if (states.length < 2 && !['disconnected', 'not carried'].includes(states[0])) return [];
    return [{ message: ds[0].message, signal: ds[0].signal, groups: states.map((state) => ({ state, receivers: ds.filter((x) => x.state === state).map((x) => x.receiver) })) }];
  });
}
