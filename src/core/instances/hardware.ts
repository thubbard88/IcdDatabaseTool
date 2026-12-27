import { refTo } from '../stored/names';
import { fitsField } from '../stored/validate';
import type { AnalogChannel, AnalogReceiverEnd, AnalogSourceEnd, Connector, Design, Device, Discrete, DiscreteLink, PinDef, Realization } from '../model/types';
import type { HardwareContent, HardwareUse, InstanceDesign, InterfaceDefinition, InterfaceRevision, OwnValue, SharedAnalog, SharedConnector, SharedDiscrete, SharedPin, SharedWire, StoredChannel, StoredConnector, StoredDiscrete, StoredEnd, StoredLink } from './types';

/**
 * Hardware that is described once (issue 408, docs/design/shared-hardware.md). What is stored of an installed connector,
 * input or output with a `use` is which part of the description it is, and what is set here. Its whole values are worked
 * out here and nowhere else, and so is the way back. The form of the references does not matter: IDs in what is stored,
 * names on the screens, as long as the devices, connectors and records given are in one form.
 *
 * Nothing here changes what it is given. A record without a `use` comes back as the same object.
 */

export type Part = ({ kind: 'connector' } & SharedConnector) | ({ kind: 'discrete' } & SharedDiscrete) | ({ kind: 'analog' } & SharedAnalog);
export type PartKind = Part['kind'];

/** Every part of a description, with what kind it is. */
export const partsOf = (h: HardwareContent | undefined): Part[] => {
  if (!h) return [];
  const had = parts.get(h);
  if (had) return had;
  const next = partsNow(h);
  parts.set(h, next);
  return next;
};
/** The same without a memory, for one that is being changed. */
const partsNow = (h: HardwareContent): Part[] => [...(h.connectors ?? []).map((x) => ({ kind: 'connector' as const, ...x })), ...(h.discretes ?? []).map((x) => ({ kind: 'discrete' as const, ...x })), ...(h.analog ?? []).map((x) => ({ kind: 'analog' as const, ...x }))];
const parts = new WeakMap<HardwareContent, Part[]>();

// ---------------------------------------------------------------------------
// The values of a part, field by field

/** Values by the name of their field, as `configurable` and `own` have it. */
export type Values = Map<string, unknown>;
/** Objects whose parts are fields of their own: "errors.offset". Any other value is taken whole. */
const GROUPS: ReadonlySet<string> = new Set(['errors', 'filter']);
/** What an installed end says itself, or has from its wiring. */
const INSTALLED: ReadonlySet<string> = new Set(['device', 'port', 'description', 'use']);
const PIN_FIELDS = ['name', 'port', 'use', 'direction'] as const;
type PinField = (typeof PIN_FIELDS)[number];
export const pinField = (contact: string, field: PinField) => `pins.${contact}.${field}`;
/** The contact and the field in "pins.4.name". The label of a contact can have a point in it. */
export function pinOfField(field: string): { contact: string; field: PinField } | undefined {
  const m = /^pins\.(.+)\.(name|port|use|direction)$/.exec(field);
  return m ? { contact: m[1], field: m[2] as PinField } : undefined;
}
/** What the wire of a source states, as a field of its part: "W1.activeState". Without the ID of the part, which another project has its own for. */
export const wireField = (wire: string, field: 'activeState' | 'unpowered') => `${wire.slice(wire.lastIndexOf('-') + 1)}.${field}`;

/** An analog end as fields, without what is of the LRU it is on. */
export function endFields(end: object): Values {
  const out: Values = new Map();
  for (const [k, v] of Object.entries(end)) {
    if (v === undefined || INSTALLED.has(k)) continue;
    if (GROUPS.has(k)) { for (const [x, y] of Object.entries(v as object)) if (y !== undefined) out.set(`${k}.${x}`, y); } else out.set(k, v);
  }
  return out;
}
/** The way back. */
export function fromFields(values: Values): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of values) {
    const at = k.indexOf('.');
    if (at < 0) out[k] = v;
    else { const group = k.slice(0, at); out[group] = { ...(out[group] as object | undefined), [k.slice(at + 1)]: v }; }
  }
  return out;
}

/** Everything a part says, in a mode where it has any. Undefined when it has no such mode. */
export function fieldsOfPart(part: Part, mode?: string): Values | undefined {
  if (part.kind === 'connector') {
    const out: Values = new Map<string, unknown>([['type', part.type], ['gender', part.gender]]);
    for (const [contact, pin] of Object.entries(part.pins)) for (const f of PIN_FIELDS) if (pin[f] !== undefined) out.set(pinField(contact, f), pin[f]);
    return out;
  }
  if (part.kind === 'discrete') {
    const m = part.modes.find((x) => x.id === mode);
    if (!m) return undefined;
    const out: Values = new Map(m.rows);
    for (const w of part.wires) for (const f of ['activeState', 'unpowered'] as const) if (w[f] !== undefined) out.set(wireField(w.id, f), w[f]);
    return out;
  }
  const m = part.modes.find((x) => x.id === mode);
  if (!m) return undefined;
  const out: Values = new Map([['quantity', m.quantity as unknown], ...endFields(m.end)]);
  if (m.scaling) { const { signalId: _signal, ...scaling } = m.scaling; out.set('scaling', scaling); }
  return out;
}

