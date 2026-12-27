import type { Device, DeviceType, Port, PortType, Project, Protocol } from '../../core/model/types';
import { applyAssignment, proposeAssignment, type Proposal } from './autoAssign';
import { addBus, isBusProtocol, parseBitRate, setBusSetting, suggestBusName } from './busEdit';
import { barred, pairsBetween } from './connections';
import { same } from './diff';
import { devicesWith } from './lookup';
import { connectorFor } from './pins';
import { busVariant, commonRates, endpointsOf, gaps, portLabel, protocolOf, rateText, receives, sends, typeOf, variantsDiffer, wiringFaults, type Endpoint, portsDiffer, sharedProtocols, variantAsked } from './ports';
import { busProtocols, carriesChannels, carriesLevels, defaultsOf, portFits, portRule, protocolNames, valueOf, withBusTypes } from '../../core/protocols';
import { askUnit, lostUnit } from '../../core/protocols/read';
import { busByName, carrierBuses, deviceById, list, messageById, realizationsOf, roleOf, type RoutingIssue } from './routing';
import { messageText } from './sources';
import { keepRemoved, nextId } from './usedIds';

/**
 * Whether each subscription is delivered, how, and if not, what stands in the
 * way. Delivery itself is decided by `pairsBetween` in connections.ts, as everywhere else;
 * this explains it and proposes wiring. A proposal is never delivery.
 */

export type RouteStatus = 'Unknown' | 'Unrealized' | 'Incompatible' | 'Realized';

/** The status as it is shown. The values themselves are kept, as files and the command line tool give them. */
export const STATUS_WORD: Record<RouteStatus, string> = { Unknown: 'Unknown', Unrealized: 'Not delivered yet', Incompatible: 'Incompatible', Realized: 'Delivered' };

export const STATUS_MEANING: Record<RouteStatus, string> = {
  Unknown: 'The hardware is not fully defined, so it is not known whether this can be delivered.',
  Unrealized: 'Compatible interfaces exist, but the wiring or the message assignment is not complete.',
  Incompatible: 'The defined hardware rules out every way to deliver this as things stand.',
  Realized: 'A configured path carries the message to this receiver.',
};

export interface RoutePath {
  publisher: string;
  from: Endpoint;
  bus: string;
  realizationIds: string[];
  to: Endpoint;
  /** Capabilities this path rests on that nobody has defined. Empty when all are confirmed. */
  unconfirmed: string[];
}

export interface Rejection {
  option: string;
  reason: string;
  /** Ports to look at or correct. */
  ports: Endpoint[];
}

/** A way to complete a route. Nothing in it exists until it is applied. */
export interface Connection {
  messageId: string;
  from: Endpoint;
  to: Endpoint;
  bus: string;
  /** Set when no bus in the project suits both ports. */
  newBus?: { protocol: Protocol; bitRate?: number; variant?: string };
  /** What has to be done, in order. */
  steps: string[];
}

export interface RouteEvaluation {
  messageId: string;
  receiver: string;
  publishers: string[];
  status: RouteStatus;
  paths: RoutePath[];
  /** True when at least one path rests only on defined capabilities. */
  confirmed: boolean;
  rejected: Rejection[];
  /** Compatible ports not wired to anything. */
  spare: Endpoint[];
  /** What is not defined and would have to be to judge every option. */
  unknown: string[];
  missing: string[];
  connections: Connection[];
  /** What the paths have in common, when there is more than one. */
  shared: string[];
}

const unique = <T>(xs: T[]) => [...new Set(xs)];
const where = (e: Endpoint) => portLabel(e) + (e.bus ? ` on ${e.bus}` : '');
const undefinedText = (e: Endpoint, what: string[]) => `${portLabel(e)}: ${list(what)} not defined.`;

function typeGap(p: Project, d: Device): string[] {
  const type = typeOf(p, d);
  if (type) return type.ports.length ? [] : [`${type.name}, the LRU type of ${d.id}, lists no ports.`];
  return [d.typeId === undefined ? `${d.id} has no LRU type, so its interfaces are not fully known.` : `${d.id} refers to LRU type ${d.typeId}, which does not exist.`];
}

