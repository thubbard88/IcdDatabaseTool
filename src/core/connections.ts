import type { Device, Project, Realization } from './model/types';
import { inputIsTaken } from './instances/values';
import { permits, type SeenPort } from './instances/inputPorts';
import type { InterfaceInput, Records } from './instances/types';
import { deviceById, devicesWith, realizationsOf, roleOf } from './lookup';
import { once } from './once';
import { seenAlone } from './seenAlone';
import { endpointsOf, fitting, joins, listenersOn, sendersOn, type Endpoint } from './ports';
import { busTypesInUse } from './protocols';
import { verdictIn } from './expected/source';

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

/** Results for one version of a project, and for each other that differs in nothing they rest on: a device has the same ports for each of its messages. */
interface Known {
  messages: Map<string, Connections>;
  senders: Map<Device, Map<string, Endpoint[]>>;
  listeners: Map<Device, Map<string, Endpoint[]>>;
  /** Who can send each realization, by name. */
  sending: Map<Realization, readonly string[]>;
  /** The paths to a receiver from the sources that were last asked about. */
  between: Map<string, Map<Device, { sources: readonly Device[]; paths: Path[] }>>;
}

/** By the bus types in use as well: a version can be looked at with those of another one. */
const known = once((_p: Project) => new WeakMap<object, Known>());
function knownOf(p: Project): Known {
  const byTypes = known(p);
  const types = busTypesInUse();
  let k = byTypes.get(types);
  if (!k) byTypes.set(types, (k = { messages: new Map(), senders: new Map(), listeners: new Map(), sending: new Map(), between: new Map() }));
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
  bindings: bindingsIn(r),
}));
/** By message and then by receiver. */
function bindingsIn(r: Records) {
  const out = new Map<string, Map<string, NonNullable<Records['subscriptions'][number]['bindings']>>>();
  for (const { messageId, device, bindings } of r.subscriptions) {
    if (!bindings?.length) continue;
    const own = out.get(messageId);
    if (own) own.set(device, bindings); else out.set(messageId, new Map([[device, bindings]]));
  }
  return out;
}
/**
 * A copy made with `forReading` to work out delivery on. It has no records, so that no edit starts from it, but which
 * ports and paths are chosen is in them. This gives it those of the project it was made from.
 */
export const withRecordsOf = (p: Project, copy: Project): Project => (p.records ? { ...copy, records: p.records } : copy);

const bindingsOf = (p: Project, messageId: string, d: Device) => p.records && chosen(p.records).bindings.get(messageId)?.get(d.uid ?? d.id);
/** Whether the paths that count for a receiver are named, so that its wiring alone does not decide. */
export const pathsNamed = (p: Project, messageId: string, d: Device): boolean => !!bindingsOf(p, messageId, d);
/** Whether a realization leaves by a port that is named. */
export const portNamed = (p: Project, r: Realization): boolean => !!p.records && chosen(p.records).ports.has(r.id);

/** The inputs of every interface revision, what each receiver has at which, and what a message is. */
const inputsIn = once((r: Records) => {
  const sources = new Map<string, Records['subscriptions']>();
  for (const s of r.subscriptions) { const own = sources.get(s.device); if (own) own.push(s); else sources.set(s.device, [s]); }
  return {
    revisions: new Map(r.interfaces.flatMap((x) => x.revisions.map((y) => [y.id, y.inputs] as const))),
    definitions: new Map(r.messages.map((m) => [m.id, m.definition])), sources,
  };
});
/**
 * The inputs at which a receiver takes a message, by its interface: the one its subscription names. For a message that it
 * does not subscribe to yet, those that could. Undefined where no interface says it, and then any port will do.
 */
function inputsFor(p: Project, messageId: string, d: Device): InterfaceInput[] | undefined {
  if (!p.records || d.interfaceRevision === undefined) return undefined;
  const { revisions, definitions, sources } = inputsIn(p.records);
  const inputs = revisions.get(d.interfaceRevision);
  if (!inputs) return undefined;
  const mine = sources.get(d.uid ?? d.id) ?? [];
  const here = mine.filter((s) => s.messageId === messageId);
  const accepting = () => inputs.filter((i) => definitions.has(messageId) && verdictIn(p, i, d, messageId).accepted);
  const free = (xs: InterfaceInput[]) => { const open = xs.filter((i) => !inputIsTaken(mine.filter((s) => s.input === i.id))); return open.length ? open : xs; };
  const found = here.length ? inputs.filter((i) => here.some((s) => s.input === i.id)) : free(accepting());
  return found.length ? found : undefined;
}
/** Whether the interface of a receiver lets this message in at this port. */
const letsIn = (p: Project, messageId: string, d: Device, e: Endpoint): boolean => inputsFor(p, messageId, d)?.some((i) => permits(i, e)) ?? true;