/** The values with those that are set here in their place. One that cannot stand in its field, as after an edit of the files by hand, does not count: Checks says so. */
export function withOwn(kind: PartKind, values: Values, own: readonly OwnValue[] | undefined): Values {
  if (!own?.length) return values;
  const out: Values = new Map(values);
  for (const x of own) if (!fitsField(kind, x.field, x.value)) continue; else if (x.value === null || x.value === undefined) out.delete(x.field); else out.set(x.field, x.value);
  return out;
}

// ---------------------------------------------------------------------------
// Where a use is looked up

type Pinned = Pick<Device, 'id' | 'uid' | 'interfaceRevision'> & { ports: Pick<Device['ports'][number], 'name' | 'bus' | 'portId'>[] };
interface Around { interfaces: InterfaceDefinition[]; devices: readonly Pinned[]; connectors: readonly { dev: string; ref: string; use?: HardwareUse }[] }
/** One LRU, as far as its shared hardware goes. */
export interface Unit {
  device: Pinned;
  revision?: InterfaceRevision;
  part<K extends PartKind>(id: string, kind: K): Extract<Part, { kind: K }> | undefined;
  /** What the installed port of this port of the type is called, and the bus it is wired to. */
  port(portType: string): { name: string; bus: string };
  /** What the installed connector that is this part is called. */
  ref(connector: string): string;
  /** Which part the installed connector of this name is. */
  connectorOf(ref: string): string | undefined;
}
export interface Hardware { unit(device: string): Unit | undefined }

const NONE: InterfaceDefinition[] = [];
/** The same for a whole design, whose descriptions are among its records. */
export const hardwareIn = (d: Pick<Design, 'devices' | 'connectors' | 'records'>): Hardware => hardwareOf({ interfaces: d.records?.interfaces ?? NONE, devices: d.devices, connectors: d.connectors });

const known = new WeakMap<object, Around & { out: Hardware }>();
/** The descriptions, by the LRUs that have them. The same object for as long as what it is made from is. */
export function hardwareOf(d: Around): Hardware {
  const had = known.get(d.devices);
  if (had && had.interfaces === d.interfaces && had.connectors === d.connectors) return had.out;
  const out = hardwareNow(d, partsOf);
  known.set(d.devices, { interfaces: d.interfaces, devices: d.devices, connectors: d.connectors, out });
  return out;
}
/** The same for a design that an edit is changing: nothing is remembered of it. */
export function hardwareNow(d: Around, all: (h: HardwareContent | undefined) => Part[] = (h) => (h ? partsNow(h) : [])): Hardware {
  let revisions: Map<string, InterfaceRevision> | undefined;
  let devices: Map<string, Pinned> | undefined;
  let connectors: Map<string, string> | undefined;
  let named: Map<string, string> | undefined;
  const units = new Map<string, Unit | undefined>();
  return {
    unit(ref) {
      if (units.has(ref)) return units.get(ref);
      // On the screens a device is called by its name, and in what is stored by its ID. Of two the first counts.
      devices ??= new Map(d.devices.map((x) => [x.uid === undefined ? refTo(x.id) : x.id, x] as const).reverse());
      revisions ??= new Map(d.interfaces.flatMap((x) => x.revisions.map((r) => [r.id, r] as const)).reverse());
      connectors ??= new Map(d.connectors.flatMap((c) => (c.use ? [[`${c.dev}|${c.use.of}`, c.ref] as const] : [])).reverse());
      const device = devices.get(ref);
      const revision = revisions.get(device?.interfaceRevision ?? '');
      const own = new Map(all(revision?.hardware).map((x) => [x.id, x]));
      const unit: Unit | undefined = device && {
        device, revision,
        part: (id, kind) => { const x = own.get(id); return x?.kind === kind ? x as never : undefined; },
        port: (type) => { const x = device.ports.find((y) => y.portId === type); return { name: x?.name ?? type, bus: x?.bus ?? '' }; },
        ref: (id) => { const x = own.get(id); return connectors!.get(`${ref}|${id}`) ?? (x?.kind === 'connector' ? x.ref : id); },
        connectorOf: (name) => (named ??= new Map(d.connectors.flatMap((c) => (c.use ? [[`${c.dev}|${c.ref}`, c.use.of] as const] : [])).reverse())).get(`${ref}|${name}`),
      };
      units.set(ref, unit);
      return unit;
    },
  };
}

