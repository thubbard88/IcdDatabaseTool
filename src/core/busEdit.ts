import { settled } from './stored/names';
import type { Bus, Port, Project } from './model/types';
import { editTransmission, stopTransmitting } from './designEdits';
import { busProtocols, defaultsOf, kindText, valueOf, withSetting } from './protocols';
import { endpointsOf, transmitterFault, transmittersOn, wiringFaults, type Endpoint } from './ports';
import { nameTextProblem } from './rename';
import { CARD_H, CARD_W } from './topology';
import { keepRemoved, nextId, usedIds } from './usedIds';

export { settingProblem } from './protocols';
export { parseBitRate, parsePercent } from './protocols/read';

/** Creating and editing buses, and attaching devices to them. All functions return a new project. */

/** Whether buses of this protocol are made on the Buses screen. */
export const isBusProtocol = (x: string): boolean => busProtocols().includes(x);

/** Why a name cannot be used for a new bus, or undefined when it can. */
export function busNameProblem(p: Project, name: string): string | undefined {
  const n = name.trim();
  const bad = nameTextProblem(n, 'buses');
  if (bad) return bad;
  if (p.buses.some((b) => b.name.toLowerCase() === n.toLowerCase())) return `A bus named ${p.buses.find((b) => b.name.toLowerCase() === n.toLowerCase())!.name} already exists.`;
  const lru = p.devices.find((d) => d.id.toLowerCase() === n.toLowerCase());
  return lru && `An LRU is named ${lru.id}. Give the bus another name, so that a text that names one of them is clear.`;
}