/** Buses both ports could be put on, those already carrying the message first; or a new one. */
function busesFor(p: Project, messageId: string, a: Endpoint, b: Endpoint): Pick<Connection, 'bus' | 'newBus'>[] {
  const carrying = new Set(realizationsOf(p, messageId).map((r) => r.bus));
  const fit = p.buses.filter((bus) => [a, b].every((e) => e.type && portFits(bus.protocol, e.type)) && bus.bitRate && !wiringFaults(p, a, bus.name, messageId).length && !wiringFaults(p, b, bus.name, messageId).length);
  if (fit.length) return [...fit.filter((x) => carrying.has(x.name)), ...fit.filter((x) => !carrying.has(x.name))].map((x) => ({ bus: x.name }));
  const variant = a.type?.variant ?? b.type?.variant;
  const usualVariant = (x: string) => valueOf(defaultsOf(x))?.settings.find((s) => s.label === 'Variant')?.initial;
  // Two CAN ports that can only do CAN FD need a CAN FD bus, although CAN would take them.
  const possible = busProtocols().filter((x) => [a, b].every((e) => e.type && portFits(x, e.type)));
  const protocol = possible.find((x) => !variantsDiffer(variant, usualVariant(x))) ?? possible[0];
  const usual = protocol && valueOf(defaultsOf(protocol));
  if (!usual) return [];
  const rates = commonRates(a, b) ?? [];
  return [{ bus: suggestBusName(p, protocol), newBus: { protocol, bitRate: !rates.length || (usual.bitRate !== undefined && rates.includes(usual.bitRate)) ? usual.bitRate : Math.max(...rates), ...(usualVariant(protocol) && variant ? { variant } : {}) } }];
}

export function evaluateRoute(p: Project, messageId: string, receiver: string): RouteEvaluation {
  return withBusTypes(p.busTypes, () => routeIn(p, messageId, receiver));
}

