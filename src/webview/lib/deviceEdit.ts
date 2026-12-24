import { settled } from '../../storage/names';
import type { Device, Project } from '../model/types';
import type { ScreenId } from './checks';
import { nameTextProblem } from './rename';
import { list, messageById, plural, signalById } from './routing';
import { BAR_H, CARD_H, CARD_W } from './topology';
import { keepRemoved, nextId, usedIds } from './usedIds';

/** Creating, editing and deleting devices. All functions that change something return a new project. */

/** Fields of a device that are plain text. An empty one is left out of the data. */
export type DeviceText = 'supplier' | 'hardwarePart' | 'softwarePart' | 'assuranceLevel';
export type PowerField = keyof NonNullable<Device['power']>;

export const IDENTITY_FIELDS: [DeviceText, string][] = [
  ['supplier', 'Supplier'], ['hardwarePart', 'Hardware part'], ['softwarePart', 'Software part'], ['assuranceLevel', 'Assurance level'],
];
/** With an example, because the unit is part of the text. */
export const POWER_FIELDS: [PowerField, string, string][] = [
  ['supply', 'Supply', '28 V DC'], ['typical', 'Power, typical', '18 W'], ['maximum', 'Power, maximum', '25 W'], ['holdUp', 'Hold-up time', '50 ms'], ['powerUp', 'Power-up to first message', '800 ms'],
];

/** Why a name cannot be given to a new device, or undefined when it can. */
export function deviceNameProblem(p: Project, name: string): string | undefined {
  const n = name.trim();
  const bad = nameTextProblem(n, 'devices');
  if (bad) return bad;
  const same = p.devices.find((d) => d.id.toLowerCase() === n.toLowerCase());
  return same && `A device named ${same.id} already exists.`;
}

/** The first free place on the connectivity diagram: in line with the devices there, or else on a row under everything. */
function freePlace(p: Project): Device['diagram'] {
  const boxes = [
    ...p.devices.map((d) => ({ ...d.diagram, w: CARD_W, h: CARD_H })),
    ...p.buses.flatMap((b) => (b.diagram.kind === 'link' ? [] : [{ x: b.diagram.x, y: b.diagram.y, w: b.diagram.w, h: BAR_H }])),
  ];
  const left = Math.min(160, ...p.devices.map((d) => d.diagram.x));
  const right = Math.max(left, ...p.devices.map((d) => d.diagram.x));
  const rows = [...new Set(p.devices.map((d) => d.diagram.y))].sort((a, b) => a - b);
  const under = boxes.length ? Math.max(...boxes.map((b) => b.y + b.h)) + 72 : 216;
  const gap = 24;
  for (const y of [...rows, under]) {
    for (let x = left; x <= right; x += 320) {
      if (!boxes.some((b) => x < b.x + b.w + gap && b.x < x + CARD_W + gap && y < b.y + b.h + gap && b.y < y + CARD_H + gap)) return { x, y };
    }
  }
  return { x: left, y: under };
}

/** Adds a device. With an LRU type it has the ports of that type, none of them wired yet. A `uid` that is taken is replaced by a free one. */
export function addDevice(p: Project, name: string, title: string, typeId?: string, { uid, ...more }: Partial<Pick<Device, 'uid' | 'subsystemId' | 'hardwarePart'>> = {}): Project {
  if (deviceNameProblem(p, name) || (typeId && !p.deviceTypes?.some((t) => t.id === typeId))) return p;
  const device: Device = { id: name.trim(), uid: uid && !usedIds(p).has(uid) ? uid : nextId(p, 'devices'), title: title.trim(), ...more, ...(typeId ? { typeId } : {}), ports: [], diagram: freePlace(p) };
  return settled({ ...p, devices: [...p.devices, device] });
}

/** The same project when nothing changed, so that no Undo step is made. */
function edit(p: Project, id: string, change: (d: Device) => Device): Project {
  const now = p.devices.find((d) => d.id === id);
  const next = now && change(now);
  return !next || next === now ? p : { ...p, devices: p.devices.map((d) => (d === now ? next : d)) };
}

/** Sets one key, or leaves it out when the text is blank. */
function put<T extends object>(o: T, key: keyof T & string, text: string): T {
  const value = text.trim() ? text : undefined;
  if (o[key] === value) return o;
  const { [key]: _was, ...rest } = o;
  return (value === undefined ? rest : { ...o, [key]: value }) as T;
}

