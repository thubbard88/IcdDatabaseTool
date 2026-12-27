import { same } from '../diff';
import { readLimit } from '../discreteLevels';
import type { AnalogChannel, DiscreteLink } from '../model/types';
import { list } from '../routing';
import { refTo } from '../stored/names';
import { instanceShapeProblems } from '../stored/validate';
import { channelKept, channelRead, connectorKept, connectorRead, endFields, fieldsOfPart, fromFields, hardwareNow, hardwareOf, linkKept, linkRead, partsOf, wireField, type Hardware, type Part, type PartKind, type Side, type Values } from './hardware';
import { hardwareProblems } from './hardwareChecks';
import { asEdit, isMeasured, labelOf, placesOf, valueText, wholeDiffers, wholeHardware, type Place, type WholeHardware } from './hardwareUse';
import { NEEDED, ownProblem } from './hardwareWrite';
import { nextLabel } from './labels';
import { reviseFrom } from './revisions';
import type { Edited, HardwareUse, InstanceDesign, InterfaceRevision, NewId, OwnValue, SharedAnalog, SharedConnector, SharedDiscrete, SharedPin, StoredChannel, StoredConnector, StoredLink } from './types';
import { deviceName, deviceOf, interfaceRevision } from './values';

/**
 * Sharing hardware data: LRUs with one description and values of their own get those that are the same from the description
 * (issue 408, section 4 of docs/design/shared-hardware.md). `sharePlan` says what is the same, what differs and what a
 * person still has to say. It chooses nothing. `shareHardware` does what was said as one edit, and only once it has read
 * the design before and after and found no other value changed.
 */

// ---------------------------------------------------------------------------
// What a person says

export interface Sharing {
  /** InterfaceRevision.id that the LRUs are on. */
  revision: string;
  /** InstalledDevice.id. */
  devices: string[];
  /**
   * Which records are the same part, where the program cannot tell: a word for each, by `Place.at`, and for one of several
   * discretes on a link by that and its ID. The same word is the same part. An empty one leaves it with the LRU.
   */
  together?: Record<string, string>;
  /** By `ShareGroup.key`. */
  parts?: Record<string, PartSaid>;
  /** Of the new revision, where the one they are on is released. */
  label?: string;
}
export interface PartSaid {
  /** Not shared: each LRU keeps its data. */
  out?: boolean;
  /** The part that the LRUs join, with the mode of each where it has several. "new" makes another one beside those that are there. */
  into?: 'new' | { part: string; modes?: Record<string, string> };
  name?: string;
  /** What the connector is called on the unit, where the LRUs do not agree. */
  ref?: string;
  /** Without any there is one mode for all. */
  modes?: { name: string; devices: string[] }[];
  /** By `ShareRow.key`. */
  values?: Record<string, ValueSaid>;
  /** More fields that an LRU may set for itself. Those that one of them sets now are allowed without being named. */
  configurable?: string[];
}
export interface ValueSaid {
  /** The shared value: one of theirs, or another. `null` says that the description does not state it. Not for a part that is there. */
  value?: unknown;
  /** The field is left with each LRU, and this is why. The reason is only asked for where the value is then set here. */
  each?: { reason?: string };
  /** LRUs with another value that take the shared one. */
  take?: string[];
  /** LRUs with another value that keep it, each with its reason. */
  keep?: Record<string, string>;
}

// ---------------------------------------------------------------------------
// What the program answers

export interface ShareCell {
  device: string;
  name: string;
  value: unknown;
  text: string;
  /** It was measured on this unit. */
  measured?: true;
  /** It is another value than the shared one, and what becomes of it. `undefined` while nobody has said. */
  differs?: { says?: 'takes' | 'keeps'; reason?: string };
}
export interface ShareRow {
  /** The place of the mode in the list and the field: "0/errors.offset". Without the mode where it does not depend on one. */
  key: string;
  mode?: number;
  field: string;
  label: string;
  cells: ShareCell[];
  /** All of them have the same, so it is proposed. */
  equal: boolean;
  /** It is of the wire in this aircraft more than of the unit, so it may rather stay with each LRU. */
  ofWiring?: true;
  /** They differ as text, and are the same amount: 1.5 V and 1500 mV. */
  sameAmount?: true;
  /** Ports that this contact could be for, as several are on its bus. PortType.id */
  among?: string[];
  /** What is shared, once that is known. */
  shared?: { value: unknown; text: string };
  /** It stays with each LRU. `why` where it cannot be otherwise. */
  each?: { why?: string; reason?: string };
  /** It can be left with each LRU. */
  canStay: boolean;
  /** What a person still has to say. */
  open?: string;
}
export interface ShareGroup {
  key: string;
  kind: PartKind;
  side?: Side;
  /** PortType.id */
  port?: string;
  name: string;
  out: boolean;
  /** Parts of the description that these could be. */
  there: { id: string; name: string; modes: { id: string; name: string }[] }[];
  into?: string;
  members: Place[];
  modes: { id?: string; name: string; devices: string[] }[];
  /** The discretes that are one wire each. `id` is that of a wire that is there. */
  wires: { word: string; id?: string; name: string; members: { device: string; discrete: string }[] }[];
  rows: ShareRow[];
}
/** Records of which the program cannot tell which belongs to which. Those without a word stay with their LRU. */
export interface ShareAsk {
  key: string;
  kind: PartKind | 'wire';
  side?: Side;
  port?: string;
  /** `key` is the one for `Sharing.together`. */
  items: { key: string; device: string; name: string; title: string; word?: string }[];
  /** Words that stand for wires of the part, where the LRUs join one. */
  words?: { word: string; name: string }[];
}
export interface SharePlan {
  groups: ShareGroup[];
  ask: ShareAsk[];
  /** Records that cannot be shared as they are, and why. */
  left: { device: string; name: string; title: string; text: string }[];
  /** What a person still has to say before it can be done. */
  open: string[];
  problems: string[];
}

