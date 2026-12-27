import type { Project } from '../../core/model/types';
import type { BusStart } from './addBus';
import { allReceivers, messageIdOf, publisherOf, withLogical, type Logical, type Problem } from './addSignal';
import { evaluateRoute, type Connection, type Rejection } from '../../core/interfaces';
import { pinFaults, portKey, withStaged, type StagedEdit } from '../../core/hardware';
import { joinsFor } from '../../core/connections';
import { endpointsOf, gaps, portLabel, typeOf, variantAsked, type Endpoint } from '../../core/ports';
import { carriesFrames } from '../../core/protocols';
import { deviceById, list, messageById, realizationsOf, severalPublishers } from '../../core/routing';
import { barredReceivers, refusal } from '../../core/subscribeGuard';

/**
 * Step 3: can the publisher reach each receiver over a bus? This is about the
 * hardware only. A compatible route delivers nothing until a field is assigned.
 */

export interface Routed extends Logical {
  staged: StagedEdit[];
  /** Buses chosen for each receiver. One left out follows the proposal. */
  routes: Record<string, string[]>;
  /** The bus this was started from, proposed before others. */
  prefer?: string;
}

export type RouteResult = 'Compatible' | 'Definition missing' | 'Wiring missing' | 'Incompatible';

export const RESULT_MEANING: Record<RouteResult, string> = {
  Compatible: 'Both ends are wired to the same bus and their defined capabilities fit it.',
  'Definition missing': 'Something the check needs has not been defined, so the route is not known to work.',
  'Wiring missing': 'Compatible ports exist, but they are not all wired.',
  Incompatible: 'What is defined rules out every route as things stand.',
};

export interface RouteOption {
  bus: string;
  from: Endpoint;
  to: Endpoint;
  /** The message is already sent on this bus. */
  carries: boolean;
}

/** Where to go to complete a route. */
export type SetupTarget =
  | { screen: 'lru'; device: string }
  | { screen: 'connect'; receiver: string }
  | { screen: 'bus'; receiver: string; bus?: string };

export interface ReceiverRoute {
  receiver: string;
  result: RouteResult;
  /** One for each bus that works. */
  options: RouteOption[];
  chosen: string[];
  /** Ways to complete the wiring. None is made without being asked for. */
  connections: Connection[];
  /** Why it is not compatible, most useful first. */
  reasons: string[];
  rejected: Rejection[];
  setup?: SetupTarget;
  /** Why it cannot be a receiver, whatever the route. The review leaves it out for the same reason. */
  barred?: string;
}

/** Things about an LRU that nobody has defined. */
function undefinedIn(p: Project, id: string): string[] {
  const d = deviceById(p, id);
  if (!d) return [`${id} is not in the project yet.`];
  const type = typeOf(p, d);
  if (!type) return [d.typeId ? `${id} refers to an LRU type that does not exist.` : `${id} has no LRU type, so what its ports can do is not known.`];
  return type.ports.length ? [] : [`${type.name}, the LRU type of ${id}, lists no ports.`];
}

function evaluate(p: Project, d: Routed, receiver: string): Omit<ReceiverRoute, 'chosen'> {
  const publisher = publisherOf(p, d);
  const messageId = messageIdOf(d);
  const none = { receiver, options: [], connections: [], rejected: [] };
  const message = messageById(p, messageId);
  const several = message && severalPublishers(p, message);
  if (several) return { ...none, result: 'Definition missing', reasons: [several] };
  for (const id of [publisher, receiver]) {
    const open = undefinedIn(p, id);
    if (open.length) return { ...none, result: 'Definition missing', reasons: open, setup: { screen: 'lru', device: id } };
  }
  const [from, to] = [deviceById(p, publisher)!, deviceById(p, receiver)!];
  const on = new Set(realizationsOf(p, messageId).map((r) => r.bus));
  const options: RouteOption[] = [];
  const open: { text: string; setup: SetupTarget }[] = [];
  const pins: string[] = [];
  for (const bus of p.buses.filter(carriesFrames)) {
    const good: RouteOption[] = [];
    const here: typeof open = [];
    for (const pair of joinsFor(p, from, to, bus.name, messageId)) {
      const lacking = ([[pair.from, pair.to], [pair.to, pair.from]] as const).flatMap(([e, other]) => {
        const what = gaps(e, variantAsked(e, other, bus));
        return what.length ? [{ text: `${portLabel(e)}: ${list(what)} not defined.`, setup: { screen: 'lru' as const, device: e.device } }] : [];
      });
      const clash = [pair.from, pair.to].flatMap((e) => pinFaults(p, e));
      if (lacking.length) here.push(...lacking);
      else if (clash.length) pins.push(...clash);
      else if (!bus.bitRate) here.push({ text: `${bus.name} has no bit rate.`, setup: { screen: 'bus', receiver, bus: bus.name } });
      else good.push({ bus: bus.name, ...pair, carries: on.has(bus.name) });
    }
    if (good.length) options.push(good[0]);
    else open.push(...here);
  }
  const e = evaluateRoute(p, messageId, receiver);
  if (options.length) return { receiver, result: 'Compatible', options, connections: [], reasons: [], rejected: e.rejected };

  // Pairs already on one bus have been judged above; what is left needs a wire, and maybe a bus.
  const toWire = e.connections.filter((c) => !(c.from.bus && c.from.bus === c.to.bus) && ![c.from, c.to].some((x) => pinFaults(p, x).length));
  const wiring = toWire.filter((c) => !c.newBus);
  const rest = { receiver, options, rejected: e.rejected };
  if (wiring.length) {
    const loose = [...new Set(wiring.flatMap((c) => [c.from, c.to]).filter((x) => !x.bus).map(portLabel))];
    return { ...rest, result: 'Wiring missing', connections: wiring, reasons: [`${list(loose)} ${loose.length === 1 ? 'is' : 'are'} available but not connected.`], setup: { screen: 'connect', receiver } };
  }
  if (open.length) return { ...rest, result: 'Definition missing', connections: [], reasons: [...new Set(open.map((x) => x.text))], setup: open[0].setup };
  if (toWire.length) return { ...rest, result: 'Definition missing', connections: toWire, reasons: ['Compatible ports are free at both ends, but no bus in the project suits them.'], setup: { screen: 'bus', receiver } };
  if (e.unknown.length) {
    const about = [publisher, receiver].find((id) => endpointsOf(p, deviceById(p, id)!).some((x) => gaps(x).length));
    return { ...rest, result: 'Definition missing', connections: [], reasons: [...new Set(e.unknown)], setup: { screen: 'lru', device: about ?? receiver } };
  }
  const pairs = e.rejected.filter((x) => x.option.includes(' to '));
  const reasons = [...new Set([...pins, ...[...pairs, ...e.rejected].map((x) => x.reason)])];
  return { ...rest, result: 'Incompatible', connections: [], reasons: reasons.length ? reasons : [`${publisher} and ${receiver} have no ports that fit each other.`] };
}