export type Side = 'source' | 'receiver';
/** What the use at one end of a discrete link or an analog channel leads to. Undefined where it leads nowhere. */
function endPart<K extends 'discrete' | 'analog'>(h: Hardware, device: string, use: HardwareUse, kind: K, side: Side): { unit: Unit; part: Extract<Part, { kind: K }>; values: Values } | undefined {
  const unit = h.unit(device);
  const part = unit?.part(use.of, kind);
  const values = part && (part as Part as { side?: Side }).side === side ? fieldsOfPart(part, use.mode) : undefined;
  return unit && part && values ? { unit, part, values } : undefined;
}

/**
 * The part that a use names, with the values it gives there: those of the description, and with those that are set here.
 * Undefined where it leads nowhere: the part, or its mode, is not in the revision that the LRU is on.
 */
export function valuesOfUse(h: Hardware, device: string, use: HardwareUse, kind: PartKind, side?: Side): { part: Part; shared: Values; values: Values } | undefined {
  if (kind === 'connector') {
    const part = h.unit(device)?.part(use.of, 'connector');
    const shared = part && fieldsOfPart(part)!;
    return part && shared && { part, shared, values: withOwn('connector', shared, use.own) };
  }
  const at = endPart(h, device, use, kind, side!);
  return at && { part: at.part, shared: at.values, values: withOwn(kind, at.values, use.own) };
}

// ---------------------------------------------------------------------------
// Whole records

/**
 * What was made from a record, with what it was made from beside the record itself. One record can stand in several designs
 * whose LRUs are on other revisions, such as in the committed one, so more than one is kept.
 */
const read = new WeakMap<object, { from: unknown[]; out: object }[]>();
/** The record that a whole one was made from. */
const madeFrom = new WeakMap<object, object>();
const KEPT = 4;
function once<S extends object, W extends object>(x: S, from: unknown[], make: () => W): W {
  const all = read.get(x) ?? [];
  const had = all.find((y) => y.from.length === from.length && y.from.every((z, i) => z === from[i]));
  if (had) return had.out as W;
  const out = make();
  read.set(x, [{ from, out }, ...all].slice(0, KEPT));
  madeFrom.set(out, x);
  return out;
}

export const each = <T,>(xs: T[], f: (x: T) => T): T[] => { const next = xs.map(f); return next.some((x, i) => x !== xs[i]) ? next : xs; };

type AnyEnd = AnalogSourceEnd & AnalogReceiverEnd;
/** An end whose part is gone has to be shown all the same. Checks says that it is, and its data is as it was stored. */
const NOWHERE = { kind: 'direct', wiring: 'single-ended' } as const;
function endRead(h: Hardware, end: StoredEnd<AnyEnd>, side: Side): AnyEnd {
  const { use, device, description } = end;
  if (!use) return end as AnyEnd;
  const own = { device, ...(description === undefined ? {} : { description }) };
  const at = endPart(h, device, use, 'analog', side);
  if (!at) return { ...own, ...NOWHERE, use };
  const values = withOwn('analog', at.values, use.own);
  const { quantity: _quantity, scaling: _scaling, ...whole } = fromFields(values) as Record<string, unknown> & { pins?: AnyEnd['pins'] };
  return { ...own, port: at.unit.port(at.part.port).name, ...NOWHERE, ...whole, ...(whole.pins ? { pins: { ...whole.pins, connector: at.unit.ref(whole.pins.connector) } } : {}), use };
}
/** The scaling that the use at the source gives this signal: undefined where it says nothing of it, and null where it is set here to none. */
export function scalingOf(h: Hardware, c: { signalId: string; source: { device: string; use?: HardwareUse } }): AnalogChannel['scaling'] | null | undefined {
  const { device, use } = c.source;
  const at = use && endPart(h, device, use, 'analog', 'source');
  if (!at) return undefined;
  const own = use.own?.find((x) => x.field === 'scaling' && fitsField('analog', x.field, x.value));
  if (own) return (own.value ?? null) as AnalogChannel['scaling'] | null;
  return at.part.modes.find((m) => m.id === use.mode)?.scaling?.signalId === c.signalId ? at.values.get('scaling') as AnalogChannel['scaling'] : undefined;
}
const fromOfEnd = (h: Hardware, end: { device: string; use?: HardwareUse; }): unknown[] => {
  const unit = end.use && h.unit(end.device);
  const part = unit && unit.part(end.use!.of, 'analog');
  if (!part) return end.use ? [undefined] : [];
  // The part is an object of its own for each revision, and stays the same as long as that does.
  const connectors = new Set([...part.modes.map((m) => m.end.pins?.connector), (end.use!.own?.find((x) => x.field === 'pins')?.value as { connector?: string } | undefined)?.connector]);
  return [part, unit.port(part.port).name, ...[...connectors].map((x) => x !== undefined && unit.ref(x))];
};
const usedIn = (c: StoredChannel) => !!c.source.use || c.receivers.some((r) => r.use);