/** The LRUs that can share, and those with the description that are on another revision of it. None is chosen. */
export function lrusToShare(d: InstanceDesign, revisionId: string): { lrus: { id: string; name: string; own: number; shared: number }[]; elsewhere: { id: string; name: string; label: string }[]; problems: string[] } {
  const own = interfaceRevision(d, revisionId);
  if (!own) return { lrus: [], elsewhere: [], problems: [`There is no description revision ${revisionId}.`] };
  const others = new Map(d.interfaces.find((x) => x.revisions.includes(own))!.revisions.filter((r) => r !== own).map((r) => [r.id, r.label]));
  const on = d.devices.filter((x) => x.interfaceRevision === revisionId);
  const places = placesOf(d, new Set(on.map((x) => x.id)));
  return {
    lrus: on.map((x) => { const mine = places.filter((y) => y.device === x.id); return { id: x.id, name: deviceName(d, x.id), own: mine.filter((y) => !y.use).length, shared: mine.filter((y) => y.use).length }; }),
    elsewhere: d.devices.flatMap((x) => { const label = others.get(x.interfaceRevision ?? ''); return label === undefined ? [] : [{ id: x.id, name: deviceName(d, x.id), label }]; }),
    problems: typeProblems(own),
  };
}
const typeProblems = (r: InterfaceRevision) => (r.typeIds.length === 1 ? [] : [`${r.name} ${r.label} is for ${r.typeIds.length || 'no'} LRU types. Only a description for exactly one can say what its hardware is.`]);

// ---------------------------------------------------------------------------
// The values of one record, so that those of several can be compared

/** What stands for a connector that becomes a part by this very edit, in the pins of an analog end. */
const TO = '@';
interface Cell {
  value: unknown;
  /** Ports that a contact could be for, as several are on its bus. */
  among?: string[];
  /** Why the description cannot say it. */
  bound?: string;
}
const stated = (v: unknown) => (v === undefined || v === null || v === '' ? undefined : v);
const fits = (c: Cell | undefined, value: unknown): boolean => {
  const own = stated(c?.value);
  if (same(own ?? null, stated(value) ?? null)) return true;
  const port = (value as SharedPin | null | undefined)?.port;
  return port !== undefined && !!c?.among?.includes(port) && same({ ...(own as SharedPin), port }, value);
};
const PIN = /^pins\.(.+)$/;
const isPin = (kind: PartKind, field: string) => kind === 'connector' && PIN.test(field);
const isWire = (kind: PartKind, field: string) => kind === 'discrete' && field.startsWith('wire.');
const wireOf = (field: string) => { const at = field.lastIndexOf('.'); return { word: field.slice('wire.'.length, at), state: field.slice(at + 1) as 'activeState' | 'unpowered' }; };
/** Left out of the description, an LRU has it in its record as before, and needs no reason. */
export const staysBare = (kind: PartKind, field: string) => isPin(kind, field) || isWire(kind, field) || (kind === 'analog' && field === 'scaling');

interface Context { d: InstanceDesign; h: Hardware; /** The part that a connector of an LRU is or becomes. */ connector: (device: string, ref: string) => string | undefined }
function cellsOf({ d, h, connector }: Context, x: Place, wordOf: (discrete: string) => string | undefined): Map<string, Cell> {
  const out = new Map<string, Cell>();
  const device = deviceOf(d, x.device)!;
  if (x.kind === 'analog') {
    const c = channelRead(h, x.record as StoredChannel);
    const end = x.side === 'source' ? c.source : c.receivers.find((e) => e.device === refTo(x.device))!;
    out.set('quantity', { value: c.quantity });
    for (const [k, value] of endFields(end)) {
      if (k !== 'pins') { out.set(k, { value }); continue; }
      const pins = value as { connector: string };
      const to = connector(x.device, pins.connector);
      out.set(k, { value: { ...pins, connector: to ?? pins.connector }, ...(to === undefined ? { bound: `${x.title} is on ${pins.connector || 'a connector'} of ${deviceName(d, x.device)}, which is not a part of the description. Share that connector as well.` } : {}) });
    }
    if (x.side === 'source' && c.scaling) out.set('scaling', { value: c.scaling });
    return out;
  }
  if (x.kind === 'discrete') {
    const l = linkRead(h, x.record as StoredLink);
    for (const [k, value] of l[x.side!]) out.set(k, { value });
    if (x.side === 'source') for (const y of l.discretes) { const word = wordOf(y.id); if (word) { out.set(`wire.${word}.activeState`, { value: y.activeState }); out.set(`wire.${word}.unpowered`, { value: y.unpoweredSource }); } }
    return out;
  }
  const c = connectorRead(h, x.record as StoredConnector);
  out.set('type', { value: c.type });
  out.set('gender', { value: c.gender });
  for (const [contact, [name, what, direction]] of Object.entries(c.pins)) {
    const ports = what ? device.ports.filter((p) => p.bus === what && p.portId !== undefined).map((p) => p.portId!) : [];
    const bus = what && !ports.length ? d.buses.find((b) => refTo(b.id) === what) : undefined;
    const value = !name && !what && !direction ? undefined : { name, ...(ports.length ? { port: ports[0] } : what ? { use: what } : {}), direction };
    out.set(`pins.${contact}`, { value, ...(ports.length > 1 ? { among: ports } : {}), ...(bus ? { bound: `Contact ${contact} is for ${bus.name} at ${device.name ?? device.id}, and no port of its LRU type is on that.` } : {}) });
  }
  return out;
}

// ---------------------------------------------------------------------------
// The plan

const ONE = 'Usual';
const slotOf = (x: Place) => (x.kind === 'connector' ? x.kind : `${x.kind}/${x.side}/${x.port}`);
const whatIs = (g: { kind: PartKind; side?: Side; port?: string }) => (g.kind === 'connector' ? 'connector' : `${g.kind} ${g.side === 'source' ? 'output' : 'input'} ${g.port}`);

/** What is worked out of a row and is not for the screens. */
interface Decided { value?: unknown; each?: { reason: string }; cells: Map<string, Cell>; keeps: Map<string, string>; takes: Set<string> }
interface Worked { plan: SharePlan; decided: Map<ShareRow, Decided>; h: Hardware }

/** What is the same, what differs, and what is still to be said. Changes nothing. */
export const sharePlan = (d: InstanceDesign, x: Sharing): SharePlan => worked(d, x).plan;

