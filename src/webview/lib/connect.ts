import type { Port, Project } from '../model/types';
import { addBus, attachDevice, busNameProblem, portProblem } from './busEdit';
import { wireProblem } from './guided/hardware';
import { directionOf, endpointsOf, portLabel, sends, wiringFaults, type Endpoint } from './ports';
import { carriesFrames, defaultsOf, portFits, valueOf, withSetting } from './protocols';
import { rateText } from './protocols/read';
import { list } from './routing';

/**
 * Putting ports on a bus or link. Whether they agree is what `wireProblem` and `portProblem` say, which wiring is held to
 * everywhere. Here it is asked before anything is added, and said with what each port states and leaves unsaid.
 */

/** A port to be put on a bus: one the LRU has, or a new name on it. */
export interface PortChoice {
  device: string;
  port: string;
  /** For a port whose description says no direction, on a link that takes one transmitter. */
  role?: Port['role'];
}
/** A bus that exists, or the name and protocol of a new one. */
export type To = { bus: string } | { name: string; protocol: string };
export interface AgreeLine { state: 'yes' | 'no' | 'unknown'; text: string }
export interface Agreement {
  lines: AgreeLine[];
  /** Why the ports cannot be put there, or undefined when they can. */
  reason?: string;
  /** With the ports on the bus. Only where there is no reason against it. */
  project?: Project;
}

/** The port as it is, or as it would be were it new. */
export function endpointFor(p: Project, c: PortChoice): Endpoint | undefined {
  const d = p.devices.find((x) => x.id === c.device);
  if (!d) return undefined;
  const found = endpointsOf(p, d).find((e) => e.name.toLowerCase() === c.port.trim().toLowerCase())
    ?? { device: d.id, name: c.port.trim(), bus: '' };
  const fixed = found.type?.direction && found.type.direction !== 'Bidirectional';
  return c.role && !fixed ? { ...found, role: c.role } : found;
}

/** A new bus, at a speed that every port supports where its usual one is not among them. */
function newBus(p: Project, name: string, protocol: string, ends: Endpoint[]): Project {
  const q = addBus(p, name, protocol);
  const bus = q.buses.find((b) => b.name === name.trim());
  const stated = ends.flatMap((e) => (e.type?.rates?.length ? [e.type.rates] : []));
  if (!bus || stated.every((r) => r.includes(bus.bitRate!))) return q;
  const rate = stated[0].find((r) => stated.every((x) => x.includes(r)));
  const label = valueOf(defaultsOf(protocol))?.rateLabel;
  if (rate === undefined || !label) return q;
  return { ...q, buses: q.buses.map((b) => (b === bus ? withSetting(b, label, rateText(rate)) : b)) };
}

export function portsAgree(p: Project, ports: PortChoice[], to: To): Agreement {
  const refuse = (text: string): Agreement => ({ lines: [{ state: 'no', text }], reason: text });
  const found = ports.map((x) => endpointFor(p, x));
  if (found.some((e) => !e)) return refuse('Choose an LRU.');
  const ends = found as Endpoint[];
  const name = 'bus' in to ? to.bus : to.name.trim();
  if ('name' in to) {
    const bad = busNameProblem(p, to.name);
    if (bad) return refuse(bad);
  }
  let q = 'bus' in to ? p : newBus(p, to.name, to.protocol, ends);
  const bus = q.buses.find((b) => b.name === name);
  if (!bus) return refuse(`${name} is not a bus in this project.`);

  const faults: string[] = [];
  ports.forEach((c, i) => {
    const e = endpointFor(q, c)!;
    // A port already on a bus is not moved, nor put on the same one twice.
    const fault = (e.bus ? `${portLabel(e)} is already on ${e.bus}.` : undefined)
      ?? portProblem(q, c.device, c.port, name, e.role) ?? wireProblem(q, e, name);
    if (fault) faults.push(fault);
    // Put on all the same, so that the next port is judged against it.
    q = attachDevice(q, name, c.device, e.name, ends[i].role);
  });
  // What wiring is held to once all are there, such as two transmitters.
  if (!faults.length) faults.push(...new Set(ports.flatMap((c) => wiringFaults(q, endpointFor(q, c)!, name))));
  if ('name' in to && !ends.some(sends)) faults.push(`Both ports only receive, so nothing can be sent on ${name}.`);

  const lines: AgreeLine[] = faults.map((text) => ({ state: 'no', text }));
  const line = (what: string, unsaid: Endpoint[], agrees: boolean, yes: string) => {
    if (unsaid.length) lines.push({ state: 'unknown', text: `${what} not stated for ${list(unsaid.map(portLabel))}.` });
    else if (agrees) lines.push({ state: 'yes', text: yes });
  };
  line('Protocol', ends.filter((e) => !e.type), ends.every((e) => !e.type || portFits(bus.protocol, e.type)), `Protocol: ${bus.protocol}.`);
  if (carriesFrames(bus) && bus.bitRate) {
    line('Speed', ends.filter((e) => !e.type?.rates?.length), ends.every((e) => e.type?.rates?.includes(bus.bitRate!)), `Speed: ${rateText(bus.bitRate)}.`);
  }
  const way = { Transmit: 'sends', Receive: 'receives', Bidirectional: 'sends and receives' } as const;
  line('Direction', ends.filter((e) => !directionOf(e)), !faults.length, `Direction: ${list(ends.map((e) => `${portLabel(e)} ${way[directionOf(e)!]}`))}.`);

  return faults.length ? { lines, reason: faults.join(' ') } : { lines, project: q };
}

/** The project with these ports on the bus. Nothing is changed where they do not agree. */
export const connect = (p: Project, ports: PortChoice[], to: To): Project => portsAgree(p, ports, to).project ?? p;

/** The ports of the LRUs that are on no bus, as "FCC-A CAN2". */
export const unconnected = (p: Project): Endpoint[] => p.devices.flatMap((d) => endpointsOf(p, d).filter((e) => !e.bus));