export function channelRead(h: Hardware, c: StoredChannel): AnalogChannel {
  if (!usedIn(c)) return c as AnalogChannel;
  return once(c, [c.source, ...c.receivers].flatMap((e) => [e.device, ...fromOfEnd(h, e)]), () => {
    const { quantity, scaling: held, ...rest } = c;
    const at = c.source.use && endPart(h, c.source.device, c.source.use, 'analog', 'source');
    const scaling = scalingOf(h, c);
    const given = scaling === undefined ? held : scaling ?? undefined;
    return {
      ...rest, quantity: (at && withOwn('analog', at.values, c.source.use!.own).get('quantity') as AnalogChannel['quantity']) ?? quantity ?? 'voltage', ...(given ? { scaling: given } : {}),
      source: endRead(h, c.source as StoredEnd<AnyEnd>, 'source') as AnalogSourceEnd, receivers: c.receivers.map((r) => endRead(h, r as StoredEnd<AnyEnd>, 'receiver') as AnalogReceiverEnd),
    };
  });
}
type WithChannels<C> = { channels?: C[] };
/** With its frames, and with its channels as they are stored. */
export type RealizationBare = Omit<Realization, 'channels'> & WithChannels<StoredChannel>;
/** Transmissions with whole analog channels. */
export const realizationWhole = (h: Hardware, given: RealizationBare): Realization => {
  const r = given as Realization;
  const channels = r.channels && each(r.channels, (c) => channelRead(h, c));
  return channels === r.channels ? r : once(r, channels!, () => ({ ...r, channels }));
};
export const realizationsWhole = (h: Hardware, xs: RealizationBare[]): Realization[] => each(xs as Realization[], (r) => realizationWhole(h, r));

const wireOf = (h: Hardware, l: { from: string; sourceUse?: HardwareUse }, id: string | undefined): { wire: SharedWire; own?: OwnValue[] } | undefined => {
  if (id === undefined || !l.sourceUse) return undefined;
  const wire = endPart(h, l.from, l.sourceUse, 'discrete', 'source')?.part.wires.find((w) => w.id === id);
  return wire && { wire, own: l.sourceUse.own };
};
/** What a wire of the source states of a discrete. */
function statesOf(h: Hardware, l: { from: string; sourceUse?: HardwareUse }, id: string | undefined): Partial<Pick<Discrete, 'activeState' | 'unpoweredSource'>> {
  const at = wireOf(h, l, id);
  if (!at) return {};
  const state = (f: 'activeState' | 'unpowered') => { const own = at.own?.find((x) => x.field === wireField(at.wire.id, f) && fitsField('discrete', x.field, x.value)); return (own ? own.value ?? undefined : at.wire[f]) as Discrete['activeState'] | undefined; };
  const [activeState, unpoweredSource] = [state('activeState'), state('unpowered')];
  return { ...(activeState ? { activeState } : {}), ...(unpoweredSource ? { unpoweredSource } : {}) };
}
const STATES = ['activeState', 'unpoweredSource'] as const;
/** What is shown for a state that nothing says. */
const SHOWN = { activeState: 'Ground', unpoweredSource: 'Open' } as const;
/**
 * On a discrete that is read while its wire is not known: the states that its record says itself. A copy that an edit makes
 * has it too, so that an edit neither loses one of these nor stores one that is only shown.
 */
const SAID = Symbol('said by the record');
type Marked = Discrete & { [SAID]?: readonly (typeof STATES)[number][] };
const discreteRead = (h: Hardware, l: StoredLink, d: StoredDiscrete): Discrete => {
  const said = STATES.filter((k) => d[k] !== undefined);
  return { ...d, activeState: d.activeState ?? SHOWN.activeState, unpoweredSource: d.unpoweredSource ?? SHOWN.unpoweredSource, ...statesOf(h, l, d.fromWire), ...(said.length && l.sourceUse && d.fromWire !== undefined && !wireOf(h, l, d.fromWire) ? { [SAID]: said } : {}) };
};
export const WIRE_FIELD = /^[^.-]+\.(activeState|unpowered)$/;
/** The rows of an end, without what is of a single wire. */
const rowsRead = (h: Hardware, device: string, use: HardwareUse, side: Side): [string, string][] => {
  const at = endPart(h, device, use, 'discrete', side);
  return at ? [...withOwn('discrete', at.values, use.own)].filter(([k]) => !WIRE_FIELD.test(k)) as [string, string][] : [];
};