function worked(d: InstanceDesign, x: Sharing): Worked {
  const h = hardwareOf(d);
  const plan: SharePlan = { groups: [], ask: [], left: [], open: [], problems: [] };
  const decided: Worked['decided'] = new Map();
  const own = interfaceRevision(d, x.revision);
  if (!own) { plan.problems.push(`There is no description revision ${x.revision}.`); return { plan, decided, h }; }
  const devices = [...new Set(x.devices)];
  plan.problems.push(...typeProblems(own));
  const known = devices.filter((id) => deviceOf(d, id));
  for (const id of devices) {
    const device = deviceOf(d, id);
    if (!device) plan.problems.push(`There is no LRU ${id}.`);
    else if (device.interfaceRevision !== x.revision) plan.problems.push(`${deviceName(d, id)} is not on ${own.name} ${own.label}. All LRUs that share have to be on one revision.`);
  }
  if (!devices.length) plan.open.push('Choose the LRUs.');
  if (plan.problems.length || !devices.length) return { plan, decided, h };

  const name = (id: string) => deviceName(d, id);
  const says = (key: string) => x.parts?.[key] ?? {};
  const word = (key: string) => x.together?.[key]?.trim();
  const slots = new Map<string, Place[]>();
  for (const p of placesOf(d, new Set(known))) {
    if (p.use) continue;
    if (p.kind !== 'connector' && p.port === undefined) {
      plan.left.push({ device: p.device, name: name(p.device), title: p.title, text: p.kind === 'analog' ? `${p.title} at ${name(p.device)} names no port of its LRU type.` : `${p.title} at ${name(p.device)} is on a bus that not exactly one port of its LRU type is wired to.` });
    } else slots.set(slotOf(p), [...(slots.get(slotOf(p)) ?? []), p]);
  }
  const parts = partsOf(own.hardware);
  const make = (key: string, members: Place[]): void => {
    const { kind, side, port } = members[0];
    const twice = members.find((p, i) => members.findIndex((y) => y.device === p.device) < i);
    if (twice) { plan.problems.push(`${name(twice.device)} has two records for one ${whatIs(members[0])}: ${list(members.filter((p) => p.device === twice.device).map((p) => p.title))}. One part is one of them.`); return; }
    const said = says(key);
    const there = parts.filter((p) => p.kind === kind && (p.kind === 'connector' || (p.side === side && p.port === port)));
    const into = typeof said.into === 'object' ? there.find((p) => p.id === (said.into as { part: string }).part) : undefined;
    const g: ShareGroup = {
      key, kind, ...(side ? { side } : {}), ...(port === undefined ? {} : { port }), out: said.out === true, members, modes: [], wires: [], rows: [], ...(into ? { into: into.id } : {}),
      name: into?.name ?? (said.name?.trim() || (kind === 'connector' ? members[0].title : port!)), there: there.map((p) => ({ id: p.id, name: p.name, modes: 'modes' in p ? p.modes.map((m) => ({ id: m.id, name: m.name })) : [] })),
    };
    plan.groups.push(g);
    if (g.out) return;
    if (typeof said.into === 'object' && !into) plan.open.push(`${said.into.part} is not a ${whatIs(g)} of the description. Choose another part.`);
    else if (there.length && !said.into) plan.open.push(`The description has ${list(there.map((p) => p.name))} for this ${whatIs(g)} already. Say whether ${list(members.map((p) => name(p.device)))} ${members.length === 1 ? 'uses' : 'use'} that, or whether this is another one.`);
    if (kind === 'connector' && !into) {
      const refs = new Set(members.map((p) => p.title));
      if (refs.size > 1 && !said.ref?.trim()) plan.open.push(`${list([...refs])} are one connector. Say what it is called on the unit.`);
    }
    modesOf(g, said, into);
    if (kind === 'discrete') wiresOf(g, into);
  };
  function modesOf(g: ShareGroup, said: PartSaid, into: Part | undefined): void {
    const all = g.members.map((p) => p.device);
    if (g.kind === 'connector') return;
    if (into && 'modes' in into) {
      const chosen = typeof said.into === 'object' ? said.into.modes ?? {} : {};
      const of = (id: string) => (into.modes.length === 1 ? into.modes[0].id : chosen[id]);
      g.modes = into.modes.map((m) => ({ id: m.id, name: m.name, devices: all.filter((id) => of(id) === m.id) })).filter((m) => m.devices.length);
    } else {
      g.modes = said.modes?.length ? said.modes.map((m) => ({ name: m.name.trim(), devices: m.devices.filter((id) => all.includes(id)) })) : [{ name: ONE, devices: all }];
      const names = g.modes.map((m) => m.name);
      if (names.some((n) => !n)) plan.open.push(`Give each mode of ${g.name} a name.`);
      if (new Set(names).size < names.length) plan.open.push(`Two modes of ${g.name} have the same name.`);
      const empty = g.modes.filter((m) => !m.devices.length);
      if (empty.length) plan.open.push(`No LRU is in the mode ${list(empty.map((m) => m.name || 'without a name'))} of ${g.name}.`);
    }
    const count = (id: string) => g.modes.filter((m) => m.devices.includes(id)).length;
    const [none, several] = [all.filter((id) => !count(id)), all.filter((id) => count(id) > 1)];
    if (none.length) plan.open.push(`Choose the mode of ${g.name} for ${list(none.map(name))}.`);
    if (several.length) plan.open.push(`${list(several.map(name))} can be in one mode of ${g.name} only.`);
  }
  function wiresOf(g: ShareGroup, into: Part | undefined): void {
    const items = g.members.flatMap((p) => (p.record as StoredLink).discretes.map((y) => ({ key: `${p.at}/${y.id}`, device: p.device, discrete: y.id, name: name(p.device), title: y.name })));
    const wires = into?.kind === 'discrete' ? into.wires : undefined;
    const single = g.members.every((p) => (p.record as StoredLink).discretes.length === 1) && (!wires || wires.length === 1) && items.every((y) => word(y.key) === undefined);
    const of = (y: (typeof items)[number]) => (single ? wires?.[0].id ?? g.port! : word(y.key));
    if (!single && items.length) plan.ask.push({ key: `${g.key}/wires`, kind: 'wire', ...(g.side ? { side: g.side } : {}), port: g.port, items: items.map(({ discrete: _d, ...y }) => ({ ...y, ...(word(y.key) === undefined ? {} : { word: word(y.key) }) })), ...(wires ? { words: wires.map((w) => ({ word: w.id, name: w.name })) } : {}) });
    for (const y of items) {
      const w = of(y);
      if (!w) continue;
      const there = wires?.find((z) => z.id === w);
      if (wires && !there) { plan.open.push(`${w} is not a wire of ${g.name}.`); continue; }
      const had = g.wires.find((z) => z.word === w);
      if (had?.members.some((m) => m.device === y.device)) plan.problems.push(`Two discretes of ${y.name} cannot be one wire of ${g.name}.`);
      else if (had) had.members.push({ device: y.device, discrete: y.discrete });
      else g.wires.push({ word: w, ...(there ? { id: there.id } : {}), name: there?.name ?? w, members: [{ device: y.device, discrete: y.discrete }] });
    }
  }

  // Which part each connector is comes first, as analog ends are on it.
  for (const [slot, places] of [...slots].sort(([a], [b]) => Number(b === 'connector') - Number(a === 'connector'))) {
    const auto = places.length === known.length && new Set(places.map((p) => p.device)).size === known.length && places.every((p) => word(p.at) === undefined);
    if (auto) { make(slot, places); continue; }
    const { kind, side, port } = places[0];
    plan.ask.push({ key: slot, kind, ...(side ? { side } : {}), ...(port === undefined ? {} : { port }), items: places.map((p) => ({ key: p.at, device: p.device, name: name(p.device), title: p.title, ...(word(p.at) === undefined ? {} : { word: word(p.at) }) })) });
    const words = new Map<string, Place[]>();
    for (const p of places) { const w = word(p.at); if (w) words.set(w, [...(words.get(w) ?? []), p]); }
    for (const [w, members] of words) make(`${slot}/${w}`, members);
  }

  const connectorAt = new Map<string, string>();
  for (const c of d.connectors) if (c.use) connectorAt.set(`${c.dev}|${c.ref}`, c.use.of);
  for (const g of plan.groups) if (g.kind === 'connector' && !g.out) for (const p of g.members) connectorAt.set(`${refTo(p.device)}|${p.title}`, g.into ?? TO + g.key);
  const context: Context = { d, h, connector: (device, ref) => connectorAt.get(`${refTo(device)}|${ref}`) };
  const names = (id: string) => (id.startsWith(TO) ? plan.groups.find((g) => TO + g.key === id)?.members[0].title : parts.find((p): p is Extract<Part, { kind: 'connector' }> => p.id === id && p.kind === 'connector')?.ref) ?? id;
  for (const g of plan.groups) {
    if (g.out) continue;
    const said = says(g.key);
    const part = g.into === undefined ? undefined : parts.find((p) => p.id === g.into);
    const cells = new Map(g.members.map((p) => [p.device, cellsOf(context, p, (discrete) => g.wires.find((w) => w.members.some((m) => m.discrete === discrete && m.device === p.device))?.word)]));
    const all = g.members.map((p) => p.device);
    const sets: { mode?: number; id?: string; devices: string[]; fields: (f: string) => boolean }[] = g.kind === 'connector' ? [{ devices: all, fields: () => true }]
      : [...g.modes.map((m, mode) => ({ mode, id: m.id, devices: m.devices, fields: (f: string) => !isWire(g.kind, f) })), ...(g.kind === 'discrete' ? [{ devices: all, fields: (f: string) => isWire(g.kind, f) }] : [])];
    for (const set of sets) {
      const shared = part && sharedOf(part, set.id, g);
      const mine = [...new Set([...set.devices.flatMap((id) => [...cells.get(id)!.keys()]), ...(shared?.keys() ?? [])])].filter(set.fields);
      for (const field of mine) {
        // A wire is only of those that have it.
        const wire = isWire(g.kind, field) ? g.wires.find((w) => w.word === wireOf(field).word)! : undefined;
        // The scaling of a part that is there is for one signal, and an LRU with another keeps the one in its channel.
        const signal = field === 'scaling' && shared?.has(field) && part?.kind === 'analog' ? part.modes.find((m) => m.id === set.id)!.scaling!.signalId : undefined;
        const at = set.devices.filter((id) => (wire ? wire.members.some((m) => m.device === id) : signal === undefined || (g.members.find((p) => p.device === id)!.record as StoredChannel).signalId === signal));
        if (!at.length) continue;
        const row = rowOf(g, field, set.mode, at, cells, said, part, shared);
        if (row) g.rows.push(row);
      }
      if (g.kind === 'analog') filterOf(g, set.mode!, set.devices);
    }
  }

  function rowOf(g: ShareGroup, field: string, mode: number | undefined, at: string[], all: Map<string, Map<string, Cell>>, said: PartSaid, part: Part | undefined, shared: Values | undefined): ShareRow | undefined {
    const cells = new Map(at.map((id) => [id, all.get(id)!.get(field) ?? { value: undefined }]));
    const key = mode === undefined ? field : `${mode}/${field}`;
    const s = said.values?.[key];
    const label = `${wireLabel(g, field)}${labelOf(g.kind, field)}`;
    const about = `"${label}" of ${g.name}${g.modes.length > 1 && mode !== undefined ? `, ${g.modes[mode].name}` : ''}`;
    const first = [...cells.values()].find((c) => c.value !== undefined);
    const equal = at.every((id) => fits(cells.get(id), first?.value)) && !(first?.among);
    // Nobody says anything of it, such as a contact that only has a wire.
    if (!part && at.every((id) => stated(cells.get(id)!.value) === undefined) && first?.value !== '' && !s) return undefined;
    const bound = [...cells.values()].find((c) => c.bound)?.bound;
    const signals = field === 'scaling' && g.kind === 'analog' ? new Set(at.map((id) => (g.members.find((p) => p.device === id)!.record as StoredChannel).signalId)) : undefined;
    const why = isPin(g.kind, field) ? bound ?? (part && !shared!.has(field) ? 'The description does not have this contact.' : undefined)
      : signals && signals.size > 1 ? 'A scaling can be shared only for one signal, and these carry different ones.'
        : part && !shared!.has(field) && staysBare(g.kind, field) ? 'The description does not say it for this one.' : undefined;
    const canStay = !part && !(g.kind !== 'discrete' && NEEDED.has(field));
    const row: ShareRow = { key, ...(mode === undefined ? {} : { mode }), field, label, equal, canStay, cells: at.map((id) => { const { value } = cells.get(id)!; return { device: id, name: name(id), value, text: valueText(g.kind, field, value, names, all.get(id)!.get('quantity')?.value), ...(isMeasured(value) ? { measured: true as const } : {}) }; }) };
    if (g.kind === 'discrete' && field === 'Max latency') row.ofWiring = true;
    if (first?.among && !part) row.among = first.among;
    if (!equal && g.kind === 'discrete' && sameAmount(field, [...cells.values()].map((c) => c.value))) row.sameAmount = true;
    const done: Decided = { cells, keeps: new Map(), takes: new Set() };
    decided.set(row, done);
    const ask = (text: string) => { row.open = text; plan.open.push(text); };

    if (why !== undefined) { row.each = { why }; done.each = { reason: '' }; return row; }
    if (!part && s?.each) {
      const reason = s.each.reason?.trim() ?? '';
      row.each = { reason };
      if (!canStay) ask(`${about} cannot be left with each LRU. Choose a value.`);
      else if (!reason && !staysBare(g.kind, field) && at.some((id) => stated(cells.get(id)!.value) !== undefined)) ask(`Say why each LRU has its own ${about}.`);
      done.each = { reason };
      return row;
    }
    let value: unknown;
    if (part) value = shared!.get(field);
    else if (s && Object.hasOwn(s, 'value')) value = s.value ?? undefined;
    else if (equal && !bound) value = first?.value;
    else { ask(bound ?? (first?.among ? `${about} is on a bus with several ports of the LRU: ${list(first.among)}. Say which port it is.` : `${about} differs. Choose the value that is shared${canStay ? ', or leave it with each LRU' : ''}.`)); return row; }
    if (value !== undefined && typeof value === 'object' && field === 'pins' && g.kind === 'analog' && ![...connectorAt.values()].includes((value as { connector: string }).connector)) { ask(bound ?? `${about}: that connector is not a part of the description.`); return row; }
    if (stated(value) === undefined && !canStay && !part) { ask(`${about} cannot be empty.`); return row; }
    // Left out of the description, a contact, a state or a scaling is with each LRU as before.
    if (!part && stated(value) === undefined && isPin(g.kind, field)) { row.each = {}; done.each = { reason: '' }; return row; }
    done.value = value;
    row.shared = { value, text: valueText(g.kind, field, value, names, shared ? shared.get('quantity') : at.map((id) => all.get(id)!.get('quantity')?.value).reduce((a, b) => (a === b ? a : undefined))) };
    const waits: string[] = [];
    for (const c of row.cells) {
      if (fits(cells.get(c.device), value)) continue;
      c.differs = {};
      const reason = s?.keep?.[c.device];
      if (s?.take?.includes(c.device)) { c.differs.says = 'takes'; done.takes.add(c.device); if (reason !== undefined) ask(`${c.name} can take the shared value for ${about} or keep its own, not both.`); continue; }
      if (reason === undefined) { waits.push(c.name); continue; }
      c.differs = { says: 'keeps', reason: reason.trim() };
      done.keeps.set(c.device, reason.trim());
      const absent = isPin(g.kind, field) && !all.get(c.device)!.has(field);
      const wrong = absent ? `${c.name} does not have ${label} at all, so it cannot keep that. Take the shared value, or leave the contact with each LRU.`
        : !reason.trim() ? `Say why ${c.name} keeps its own ${about}.`
          : part ? ownOf(g, field, cells.get(c.device)!, value, reason, wireIds(g)).map((o) => ownProblem(part, o)).find((t) => t !== undefined) : undefined;
      if (wrong) ask(wrong);
    }
    if (waits.length) ask(`${list(waits)} ${waits.length === 1 ? 'has' : 'have'} another value for ${about}. Say for each whether it takes the shared one or keeps its own.`);
    return row;
  }
  /** Nothing can be said of a filter without its response: neither by the description, nor by what an LRU then has. */
  function filterOf(g: ShareGroup, mode: number, at: string[]): void {
    const mine = g.rows.filter((y) => y.mode === mode && y.field.startsWith('filter.') && y.open === undefined);
    const whole = (value: (s: Decided) => unknown) => { const says = mine.filter((y) => stated(value(decided.get(y)!)) !== undefined).map((y) => y.field); return !says.length || says.includes('filter.response'); };
    const has = (id: string) => (s: Decided) => (s.each || s.keeps.has(id) ? s.cells.get(id)?.value : s.value);
    if (whole((s) => (s.each ? undefined : s.value)) && at.every((id) => whole(has(id)))) return;
    plan.open.push(`"${labelOf(g.kind, 'filter.response')}" of ${g.name} has to go with the rest of the filter: share it, or leave all of the filter with each LRU.`);
  }
  return { plan, decided, h };
}
const wireLabel = (g: ShareGroup, field: string) => (isWire(g.kind, field) && g.wires.length > 1 ? `${g.wires.find((w) => w.word === wireOf(field).word)?.name}: ` : '');
const wireIds = (g: ShareGroup) => new Map(g.wires.flatMap((w) => (w.id === undefined ? [] : [[w.word, w.id] as const])));
/** The same amount in other words, which only a figure with a unit can be. */
function sameAmount(label: string, values: unknown[]): boolean {
  const read = values.map((v) => (typeof v === 'string' ? { sign: /^[<>≤≥]?/.exec(v.trim())![0], n: readLimit(label, v) } : undefined));
  const [a] = read;
  return a?.n !== undefined && read.every((x) => x?.n !== undefined && x.sign === a.sign && Math.abs(x.n - a.n!) <= 1e-9 * Math.abs(a.n!));
}
/** What a part that is there says, in the form of the rows here. */
function sharedOf(part: Part, mode: string | undefined, g: ShareGroup): Values {
  if (part.kind === 'connector') return new Map<string, unknown>([['type', part.type], ['gender', part.gender], ...Object.entries(part.pins).map(([c, p]) => [`pins.${c}`, p] as const)]);
  if (part.kind === 'discrete') {
    const m = part.modes.find((x) => x.id === mode);
    if (m) return new Map(m.rows);
    return new Map(g.side === 'receiver' ? [] : g.wires.flatMap((w) => { const x = part.wires.find((y) => y.id === w.id); return (['activeState', 'unpowered'] as const).flatMap((f) => (x?.[f] === undefined ? [] : [[`wire.${w.word}.${f}`, x[f]] as const])); }));
  }
  const out = fieldsOfPart(part, mode) ?? new Map<string, unknown>();
  const signal = part.modes.find((m) => m.id === mode)?.scaling?.signalId;
  if (signal !== undefined && g.members.every((p) => (p.record as StoredChannel).signalId !== signal)) out.delete('scaling');
  return out;
}
/** What an LRU then sets for itself: the value of its own, by the fields of the part. */
function ownOf(g: ShareGroup, field: string, cell: Cell, shared: unknown, reason: string, wires: ReadonlyMap<string, string>, connector: (id: string) => string = (x) => x): OwnValue[] {
  if (isPin(g.kind, field)) {
    const [mine, theirs] = [(cell.value ?? {}) as Partial<SharedPin>, shared as SharedPin];
    return (['name', 'port', 'use', 'direction'] as const).flatMap((f) => (same(mine[f] ?? null, theirs[f] ?? null) ? [] : [{ field: `${field}.${f}`, value: mine[f] ?? null, reason }]));
  }
  if (isWire(g.kind, field)) { const { word, state } = wireOf(field); return [{ field: wireField(wires.get(word) ?? word, state), value: cell.value ?? null, reason }]; }
  const value = field === 'pins' && cell.value ? { ...(cell.value as { connector: string }), connector: connector((cell.value as { connector: string }).connector) } : stated(cell.value) ?? null;
  return [{ field, value, reason }];
}

