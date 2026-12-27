import { designOf } from '../../src/core/stored/migrate';
import { named, stored } from '../../src/core/stored/names';
import { toInstances, toMessages } from '../../src/core/instances/form';
import { addDefinition, addInterface, release } from '../../src/core/instances/revisions';
import { install, transmit, wire } from '../../src/core/instances/installations';
import { subscribe } from '../../src/core/instances/subscriptions';
import type { DefinitionContent, Edited, InstanceDesign, NewId, Setting } from '../../src/core/instances/types';
import { sampleProject } from '../../src/webview/model/sample';
import type { Design, Project } from '../../src/core/model/types';

/** The scenario of issue #164: three air data computers of one kind on three buses, and four flight control computers that read two each or one. */

export const copy = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
export const storedSample = (): Project => stored(sampleProject());
export const sampleDesign = (): Design => designOf(storedSample());

/** Gives numbers in order from 5000, which no fixture has. How the product numbers new records is not decided by these edits. */
export function giver(from = 5000): NewId {
  let n = from;
  const PREFIX: Partial<Record<Parameters<NewId>[0], string>> = { device: 'ICD-DEV-', message: 'ICD-MSG-', realization: 'ICD-PHY-', definition: 'ICD-DEF-', interface: 'ICD-IFC-' };
  const PART: Partial<Record<Parameters<NewId>[0], string>> = { revision: 'R', output: 'O', input: 'I', encoding: 'E', encodingFrame: 'F', frame: 'F', hardware: 'H', hardwareMode: 'M', hardwareWire: 'W' };
  return (kind, within) => (PREFIX[kind] ? `${PREFIX[kind]}${++n}` : `${within}-${PART[kind]}${++n}`);
}
export function done(x: Edited): InstanceDesign {
  if (x.problems.length) throw new Error(x.problems.join(' '));
  return x.design;
}

/** The same design with one type of hardware for all LRUs. The sample states none, and an interface needs one. */
export function withHardware(d: InstanceDesign): InstanceDesign {
  const next = copy(d);
  next.deviceTypes = [...(next.deviceTypes ?? []), { id: 'ICD-LRU-0900', name: 'Any', ports: [{ id: 'CAN1', protocol: 'CAN', direction: 'Bidirectional' }] }];
  for (const x of next.devices) x.typeId = 'ICD-LRU-0900';
  return next;
}

/** What the workbench of today makes of a design. */
export function view(d: InstanceDesign): Project {
  const design = toMessages(copy(d));
  return named({ ...storedSample(), ...design, committed: design, history: [], baselines: [] });
}

export interface Scenario {
  d: InstanceDesign;
  newId: NewId;
  /** ADC-L, ADC-C, ADC-R. */
  adcs: string[];
  /** FCC-1 to FCC-4. */
  fccs: string[];
  buses: string[];
  /** The instances of the three, in the same order. */
  messages: string[];
  definition: string;
  interface: string;
}

const air = () => {
  const { id: _id, label: _label, state: _state, ...content } = toInstances(sampleDesign()).definitions.find((x) => x.id === 'ICD-DEF-0142')!.revisions[0];
  const can = content.encodings.find((e) => e.id.endsWith('E0301'))!;
  return { ...content, encodings: [{ ...can, id: '', frames: can.frames.map((f) => ({ ...f, id: '' })) }] } satisfies DefinitionContent;
};