export const setDeviceTitle = (p: Project, id: string, title: string): Project => edit(p, id, (d) => (d.title === title ? d : { ...d, title }));
export const setDeviceSubsystem = (p: Project, id: string, subsystemId: string): Project => edit(p, id, (d) => put(d, 'subsystemId', subsystemId));
export const setDeviceText = (p: Project, id: string, field: DeviceText, text: string): Project => edit(p, id, (d) => put(d, field, text));
export const setDevicePower = (p: Project, id: string, field: PowerField, text: string): Project => edit(p, id, (d) => {
  const was = d.power ?? {};
  const power = put(was, field, text);
  if (power === was) return d;
  const { power: _was, ...rest } = d;
  return Object.keys(power).length ? { ...d, power } : rest;
});

/** Something that refers to a device by name, and the screen where that is changed. */
export interface DeviceUse {
  text: string;
  screen: ScreenId;
  param?: string;
}

/** Everything that refers to a device. It can be deleted only when this is empty. */
export function deviceUses(p: Project, id: string): DeviceUse[] {
  const out: DeviceUse[] = [];
  for (const [messageId, row] of Object.entries(p.roles)) {
    const role = row[id];
    if (role) out.push({ text: `It ${role === 'P' ? 'publishes' : 'subscribes to'} ${messageById(p, messageId)?.name ?? messageId}`, screen: 'routing', param: messageId });
  }
  for (const port of p.devices.find((d) => d.id === id)?.ports ?? []) if (port.bus) out.push({ text: `Its port ${port.name} is wired to ${port.bus}`, screen: 'buses', param: port.bus });
  const mapped = p.mappings.filter((m) => m.device === id).map((m) => signalById(p, m.signalId)?.name ?? m.signalId);
  if (mapped.length) out.push({ text: `${plural(mapped.length, 'signal is', 'signals are')} mapped to its software: ${list(mapped)}`, screen: 'software', param: id });
  for (const c of p.connectors) {
    const used = Object.keys(c.pins).length;
    // An empty connector says nothing about anything else, so it goes with the device.
    if (c.dev === id) {
      if (used) out.push({ text: `Its connector ${c.ref} has ${plural(used, 'pin')} in use`, screen: 'connectors', param: id });
    } else {
      const pins = Object.entries(c.pins).filter(([, pin]) => pin[4] === id || pin[4].startsWith(`${id} `)).map(([n]) => n);
      if (pins.length) out.push({ text: `${c.dev} ${c.ref} ${pins.length === 1 ? 'pin' : 'pins'} ${list(pins)} ${pins.length === 1 ? 'goes' : 'go'} to it`, screen: 'connectors', param: c.dev });
    }
  }
  for (const l of p.discreteLinks) if (l.from === id || l.to === id) out.push({ text: `Discrete link ${l.bus} runs ${l.from === id ? `from it to ${l.to}` : `to it from ${l.from}`}. Deleting the link also frees its ports and pins`, screen: 'discretes', param: l.bus });
  for (const r of p.realizations) for (const c of r.channels ?? []) {
    const name = signalById(p, c.signalId)?.name ?? c.signalId;
    // The channel ID leads Analog I/O to the channel itself.
    const say = (does: string) => out.push({ text: `It ${does} ${name} on analog link ${r.bus} (${c.id})`, screen: 'analog', param: c.id });
    if (c.source.device === id) say('drives');
    if (c.receivers.some((e) => e.device === id)) say('reads');
  }
  for (const b of p.buses) for (const [label, value] of b.settings) if (value.trim() === id) out.push({ text: `The settings of ${b.name} name it under ${label}`, screen: 'buses', param: b.name });
  return out;
}

export function removeDevice(p: Project, id: string): Project {
  if (!p.devices.some((d) => d.id === id) || deviceUses(p, id).length) return p;
  // A role that was cleared can leave an empty entry behind under the name.
  const roles = Object.fromEntries(Object.entries(p.roles).map(([m, row]) => {
    if (!(id in row)) return [m, row];
    const { [id]: _gone, ...rest } = row;
    return [m, rest];
  }));
  return keepRemoved(p, { ...p, devices: p.devices.filter((d) => d.id !== id), connectors: p.connectors.filter((c) => c.dev !== id), roles });
}