/** Fewest buses that reach everyone, starting with those the message is on. A proposal: any choice made replaces it. */
function propose(routes: Omit<ReceiverRoute, 'chosen'>[], prefer?: string): Record<string, string> {
  const out: Record<string, string> = {};
  let left = routes.filter((r) => r.options.length);
  while (left.length) {
    const buses = [...new Set(left.flatMap((r) => r.options.map((o) => o.bus)))];
    const score = (bus: string) => {
      const hits = left.flatMap((r) => r.options.filter((o) => o.bus === bus));
      return (hits.some((o) => o.carries) ? 10_000 : 0) + (bus === prefer ? 5000 : 0) + hits.length;
    };
    const best = buses.reduce((a, b) => (score(b) > score(a) ? b : a));
    for (const r of left) if (r.options.some((o) => o.bus === best)) out[r.receiver] = best;
    left = left.filter((r) => !out[r.receiver]);
  }
  return out;
}

export interface RouteCheck {
  /** The project the check was made in: staged hardware, the message and its roles, but no new field. */
  project: Project;
  routes: ReceiverRoute[];
  /** Buses the signal has to be put on, in project order. */
  buses: string[];
  staged: { index: number; text: string }[];
}

/** `before` is the project without the draft, where `base` has a part of it already: only a receiver that is new can be refused. */
export function checkRoutes(base: Project, d: Routed, before = base): RouteCheck {
  const { project: hardware, problems } = withStaged(base, d.staged);
  const project = withLogical(hardware, d);
  const found = allReceivers(base, d).map((r) => evaluate(project, d, r));
  const proposal = propose(found, d.prefer);
  const barred = new Map(barredReceivers(before, project).map((x) => [x.device, refusal(x)]));
  const routes = found.map((r): ReceiverRoute => {
    const own = d.routes[r.receiver];
    const chosen = own ? own.filter((b) => r.options.some((o) => o.bus === b)) : proposal[r.receiver] ? [proposal[r.receiver]] : [];
    const no = barred.get(r.receiver);
    return { ...r, chosen, ...(no === undefined ? {} : { barred: no }) };
  });
  const wanted = new Set(routes.flatMap((r) => r.chosen));
  return { project, routes, buses: project.buses.map((b) => b.name).filter((b) => wanted.has(b)), staged: problems };
}

/** What a new bus for a receiver starts with: what the ports at both ends ask for, and the ports of other receivers that need it too. */
export function busWanted(check: RouteCheck, receiver: string): BusStart | undefined {
  const c = check.routes.find((r) => r.receiver === receiver)?.connections.find((x) => x.newBus);
  if (!c?.newBus) return undefined;
  const others = check.routes.flatMap((r) => (r.receiver === receiver ? [] : r.connections.find((x) => x.newBus?.protocol === c.newBus!.protocol && portKey(x.from) === portKey(c.from)) ?? []));
  return { ...c.newBus, wires: [c.from, c.to, ...others.map((x) => x.to)].map((e) => ({ device: e.device, port: portKey(e) })) };
}

export function routeProblems(base: Project, d: Routed, check: RouteCheck = checkRoutes(base, d)): Problem[] {
  return [
    ...check.staged.map((x) => ({ field: `staged-${x.index}`, text: `A staged definition no longer fits: ${x.text}` })),
    ...check.routes.flatMap((r): Problem[] => {
      const field = `route-${r.receiver}`;
      if (r.result !== 'Compatible') return [{ field, text: `${r.receiver}: ${r.result.toLowerCase()}. ${r.reasons[0] ?? ''}`.trim() }];
      if (r.chosen.length) return [];
      const lost = (d.routes[r.receiver] ?? []).filter((b) => !r.options.some((o) => o.bus === b));
      return [{ field, text: lost.length ? `${r.receiver}: ${list(lost)} no longer reaches it. Choose another bus.` : `Choose a bus for ${r.receiver}.` }];
    }),
  ];
}

/** Realizations of the message that will not carry the signal, because no receiver was given their bus. */
export function leftOut(check: RouteCheck, d: Logical): { bus: string; id: string }[] {
  const id = messageIdOf(d);
  return messageById(check.project, id) ? realizationsOf(check.project, id).filter((r) => !check.buses.includes(r.bus)).map((r) => ({ bus: r.bus, id: r.id })) : [];
}