/** `shared` puts all of them on one bus. */
export function threeAdcs({ shared = false, configurable = ['address'] as Setting[], released = true } = {}): Scenario {
  const newId = giver();
  const old = sampleDesign();
  const content = air();
  const can = old.buses.find((b) => b.name === 'CAN-A')!;
  const buses = (shared ? ['A'] : ['A', 'B', 'C']).map((x, i) => ({ ...copy(can), id: `ICD-BUS-010${i + 1}`, name: `CAN-${x}`, code: `CAN-${x}` }));
  const on = (i: number) => buses[shared ? 0 : i].id;
  const fccs = [[0], [0, 1], [1, 2], [2]].map((reads, i) => ({
    id: `ICD-DEV-101${i + 1}`, name: `FCC-${i + 1}`, title: 'Flight control computer', diagram: { x: 100 * i, y: 400 }, sampling: { method: 'zoh', rateHz: 50 },
    ports: [...new Set(reads.map(on))].map((bus, k) => ({ id: `P${k + 1}`, name: `CAN${k + 1}`, bus })),
  }));
  const signals = old.signals.filter((s) => content.signalIds.includes(s.id)).map(({ replaces: _replaces, ...s }) => s);
  let d: InstanceDesign = {
    ...old, signals, buses, devices: fccs, mappings: [], discreteLinks: [], connectors: [], definitions: [], interfaces: [], messages: [], subscriptions: [], realizations: [],
    deviceTypes: [{ id: 'ICD-LRU-0500', name: 'ADC-500', ports: [{ id: 'CAN1', protocol: 'CAN', direction: 'Bidirectional' }] }],
  };
  for (const k of ['roles', 'unplaced']) delete (d as unknown as Record<string, unknown>)[k];

  d = done(addDefinition(d, content, '1.2', newId));
  const definition = d.definitions[0].revisions[0];
  d = done(addInterface(d, {
    name: 'ADC-500 air data', typeIds: ['ICD-LRU-0500'], inputs: [],
    outputs: [{ id: '', definition: definition.id, required: true, ports: ['CAN1'], encodings: [definition.encodings[0].id], configurable }],
  }, '1.2', newId));
  const own = d.interfaces[0].revisions[0].id;
  if (released) for (const id of [definition.id, own]) d = done(release(d, id, 'A. Reviewer', '2026-12-24'));

  for (const [i, channel] of ['L', 'C', 'R'].entries()) {
    d = done(install(d, { name: `ADC-${channel}`, title: 'Air data computer', typeId: 'ICD-LRU-0500', interfaceRevision: own, redundancy: { group: 'ADC', channel }, diagram: { x: 100 * i, y: 100 } }, newId));
    const device = d.devices.at(-1)!;
    d = done(wire(d, device.id, 'P1', on(i)));
    d = done(transmit(d, d.messages.at(-1)!.id, { bus: on(i), port: 'P1' }, newId));
  }
  const messages = d.messages.map((m) => m.id);
  for (const [m, f] of [[0, 0], [0, 1], [1, 1], [1, 2], [2, 2], [2, 3]]) d = done(subscribe(d, { messageId: messages[m], device: fccs[f].id }));
  return { d, newId, adcs: d.devices.filter((x) => x.name?.startsWith('ADC')).map((x) => x.id), fccs: fccs.map((x) => x.id), buses: buses.map((b) => b.id), messages, definition: definition.id, interface: own };
}

/** The same LRUs, which now read a configuration: ADC-L and ADC-C from two different units, and ADC-R from none. A second input is optional, and nobody uses it. */
export function withConfiguration(): Scenario & { configuration: string; units: string[]; sources: string[]; inputs: string[] } {
  const s = threeAdcs({ released: false });
  let d = s.d;
  // Its only signal has its bits, so that the message can be subscribed.
  const whole = d.definitions[0].revisions[0].encodings[0].frames[0].layout!;
  const layout = { ...whole, fields: whole.fields.filter((f) => f.signalId === d.signals[0].id) };
  d = done(addDefinition(d, { name: 'Aircraft_Configuration', subsystemId: d.definitions[0].revisions[0].subsystemId, signalIds: [d.signals[0].id], requirements: [], encodings: [{ id: '', frames: [{ id: '', address: '0x200', rateHz: 1, payloadBytes: 8, layout }] }] }, '1', s.newId));
  const r = d.definitions.at(-1)!.revisions[0];
  const own = d.interfaces[0].revisions[0];
  own.inputs.push(...['Configuration', 'Maintenance'].map((name, i) => ({ id: `${d.interfaces[0].id}-I${i + 1}`, name, accepts: [r.id], required: i === 0, ports: ['CAN1'] })));
  const units = [1, 2].map((i) => `ICD-DEV-102${i}`);
  const sources = [1, 2].map((i) => `ICD-MSG-030${i}`);
  for (const i of [0, 1]) {
    d.devices.push({ id: units[i], name: `CFG-${i + 1}`, title: 'Configuration unit', diagram: { x: 0, y: 0 }, ports: [{ id: 'P1', name: 'CAN1', bus: s.buses[i] }] });
    d.messages.push({ id: sources[i], definition: r.id, publisher: units[i], code: `CFG_${i + 1}` });
    d = done(transmit(d, sources[i], { bus: s.buses[i], port: 'P1' }, s.newId));
    d = done(subscribe(d, { messageId: sources[i], device: s.adcs[i], input: own.inputs[0].id }));
  }
  return { ...s, d, configuration: r.id, units, sources, inputs: own.inputs.map((x) => x.id) };
}