// ---------------------------------------------------------------------------
// The edit

export interface ShareReview {
  /** The revision that says it afterwards. `made` where it is a new one, as the other was released. */
  revision: { id: string; label: string; made: boolean };
  parts: { id: string; name: string; kind: PartKind }[];
  /** For each LRU the values that change, and those of its own that stay. */
  lrus: { device: string; name: string; changes: string[]; keeps: string[] }[];
  /** What stays with each LRU, as the description does not say it. */
  each: string[];
  /** LRUs on the revision that are not chosen. They keep their data, and that is no error. */
  others: string[];
  says: string[];
}
export interface Shared extends Edited { plan: SharePlan; review?: ShareReview }

/** Does what was said, as one edit. While something is open, or if a value would change that nobody chose to change, nothing is done. */
export function shareHardware(d: InstanceDesign, x: Sharing, newId: NewId): Shared {
  const w = worked(d, x);
  const { plan } = w;
  const no = (problems: string[]): Shared => ({ design: d, problems, notes: [], plan });
  if (plan.problems.length || plan.open.length) return no([...plan.problems, ...plan.open]);
  const groups = plan.groups.filter((g) => !g.out);
  if (!groups.length) return no(['Nothing would be shared. Say which records belong together.']);

  const own = interfaceRevision(d, x.revision)!;
  const makes = groups.some((g) => g.into === undefined) && own.state === 'released';
  let at: Edited = { design: d, problems: [], notes: [] };
  let revision = x.revision;
  if (makes) {
    const owner = d.interfaces.find((y) => y.revisions.includes(own))!;
    at = reviseFrom(d, x.revision, x.label?.trim() || nextLabel(owner.revisions, own.label), newId);
    if (at.problems.length) return no(at.problems);
    revision = at.design.interfaces.find((y) => y.id === owner.id)!.revisions.at(-1)!.id;
  }
  const made: ShareReview['parts'] = [];
  const done = asEdit(at.design, (next) => {
    const owner = next.interfaces.find((y) => y.revisions.some((r) => r.id === revision))!;
    // The new revision says all that the one before says, so nothing else follows from the move.
    for (const device of next.devices) if (x.devices.includes(device.id)) device.interfaceRevision = revision;
    return put(next, owner.id, owner.revisions.find((r) => r.id === revision)!, w, groups, x, newId, made);
  });
  if (done.problems.length) return no(done.problems);
  const wrong = unchosen(d, done.design, expected(d, w, groups), { from: x.revision, to: revision, devices: x.devices });
  if (wrong.length) return no(wrong);
  const label = interfaceRevision(done.design, revision)!.label;
  return { ...done, notes: at.notes, plan, review: reviewOf(d, w, groups, x, { id: revision, label, made: makes }, made) };
}

