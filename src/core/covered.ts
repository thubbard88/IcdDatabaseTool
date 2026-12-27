import { conversionOf } from './analog';
import { emptyProject } from './model/empty';
import type { AnalogChannel, Bus, Device, Frame, Project, Signal } from './model/types';
import type { DeliveryRoute, DeliveryState } from './deliveries';
import { codeSpan, representable } from './encoding';
import { placeOf } from './frames';
import { isNumeric } from './newSignal';
import { once } from './once';
import { withBusTypes } from './protocols';
import { deviceById } from './lookup';
import { list } from './routing';
import { deliveriesOf } from './shared';
import { namedDesign } from './stored/names';
import { readDesign, type AnyDesign } from './stored/records';
import { delayText } from './timing';
import { DELIVERY_VERDICT, worstVerdict, type Verdict } from './verdict';

/**
 * What a version of the design covers: each signal at each LRU that asks for it, by which ways it gets there and how far
 * that is verified. Everything is found by permanent IDs, so two versions can be held against each other whatever was
 * renamed or put in another order between them. It judges nothing itself: the words come from the deliveries.
 */

/** One way of a signal to a receiver: a transmission that brings it, or a message that should and does not. */
export interface Way {
  /** Realization.id, or Message.id for one that does not arrive. */
  key: string;
  arrives: boolean;
  messageId: string;
  /** Bus.id */
  bus: string;
  busName: string;
  /** Who sends it, by permanent ID. */
  senders: string;
  routes: DeliveryRoute[];
}
/** One signal at one receiver, by all messages that are to bring it. */
export interface Covered {
  signal: Signal;
  /** Permanent ID of the LRU. */
  receiver: string;
  name: string;
  /** Message.id of each that the receiver asks for. */
  messages: string[];
  ways: Way[];
  /** As Health has it for the end-to-end limit. */
  verdict: Verdict;
  state: DeliveryState;
  /** The delay that the verdict is of, in words, and as a number where it is whole. */
  delay?: string;
  delayMs?: number;
  /** Where that delay is shown. */
  route?: DeliveryRoute;
}
export interface Coverage {
  project: Project;
  signals: Map<string, Signal>;
  /** By permanent ID. */
  devices: Map<string, Device>;
  buses: Map<string, Bus>;
  /** By `coveredKey`. */
  deliveries: Map<string, Covered>;
}

export const coveredKey = (signalId: string, receiver: string) => `${signalId}/${receiver}`;
export const uidOf = (p: Project, name: string): string => deviceById(p, name)?.uid ?? name;
/** Of two records with one ID the first counts, as everywhere. */
const first = <T,>(all: readonly T[], key: (x: T) => string) => new Map([...all].reverse().map((x) => [key(x), x] as const));

/** Worst first: what the verdict of several messages is of. */
const RANK: readonly Verdict[] = ['Failed', 'Unassessed', 'Estimated', 'Verified', 'N/A'];

export const coverageOf = once((p: Project): Coverage => withBusTypes(p.busTypes, () => {
  const deliveries = new Map<string, Covered>();
  const busId = new Map(p.buses.map((b) => [b.name, b.id || b.name]));
  const uids = new Map(p.devices.map((d) => [d.id, uidOf(p, d.id)]));
  const uid = (name: string) => uids.get(name) ?? name;
  for (const d of deliveriesOf(p).signals) {
    const receiver = uid(d.receiver);
    const key = coveredKey(d.signal.id, receiver);
    const verdict: Verdict = d.signal.endToEndMs === undefined ? 'N/A' : DELIVERY_VERDICT[d.state];
    const senders = d.publishers.map(uid).sort().join('+');
    const ways = new Map<string, Way>();
    for (const r of d.routes) {
      const had = ways.get(r.realization.id);
      if (had) had.routes.push(r);
      else ways.set(r.realization.id, { key: r.realization.id, arrives: true, messageId: d.message.id, bus: busId.get(r.bus.name) ?? r.bus.name, busName: r.bus.name, senders, routes: [r] });
    }
    if (!ways.size) ways.set(d.message.id, { key: d.message.id, arrives: false, messageId: d.message.id, bus: '', busName: '', senders, routes: [] });
    const route = d.routes.filter((r) => r.state === d.state).sort((a, b) => (b.result?.knownDelayMs ?? Infinity) - (a.result?.knownDelayMs ?? Infinity))[0];
    const result = route?.result;
    const own: Covered = {
      signal: d.signal, receiver, name: d.receiver, messages: [d.message.id], ways: [...ways.values()], verdict, state: d.state,
      ...(route ? { route } : {}), ...(result ? { delay: delayText(result) } : {}), ...(result && result.status !== 'incomplete' && result.knownDelayMs !== undefined ? { delayMs: result.knownDelayMs } : {}),
    };
    const had = deliveries.get(key);
    if (!had) { deliveries.set(key, own); continue; }
    const lead = RANK.indexOf(own.verdict) < RANK.indexOf(had.verdict) || (own.verdict === had.verdict && (own.delayMs ?? 0) > (had.delayMs ?? 0)) ? own : had;
    deliveries.set(key, { ...lead, messages: [...had.messages, ...own.messages], ways: [...had.ways, ...own.ways], verdict: worstVerdict([had.verdict, own.verdict]) });
  }
  return { project: p, signals: first(p.signals, (s) => s.id), devices: first(p.devices, (d) => d.uid ?? d.id), buses: first(p.buses, (b) => b.id || b.name), deliveries };
}));