/**
 * The configuration units send on every bus, so that each ADC can take either of them: a source is chosen only where it
 * arrives (#311).
 */
export function onEveryBus<T extends ReturnType<typeof withConfiguration>>(c: T): T {
  let d = copy(c.d);
  for (const [i, unit] of c.units.entries()) {
    for (const [k, bus] of c.buses.filter((_, n) => n !== i).entries()) {
      d.devices.find((x) => x.id === unit)!.ports.push({ id: `P${k + 2}`, name: `CAN${k + 2}`, bus });
      d = done(transmit(d, c.sources[i], { bus, port: `P${k + 2}` }, c.newId));
    }
  }
  return { ...c, d };
}

/** Numbers that look random and are the same in every run. */
export function dice(seed: number) {
  let s = seed;
  const below = (n: number) => { s = (s * 1103515245 + 12345) % 2147483648; return Math.floor((s / 2147483648) * n); };
  return { below, pick: <T,>(xs: T[]): T => xs[below(xs.length)], chance: (p: number) => below(1000) < p * 1000 };
}
export type Dice = ReturnType<typeof dice>;

/** A design as older versions could store it, with everything they let through: several publishers, none, roles of messages that are gone, repeated names and IDs, odd device names. */
export function randomOld(r: Dice): Design {
  const d = copy(sampleDesign());
  const devices = [...d.devices.map((x) => x.id), 'ICD-DEV-9999', 'constructor', '__proto__'];
  for (const m of d.messages) {
    if (r.chance(0.2)) m.name = d.messages[0].name;
    if (r.chance(0.1)) (m as unknown as Record<string, unknown>).label = 'an old value';
    if (r.chance(0.1)) (m as unknown as Record<string, unknown>).status = 'Draft';
  }
  const rows = Object.entries(d.roles).map(([id, row]): [string, Record<string, 'P' | 'S' | ''>] => {
    const cells = new Map(Object.entries(row));
    for (let i = r.below(4); i > 0; i--) cells.set(r.pick(devices), r.pick(['P', 'S', ''] as const));
    if (r.chance(0.2)) cells.delete(r.pick([...cells.keys()]));
    return [id, r.chance(0.05) ? {} : Object.fromEntries(cells)];
  });
  if (r.chance(0.5)) rows.push(['ICD-MSG-9999', { [r.pick(devices)]: 'P', 'ICD-DEV-0001': 'S' }]);
  d.roles = Object.fromEntries(rows.filter(() => !r.chance(0.1)));
  d.realizations = d.realizations.flatMap((x) => {
    const again = { ...copy(x), id: `${x.id}9`, frames: copy(x.frames).map((f) => ({ ...f, id: f.id.replace(x.id, `${x.id}9`) })), ...(x.channels ? { channels: copy(x.channels).map((c) => ({ ...c, id: c.id.replace(x.id, `${x.id}9`) })) } : {}) };
    if (r.chance(0.2)) again.messageId = r.pick([...d.messages.map((m) => m.id), 'ICD-MSG-9999']);
    if (r.chance(0.1)) again.frames = [];
    return r.chance(0.1) ? [] : r.chance(0.3) ? [x, again] : [x];
  });
  if (r.chance(0.2)) d.messages.splice(r.below(d.messages.length), 1);
  if (r.chance(0.1)) d.messages.push({ ...copy(d.messages[0]), name: 'Same ID' });
  if (r.chance(0.2)) d.devices[r.below(d.devices.length)].ports = [];
  if (d.devices[0].ports.length && r.chance(0.2)) (d.devices[0].ports[0] as unknown as Record<string, unknown>).id = 'mine';
  if (r.chance(0.3)) d.mappings.reverse();
  return d;
}