/** Puts the parts into the revision and the uses into the records. Changes the design it is given. */
function put(next: InstanceDesign, owner: string, r: InterfaceRevision, { decided }: Worked, groups: ShareGroup[], x: Sharing, newId: NewId, made: ShareReview['parts']): string[] {
  const ids = new Map(groups.map((g) => [g.key, g.into ?? newId('hardware', owner)]));
  const connector = (id: string) => (id.startsWith(TO) ? ids.get(id.slice(TO.length))! : id);
  const wires = new Map(groups.map((g) => [g.key, new Map(g.wires.map((w) => [w.word, w.id ?? newId('hardwareWire', ids.get(g.key)!)]))]));
  const modes = new Map(groups.map((g) => [g.key, g.modes.map((m) => m.id ?? newId('hardwareMode', ids.get(g.key)!))]));
  const own = new Map<Place, OwnValue[]>();
  const hardware = { ...r.hardware };

  for (const g of groups) {
    const said = x.parts?.[g.key] ?? {};
    const [id, wire] = [ids.get(g.key)!, wires.get(g.key)!];
    const configurable = new Set<string>();
    for (const field of said.configurable ?? []) configurable.add(isWire(g.kind, field) ? wireField(wire.get(wireOf(field).word) ?? '', wireOf(field).state) : field);
    const says = (mode?: number) => g.rows.flatMap((row) => { const s = decided.get(row)!; return row.mode === mode && !s.each && stated(s.value) !== undefined ? [[row.field, s.value] as const] : row.mode === mode && !s.each && s.value === '' ? [[row.field, ''] as const] : []; });
    for (const row of g.rows) {
      const s = decided.get(row)!;
      for (const [device, cell] of s.cells) {
        const reason = s.each ? s.each.reason : s.keeps.get(device);
        if (reason === undefined || (s.each && (staysBare(g.kind, row.field) || stated(cell.value) === undefined))) continue;
        // Not said by the description, a state or a scaling is in the record of the LRU as before.
        if (staysBare(g.kind, row.field) && stated(s.value) === undefined) continue;
        const values = ownOf(g, row.field, cell, s.value, reason, wire, connector);
        for (const o of values) configurable.add(o.field);
        const place = g.members.find((p) => p.device === device)!;
        own.set(place, [...(own.get(place) ?? []), ...values]);
      }
      if (s.each && !row.each?.why && !staysBare(g.kind, row.field)) configurable.add(row.field);
    }
    if (g.into === undefined) {
      made.push({ id, name: g.name, kind: g.kind });
      const head = { id, name: g.name, configurable: [...configurable] };
      if (g.kind === 'connector') {
        const values = new Map(says());
        const part: SharedConnector = { ...head, ref: said.ref?.trim() || g.members[0].title, type: String(values.get('type')), gender: values.get('gender') as SharedConnector['gender'], pins: Object.fromEntries([...values].flatMap(([k, v]) => { const m = PIN.exec(k); return m ? [[m[1], v as SharedPin]] : []; })) };
        hardware.connectors = [...(hardware.connectors ?? []), part];
      } else if (g.kind === 'discrete') {
        const states = new Map(says());
        const part: SharedDiscrete = {
          ...head, port: g.port!, side: g.side!, modes: g.modes.map((m, i) => ({ id: modes.get(g.key)![i], name: m.name, rows: says(i).map(([k, v]): [string, string] => [k, String(v)]) })),
          wires: g.wires.map((y) => { const [a, u] = [states.get(`wire.${y.word}.activeState`), states.get(`wire.${y.word}.unpowered`)] as (SharedDiscrete['wires'][number]['activeState'])[]; return { id: wire.get(y.word)!, name: y.name, ...(a ? { activeState: a } : {}), ...(u ? { unpowered: u } : {}) }; }),
        };
        hardware.discretes = [...(hardware.discretes ?? []), part];
      } else {
        const part: SharedAnalog = {
          ...head, port: g.port!, side: g.side!,
          modes: g.modes.map((m, i) => {
            const { quantity, scaling, pins, ...values } = Object.fromEntries(says(i)) as Record<string, unknown> & { pins?: { connector: string } };
            const signalId = (g.members.find((p) => p.device === m.devices[0])!.record as StoredChannel).signalId;
            return { id: modes.get(g.key)![i], name: m.name, quantity: quantity as SharedAnalog['modes'][number]['quantity'], end: { ...fromFields(new Map(Object.entries(values))), ...(pins ? { pins: { ...pins, connector: connector(pins.connector) } } : {}) } as SharedAnalog['modes'][number]['end'], ...(scaling ? { scaling: { signalId, ...(scaling as NonNullable<AnalogChannel['scaling']>) } } : {}) };
          }),
        };
        hardware.analog = [...(hardware.analog ?? []), part];
      }
    }
  }
  if (made.length) {
    r.hardware = hardware;
    const wrong = [...hardwareProblems(next, r), ...instanceShapeProblems('interfaces', [{ id: owner, revisions: [r] }]).map((p) => `The description would not be whole: ${JSON.stringify(p)}`)];
    if (wrong.length) return wrong;
  }

  const useOf = (g: ShareGroup, p: Place): HardwareUse => {
    const mode = g.modes.findIndex((m) => m.devices.includes(p.device));
    const values = own.get(p);
    return { of: ids.get(g.key)!, ...(mode < 0 ? {} : { mode: modes.get(g.key)![mode] }), ...(values?.length ? { own: values } : {}) };
  };
  const members = (kind: PartKind) => groups.filter((g) => g.kind === kind).flatMap((g) => g.members.map((p) => ({ g, p, use: useOf(g, p) })));
  const byAt = (kind: PartKind) => new Map(members(kind).map((y) => [y.p.at, y]));
  let h = hardwareNow(next);
  const connectors = byAt('connector');
  if (connectors.size) next.connectors = next.connectors.map((c) => { const y = connectors.get(`connectors/${c.dev}|${c.ref}`); return y ? connectorKept(h, { ...connectorRead(h, c), use: y.use }) : c; });
  h = hardwareNow(next);
  const links = byAt('discrete');
  if (links.size) next.discreteLinks = next.discreteLinks.map((stored) => {
    const [from, to] = [links.get(`discreteLinks/${stored.bus}/source`), links.get(`discreteLinks/${stored.bus}/receiver`)];
    if (!from && !to) return stored;
    const l = linkRead(h, stored);
    const wireAt = (y: typeof from, discrete: string) => { const word = y?.g.wires.find((z) => z.members.some((m) => m.discrete === discrete && m.device === y.p.device))?.word; return word === undefined ? undefined : wires.get(y!.g.key)!.get(word); };
    return linkKept(h, {
      ...l, ...(from ? { sourceUse: from.use } : {}), ...(to ? { receiverUse: to.use } : {}),
      discretes: l.discretes.map((z) => { const [a, b] = [wireAt(from, z.id), wireAt(to, z.id)]; return { ...z, ...(a === undefined ? {} : { fromWire: a }), ...(b === undefined ? {} : { toWire: b }) }; }),
    } as DiscreteLink);
  });
  const ends = byAt('analog');
  if (ends.size) next.realizations = next.realizations.map((t) => (!t.channels?.length ? t : { ...t, channels: t.channels.map((stored) => {
    const start = `realizations/${t.id}/${stored.id}`;
    const source = ends.get(`${start}/source`);
    if (!source && !stored.receivers.some((e) => ends.has(`${start}/receivers/${e.device}`))) return stored;
    const { scaling, ...c } = channelRead(h, stored);
    const row = source?.g.rows.find((y) => y.field === 'scaling' && y.cells.some((z) => z.device === source.p.device));
    const taken = row && decided.get(row)!.takes.has(source!.p.device) && stated(decided.get(row)!.value) === undefined;
    return channelKept(h, {
      ...c, ...(scaling && !taken ? { scaling } : {}), source: source ? { ...c.source, use: source.use } : c.source,
      receivers: c.receivers.map((e) => { const y = ends.get(`${start}/receivers/${e.device}`); return y ? { ...e, use: y.use } : e; }),
    });
  }) }));
  return [];
}