function routeIn(p: Project, messageId: string, receiver: string): RouteEvaluation {
  const to = deviceById(p, receiver);
  const pubs = devicesWith(p, messageId, 'P').filter((d) => d.id !== receiver);
  const on = unique(realizationsOf(p, messageId).map((r) => r.bus));
  const paths: RoutePath[] = [];
  const rejected: Rejection[] = [];
  const connections: Connection[] = [];
  const spare: Endpoint[] = [];
  const unknown: string[] = [];
  /** Fits, but sits on another bus: the hardware allows it and the wiring does not. */
  const apart: string[] = [];
  const samePort = (x: Endpoint, y: Endpoint) => x.device === y.device && x.index === y.index;
  const reject = (option: string, reasons: string[], ...ports: Endpoint[]) => rejected.push({ option, reason: reasons.join(' '), ports });

  const inputs = to ? endpointsOf(p, to) : [];
  if (to) unknown.push(...typeGap(p, to));
  for (const e of inputs) {
    if (e.missing) unknown.push(`${portLabel(e)} refers to port ${e.portId}, which its LRU type does not have.`);
    else if (!receives(e)) reject(where(e), [`${portLabel(e)} can only transmit.`], e);
  }
  const listeners = inputs.filter((e) => !e.missing && receives(e));

  for (const pub of to ? pubs : []) {
    // The same pairs as in connections.ts, which decides what is delivered.
    const pairs = pairsBetween(p, messageId, [pub], to!);
    for (const bus of on) {
      const here = pairs.filter((x) => x.realization.bus === bus);
      for (const pair of here.filter((x, i) => here.findIndex((y) => y.from === x.from && y.to === x.to) === i)) {
        const open = (e: Endpoint, other: Endpoint) => { const g = gaps(e, variantAsked(e, other, busByName(p, bus))); return g.length ? [undefinedText(e, g)] : []; };
        paths.push({ publisher: pub.id, from: pair.from, to: pair.to, bus, realizationIds: here.filter((x) => x.from === pair.from && x.to === pair.to).map((x) => x.realization.id), unconfirmed: [...open(pair.from, pair.to), ...open(pair.to, pair.from)] });
      }
    }
    unknown.push(...typeGap(p, pub));
    const outputs = endpointsOf(p, pub);
    for (const e of outputs) {
      if (e.missing) unknown.push(`${portLabel(e)} refers to port ${e.portId}, which its LRU type does not have.`);
      else if (!sends(e)) reject(where(e), [`${portLabel(e)} can only receive.`], e);
    }
    const senders = outputs.filter((e) => !e.missing && sends(e));
    // Said once per port, not once per pair of ports that never had anything to do with each other.
    const alone = (mine: Endpoint[], others: Endpoint[], device: string, can: string) => {
      for (const e of mine) {
        const protocol = protocolOf(p, e);
        if (protocol && others.every((x) => { const k = protocolOf(p, x); return k && !sharedProtocols({ protocol, variant: e.type?.variant }, { protocol: k, variant: x.type?.variant }).length; })) reject(where(e), [`${device} has no ${protocol} port that can ${can}.`], e);
      }
    };
    alone(senders, listeners, receiver, 'receive');
    alone(listeners, senders, pub.id, 'transmit');

    for (const a of senders) for (const b of listeners) {
      if (a.index !== undefined && b.index !== undefined && paths.some((x) => samePort(x.from, a) && samePort(x.to, b))) continue;
      const [ka, kb] = [protocolOf(p, a), protocolOf(p, b)];
      if (ka && kb && !sharedProtocols({ protocol: ka, variant: a.type?.variant }, { protocol: kb, variant: b.type?.variant }).length) continue;
      const option = `${where(a)} to ${where(b)}`;
      const missing = [[a, b], [b, a]].flatMap(([e, other]) => { const g = gaps(e, other.type?.variant); return g.length ? [undefinedText(e, g)] : []; });
      if (!ka || !kb) { unknown.push(...missing); continue; }
      const faults: string[] = [];
      if (carriesLevels({ protocol: ka })) faults.push('A discrete line does not carry messages.');
      if (carriesChannels({ protocol: ka }) && !on.includes(a.bus || b.bus)) faults.push('An analog link has a wire pair for each signal. Add the message to it on Analog I/O.');
      if (portsDiffer(a, b)) faults.push(`${portLabel(a)} is ${a.type!.variant}, but ${portLabel(b)} is ${b.type!.variant}.`);
      const rates = commonRates(a, b);
      if (rates && !rates.length) faults.push(`They support no common bit rate: ${a.type!.rates!.map(rateText).join(', ')} against ${b.type!.rates!.map(rateText).join(', ')}.`);
      // Two ports on different buses are each judged where they are; otherwise both on the bus either is on.
      const at = a.bus || b.bus;
      faults.push(...wiringFaults(p, a, a.bus || at || 'a new bus', messageId), ...wiringFaults(p, b, b.bus || at || 'a new bus', messageId));
      if (faults.length) { reject(option, unique(faults), a, b); continue; }
      if (a.bus && b.bus && a.bus !== b.bus) {
        reject(option, [`${a.bus} and ${b.bus} are separate buses, and no path between them is modelled.`], a, b);
        if (missing.length) unknown.push(...missing);
        else apart.push(`Wire ${portLabel(a)} and ${portLabel(b)} to the same bus.`);
        continue;
      }
      const assign = (bus: string) => (on.includes(bus) ? [] : [`Assign the message to ${bus}.`]);
      const ruledOut = at ? barred(p, messageId, a, b, at) : undefined;
      if (ruledOut) {
        reject(option, [ruledOut.reason], a, b);
        apart.push(`${ruledOut.reason} ${ruledOut.step}`);
        continue;
      }
      if (a.bus && a.bus === b.bus) {
        connections.push({ messageId, from: a, to: b, bus: a.bus, steps: assign(a.bus) });
        continue;
      }
      if (missing.length) { unknown.push(...missing); continue; }
      const free = [a, b].filter((e) => !e.bus);
      spare.push(...free);
      const wire = (bus: string) => free.map((e) => `Wire ${portLabel(e)} to ${bus}.`);
      if (at) connections.push({ messageId, from: a, to: b, bus: at, steps: [...wire(at), ...assign(at)] });
      else for (const x of busesFor(p, messageId, a, b)) connections.push({ messageId, from: a, to: b, ...x, steps: [...(x.newBus ? [`Add ${x.newBus.protocol} bus ${x.bus}${x.newBus.bitRate ? ` at ${rateText(x.newBus.bitRate)}` : ''}.`] : []), ...wire(x.bus), ...assign(x.bus)] });
    }
  }
  connections.sort((x, y) => x.steps.length - y.steps.length);

  const status: RouteStatus = paths.length ? 'Realized' : connections.length || apart.length ? 'Unrealized' : unknown.length || !pubs.length || !to ? 'Unknown' : 'Incompatible';
  const missing: string[] = [];
  if (!to) missing.push(`${receiver} is not an LRU in this project.`);
  if (to && !pubs.length) missing.push('Choose a publisher.');
  if (status === 'Unrealized') missing.push(...(connections[0]?.steps ?? [apart[0]]));
  if (status === 'Unknown' && unknown.length) missing.push('Define the missing capabilities in Devices.');
  return {
    messageId, receiver, publishers: pubs.map((d) => d.id), status, paths, confirmed: paths.some((x) => !x.unconfirmed.length),
    rejected, spare: spare.filter((e, i) => spare.findIndex((x) => portLabel(x) === portLabel(e)) === i),
    unknown: unique(status === 'Realized' ? paths.flatMap((x) => x.unconfirmed) : unknown), missing, connections, shared: sharedBy(p, paths),
  };
}