export function linkRead(h: Hardware, l: StoredLink): DiscreteLink {
  if (!l.sourceUse && !l.receiverUse) return l as DiscreteLink;
  const partAt = (device: string, use: HardwareUse | undefined) => use && h.unit(device)?.part(use.of, 'discrete');
  return once(l, [partAt(l.from, l.sourceUse), partAt(l.to, l.receiverUse)], () => ({
    ...l,
    source: l.sourceUse ? rowsRead(h, l.from, l.sourceUse, 'source') : l.source, receiver: l.receiverUse ? rowsRead(h, l.to, l.receiverUse, 'receiver') : l.receiver,
    discretes: l.discretes.map((d) => discreteRead(h, l, d)),
  }));
}
export const discreteLinksRead = (h: Hardware, xs: StoredLink[]): DiscreteLink[] => each(xs as DiscreteLink[], (l) => linkRead(h, l));

/** The first three texts of a contact. */
const contactRead = (unit: Unit, pin: Partial<SharedPin>): [string, string, string] => [pin.name ?? '', pin.port === undefined ? pin.use ?? '' : unit.port(pin.port).bus, pin.direction ?? ''];
/** The contacts that a part has, with what is set here. */
const contactsOf = (part: SharedConnector, values: Values): Map<string, Partial<SharedPin>> =>
  new Map(Object.keys(part.pins).map((c) => [c, Object.fromEntries(PIN_FIELDS.flatMap((f) => { const v = values.get(pinField(c, f)); return v === undefined ? [] : [[f, v]]; }))]));

export function connectorRead(h: Hardware, c: StoredConnector): Connector {
  if (!c.use) return c as Connector;
  const { use } = c;
  const unit = h.unit(c.dev);
  const part = unit?.part(use.of, 'connector');
  if (!unit || !part) return once(c, [undefined], () => ({ ...c, type: c.type ?? '', gender: c.gender ?? 'pin' }));
  const values = withOwn('connector', fieldsOfPart(part)!, use.own);
  const pins = [...contactsOf(part, values)].map(([contact, pin]) => [contact, contactRead(unit, pin)] as const);
  return once(c, [part, ...pins.flatMap(([, x]) => x)], () => ({
    ...c, type: String(values.get('type') ?? ''), gender: (values.get('gender') ?? 'pin') as Connector['gender'],
    pins: { ...Object.fromEntries(pins.map(([contact, x]): [string, PinDef] => { const own = Object.hasOwn(c.pins, contact) ? c.pins[contact] : undefined; return [contact, [...x, own?.[3] ?? '', own?.[4] ?? '']]; })), ...Object.fromEntries(Object.entries(c.pins).filter(([k]) => !Object.hasOwn(part.pins, k))) },
  }));
}
export const connectorsRead = (h: Hardware, xs: StoredConnector[]): Connector[] => each(xs as Connector[], (c) => connectorRead(h, c));

export type WholeDesign = Pick<Design, 'realizations' | 'discreteLinks' | 'connectors'>;
/**
 * Whole records with what they have from the wiring of their LRU as it is now: the name of a port, that of a connector and the
 * bus at a contact. LRUs are edited without the records that name them. Nothing else is looked at, so any other change shows.
 */
export function withInstalled<D extends WholeDesign>(h: Hardware, d: D): D {
  const end = <E extends AnalogSourceEnd | AnalogReceiverEnd>(e: E, side: Side): E => {
    const at = e.use && endPart(h, e.device, e.use, 'analog', side);
    if (!at) return e;
    const port = at.unit.port(at.part.port).name;
    const named = (withOwn('analog', at.values, e.use!.own).get('pins') as { connector: string } | undefined)?.connector;
    const connector = named !== undefined && e.pins ? at.unit.ref(named) : undefined;
    const moved = connector !== undefined && connector !== e.pins!.connector;
    return port === e.port && !moved ? e : { ...e, port, ...(moved ? { pins: { ...e.pins!, connector } } : {}) };
  };
  const realizations = each(d.realizations, (r) => {
    const channels = r.channels && each(r.channels, (c) => {
      if (!usedIn(c)) return c;
      const [source, receivers] = [end(c.source, 'source'), each(c.receivers, (e) => end(e, 'receiver'))];
      return source === c.source && receivers === c.receivers ? c : { ...c, source, receivers };
    });
    return channels === r.channels ? r : { ...r, channels };
  });
  const connectors = each(d.connectors, (c) => {
    const unit = c.use && h.unit(c.dev);
    const part = unit?.part(c.use!.of, 'connector');
    if (!unit || !part) return c;
    let pins: Connector['pins'] | undefined;
    for (const [contact, pin] of contactsOf(part, withOwn('connector', fieldsOfPart(part)!, c.use!.own))) {
      const x = Object.hasOwn(c.pins, contact) ? c.pins[contact] : undefined;
      if (!x) continue;
      const [, bus] = contactRead(unit, pin);
      if (bus !== x[1]) pins = { ...(pins ?? c.pins), [contact]: [x[0], bus, x[2], x[3], x[4]] };
    }
    return pins ? { ...c, pins } : c;
  });
  return realizations === d.realizations && connectors === d.connectors ? d : { ...d, realizations, connectors };
}