// ---------------------------------------------------------------------------
// The proof

/** The whole values as they were, with the values in it that a person chose to change. Worked out from the old design alone. */
function expected(d: InstanceDesign, { decided }: Worked, groups: ShareGroup[]): WholeHardware {
  const whole = structuredClone(wholeHardware(d));
  const channels = new Map(whole.channels.map((y) => [`realizations/${y.realization}/${y.channel.id}`, y.channel]));
  const links = new Map(whole.discreteLinks.map((l) => [l.bus, l]));
  const connectors = new Map(d.connectors.map((c, i) => [`connectors/${c.dev}|${c.ref}`, whole.connectors[i]]));
  /** What the connector that is this part is called on an LRU. */
  const refAt = (device: string, part: string) => groups.find((g) => (g.into ?? TO + g.key) === part)?.members.find((p) => p.device === device)?.title ?? d.connectors.find((c) => c.dev === refTo(device) && c.use?.of === part)?.ref;
  for (const g of groups) for (const row of g.rows) {
    const { value, takes } = decided.get(row)!;
    // A shared text that says nothing is no value, so its row can go.
    for (const device of takes) {
      const p = g.members.find((y) => y.device === device)!;
      const given = stated(value);
      if (g.kind === 'connector') {
        const c = connectors.get(p.at)!;
        const contact = PIN.exec(row.field)?.[1];
        if (contact === undefined) { Object.assign(c, { [row.field]: given }); continue; }
        const pin = given as SharedPin;
        const bus = pin.port === undefined ? pin.use ?? '' : deviceOf(d, device)!.ports.find((y) => y.portId === pin.port)?.bus ?? '';
        const old = Object.hasOwn(c.pins, contact) ? c.pins[contact] : undefined;
        c.pins[contact] = [pin.name, bus, pin.direction, old?.[3] ?? '', old?.[4] ?? ''];
      } else if (g.kind === 'discrete') {
        const l = links.get((p.record as StoredLink).bus)!;
        if (isWire(g.kind, row.field)) {
          const { word, state } = wireOf(row.field);
          const id = g.wires.find((y) => y.word === word)!.members.find((m) => m.device === device)!.discrete;
          Object.assign(l.discretes.find((y) => y.id === id)!, { [state === 'unpowered' ? 'unpoweredSource' : state]: given });
        } else l[p.side!] = [...l[p.side!].filter(([k]) => k !== row.field), ...(given === undefined ? [] : [[row.field, String(given)] as [string, string]])].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      } else {
        const c = channels.get(p.at.split('/').slice(0, 3).join('/'))!;
        // What a receiver takes is not in its record. Checks holds it against what the source gives.
        if (row.field === 'quantity') { if (p.side === 'source') c.quantity = given as AnalogChannel['quantity']; continue; }
        if (row.field === 'scaling') { if (given === undefined) delete c.scaling; else c.scaling = given as AnalogChannel['scaling']; continue; }
        const end = p.side === 'source' ? c.source : c.receivers.find((e) => e.device === refTo(device))!;
        const fields = endFields(end);
        const at = row.field === 'pins' && given ? { ...(given as { connector: string }), connector: refAt(device, (given as { connector: string }).connector) } : given;
        if (at === undefined) fields.delete(row.field); else fields.set(row.field, at);
        const next = { device: end.device, ...(end.port === undefined ? {} : { port: end.port }), ...(end.description === undefined ? {} : { description: end.description }), ...fromFields(fields) };
        for (const k of Object.keys(end)) delete (end as unknown as Record<string, unknown>)[k];
        Object.assign(end, next);
      }
    }
  }
  return whole;
}

