import { settled } from './stored/names';
import { linksTo } from './blocks/bindings';
import type { Device, Project } from './model/types';
import type { ScreenId } from './places';
import { removeConnectors, unsubscribeAll } from './designEdits';
import { deviceOf } from './lookup';
import { nameTextProblem } from './rename';
import { list, messageById, plural, signalById } from './routing';
import { BAR_H, CARD_H, CARD_W } from './topology';
import { keepRemoved, nextId, usedIds } from './usedIds';
import { discreteVariables, signalVariables } from './discreteVariables';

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
  if (same) return `An LRU named ${same.id} already exists.`;
  const bus = p.buses.find((b) => b.name.toLowerCase() === n.toLowerCase());
  return bus && `A bus is named ${bus.name}. Give the LRU another name, so that a text that names one of them is clear.`;
}

/** The first free place on the connectivity diagram: in line with the devices there, or else on a row under everything. */
export function freePlace(p: Pick<Project, 'devices' | 'buses'>): Device['diagram'] {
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
  /** It is only of this device, and goes with it when that is deleted in a review. */
  own?: true;
}

/** Everything that refers to a device. */
export function deviceUses(p: Project, id: string): DeviceUse[] {
  const out: DeviceUse[] = [];
  for (const [messageId, row] of Object.entries(p.roles)) {
    const role = row[id];
    if (role) out.push({ text: `It ${role === 'P' ? 'sends' : 'is a receiver of'} ${messageById(p, messageId)?.name ?? messageId}`, screen: 'routing', param: messageId, ...(role === 'P' && Object.entries(row).some(([d, r]) => d !== id && r === 'P') ? {} : { own: true }) });
  }
  for (const port of p.devices.find((d) => d.id === id)?.ports ?? []) if (port.bus) out.push({ text: `Its port ${port.name} is wired to ${port.bus}`, screen: 'buses', param: port.bus, own: true });
  const mapped = signalVariables(p).filter((m) => m.device === id).map((m) => signalById(p, m.signalId)?.name ?? m.signalId);
  if (mapped.length) out.push({ text: `${plural(mapped.length, 'signal is', 'signals are')} mapped to its software: ${list(mapped)}`, screen: 'software', param: id, own: true });
  const called = discreteVariables(p).filter((m) => m.device === id).map((m) => p.discreteLinks.flatMap((l) => l.discretes).find((x) => x.id === m.discreteId)?.name ?? m.discreteId);
  if (called.length) out.push({ text: `${plural(called.length, 'discrete has a name', 'discretes have a name')} in its software: ${list(called)}`, screen: 'software', param: id, own: true });
  for (const c of p.connectors) {
    const used = Object.keys(c.pins).length;
    // An empty connector says nothing about anything else, so it goes with the device.
    if (c.dev === id) {
      if (used) out.push({ text: `Its connector ${c.ref} has ${plural(used, 'pin')} in use`, screen: 'connectors', param: id, own: true });
    } else {
      const pins = Object.entries(c.pins).filter(([, pin]) => pin[4] === id || pin[4].startsWith(`${id} `)).map(([n]) => n);
      if (pins.length) out.push({ text: `${c.dev} ${c.ref} ${pins.length === 1 ? 'pin' : 'pins'} ${list(pins)} ${pins.length === 1 ? 'goes' : 'go'} to it`, screen: 'connectors', param: c.dev });
    }
  }
  for (const l of p.discreteLinks) if (l.from === id || l.to === id) out.push({ text: `Discrete link ${l.bus} runs ${l.from === id ? `from it to ${l.to}` : `to it from ${l.from}`}. Deleting the link also frees its ports and pins`, screen: 'discretes', param: l.bus });
  for (const r of p.realizations) for (const c of r.channels ?? []) {
    const senders = Object.entries(p.roles[r.messageId] ?? {}).filter(([, x]) => x === 'P');
    const mine = senders.length === 1 && senders[0][0] === id;
    const name = signalById(p, c.signalId)?.name ?? c.signalId;
    // The channel ID leads Analog I/O to the channel itself.
    const say = (does: string) => out.push({ text: `It ${does} ${name} on analog link ${r.bus} (${c.id})`, screen: 'analog', param: c.id, ...(mine ? { own: true } : {}) });
    if (c.source.device === id) say('drives');
    if (c.receivers.some((e) => e.device === id)) say('reads');
  }
  for (const b of p.buses) for (const [label, value] of b.settings) if (value.trim() === id) out.push({ text: `The settings of ${b.name} name it under ${label}`, screen: 'buses', param: b.name });
  const uid = p.devices.find((d) => d.id === id)?.uid;
  if (uid !== undefined) for (const n of p.sourceNeeds ?? []) {
    const name = signalById(p, n.signalId)?.name ?? n.signalId;
    if (n.receiver === uid) out.push({ text: `It needs independent sources of ${name}`, screen: 'signals', param: n.signalId, own: true });
    else if (n.own?.some((x) => x.device === uid)) out.push({ text: `The need of ${deviceOf(p, n.receiver)?.id ?? n.receiver} for ${name} says that it makes the value itself`, screen: 'signals', param: n.signalId, own: true });
  }
  // There is no screen for software yet.
  if (uid !== undefined) { const { runs, ports } = linksTo(p, new Set([uid])); for (const x of runs) out.push({ text: `It runs the software ${x}`, screen: 'devices', param: uid, own: true }); for (const x of ports) out.push({ text: `The software port ${x} has a link for it`, screen: 'devices', param: uid, own: true }); }
  return out;
}

/** Only one that nothing refers to. The review in core/deleteLru.ts takes the rest along. */
export function removeDevice(p: Project, id: string): Project {
  if (!p.devices.some((d) => d.id === id) || deviceUses(p, id).length) return p;
  // A role that was cleared can leave an empty entry behind under the name.
  return keepRemoved(p, removeConnectors({ ...unsubscribeAll(p, id), devices: p.devices.filter((d) => d.id !== id) }, (c) => c.dev === id));
}
