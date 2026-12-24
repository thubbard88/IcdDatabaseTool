import type { Device, Project, Realization } from '../model/types';
import type { Records } from './instances/types';
import { deviceById, devicesWith, realizationsOf, roleOf } from './lookup';
import { once } from './once';
import { fitting, listenersOn, sendersOn, type Endpoint } from './ports';
import { busTypesInUse } from './protocols';

/**
 * Which connections there are: the one place that puts together who publishes a
 * message, what it goes out on and whom it reaches. Whoever needs that asks
 * here, and does not work it out from roles and buses again. Whether two ports
 * fit is still decided in ports.ts.
 *
 * Everything goes by the ID of the message and by its realizations. Names and
 * buses do not tell connections apart: a message can be on one bus twice.
 */

/** One realization that brings a message to a receiver. The port it leaves from says which source it is from. */
export interface Path {
  realization: Realization;
  bus: string;
  /** Ports that can send it to one of those in `to`, of every source that reaches the receiver this way. */
  from: Endpoint[];
  to: Endpoint[];
}

/** What Routing asks for: this receiver gets this message. It is there whether or not anything delivers it. */
export interface Route {
  messageId: string;
  /** Normally one. None or several where Routing says so. Nobody may take the first of several. */
  sources: string[];
  receiver: string;
  /** Empty: nothing delivers it. */
  paths: Path[];
}

/** One realization of a message as it goes out on a bus, whoever listens. */
export interface Transmission {
  messageId: string;
  realization: Realization;
  bus: string;
  /** Ports of its sources that can send there. Empty: nobody can. */
  senders: Endpoint[];
}

/** Examples are in neither list. */
export interface Connections {
  /** One for each receiver, in the order of the project. */
  routes: Route[];
  /** One for each realization, also when nobody can send it. */
  sent: Transmission[];
}

/** Results for one version of a project: a device has the same ports for each of its messages. */
interface Known {
  messages: Map<string, Connections>;
  senders: Map<Device, Map<string, Endpoint[]>>;
  listeners: Map<Device, Map<string, Endpoint[]>>;
}

/** By the bus types in use as well: a version can be looked at with those of another one. */
const known = once((_p: Project) => new WeakMap<object, Known>());
function knownOf(p: Project): Known {
  const byTypes = known(p);
  const types = busTypesInUse();
  let k = byTypes.get(types);
  if (!k) byTypes.set(types, (k = { messages: new Map(), senders: new Map(), listeners: new Map() }));
  return k;
}

function portsOf(kept: Known['senders'], d: Device, bus: string, find: () => Endpoint[]): Endpoint[] {
  let own = kept.get(d);
  if (!own) kept.set(d, (own = new Map()));
  let ports = own.get(bus);
  if (!ports) own.set(bus, (ports = find()));
  return ports;
}

/** What the records say of a path beyond the wiring: the port a transmission leaves by, and the paths that count for a receiver. */
const chosen = once((r: Records) => ({
  ports: new Map(r.realizations.flatMap((x) => (x.port === undefined ? [] : [[x.id, x.port] as const]))),
  bindings: new Map(r.subscriptions.flatMap((s) => (s.bindings?.length ? [[JSON.stringify([s.messageId, s.device]), s.bindings] as const] : []))),
}));
/** Whether the paths that count for a receiver are named, so that its wiring alone does not decide. */
export const pathsNamed = (p: Project, messageId: string, d: Device): boolean => !!p.records && chosen(p.records).bindings.has(JSON.stringify([messageId, d.uid ?? d.id]));
/** Whether a realization leaves by a port that is named. */
export const portNamed = (p: Project, r: Realization): boolean => !!p.records && chosen(p.records).ports.has(r.id);
const portId = (d: Device, e: Endpoint) => (e.index === undefined ? undefined : d.ports[e.index].id);