/** What several paths have in common. An empty answer would not prove them independent: only what is modelled is compared. */
function sharedBy(p: Project, paths: RoutePath[]): string[] {
  if (paths.length < 2) return [];
  const repeated = (name: string, xs: (string | undefined)[]) => unique(xs.filter((x, i): x is string => !!x && xs.indexOf(x) !== i)).map((x) => `${name} ${x}`);
  const connector = (e: Endpoint) => { const c = connectorFor(p, e.device, e.bus); return c && `${e.device} ${c}`; };
  return [
    ...repeated('LRU', [...paths.map((x) => x.publisher), ...paths.map((x) => x.to.device)]),
    ...repeated('Port', [...paths.map((x) => portLabel(x.from)), ...paths.map((x) => portLabel(x.to))]),
    ...repeated('Bus', paths.map((x) => x.bus)),
    ...repeated('Connector', [...paths.map((x) => connector(x.from)), ...paths.map((x) => connector(x.to))]),
  ];
}

/** Every subscription, delivered or not. */
export const subscriptionsOf = (p: Project) => p.messages.flatMap((m) => devicesWith(p, m.id, 'S').map((d) => ({ message: m, receiver: d.id })));

const statusOf = (p: Project, messageId: string, receiver: string): RouteStatus =>
  (carrierBuses(p, messageId, receiver).length ? 'Realized' : evaluateRoute(p, messageId, receiver).status);

export interface RouteChange {
  messageId: string;
  name: string;
  receiver: string;
  before: RouteStatus;
  after: RouteStatus;
  /** Buses that stop, or start, bringing it the message. */
  lost: string[];
  gained: string[];
}

/** Subscriptions whose delivery differs between two versions of a project. */
export function routeChanges(p: Project, next: Project): RouteChange[] {
  return subscriptionsOf(next).flatMap(({ message, receiver }): RouteChange[] => {
    if (roleOf(p, message.id, receiver) !== 'S') return [];
    const [was, now] = [carrierBuses(p, message.id, receiver), carrierBuses(next, message.id, receiver)];
    const [before, after] = [statusOf(p, message.id, receiver), statusOf(next, message.id, receiver)];
    const lost = was.filter((b) => !now.includes(b));
    const gained = now.filter((b) => !was.includes(b));
    return before !== after || lost.length || gained.length ? [{ messageId: message.id, name: messageText(next, message), receiver, before, after, lost, gained }] : [];
  });
}

