import type { Bus, Device, Message, Project } from '../../core/model/types';
import { connectionsOf, pathsTo } from './connections';
import { whyOpen } from './flows';
import { explainIssue } from './interfaces';
import { messagesAt } from './lookup';
import { endpointsOf, wiringFaults, type Endpoint } from './ports';
import { busByName, deviceById, devicesOn, roleOf, routingIssues } from './routing';

/**
 * What one LRU is connected to, port by port: the bus, and the LRUs on it that it really exchanges messages with. Whether
 * a message arrives is taken from connections.ts, as on Routing and Topology, and why it does not from what Checks reports.
 */

export interface Partner {
  device: Device;
  /** Messages delivered to it from this LRU, and from it to this LRU, by this port. */
  to: Message[];
  from: Message[];
  /** The same for the discretes of a link. */
  discretesTo: number;
  discretesFrom: number;
}

export interface PortLine {
  end: Endpoint;
  /** Absent while it is not wired, or wired to a bus that does not exist. */
  bus?: Bus;
  /** Why it cannot work there. */
  faults: string[];
  partners: Partner[];
  /** On the bus as well, and a message between them is not delivered. */
  failing: string[];
  /** On the bus as well, and there is no message between them. */
  silent: string[];
}

/** A message that should pass between this LRU and another, and does not. */
export interface NotDelivered { message: Message; /** Empty: nobody publishes it. */ from: string[]; to: string; reason: string }

export interface DeviceConnections {
  ports: PortLine[];
  open: NotDelivered[];
  /** What it publishes and no LRU subscribes to. */
  unread: Message[];
  /** Names of discrete links of this LRU that no port of it is on. */
  loose: string[];
}

export function deviceConnections(p: Project, device: Device): DeviceConnections {
  const id = device.id;
  const ends = endpointsOf(p, device);
  const partners = ends.map(() => new Map<string, Partner>());
  const at = (e: Endpoint) => ends.findIndex((x) => x.name === e.name && x.bus === e.bus && x.index === e.index);
  const partner = (port: number, other: string): Partner | undefined => {
    const d = deviceById(p, other);
    if (port < 0 || !d) return undefined;
    const have = partners[port].get(other) ?? { device: d, to: [], from: [], discretesTo: 0, discretesFrom: 0 };
    partners[port].set(other, have);
    return have;
  };
  const add = (to: Message[] | undefined, m: Message) => { if (to && !to.includes(m)) to.push(m); };
  const open: NotDelivered[] = [];
  const unread: Message[] = [];
  const lost = (message: Message, from: string[], to: string) => {
    const issues = routingIssues(p, [message]);
    const issue = issues.find((x) => x.kind === 'undelivered' && x.about === to);
    const reason = !from.length ? issues.find((x) => x.kind === 'no-publisher')?.detail : issue && explainIssue(p, issue).detail;
    open.push({ message, from, to, reason: reason ?? whyOpen(p, { message, publisher: from[0], receiver: to, buses: [] }).text });
  };

  for (const m of messagesAt(p, id)) {
    if (roleOf(p, m.id, id) === 'S') {
      const paths = pathsTo(p, m.id, id);
      if (!paths.length) lost(m, connectionsOf(p, m.id).routes.find((x) => x.receiver === id)?.sources ?? [], id);
      for (const { from, to } of paths) for (const mine of to) for (const other of from) add(partner(at(mine), other.device)?.from, m);
      continue;
    }
    const { routes } = connectionsOf(p, m.id);
    if (!routes.length) unread.push(m);
    for (const { receiver, paths } of routes) {
      const mine = paths.flatMap((x) => x.from).filter((e) => e.device === id);
      if (!mine.length) lost(m, [id], receiver);
      for (const e of mine) add(partner(at(e), receiver)?.to, m);
    }
  }

  const links = p.discreteLinks.filter((l) => l.from === id || l.to === id);
  for (const l of links) {
    const other = partner(ends.findIndex((e) => e.bus === l.bus), l.from === id ? l.to : l.from);
    if (other && l.from === id) other.discretesTo += l.discretes.length;
    else if (other) other.discretesFrom += l.discretes.length;
  }

  const troubled = new Set(open.flatMap((x) => [...x.from, x.to]));
  return {
    ports: ends.map((end, i) => {
      const bus = busByName(p, end.bus);
      // By any of its ports: two of them can be on one bus.
      const known = new Set(ends.flatMap((e, k) => (e.bus === end.bus ? [...partners[k].keys()] : [])));
      const others = bus ? devicesOn(p, bus.name).map((d) => d.id).filter((x) => x !== id && !known.has(x)) : [];
      return {
        end, bus,
        faults: end.missing ? [`The LRU type has no port ${end.portId}.`] : end.bus && !bus ? [`${end.bus} does not exist.`] : bus ? wiringFaults(p, end, bus.name) : [],
        partners: together([...partners[i].values()]),
        failing: others.filter((x) => troubled.has(x)), silent: others.filter((x) => !troubled.has(x)),
      };
    }),
    open, unread, loose: links.filter((l) => !ends.some((e) => e.bus === l.bus)).map((l) => l.bus),
  };
}

/** Those of one redundancy group beside each other, where the first of them is. */
function together(xs: Partner[]): Partner[] {
  const groups = new Map<string, Partner[]>();
  for (const x of xs) {
    const key = x.device.redundancy ? `group ${x.device.redundancy.group}` : `lru ${x.device.id}`;
    groups.set(key, [...(groups.get(key) ?? []), x]);
  }
  return [...groups.values()].flat();
}

/** The ports in two columns of about the same height, in their order. A single one stays on the right. */
export function sides(ports: PortLine[], shown: number): [left: PortLine[], right: PortLine[]] {
  const out: [PortLine[], PortLine[]] = [[], []];
  const height = [0, 0];
  if (ports.length === 1) return [[], ports];
  for (const x of ports) {
    const side = height[0] <= height[1] ? 0 : 1;
    out[side].push(x);
    height[side] += 1.5 + Math.min(x.partners.length, shown) + (x.failing.length || x.silent.length ? 1 : 0);
  }
  return out;
}