/**
 * The proof before anything is applied: what `after` reads as is what was there and what somebody chose, and nothing else
 * differs. Gives what does.
 */
export function unchosen(before: InstanceDesign, after: InstanceDesign, wanted: WholeHardware, moves: { from: string; to: string; devices: string[] }): string[] {
  const wrong = wholeDiffers(wanted, wholeHardware(after));
  const moved = new Set(moves.devices);
  const bare = (d: InstanceDesign): Record<string, unknown> => ({
    ...d, connectors: null, discreteLinks: null, interfaces: d.interfaces.map((x) => ({ ...x, revisions: x.revisions.flatMap((r) => (r.id !== moves.to ? [r] : r.id === moves.from ? [{ ...r, hardware: undefined }] : [])) })),
    realizations: d.realizations.map((r) => (r.channels ? { ...r, channels: null } : r)), devices: d.devices.map((x) => (moved.has(x.id) ? { ...x, interfaceRevision: null } : x)),
  });
  const [a, b] = [bare(before), bare(after)];
  const other = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => !same(a[k], b[k]));
  // An LRU that takes no part has the very same records, and not only the same values.
  const kept = (d: InstanceDesign) => placesOf(d).filter((p) => !moved.has(p.device)).map((p) => [p.at, p.use ?? null] as const);
  const [was, is] = [new Map(kept(before)), new Map(kept(after))];
  const touched = [...was].filter(([at, use]) => !is.has(at) || !same(use, is.get(at))).map(([at]) => at);
  // Parts that were there say what they said.
  const parts = (d: InstanceDesign, id: string) => partsOf(interfaceRevision(d, id)?.hardware);
  const now = new Map(parts(after, moves.to).map((p) => [p.id, p]));
  const gone = parts(before, moves.from).filter((p) => !same(p, now.get(p.id))).map((p) => p.name);
  const says = (d: InstanceDesign, id: string) => { const { name, description, typeIds, outputs, inputs } = interfaceRevision(d, id)!; return { name, description, typeIds, outputs, inputs }; };
  if (!same(says(before, moves.from), says(after, moves.to))) gone.push(says(before, moves.from).name);
  const all = [...wrong, ...other, ...touched, ...gone];
  return all.length ? [`${list([...new Set(all)].slice(0, 5))} would change, and nobody chose that. Nothing was done.`] : [];
}