// ---------------------------------------------------------------------------
// What is stored of a whole record. What it says of a shared value is left out: whether it is what the description says is
// for the caller to see to, by `sharedChanges` (hardwareWrite.ts) or by reading it again.

const endKept = <E extends AnyEnd>(e: E): StoredEnd<E> => (e.use ? { device: e.device, ...(e.description === undefined ? {} : { description: e.description }), use: e.use } as StoredEnd<E> : e);
export function channelKept(h: Hardware, c: AnalogChannel): StoredChannel {
  if (!usedIn(c)) return c;
  const had = madeFrom.get(c) as StoredChannel | undefined;
  if (had) return had;
  const { quantity, scaling, ...rest } = c;
  return { ...rest, ...(c.source.use ? {} : { quantity }), ...(scaling && scalingOf(h, c) === undefined ? { scaling } : {}), source: endKept(c.source), receivers: c.receivers.map(endKept) };
}
export const realizationKept = (h: Hardware, r: Realization): RealizationBare => {
  const channels = r.channels && each(r.channels as StoredChannel[], (c) => channelKept(h, c as AnalogChannel));
  return channels === r.channels ? r : madeFrom.get(r) as Realization | undefined ?? { ...r, channels };
};

export function linkKept(h: Hardware, l: DiscreteLink): StoredLink {
  if (!l.sourceUse && !l.receiverUse) return l;
  const had = madeFrom.get(l) as StoredLink | undefined;
  if (had) return had;
  return {
    ...l, source: l.sourceUse ? [] : l.source, receiver: l.receiverUse ? [] : l.receiver,
    discretes: l.discretes.map((d): StoredDiscrete => {
      if (d.fromWire === undefined || !l.sourceUse) return d;
      const { activeState, unpoweredSource, [SAID]: said, ...rest } = d as Marked;
      const wire = wireOf(h, l, d.fromWire) && statesOf(h, l, d.fromWire);
      // Where the wire is not known, nothing of it is shared: the record keeps what it says, and what is only shown does not become a part of it.
      const own = (k: (typeof STATES)[number]) => (wire ? !wire[k] : said?.includes(k) || d[k] !== SHOWN[k]);
      return { ...rest, ...(own('activeState') ? { activeState } : {}), ...(own('unpoweredSource') ? { unpoweredSource } : {}) };
    }),
  };
}
export const discreteLinksKept = (h: Hardware, xs: DiscreteLink[]): StoredLink[] => each(xs as StoredLink[], (l) => linkKept(h, l as DiscreteLink));

export function connectorKept(h: Hardware, c: Connector): StoredConnector {
  if (!c.use) return c;
  const had = madeFrom.get(c) as StoredConnector | undefined;
  if (had) return had;
  const part = h.unit(c.dev)?.part(c.use.of, 'connector');
  const { type: _type, gender: _gender, pins, ...rest } = c;
  return { ...rest, pins: Object.fromEntries(Object.entries(pins).flatMap(([k, x]): [string, PinDef][] => (!part || !Object.hasOwn(part.pins, k) ? [[k, x]] : x[3] || x[4] ? [[k, ['', '', '', x[3], x[4]]]] : []))) };
}
export const connectorsKept = (h: Hardware, xs: Connector[]): StoredConnector[] => each(xs as StoredConnector[], (c) => connectorKept(h, c as Connector));

// ---------------------------------------------------------------------------
// Without a use

/** Whole records with their values for themselves: the part of the description is no longer named. `which` says for which LRUs. */
export function ownEverything<D extends Pick<Design, 'realizations' | 'discreteLinks' | 'connectors'>>(d: D, which: (device: string) => boolean = () => true): D {
  const bare = <T extends { use?: HardwareUse }>(x: T, device: string): T => { if (!x.use || !which(device)) return x; const { use: _use, ...rest } = x; return rest as T; };
  const realizations = each(d.realizations, (r) => {
    const channels = r.channels && each(r.channels, (c) => {
      const [source, receivers] = [bare(c.source, c.source.device), each(c.receivers, (e) => bare(e, e.device))];
      return source === c.source && receivers === c.receivers ? c : { ...c, source, receivers };
    });
    return channels === r.channels ? r : { ...r, channels };
  });
  const discreteLinks = each(d.discreteLinks, (l) => {
    const [from, to] = [!!l.sourceUse && which(l.from), !!l.receiverUse && which(l.to)];
    if (!from && !to) return l;
    const { sourceUse, receiverUse, ...rest } = l;
    return {
      ...rest, ...(sourceUse && !from ? { sourceUse } : {}), ...(receiverUse && !to ? { receiverUse } : {}),
      discretes: l.discretes.map(({ fromWire, toWire, ...x }) => ({ ...x, ...(fromWire !== undefined && !from ? { fromWire } : {}), ...(toWire !== undefined && !to ? { toWire } : {}) })),
    };
  });
  const connectors = each(d.connectors, (c) => bare(c, c.dev));
  return realizations === d.realizations && discreteLinks === d.discreteLinks && connectors === d.connectors ? d : { ...d, realizations, discreteLinks, connectors };
}