/** The ports a device can send a realization by. Its publisher can have named one, and then no other takes its place. */
function outputs(p: Project, k: Known, d: Device, r: Realization): Endpoint[] {
  const all = portsOf(k.senders, d, r.bus, () => sendersOn(p, d, r.bus));
  const port = p.records && chosen(p.records).ports.get(r.id);
  return port === undefined || roleOf(p, r.messageId, d.id) !== 'P' ? all : all.filter((e) => portId(d, e) === port);
}
/** The ports a device can receive a realization by. With paths named for it, only those count. */
function inputs(p: Project, k: Known, d: Device, r: Realization): Endpoint[] {
  const all = portsOf(k.listeners, d, r.bus, () => listenersOn(p, d, r.bus));
  const named = p.records && chosen(p.records).bindings.get(JSON.stringify([r.messageId, d.uid ?? d.id]));
  return named ? all.filter((e) => named.some((b) => b.realizationId === r.id && b.port === portId(d, e))) : all;
}

/** The realizations that bring a message from any of these sources to this receiver, whatever Routing says about them. */
export function pathsBetween(p: Project, messageId: string, sources: Device[], receiver: Device): Path[] {
  const k = knownOf(p);
  return realizationsOf(p, messageId).flatMap((realization): Path[] => {
    const { bus } = realization;
    const listeners = inputs(p, k, receiver, realization);
    if (!listeners.length) return [];
    const pairs = sources.flatMap((d) => fitting(outputs(p, k, d, realization), listeners));
    return pairs.length ? [{ realization, bus, from: [...new Set(pairs.map((x) => x.from))], to: [...new Set(pairs.map((x) => x.to))] }] : [];
  });
}

/** Every connection of a message. Callers share the result and must not change it. */
export function connectionsOf(p: Project, messageId: string): Connections {
  const k = knownOf(p);
  const have = k.messages.get(messageId);
  if (have) return have;
  const from = devicesWith(p, messageId, 'P');
  const sources = from.map((d) => d.id);
  const made: Connections = {
    // Of two receivers with one name the first counts for both, as in deviceById.
    routes: devicesWith(p, messageId, 'S').map(({ id }) => ({ messageId, sources, receiver: id, paths: pathsBetween(p, messageId, from, deviceById(p, id)!) })),
    sent: realizationsOf(p, messageId).map((realization) => ({
      messageId, realization, bus: realization.bus, senders: from.flatMap((d) => outputs(p, k, d, realization)),
    })),
  };
  k.messages.set(messageId, made);
  return made;
}

/** The bus counts too, because a damaged project can have an ID twice. */
const isOf = (r: Realization) => (x: { realization: Realization }) => x.realization.id === r.id && x.realization.bus === r.bus;

/** What brings a message to one of its receivers. Empty also for a device that does not subscribe to it. */
export const pathsTo = (p: Project, messageId: string, receiver: string): Path[] =>
  connectionsOf(p, messageId).routes.find((x) => x.receiver === receiver)?.paths ?? [];

/** Receivers that a realization brings its message to. An example brings it to nobody. */
export const receiversOf = (p: Project, r: Realization): string[] =>
  connectionsOf(p, r.messageId).routes.filter((x) => x.paths.some(isOf(r))).map((x) => x.receiver);

/** Whether anyone who publishes the message can send it with this realization. */
export const isSent = (p: Project, r: Realization): boolean => connectionsOf(p, r.messageId).sent.some((x) => isOf(r)(x) && x.senders.length > 0);

/** Everyone who can send this realization, by name. Of two devices with one name the first counts, as in deviceById. */
export const sendersOf = (p: Project, r: Realization): string[] =>
  devicesWith(p, r.messageId, 'P').map((d) => d.id).filter((id) => sentBy(p, r.messageId, id).some((x) => isOf(r)({ realization: x })));

/** The realizations a device sends a message with. */
export function sentBy(p: Project, messageId: string, device: string): Realization[] {
  const d = deviceById(p, device);
  if (!d || roleOf(p, messageId, device) !== 'P') return [];
  const k = knownOf(p);
  return connectionsOf(p, messageId).sent.filter((x) => outputs(p, k, d, x.realization).length).map((x) => x.realization);
}