/** Why a subscription is not delivered, in words that differ for each status. */
export function routeSentence(e: RouteEvaluation): string {
  switch (e.status) {
    case 'Realized': return `${e.receiver} receives it on ${list(unique(e.paths.map((x) => x.bus)))}.`;
    case 'Unknown': return `${e.receiver} is a receiver of it, but it is not known whether it can receive this. ${e.unknown.length ? e.unknown.join(' ') : e.missing.join(' ')}`;
    case 'Unrealized': return `${e.receiver} is a receiver of it and has a compatible interface, but nothing delivers it yet. ${e.missing.join(' ')}`;
    case 'Incompatible': return `${e.receiver} is a receiver of it, but the defined hardware cannot deliver it. ${unique(e.rejected.map((x) => x.reason)).join(' ')}`;
  }
}

/** A routing issue in terms of the interfaces, once a device in the route has an LRU type. Without types it stays as it is. */
export function explainIssue(p: Project, issue: RoutingIssue): RoutingIssue {
  if (issue.kind !== 'undelivered' || issue.settled) return issue;
  if (!issue.devices.some((d) => deviceById(p, d)?.typeId !== undefined)) return issue;
  const e = evaluateRoute(p, issue.messageId, issue.about);
  const text = e.status === 'Unknown' ? `Not known whether ${issue.about} can receive it.` : e.status === 'Unrealized' ? `${issue.about} is not connected yet.` : `No interface can deliver it to ${issue.about}.`;
  return { ...issue, text, detail: routeSentence(e) };
}

/** Wired ports that their type says cannot be on that bus. Two transmitters on a bus are not here: `transmitterConflicts` has them, once for the bus. The ID is the port's name, with the bus only when that name is used twice. */
export const wiringProblems = (p: Project): { id: string; endpoint: Endpoint; faults: string[] }[] =>
  p.devices.filter((d) => typeOf(p, d)).flatMap((d) => {
    const all = endpointsOf(p, d);
    return all.flatMap((endpoint) => {
      const faults = endpoint.bus ? wiringFaults(p, endpoint, endpoint.bus, undefined, false) : [];
      const id = all.filter((x) => x.name === endpoint.name).length > 1 ? `${d.id}/${endpoint.name}/${endpoint.bus}` : `${d.id}/${endpoint.name}`;
      return faults.length ? [{ id, endpoint, faults }] : [];
    });
  });

// ---------------------------------------------------------------------------
// Wiring

const editDevice = (p: Project, id: string, change: (d: Device) => Device): Project => ({ ...p, devices: p.devices.map((d) => (d.id === id ? change(d) : d)) });
const editPort = (p: Project, e: Endpoint, change: (x: Port) => Port): Project => editDevice(p, e.device, (d) => ({ ...d, ports: d.ports.map((x, i) => (i === e.index ? change(x) : x)) }));

/** Wires one port of one installation, or leaves the project as it is when that is not possible. '' disconnects it. */
export function wirePort(p: Project, e: Endpoint, bus: string): Project {
  if (bus === e.bus || (bus && (!busByName(p, bus) || e.missing || wiringFaults(p, e, bus).length))) return p;
  if (e.index !== undefined) return editPort(p, e, (x) => ({ ...x, bus }));
  return editDevice(p, e.device, (d) => {
    let name = e.name;
    for (let n = 2; d.ports.some((x) => x.name === name); n++) name = `${e.name} (${n})`;
    return { ...d, ports: [...d.ports, { name, bus, portId: e.portId }] };
  });
}

/** Says which port of its type an installation's port is. */
export const matchPort = (p: Project, e: Endpoint, portId: string): Project => editPort(p, e, (x) => ({ ...x, portId }));
export const removePort = (p: Project, e: Endpoint): Project => editDevice(p, e.device, (d) => ({ ...d, ports: d.ports.filter((_, i) => i !== e.index) }));

export interface ConnectionPreview {
  project: Project;
  /** The realization to be added, when the message is assigned as well. */
  assignment?: Proposal;
  /** Why the message cannot be assigned automatically. */
  blocked?: string;
  changes: RouteChange[];
}