/** Whether anything of a design names a part of a description. Some designs that are put together for a trial have only a few lists. */
export const usesHardware = (d: { realizations?: readonly WithChannels<StoredChannel>[]; discreteLinks?: readonly StoredLink[]; connectors?: readonly StoredConnector[] }): boolean =>
  !!(d.realizations?.some((r) => r.channels?.some(usedIn)) || d.discreteLinks?.some((l) => l.sourceUse || l.receiverUse) || d.connectors?.some((c) => c.use));

/** One use, with where it stands. */
export interface UseAt {
  /** The LRU, as the record names it. */
  device: string;
  use: HardwareUse;
  kind: PartKind;
  side?: Side;
  /** Collection, key and the part in it, by IDs: "realizations/ICD-PHY-0308/ICD-PHY-0308-A1/source". The same in every version of the design. */
  at: string;
  /** ID of the channel or the discrete, or the name of the connector, to show. */
  item: string;
  /** Wires that the discretes of a link name in this part. */
  wires?: string[];
}
export function usesOf(d: { realizations: readonly ({ id: string } & WithChannels<StoredChannel>)[]; discreteLinks: readonly StoredLink[]; connectors: readonly StoredConnector[] }): UseAt[] {
  const out: UseAt[] = [];
  for (const r of d.realizations) for (const c of r.channels ?? []) {
    const at = `realizations/${r.id}/${c.id}`;
    if (c.source.use) out.push({ device: c.source.device, use: c.source.use, kind: 'analog', side: 'source', at: `${at}/source`, item: c.id });
    for (const e of c.receivers) if (e.use) out.push({ device: e.device, use: e.use, kind: 'analog', side: 'receiver', at: `${at}/receivers/${e.device}`, item: c.id });
  }
  for (const l of d.discreteLinks) {
    const wires = (k: 'fromWire' | 'toWire') => l.discretes.flatMap((x) => x[k] ?? []);
    if (l.sourceUse) out.push({ device: l.from, use: l.sourceUse, kind: 'discrete', side: 'source', at: `discreteLinks/${l.bus}/source`, item: l.discretes[0]?.id ?? l.bus, wires: wires('fromWire') });
    if (l.receiverUse) out.push({ device: l.to, use: l.receiverUse, kind: 'discrete', side: 'receiver', at: `discreteLinks/${l.bus}/receiver`, item: l.discretes[0]?.id ?? l.bus, wires: wires('toWire') });
  }
  for (const c of d.connectors) if (c.use) out.push({ device: c.dev, use: c.use, kind: 'connector', at: `connectors/${c.dev}|${c.ref}`, item: c.ref });
  return out;
}

/** What a use names that the description does not have, or undefined when it leads somewhere. */
export function lostOf(h: Hardware, x: UseAt): string | undefined {
  const unit = h.unit(x.device);
  const part = unit?.part(x.use.of, x.kind);
  if (!part || ('side' in part && part.side !== x.side)) return x.use.of;
  if ('modes' in part && !part.modes.some((m) => m.id === x.use.mode)) return x.use.mode ?? `a mode of ${part.name}`;
  return x.wires?.find((w) => 'wires' in part && !part.wires.some((y) => y.id === w));
}

/** Whether the description says what this contact is for, so that it is not free and cannot be taken away. */
export const saysContact = (p: Pick<Design, 'devices' | 'connectors' | 'records'>, c: Connector, contact: string): boolean => {
  const part = c.use && hardwareIn(p).unit(c.dev)?.part(c.use.of, 'connector');
  return !!part && Object.hasOwn(part.pins, contact);
};

type Kept = Pick<InstanceDesign, 'interfaces' | 'devices' | 'realizations' | 'discreteLinks' | 'connectors'>;
/** For an edit of what is stored: LRUs keep what the description they are on says of their hardware as values of their own. Changes the design it is given. */
export function keepHardware(next: Kept, ids: ReadonlySet<string>): void {
  if (!usesHardware(next)) return;
  const h = hardwareNow(next);
  const refs = new Set([...ids].map(refTo));
  const own = ownEverything({ realizations: realizationsWhole(h, next.realizations as RealizationBare[]), discreteLinks: discreteLinksRead(h, next.discreteLinks), connectors: connectorsRead(h, next.connectors) }, (x) => refs.has(x));
  next.realizations = own.realizations.map((r) => realizationKept(h, r)) as InstanceDesign['realizations'];
  next.discreteLinks = discreteLinksKept(h, own.discreteLinks);
  next.connectors = connectorsKept(h, own.connectors);
}
/** For an edit of what is stored: the connectors of an LRU that goes. Whatever else names it has to be gone before. */
export function removeHardware(next: Kept, id: string): void {
  const ref = refTo(id);
  next.connectors = next.connectors.filter((c) => c.dev !== ref);
}