/**
 * A design by itself as a project, in its own names and with nothing of the working copy in it. For a baseline of any
 * form, or the last commit.
 */
export const projectOf = once((d: AnyDesign): Project => {
  if ('committed' in d) return d;
  const design = readDesign(d);
  // Its own rule on requirement IDs or none, never that of a new project.
  const { requirementIds: _ids, ...none } = emptyProject();
  return { ...none, ...namedDesign(design), committed: design } as Project;
});

function stepIn(frame: Frame, s: Signal, like: Signal): number | undefined {
  const place = placeOf(frame.layout, s.id);
  if (!frame.layout || !place?.code || place.code.scale === 0) return undefined;
  const { width } = codeSpan(frame.layout, place.field, place.code);
  const holds = width > 0 ? representable(place.code, width) : undefined;
  // The step of a float depends on the value, so both versions are asked at the same ones.
  return holds && Math.max(holds.step(like.min ?? 1), holds.step(like.max ?? 1));
}
function stepAt(c: AnalogChannel, receiver: string): number | undefined {
  const ends = [c.source, ...c.receivers.filter((r) => r.device === receiver)].filter((e) => e.kind === 'converter');
  const steps = ends.map((e) => conversionOf(c, e)?.step);
  return steps.length && steps.every((x) => x !== undefined) ? Math.max(...steps) : undefined;
}
/** The coarsest step in which a way brings the signal, at the bounds of `like`. Undefined where that is not a number or not known. */
export function stepOf(c: Covered, w: Way, like: Signal): number | undefined {
  if (!isNumeric(c.signal.type) || !w.routes.length) return undefined;
  const steps = w.routes.map((r) => (r.frame ? stepIn(r.frame, c.signal, like) : stepAt(r.channel!, c.name)));
  return steps.every((x) => x !== undefined) ? Math.max(...steps) : undefined;
}

/** What became of a delivery, to put after "this delivery", or after "it" with `now`. */
export function toldOf(c: Covered, now = false): string {
  const [took, had, was, fails] = now ? ['takes', 'has', 'is', ' and fails'] : ['took', 'had', 'was', ' and failed'];
  const failed = c.verdict === 'Failed' ? fails : '';
  if (!c.ways.some((w) => w.arrives)) return `${now ? 'does' : 'did'} not arrive${failed}`;
  if (c.state === 'overloaded') return `${had} no finite delay${failed}`;
  const delay = c.delay && `${took} ${c.delay[0].toLowerCase()}${c.delay.slice(1)}`.replace(', by estimate', ' by estimate');
  switch (c.verdict) {
    case 'Failed': return `${delay}${failed}`;
    case 'Verified': return `${delay} and ${was} verified`;
    case 'Estimated': return `${delay?.replace(/,? by estimate$/, '')}, which ${was} within the limit by estimate only`;
    case 'Unassessed': return `${delay ? `${delay} and ` : ''}${now ? 'cannot' : 'could not'} be assessed`;
    case 'N/A': return `${delay ?? (now ? 'arrives' : 'arrived')}, with no limit to hold it against`;
  }
}
/** The same in few words, for a value before or after. */
export const shortOf = (c: Covered): string => (!c.ways.some((w) => w.arrives) ? `${c.verdict}, does not arrive` : [c.verdict, c.state === 'overloaded' ? 'no finite delay' : c.delay].filter(Boolean).join(', '));
/** On which buses it arrives, by name. */
export const arrivesOn = (c: Covered): string => list([...new Set(c.ways.filter((w) => w.arrives).map((w) => w.busName))]);