function reviewOf(d: InstanceDesign, { decided }: Worked, groups: ShareGroup[], x: Sharing, revision: ShareReview['revision'], parts: ShareReview['parts']): ShareReview {
  const own = interfaceRevision(d, x.revision)!;
  const devices = [...new Set(x.devices)];
  const rows = groups.flatMap((g) => g.rows.map((row) => ({ g, row })));
  const lrus = devices.map((device) => {
    const mine = rows.flatMap(({ g, row }) => { const c = row.cells.find((y) => y.device === device); return c ? [{ g, row, c }] : []; });
    return {
      device, name: deviceName(d, device),
      changes: mine.flatMap(({ g, row, c }) => (c.differs?.says === 'takes' ? [`${g.name}, ${row.label}: ${c.text} becomes ${row.shared!.text}.`] : [])),
      keeps: mine.flatMap(({ g, row, c }) => (c.differs?.says === 'keeps' ? [`${g.name}, ${row.label}: ${c.text} stays, and the description says ${row.shared!.text}. ${c.differs.reason}`] : [])),
    };
  });
  const others = d.devices.filter((y) => y.interfaceRevision === x.revision && !devices.includes(y.id)).map((y) => deviceName(d, y.id));
  return {
    revision, parts, lrus, others,
    each: rows.flatMap(({ g, row }) => (decided.get(row)!.each ? [`${g.name}, ${row.label}${row.each?.why ? `: ${row.each.why}` : '.'}`] : [])),
    says: [
      ...(revision.made ? [`${own.name} ${own.label} is released, so ${revision.label} is made from it, and ${list(lrus.map((y) => y.name))} ${lrus.length === 1 ? 'moves' : 'move'} to that.`] : []),
      ...(others.length ? [`${list(others)} ${others.length === 1 ? 'keeps its' : 'keep their'} data. That is no error.`] : []),
      'Approvals end, because the design has changed.',
    ],
  };
}