/** The project with a proposed connection made. Changes nothing itself. */
export function previewConnection(p: Project, c: Connection, assign = true): ConnectionPreview {
  let q = p;
  if (c.newBus && isBusProtocol(c.newBus.protocol)) {
    const { protocol, bitRate, variant } = c.newBus;
    q = addBus(q, c.bus, protocol);
    const usual = valueOf(defaultsOf(protocol))!;
    if (bitRate && bitRate !== usual.bitRate) q = setBusSetting(q, c.bus, usual.rateLabel, rateSetting(protocol, bitRate));
    if (variant && variantsDiffer(variant, busVariant(busByName(q, c.bus)))) q = setBusSetting(q, c.bus, 'Variant', variant.split(/[,;]/)[0].trim());
  }
  for (const e of [c.from, c.to]) q = wirePort(q, e, c.bus);
  const out: ConnectionPreview = { project: q, changes: [] };
  if (assign && !realizationsOf(q, c.messageId).some((r) => r.bus === c.bus)) {
    const proposal = proposeAssignment(q, c.messageId, { buses: [c.bus] });
    if (proposal.realizations.length) {
      out.assignment = proposal;
      out.project = applyAssignment(q, proposal);
    } else out.blocked = proposal.empty ?? `The message cannot be assigned to ${c.bus}.`;
  }
  out.changes = routeChanges(p, out.project);
  return out;
}

// ---------------------------------------------------------------------------
// LRU types

const installationsOf = (p: Project, typeId: string) => p.devices.filter((d) => d.typeId === typeId);

export const nextTypeId = (p: Project): string => nextId(p, 'deviceTypes');

/** The part of a device that its existing ports already tell. What they do not is left out, for someone to confirm. */
export function typeFromDevice(p: Project, d: Device): { type: DeviceType; unread: string[] } {
  const ports: PortType[] = [];
  const unread: string[] = [];
  for (const port of d.ports) {
    const protocol = busByName(p, port.bus)?.protocol;
    const id = port.name.trim();
    if (!protocol || !id || ports.some((x) => x.id === id)) unread.push(port.name);
    else ports.push({ id, protocol, ...(port.role ? { direction: port.role === 'Transmitter' ? 'Transmit' as const : 'Receive' as const } : {}) });
  }
  return { type: { id: nextTypeId(p), name: d.title, ...(d.supplier ? { manufacturer: d.supplier } : {}), ...(d.hardwarePart ? { partNumber: d.hardwarePart } : {}), ports }, unread };
}

/**
 * Fills what a type leaves open with what its installations are wired to do
 * today. Offered in the editor, where someone reads it before it is applied.
 */
export function fillFromWiring(p: Project, type: DeviceType, extra: Device[] = []): DeviceType {
  const at = [...installationsOf(p, type.id), ...extra].flatMap((d) => d.ports.map((x) => ({ ...x, id: x.portId ?? x.name })));
  return {
    ...type,
    ports: type.ports.map((def) => {
      const mine = at.filter((x) => x.id === def.id && x.bus);
      const buses = mine.flatMap((x) => busByName(p, x.bus) ?? []).filter((b) => portFits(b.protocol, def));
      if (!buses.length) return def;
      const roles = unique(mine.map((x) => x.role));
      const rates = unique(buses.flatMap((b) => (b.bitRate ? [b.bitRate] : [])));
      const variant = busVariant(buses[0]);
      return {
        ...def,
        direction: def.direction ?? (roles.length === 1 && roles[0] ? (roles[0] === 'Transmitter' ? 'Transmit' : 'Receive') : 'Bidirectional'),
        ...(def.rates?.length || !rates.length ? {} : { rates }),
        ...(def.variant || !variant ? {} : { variant }),
      };
    }),
  };
}

export const saveType = (p: Project, type: DeviceType): Project => {
  const types = p.deviceTypes ?? [];
  return { ...p, deviceTypes: types.some((t) => t.id === type.id) ? types.map((t) => (t.id === type.id ? type : t)) : [...types, type] };
};