/** A free name such as CAN-B, following the names already in use. */
export function suggestBusName(p: Project, protocol: string): string {
  const prefix = valueOf(defaultsOf(protocol))?.prefix ?? 'BUS-';
  const taken = new Set([...p.buses.map((b) => b.name), ...p.devices.map((d) => d.id)].map((x) => x.toLowerCase()));
  for (const letter of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') if (!taken.has((prefix + letter).toLowerCase())) return prefix + letter;
  for (let n = 1; ; n++) if (!taken.has(`${prefix}${n}`.toLowerCase())) return `${prefix}${n}`;
}

/** New buses are drawn as a bar under everything already on the connectivity diagram. */
export function diagramFor(p: Project): Bus['diagram'] {
  const xs = p.devices.map((d) => d.diagram.x);
  const bottoms = [
    ...p.devices.map((d) => d.diagram.y + CARD_H),
    ...p.buses.flatMap((b) => (b.diagram.kind === 'link' ? [] : [b.diagram.y + 40])),
  ];
  const left = xs.length ? Math.min(...xs) - 32 : 128;
  const right = xs.length ? Math.max(...xs) + CARD_W + 32 : 1040;
  return { kind: 'bar', x: left, y: (bottoms.length ? Math.max(...bottoms) : 300) + 72, w: right - left };
}

/** An `id` that is taken is replaced by a free one. */
export function addBus(p: Project, name: string, protocol: string, id?: string): Project {
  const d = valueOf(defaultsOf(protocol));
  if (!d || busNameProblem(p, name)) return p;
  const settings = d.settings.map((s): [string, string] => [s.label, s.initial]);
  const bus: Bus = {
    name: name.trim(), id: id && !usedIds(p).has(id) ? id : nextId(p, 'buses'), protocol, kind: kindText({ protocol, settings, bitRate: d.bitRate }), bitRate: d.bitRate, loadLimitPct: d.loadLimitPct,
    settings, draft: true, color: d.color, fill: d.fill, diagram: diagramFor(p),
  };
  return settled({ ...p, buses: [...p.buses, bus] });
}

/** Changes one setting, and with it what follows from it. */
export const setBusSetting = (p: Project, busName: string, label: string, value: string): Project =>
  ({ ...p, buses: p.buses.map((b) => (b.name === busName ? withSetting(b, label, value) : b)) });

export const setBusDraft = (p: Project, busName: string, draft: boolean): Project => ({
  ...p,
  buses: p.buses.map((b) => {
    if (b.name !== busName) return b;
    const { draft: _was, ...rest } = b;
    return draft ? { ...rest, draft: true } : rest;
  }),
});

/** Why a port cannot be added, or undefined when it can. */
export function portProblem(p: Project, device: string, port: string, busName?: string, role?: Port['role']): string | undefined {
  const d = p.devices.find((x) => x.id === device);
  if (!d) return 'Choose an LRU.';
  if (!port.trim()) return 'Name the port on the LRU, for example CAN2.';
  if (d.ports.some((x) => x.bus !== '' && x.name.toLowerCase() === port.trim().toLowerCase())) return `${device} already has a port named ${port.trim()}.`;
  const bus = p.buses.find((b) => b.name === busName);
  const other = bus && role === 'Transmitter' ? transmittersOn(p, bus)[0] : undefined;
  return bus && other ? transmitterFault(bus, other) : undefined;
}

export function attachDevice(p: Project, busName: string, device: string, portName: string, role?: Port['role']): Project {
  if (portProblem(p, device, portName, busName, role) || !p.buses.some((b) => b.name === busName)) return p;
  const name = portName.trim();
  return {
    ...p,
    devices: p.devices.map((d) => {
      if (d.id !== device) return d;
      // A port that is there but not wired gets wired; a name that is one of the LRU type's ports means that port.
      const at = d.ports.findIndex((x) => x.name.toLowerCase() === name.toLowerCase());
      const def = (p.deviceTypes ?? []).find((t) => t.id === d.typeId)?.ports.find((x) => x.id.toLowerCase() === name.toLowerCase());
      const { role: _was, ...known }: Port = at >= 0 ? d.ports[at] : { name, bus: '', ...(def ? { portId: def.id } : {}) };
      const port: Port = { ...known, bus: busName, ...(role ? { role } : {}) };
      return { ...d, ports: at >= 0 ? d.ports.map((x, i) => (i === at ? port : x)) : [...d.ports, port] };
    }),
  };
}

export const detachDevice = (p: Project, busName: string, device: string): Project => ({
  ...p,
  devices: p.devices.map((d) => (d.id === device ? { ...d, ports: d.ports.filter((x) => x.bus !== busName) } : d)),
});

/** Names to offer for a port on this bus: the ports of the LRU type that are free and fit it, or, without a type, the next number after the ports that are like it. */
export function portNames(p: Project, device: string, busName: string): string[] {
  const d = p.devices.find((x) => x.id === device);
  const bus = p.buses.find((b) => b.name === busName);
  if (!d || !bus) return [];
  const ends = endpointsOf(p, d);
  if (p.deviceTypes?.some((t) => t.id === d.typeId)) return ends.filter((e) => e.type && !e.bus && !wiringFaults(p, e, busName).length).map((e) => e.name);
  const stem = p.devices.flatMap((x) => x.ports).filter((x) => x.bus === busName && x.role !== 'Transmitter').flatMap((x) => /^(.*\D)\d+$/.exec(x.name)?.[1] ?? [])[0]
    ?? (/\d$/.test(bus.protocol) ? `${bus.protocol} ` : bus.protocol);
  for (let n = 1; ; n++) if (!d.ports.some((x) => x.name.toLowerCase() === `${stem}${n}`.toLowerCase())) return [`${stem}${n}`];
}

/** Why a port cannot be called this, or undefined when it can. */
export function portNameProblem(p: Project, e: Endpoint, name: string): string | undefined {
  const d = p.devices.find((x) => x.id === e.device);
  const now = name.trim().toLowerCase();
  if (!now) return 'Enter a name for the port.';
  if (d && endpointsOf(p, d).some((x) => x.index !== e.index && x.name.toLowerCase() === now)) return `${e.device} already has a port named ${name.trim()}.`;
  return undefined;
}

/** Calls a port something else, also where a channel on its bus says that it ends there. */
export function renamePort(p: Project, e: Endpoint, name: string): Project {
  if (e.index === undefined || portNameProblem(p, e, name)) return p;
  const to = name.trim();
  const end = <T extends { device: string; port?: string }>(x: T): T => (x.device === e.device && x.port === e.name ? { ...x, port: to } : x);
  return editTransmission(
    { ...p, devices: p.devices.map((d) => (d.id === e.device ? { ...d, ports: d.ports.map((x, i) => (i === e.index ? { ...x, name: to } : x)) } : d)) },
    (r) => r.bus === e.bus && !!r.channels?.length,
    (r) => ({ ...r, channels: r.channels!.map((c) => ({ ...c, source: end(c.source), receivers: c.receivers.map(end) })) }),
  );
}

/** What still depends on a bus. It can be deleted only when this is empty. */
export function busInUse(p: Project, busName: string): string[] {
  const out: string[] = [];
  const carried = p.realizations.filter((r) => r.bus === busName && !r.example).length;
  const attached = p.devices.filter((d) => d.ports.some((x) => x.bus === busName)).length;
  const pins = p.connectors.filter((c) => Object.values(c.pins).some((pin) => pin[1] === busName)).length;
  if (carried) out.push(`${carried} ${carried === 1 ? 'message is' : 'messages are'} assigned to it`);
  if (attached) out.push(`${attached} ${attached === 1 ? 'LRU is' : 'LRUs are'} attached`);
  if (pins) out.push(`${pins} ${pins === 1 ? 'connector has' : 'connectors have'} pins on it`);
  return out;
}

export function removeBus(p: Project, busName: string): Project {
  if (busInUse(p, busName).length) return p;
  return keepRemoved(p, { ...stopTransmitting(p, (r) => r.bus === busName), buses: p.buses.filter((b) => b.name !== busName) });
}