const portId = (d: Device, e: Endpoint) => (e.index === undefined ? undefined : d.ports[e.index].id);


/** Whether a device may send a realization by this port. Its publisher can have named one, and then no other takes its place. */
export function sendsBy(p: Project, d: Device, e: Endpoint, r: Realization): boolean {
  const port = p.records && chosen(p.records).ports.get(r.id);
  return port === undefined || roleOf(p, r.messageId, d.id) !== 'P' || portId(d, e) === port;
}
/** Whether a device may receive a realization by this port: its input takes it there, and with paths named for it, only those count. */
export function takesBy(p: Project, d: Device, e: Endpoint, r: Realization): boolean {
  if (!letsIn(p, r.messageId, d, e)) return false;
  const named = bindingsOf(p, r.messageId, d);
  return !named || named.some((b) => b.realizationId === r.id && b.port === portId(d, e));
}

const outputs = (p: Project, k: Known, d: Device, r: Realization): Endpoint[] =>
  portsOf(k.senders, d, r.bus, () => sendersOn(p, d, r.bus)).filter((e) => sendsBy(p, d, e, r));

/** Each pair of ports that takes a realization from one of these sources to this receiver: the wiring joins them, and no port or path that is named rules them out. */
export function pairsBetween(project: Project, messageId: string, sources: readonly Device[], receiver: Device): { realization: Realization; from: Endpoint; to: Endpoint }[] {
  const p = seenAlone(project);
  const k = knownOf(p);
  return realizationsOf(p, messageId).flatMap((realization) => {
    const { bus } = realization;
    const listeners = portsOf(k.listeners, receiver, bus, () => listenersOn(p, receiver, bus)).filter((e) => takesBy(p, receiver, e, realization));
    return listeners.length ? sources.flatMap((d) => fitting(outputs(p, k, d, realization), listeners)).map((x) => ({ realization, from: x.from, to: x.to })) : [];
  });
}

/** The ports of a receiver that an input lists, or what it lists where the LRU has no such port. */
function portsNamed(p: Project, d: Device, i: InterfaceInput): SeenPort[] {
  const own = endpointsOf(p, d).filter((e) => e.portId !== undefined && !e.missing && i.ports.includes(e.portId));
  return own.length ? own.map((e) => ({ name: e.name, bus: e.bus })) : i.ports.map((name) => ({ name, bus: '' }));
}

/** Port pairs that a bus joins, whether or not the message is on it yet: `joins`, of those that the input of the receiver takes. */
export const joinsFor = (p: Project, from: Device, to: Device, bus: string, messageId: string): { from: Endpoint; to: Endpoint }[] =>
  joins(p, from, to, bus, messageId).filter((x) => letsIn(p, messageId, to, x.to));

/** Ports that a message would arrive at and may not. */
export interface WrongPort { input: string; named: string[]; takes: SeenPort[]; at: SeenPort[] }
/** What the wiring does with a message at one receiver, whether or not that reads it. */
export interface Reach {
  /** Buses that its publisher sends it on. */
  on: string[];
  /** Those of them that bring it to a port where it is taken. */
  by: string[];
  /** It is only at ports that the input does not take. */
  wrong?: WrongPort;
}
function reachOf(p: Project, messageId: string, d: Device, inputs: InterfaceInput[] | undefined): Reach {
  const sent = connectionsOf(p, messageId).sent.filter((x) => x.senders.length);
  const pairs = sent.flatMap((x) => fitting(x.senders, listenersOn(p, d, x.bus)).map(({ to }) => ({ bus: x.bus, to })));
  const right = inputs ? pairs.filter((x) => inputs.some((i) => permits(i, x.to))) : pairs;
  const reach = { on: [...new Set(sent.map((x) => x.bus))], by: [...new Set(right.map((x) => x.bus))] };
  if (!inputs || !pairs.length || right.length) return reach;
  const at = [...new Map(pairs.map(({ to }) => [`${to.name}/${to.bus}`, { name: to.name, bus: to.bus }])).values()];
  const own = endpointsOf(p, d).filter((e) => !e.missing && inputs.some((i) => e.portId !== undefined && i.ports.includes(e.portId)));
  return { ...reach, wrong: { input: inputs.map((i) => i.name).join(' or '), named: inputs.flatMap((i) => i.ports), takes: own.map((e) => ({ name: e.name, bus: e.bus })), at } };
}
/** What would become of a message that a receiver is to read at this input, for a choice that is not made yet. */
export function reachAt(p: Project, messageId: string, receiver: string, input: InterfaceInput | undefined): Reach {
  const d = deviceById(p, receiver);
  return d ? reachOf(p, messageId, d, input && [input]) : { on: [], by: [] };
}