export function deleteType(p: Project, id: string): Project {
  if (installationsOf(p, id).length) return p;
  const { deviceTypes = [], ...rest } = p;
  const left = deviceTypes.filter((t) => t.id !== id);
  return keepRemoved(p, left.length ? { ...rest, deviceTypes: left } : rest);
}

/** Makes a device an installation of a type. Its ports and wiring stay; a port named like one of the type's is taken to be that port. */
export function installType(p: Project, device: string, typeId: string | undefined): Project {
  const type = (p.deviceTypes ?? []).find((t) => t.id === typeId);
  return editDevice(p, device, (d) => {
    const { typeId: _was, ...rest } = d;
    const taken = new Set<string>();
    const ports = d.ports.map((port): Port => {
      const { portId: _old, ...bare } = port;
      const def = type?.ports.find((x) => !taken.has(x.id) && (x.id === port.portId || x.id.toLowerCase() === port.name.trim().toLowerCase()));
      if (!def) return bare;
      taken.add(def.id);
      return { ...bare, portId: def.id };
    });
    return type ? { ...rest, typeId: type.id, ports } : { ...rest, ports };
  });
}

/** Ports whose direction or protocol a change turns, and the released specifications that rest on this hardware. */
export interface ReleasedPorts { revisions: string[]; changes: string[] }
export function releasedPorts(p: Project, type: DeviceType): ReleasedPorts | undefined {
  const before = p.deviceTypes?.find((t) => t.id === type.id);
  const revisions = (p.records?.interfaces ?? []).flatMap((x) => x.revisions).filter((r) => r.state === 'released' && r.typeIds.includes(type.id)).map((r) => `${r.name} ${r.label}`);
  if (!before || !revisions.length) return undefined;
  const changes = before.ports.flatMap((x) => {
    const now = type.ports.find((y) => y.id === x.id);
    if (!now) return [];
    const said = (d: PortType['direction']) => d?.toLowerCase() ?? 'no direction stated';
    return [...(now.protocol === x.protocol ? [] : [`${x.id} from ${x.protocol} to ${now.protocol}`]), ...(now.direction === x.direction ? [] : [`${x.id} from ${said(x.direction)} to ${said(now.direction)}`])];
  });
  return changes.length ? { revisions, changes } : undefined;
}
/** The type with the reason beside the change. */
export const withReason = (type: DeviceType, x: ReleasedPorts, reason: string): DeviceType =>
  ({ ...type, portChanges: [...(type.portChanges ?? []), { text: `${x.changes.join(', ')}, with ${x.revisions.join(' and ')} released`, reason: reason.trim() }] });
/** The next revision of the hardware: "B" after "A", "3" after "2". The one before stays, and the LRUs of it too. */
export function nextHardware(p: Project, type: DeviceType): DeviceType {
  const old = p.deviceTypes?.find((t) => t.id === type.id)?.revision?.trim() ?? '';
  const typed = type.revision?.trim() ?? '';
  const last = old.at(-1) ?? '';
  const next = /\d+$/.test(old) ? old.replace(/\d+$/, (n) => String(Number(n) + 1)) : /^[A-Ya-y]$/.test(old) ? String.fromCharCode(last.charCodeAt(0) + 1) : old ? `${old}.1` : 'B';
  const { libraryIds: _l, portChanges: _c, ...rest } = type;
  return { ...rest, id: nextTypeId(p), revision: typed && typed !== old ? typed : next };
}

export interface TypeImpact {
  project: Project;
  removed: string[];
  changed: string[];
  /** Every installation, with what the change does to its wiring. */
  installations: { device: string; notes: string[] }[];
  routes: RouteChange[];
}