/**
 * A design put together from two people's work, in which one gave an LRU another description or none, and the other has its
 * hardware by the one of before. What that said is still known to one of `before`, so those values become the LRU's own.
 */
export function hardwareKept(d: InstanceDesign, before: readonly InstanceDesign[], told: (use: UseAt) => void = () => {}): InstanceDesign {
  if (!usesHardware(d)) return d;
  const is = hardwareNow(d);
  let next = d;
  for (const b of before) {
    const was = hardwareNow(b);
    // By record, as another record of the same LRU can name a part that is still there.
    const lost = usesOf(next).filter((x) => lostOf(is, x) !== undefined && lostOf(was, x) === undefined);
    if (!lost.length) continue;
    lost.forEach(told);
    const at = (place: string) => new Set(lost.filter((x) => x.at.startsWith(place)).map((x) => x.device));
    const own = <K extends keyof WholeDesign>(k: K, x: WholeDesign[K][number], devices: Set<string>) => ownEverything({ realizations: [], discreteLinks: [], connectors: [], [k]: [x] } as unknown as WholeDesign, (y) => devices.has(y))[k][0];
    next = {
      ...next,
      realizations: next.realizations.map((r) => { const xs = at(`realizations/${r.id}/`); return xs.size ? realizationKept(was, own('realizations', realizationWhole(was, r as RealizationBare), xs) as Realization) as unknown as typeof r : r; }),
      discreteLinks: next.discreteLinks.map((l) => { const xs = at(`discreteLinks/${l.bus}/`); return xs.size ? linkKept(was, own('discreteLinks', linkRead(was, l), xs) as DiscreteLink) : l; }),
      connectors: next.connectors.map((c) => { const xs = at(`connectors/${c.dev}|${c.ref}`); return xs.size ? connectorKept(was, own('connectors', connectorRead(was, c), xs) as Connector) : c; }),
    };
  }
  return next;
}

type Uses = Around & Parameters<typeof usesOf>[0];
/** Hardware that an edit takes from under a record: what it names was in the description of its LRU, and is not in that of now. */
export function lostBetween(before: Uses, after: Uses, name: (device: string) => string): string[] {
  if (!usesHardware(after)) return [];
  const [was, is] = [hardwareNow(before), hardwareNow(after)];
  const had = new Map(usesOf(before).map((x) => [x.at, x]));
  return [...new Set(usesOf(after).flatMap((x) => {
    const lost = lostOf(is, x);
    const old = had.get(x.at);
    return lost === undefined || !old || lostOf(was, old) !== undefined ? [] : [`${x.item} of ${name(x.device)} is ${was.unit(old.device)?.part(old.use.of, old.kind)?.name || lost} of its description, which would no longer say what that is. Give the LRU the values for itself first.`];
  }))];
}

// ---------------------------------------------------------------------------
// The content of a description

/** The IDs of its parts, their modes and their wires. */
export const hardwareIds = (h: HardwareContent | undefined): string[] =>
  partsOf(h).flatMap((x) => [x.id, ...('modes' in x ? x.modes.map((m) => m.id) : []), ...('wires' in x ? x.wires.map((w) => w.id) : [])]);

/** The same hardware with other IDs, for another project. */
export function hardwareWith(h: HardwareContent, turn: { part: (id: string) => string; signal: (id: string) => string }): HardwareContent {
  const { part, signal } = turn;
  return {
    ...h,
    ...(h.connectors ? { connectors: h.connectors.map((x) => ({ ...x, id: part(x.id) })) } : {}),
    ...(h.discretes ? { discretes: h.discretes.map((x) => ({ ...x, id: part(x.id), modes: x.modes.map((m) => ({ ...m, id: part(m.id) })), wires: x.wires.map((w) => ({ ...w, id: part(w.id), ...(w.contact ? { contact: { ...w.contact, connector: part(w.contact.connector) } } : {}) })) })) } : {}),
    ...(h.analog ? { analog: h.analog.map((x) => ({ ...x, id: part(x.id), modes: x.modes.map((m) => ({
      ...m, id: part(m.id), end: m.end.pins ? { ...m.end, pins: { ...m.end.pins, connector: part(m.end.pins.connector) } } : m.end, ...(m.scaling ? { scaling: { ...m.scaling, signalId: signal(m.scaling.signalId) } } : {}),
    })) })) } : {}),
  };
}