/** Where a message is only at ports of a receiver that its input does not take: which input, what it takes and where it would arrive. */
export function wrongPort(p: Project, messageId: string, receiver: string): WrongPort | undefined {
  const d = deviceById(p, receiver);
  const inputs = d && inputsFor(p, messageId, d);
  return d && inputs ? reachOf(p, messageId, d, inputs).wrong : undefined;
}

/** Why two ports on one bus do not pass a message on, although they could: a port or a path is named that is not this one. */
export function barred(p: Project, messageId: string, from: Endpoint, to: Endpoint, bus: string): { reason: string; step: string } | undefined {
  const [d, receiver] = [deviceById(p, from.device), deviceById(p, to.device)];
  if (!d || !receiver) return undefined;
  if (!letsIn(p, messageId, receiver, to)) {
    const inputs = inputsFor(p, messageId, receiver)!;
    const ports = [...new Set(inputs.flatMap((i) => portsNamed(p, receiver, i).map((x) => x.name)))];
    return { reason: `${receiver.id} takes it for ${inputs.map((i) => i.name).join(' or ')} at ${ports.join(' or ')} only.`, step: `Wire that port to ${bus}.` };
  }
  const on = realizationsOf(p, messageId).filter((r) => r.bus === bus);
  // One that is still to be made has no port yet, and no path named for it.
  if (on.length ? !on.some((r) => takesBy(p, receiver, to, r)) : bindingsOf(p, messageId, receiver)) return { reason: `${receiver.id} takes it only by the paths chosen for it.`, step: 'Choose one that works.' };
  if (!on.length || on.some((r) => sendsBy(p, d, from, r) && takesBy(p, receiver, to, r))) return undefined;
  const ports = [...new Set(on.map((r) => { const id = chosen(p.records!).ports.get(r.id); return d.ports.find((x) => x.id === id)?.name ?? id; }))];
  return { reason: `${d.id} sends it on ${bus} by ${ports.join(' and ')} only.`, step: `Wire that port to ${bus}, or choose another for it.` };
}

/** The realizations that bring a message from any of these sources to this receiver, whatever Routing says about them. Callers share the result and must not change it. */
export function pathsBetween(project: Project, messageId: string, sources: readonly Device[], receiver: Device): Path[] {
  const p = seenAlone(project);
  const { between } = knownOf(p);
  let own = between.get(messageId);
  if (!own) between.set(messageId, (own = new Map()));
  const had = own.get(receiver);
  if (had && had.sources.length === sources.length && sources.every((d, i) => d === had.sources[i])) return had.paths;
  const paths = new Map<Realization, Path>();
  for (const { realization, from, to } of pairsBetween(p, messageId, sources, receiver)) {
    const path = paths.get(realization) ?? { realization, bus: realization.bus, from: [], to: [] };
    paths.set(realization, path);
    if (!path.from.includes(from)) path.from.push(from);
    if (!path.to.includes(to)) path.to.push(to);
  }
  const made = [...paths.values()];
  own.set(receiver, { sources, paths: made });
  return made;
}

/** Every connection of a message. Callers share the result and must not change it. */
export function connectionsOf(project: Project, messageId: string): Connections {
  const p = seenAlone(project);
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

/** Everyone who can send this realization, by name. Of two devices with one name the first counts, as in deviceById. Callers share the result and must not change it. */
export function sendersOf(project: Project, r: Realization): readonly string[] {
  const p = seenAlone(project);
  const { sending } = knownOf(p);
  let names = sending.get(r);
  if (!names) sending.set(r, (names = devicesWith(p, r.messageId, 'P').map((d) => d.id).filter((id) => sentBy(p, r.messageId, id).some((x) => isOf(r)({ realization: x })))));
  return names;
}

/** The realizations a device sends a message with. */
export function sentBy(project: Project, messageId: string, device: string): Realization[] {
  const p = seenAlone(project);
  const d = deviceById(p, device);
  if (!d || roleOf(p, messageId, device) !== 'P') return [];
  const k = knownOf(p);
  return connectionsOf(p, messageId).sent.filter((x) => outputs(p, k, d, x.realization).length).map((x) => x.realization);
}