/** What saving a type would do to its installations and to the routes through them. */
export function typeImpact(p: Project, type: DeviceType): TypeImpact {
  const before = (p.deviceTypes ?? []).find((t) => t.id === type.id);
  const project = saveType(p, type);
  const removed = (before?.ports ?? []).filter((x) => !type.ports.some((y) => y.id === x.id)).map((x) => x.id);
  const changed = (before?.ports ?? []).filter((x) => { const now = type.ports.find((y) => y.id === x.id); return now && !same(now, x); }).map((x) => x.id);
  const installations = installationsOf(p, type.id).map((d) => ({
    device: d.id,
    notes: [
      ...d.ports.filter((x) => removed.includes(x.portId ?? '')).map((x) => `${x.name}${x.bus ? `, wired to ${x.bus},` : ''} will refer to a port that no longer exists. It is kept for repair.`),
      ...endpointsOf(project, d).filter((e) => e.bus).flatMap((e) => wiringFaults(project, e, e.bus)),
    ],
  }));
  return { project, removed, changed, installations, routes: routeChanges(p, project) };
}

/** Why a type cannot be saved as it stands. */
export function typeProblems(type: DeviceType): string[] {
  const out: string[] = [];
  if (!type.name.trim()) out.push('Give the type a name.');
  const ids = type.ports.map((x) => x.id.trim());
  if (ids.some((x) => !x)) out.push('Give every port an ID.');
  for (const id of unique(ids.filter((x, i) => x && ids.indexOf(x) !== i))) out.push(`More than one port is called ${id}.`);
  return out;
}

/** Rates that a protocol has a name for: high and low. */
const rateNames = () => Object.assign({}, ...protocolNames().map((x) => valueOf(portRule(x))?.namedRates)) as Record<string, number>;
/** A rate as the text of a bus setting. */
export const rateSetting = (protocol: string, bps: number) => valueOf(portRule(protocol))?.rateSetting?.(bps) ?? rateText(bps);

/**
 * Reads supported bit rates: "125, 250, 500 kbit/s", "High / low". A number
 * with no unit takes the unit of the next one that has it. Undefined when any
 * part cannot be read; empty text is no rates.
 */
export function parseRates(text: string): number[] | undefined {
  const parts = text.split(/,|;|\s\/\s|\band\b/).map((x) => x.trim()).filter(Boolean);
  const out: number[] = [];
  let unit = '';
  for (const part of parts.reverse()) {
    const named = rateNames()[part.toLowerCase().replace(/\s*speed$/, '')];
    if (named) { out.push(named); continue; }
    const m = /^(\d+(?:\.\d+)?)\s*([a-zA-Z/]*)$/.exec(part);
    if (!m) return undefined;
    // "250" with no unit after it: kbit/s and bit/s are a thousand apart.
    if (!m[2] && !unit && lostUnit(m[1])) return undefined;
    if (m[2]) {
      if (!/^[kMG]?(bit\/s|bits\/s|bps|baud|b\/s)$/i.test(m[2])) return undefined;
      unit = m[2];
    }
    const rate = parseBitRate(`${m[1]} ${unit}`);
    if (!rate) return undefined;
    out.push(rate);
  }
  return unique(out).sort((a, b) => a - b);
}

/** Why typed rates cannot be read, said at the field while it is typed in. */
export function ratesProblem(text: string): string | undefined {
  if (parseRates(text)) return undefined;
  const bare = text.split(/,|;/).map((x) => x.trim()).find(lostUnit);
  return bare ? askUnit(bare) : 'Rates not understood. Write them like 125, 250, 500 kbit/s or High, low.';
}

export const ratesText = (rates: number[] | undefined) => (rates ?? []).map(rateText).join(', ');

export const requiredOf = (p: Project, messageId: string) => {
  const signals = (messageById(p, messageId)?.signalIds ?? []).flatMap((id) => p.signals.find((s) => s.id === id) ?? []);
  const rates = signals.flatMap((s) => (s.rateHz && !s.onChange ? [s.rateHz] : []));
  const limits = signals.flatMap((s) => (s.endToEndMs !== undefined ? [s.endToEndMs] : []));
  const delays = signals.flatMap((s) => (s.latencyMs !== undefined ? [s.latencyMs] : []));
  return { rateHz: rates.length ? Math.max(...rates) : undefined, latencyMs: delays.length ? Math.min(...delays) : undefined, endToEndMs: limits.length ? Math.min(...limits) : undefined };
};
