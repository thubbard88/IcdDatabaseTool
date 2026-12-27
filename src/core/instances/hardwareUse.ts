import { same } from '../diff';
import { FIELDS, textOf, wordsAlong, type Word } from '../fieldWords';
import type { AnalogChannel, AnalogEnd, Connector, DiscreteLink } from '../model/types';
import { refTo } from '../stored/names';
import { edit } from './edit';
import {
  channelKept, channelRead, connectorRead, connectorsRead, discreteLinksRead, endFields, fieldsOfPart, hardwareNow, hardwareOf, linkKept, linkRead, partsOf, pinOfField, realizationsWhole, valuesOfUse, WIRE_FIELD,
  type Hardware, type Part, type PartKind, type RealizationBare, type Side, type Values,
} from './hardware';
import { ANALOG, fieldLabel, ownProblem, useChanged, withOwnValues } from './hardwareWrite';
import { EditRefused } from './refused';
import type { Edited, HardwareUse, InstalledDevice, InstanceDesign, OwnValue, StoredChannel, StoredConnector, StoredLink } from './types';
import { deviceOf, interfaceRevision } from './values';

/**
 * What installed LRUs have of the hardware of their description: where each part is used and by whom, and what one LRU
 * sets for itself (issue 408, docs/design/shared-hardware.md). Everything here is in stored form.
 */

// ---------------------------------------------------------------------------
// Where hardware stands

/** A connector of an LRU, or its end of a discrete link or of an analog channel, whether or not it is a part of a description. */
export interface Place {
  /** As `usesOf` has it: "realizations/ICD-PHY-0308/ICD-PHY-0308-A1/source". */
  at: string;
  kind: PartKind;
  side?: Side;
  /** InstalledDevice.id */
  device: string;
  /** What people call it: "J1", "[ALT] on ANA-1", "[ADC VALID]". */
  title: string;
  /** PortType.id that it is at. Undefined for a connector, and where that cannot be told. */
  port?: string;
  use?: HardwareUse;
  record: StoredChannel | StoredLink | StoredConnector;
}

/** Of all LRUs, or of those given. */
export function placesOf(d: InstanceDesign, ids?: ReadonlySet<string>): Place[] {
  const devices = new Map(d.devices.filter((x) => !ids || ids.has(x.id)).map((x): [string, InstalledDevice] => [refTo(x.id), x]).reverse());
  if (!devices.size) return [];
  const buses = new Map(d.buses.map((b) => [refTo(b.id), b.name]).reverse() as [string, string][]);
  const signals = new Map(d.signals.map((s) => [s.id, s.name]).reverse() as [string, string][]);
  const out: Place[] = [];
  for (const r of d.realizations) for (const c of r.channels ?? []) {
    for (const [side, e] of [['source', c.source] as const, ...c.receivers.map((x) => ['receiver', x] as const)]) {
      const device = devices.get(e.device);
      if (!device) continue;
      const port = e.use ? undefined : device.ports.find((x) => x.name === e.port)?.portId;
      out.push({
        at: `realizations/${r.id}/${c.id}/${side === 'source' ? side : `receivers/${e.device}`}`, kind: 'analog', side, device: device.id, title: `${signals.get(c.signalId) ?? c.signalId} on ${buses.get(r.bus) ?? r.bus}`,
        ...(port === undefined ? {} : { port }), ...(e.use ? { use: e.use } : {}), record: c,
      });
    }
  }
  for (const l of d.discreteLinks) for (const [side, ref, use] of [['source', l.from, l.sourceUse], ['receiver', l.to, l.receiverUse]] as const) {
    const device = devices.get(ref);
    if (!device) continue;
    const wired = device.ports.filter((x) => x.bus === l.bus && x.portId !== undefined);
    out.push({
      at: `discreteLinks/${l.bus}/${side}`, kind: 'discrete', side, device: device.id, title: l.discretes.map((x) => x.name).join(', ') || (buses.get(l.bus) ?? l.bus),
      ...(wired.length === 1 ? { port: wired[0].portId } : {}), ...(use ? { use } : {}), record: l,
    });
  }
  for (const c of d.connectors) {
    const device = devices.get(c.dev);
    if (device) out.push({ at: `connectors/${c.dev}|${c.ref}`, kind: 'connector', device: device.id, title: c.ref, ...(c.use ? { use: c.use } : {}), record: c });
  }
  return out;
}

/** The three texts of a contact, as fields. */
export const CONTACT = ['name', 'interface', 'direction'] as const;
/** What a place shows, field by field: as the description calls them, but for the contacts, which show their bus, and the states of each discrete. */
export function valuesAt(h: Hardware, x: Place): Values {
  const ref = refTo(x.device);
  if (x.kind === 'analog') {
    const c = channelRead(h, x.record as StoredChannel);
    const end = x.side === 'source' ? c.source : c.receivers.find((e) => e.device === ref)!;
    const takes = x.side === 'receiver' && x.use ? valuesOfUse(h, ref, x.use, 'analog', 'receiver')?.values.get('quantity') : undefined;
    const out: Values = new Map([...(end.port === undefined ? [] : [['port', end.port] as const]), ['quantity', takes ?? c.quantity], ...endFields(end)]);
    if (x.side === 'source' && c.scaling) out.set('scaling', c.scaling);
    return out;
  }
  if (x.kind === 'discrete') {
    const l = linkRead(h, x.record as StoredLink);
    const out: Values = new Map(l[x.side!]);
    if (x.side === 'source') for (const y of l.discretes) { out.set(`${y.id}.activeState`, y.activeState); out.set(`${y.id}.unpowered`, y.unpoweredSource); }
    return out;
  }
  const c = connectorRead(h, x.record as StoredConnector);
  const out: Values = new Map<string, unknown>([['type', c.type], ['gender', c.gender]]);
  for (const [contact, pin] of Object.entries(c.pins)) CONTACT.forEach((f, i) => out.set(`pins.${contact}.${f}`, pin[i]));
  return out;
}

// ---------------------------------------------------------------------------
// Words

const CONTACT_FIELD = /^pins\.(.+)\.interface$/;
const STATE_FIELD = /\.(activeState|unpowered)$/;
const WIRES = FIELDS.interfaces.revisions.parts.hardware.parts.discretes.parts.wires.parts;
const wordOf = (kind: PartKind, field: string): Word | undefined => {
  if (kind === 'analog') return wordsAlong(ANALOG, field.split('.')).word;
  const state = kind === 'discrete' && STATE_FIELD.exec(field);
  if (state) return wordsAlong(WIRES, [state[1]]).word;
  return field === 'gender' ? wordsAlong(FIELDS.connectors, [field]).word : undefined;
};
/** What people call a field, also one that `valuesAt` or a review of sharing has: "Errors › Offset", "Pin 4 › Interface". */
export function labelOf(kind: PartKind, field: string): string {
  if (kind === 'analog') return field === 'port' ? 'Port' : fieldLabel(kind, field);
  if (kind === 'discrete') { const state = STATE_FIELD.exec(field); return state ? wordsAlong(WIRES, [state[1]]).labels.join() : field; }
  const at = CONTACT_FIELD.exec(field);
  if (at) return `Pin ${at[1]} › ${FIELDS.connectors.pins.columns![1]}`;
  const whole = /^pins\.(.+)$/.exec(field);
  return whole && !pinOfField(field) ? `Pin ${whole[1]}` : fieldLabel(kind, field);
}
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const ELECTRICAL: Record<string, string> = { voltage: 'V', current: 'mA' };
/** A value on one line: "9 LSB (measured)", "0 to 5". `name` says what an ID in it is called, and `quantity` what carries the value, so that an error says V or mA and not both. */
export function valueText(kind: PartKind, field: string, value: unknown, name: (id: string) => string = (x) => x, quantity?: unknown): string {
  if (value === undefined || value === null || value === '') return 'not stated';
  const word = wordOf(kind, field);
  if (isObject(value)) {
    const v = value;
    if (field.startsWith('pins.')) return [v.name || 'no name', v.port === undefined ? v.use : `for ${name(String(v.port))}`, v.direction].filter(Boolean).join(', ');
    if (field === 'pins') return [v.high, v.low, v.shield].filter(Boolean).map((x) => `${name(String(v.connector))}-${String(x)}`).join(', ') || name(String(v.connector));
    if (field === 'range') return `${String(v.low)} to ${String(v.high)}`;
    if (field === 'scaling') return `${String(v.engLow)} is ${String(v.elecLow)}, ${String(v.engHigh)} is ${String(v.elecHigh)}`;
    if (typeof v.value === 'number') {
      const unit = v.unit === undefined ? wordsAlong(word?.parts, ['value']).word?.unit : textOf(wordsAlong(word?.parts, ['unit']).word, v.unit);
      return `${v.value}${unit ? ` ${unit.replace('V or mA', ELECTRICAL[String(quantity)] ?? 'V or mA')}` : ''}${typeof v.basis === 'string' ? ` (${v.basis})` : ''}`;
    }
  }
  return textOf(word, value, '', (_k, id) => name(id)).replace(/\n\s*/g, ', ');
}
/** Whether a value has a figure in it that was measured, so that it is known of one unit only. */
export const isMeasured = (v: unknown): boolean => isObject(v) && (v.basis === 'measured' || Object.values(v).some(isMeasured));

/** What the IDs in the values of an LRU are called: buses, ports and connectors. */
export function namesAt(d: InstanceDesign, h: Hardware, device: string): (id: string) => string {
  const unit = h.unit(refTo(device));
  return (id) => d.buses.find((b) => refTo(b.id) === id)?.name ?? (unit?.part(id, 'connector') ? unit.ref(id) : id);
}

// ---------------------------------------------------------------------------
// What one LRU sets for itself

export interface FieldHere {
  field: string;
  label: string;
  value: unknown;
  text: string;
  /** What the description says, whether or not it holds here. */
  shared: unknown;
  sharedText: string;
  /** The description lets an LRU have its own value. */
  allowed: boolean;
  /** Set here, and why. `same` where the description says that now as well, and `problem` where it cannot be kept without an error. */
  here?: { reason: string; same: boolean; problem?: string };
}
const ownState = (part: Part, shared: Values, x: OwnValue) => { const problem = ownProblem(part, x); return { reason: x.reason, same: same(shared.get(x.field) ?? null, x.value ?? null), ...(problem === undefined ? {} : { problem }) }; };

/** Each field of the part that is used at a place, with what is set here. Undefined where there is no use, or it leads nowhere. */
export function fieldsHere(d: InstanceDesign, at: string): { part: Part; mode?: string; modes: { id: string; name: string }[]; fields: FieldHere[] } | undefined {
  const x = placesOf(d).find((y) => y.at === at);
  const h = hardwareOf(d);
  const found = x?.use && valuesOfUse(h, refTo(x.device), x.use, x.kind, x.side);
  if (!x?.use || !found) return undefined;
  const { part, shared, values } = found;
  const name = namesAt(d, h, x.device);
  const own = new Map((x.use.own ?? []).map((o) => [o.field, o]));
  return {
    part, ...(x.use.mode === undefined ? {} : { mode: x.use.mode }), modes: 'modes' in part ? part.modes.map((m) => ({ id: m.id, name: m.name })) : [],
    fields: [...new Set([...shared.keys(), ...own.keys(), ...part.configurable])].map((field) => {
      const o = own.get(field);
      const [value, says] = [values.get(field), shared.get(field)];
      return {
        field, label: fieldText(part, field), value, text: valueText(x.kind, field, value, name, values.get('quantity')), shared: says, sharedText: valueText(x.kind, field, says, name, shared.get('quantity')), allowed: part.configurable.includes(field),
        ...(o ? { here: ownState(part, shared, o) } : {}),
      };
    }),
  };
}
/** The label of a field of a part. One of a wire says which, where there are several. */
export function fieldText(part: Part, field: string): string {
  const wire = part.kind === 'discrete' && part.wires.length > 1 && WIRE_FIELD.test(field) ? part.wires.find((w) => w.id.endsWith(`-${field.slice(0, field.indexOf('.'))}`)) : undefined;
  return `${wire ? `${wire.name}: ` : ''}${labelOf(part.kind, field)}`;
}

/** Work that refuses by an exception, as an edit that says what stands in the way. */
export const asEdit = (d: InstanceDesign, work: (next: InstanceDesign) => string[] | void): Edited => edit(d, (next) => {
  try { return work(next); } catch (e) { if (e instanceof EditRefused) return [e.message]; throw e; }
});
const changeUse = (d: InstanceDesign, at: string, change: (u: HardwareUse, part: Part | undefined) => HardwareUse): Edited => asEdit(d, (next) => {
  const h = hardwareNow(next);
  const x = placesOf(next).find((y) => y.at === at);
  const whole = { realizations: next.realizations, discreteLinks: next.discreteLinks, connectors: next.connectors } as unknown as Parameters<typeof useChanged>[1];
  Object.assign(next, useChanged(h, whole, at, (u) => change(u, x && h.unit(refTo(x.device))?.part(u.of, x.kind))));
});

/** Sets a value for one LRU, with the reason. `null` says that it is not stated here. One that is what the description says is taken back. */
export const setHere = (d: InstanceDesign, at: string, field: string, value: unknown, reason: string): Edited =>
  changeUse(d, at, (u, part) => (part ? withOwnValues(part, u, [[field, value ?? null]], reason) : u));
/** Takes back what is set here, so that the description's value holds again. Also one that the description does not allow any more. */
export const takeBack = (d: InstanceDesign, at: string, field: string): Edited => changeUse(d, at, (u) => withoutOwn(u, (x) => x.field === field));
export function withoutOwn({ own, ...u }: HardwareUse, gone: (x: OwnValue) => boolean): HardwareUse {
  const left = own?.filter((x) => !gone(x));
  return left?.length ? { ...u, own: left } : u;
}
/** Puts one LRU in another mode. What it sets for itself stays. */
export const chooseMode = (d: InstanceDesign, at: string, mode: string): Edited => changeUse(d, at, (u) => ({ ...u, mode }));

// ---------------------------------------------------------------------------
// Whole values, and the way out of a description

/** The rows of an end without those that say nothing, in one order. */
const rows = (xs: [string, string][]) => xs.filter(([, v]) => v !== '').sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
export type WholeHardware = { channels: { realization: string; channel: AnalogChannel }[]; discreteLinks: DiscreteLink[]; connectors: Connector[] };
/** All that is read of the hardware of LRUs, without which part of a description it is. So two designs can be compared by it. */
export function wholeHardware(d: InstanceDesign): WholeHardware {
  const h = hardwareOf(d);
  const bare = <T extends { use?: HardwareUse }>({ use: _use, ...x }: T) => x as T;
  /** A list of errors with nothing in it says nothing. */
  const end = <T extends AnalogEnd>(e: T) => { const { errors, ...x } = bare(e); return { ...x, ...(errors && Object.keys(errors).length ? { errors } : {}) } as T; };
  return {
    channels: realizationsWhole(h, d.realizations as RealizationBare[]).flatMap((r) => (r.channels ?? []).map((c) => ({ realization: r.id, channel: { ...c, source: end(c.source), receivers: c.receivers.map(end) } }))),
    discreteLinks: discreteLinksRead(h, d.discreteLinks).map(({ sourceUse: _s, receiverUse: _r, ...l }) => ({ ...l, source: rows(l.source), receiver: rows(l.receiver), discretes: l.discretes.map(({ fromWire: _f, toWire: _t, ...x }) => x) })),
    connectors: connectorsRead(h, d.connectors).map(bare),
  };
}
/** What differs between the two, as the record that it is in. */
export function wholeDiffers(a: WholeHardware, b: WholeHardware): string[] {
  const out = (['channels', 'discreteLinks', 'connectors'] as const).flatMap((k) => {
    const [x, y] = [a[k] as unknown[], b[k] as unknown[]];
    const name = (v: any) => (k === 'channels' ? v.channel.id : k === 'discreteLinks' ? v.bus : `${v.ref} of ${v.dev}`) as string;
    return Array.from({ length: Math.max(x.length, y.length) }, (_, i) => i).filter((i) => !same(x[i], y[i])).map((i) => name(x[i] ?? y[i]));
  });
  return [...new Set(out)];
}

/** Gives the places the values for themselves. Changes the design it is given, whose LRUs still have the description that says them. */
export function keepAt(next: InstanceDesign, at: ReadonlySet<string>): void {
  const h = hardwareNow(next);
  next.realizations = next.realizations.map((r) => (!r.channels?.some((c) => [...at].some((x) => x.startsWith(`realizations/${r.id}/${c.id}/`))) ? r : { ...r, channels: r.channels.map((stored) => {
    const c = channelRead(h, stored);
    const bare = <E extends { device: string; use?: HardwareUse }>(e: E, side: string): E => { if (!e.use || !at.has(`realizations/${r.id}/${c.id}/${side}`)) return e; const { use: _use, ...rest } = e; return rest as E; };
    const [source, receivers] = [bare(c.source, 'source'), c.receivers.map((e) => bare(e, `receivers/${e.device}`))];
    return source === c.source && receivers.every((e, i) => e === c.receivers[i]) ? stored : channelKept(h, { ...c, source, receivers });
  }) }));
  next.discreteLinks = next.discreteLinks.map((stored) => {
    const [from, to] = [!!stored.sourceUse && at.has(`discreteLinks/${stored.bus}/source`), !!stored.receiverUse && at.has(`discreteLinks/${stored.bus}/receiver`)];
    if (!from && !to) return stored;
    const { sourceUse, receiverUse, ...l } = linkRead(h, stored);
    return linkKept(h, {
      ...l, ...(sourceUse && !from ? { sourceUse } : {}), ...(receiverUse && !to ? { receiverUse } : {}),
      discretes: l.discretes.map(({ fromWire, toWire, ...x }) => ({ ...x, ...(fromWire !== undefined && !from ? { fromWire } : {}), ...(toWire !== undefined && !to ? { toWire } : {}) })),
    });
  });
  next.connectors = next.connectors.map((stored) => {
    if (!stored.use || !at.has(`connectors/${stored.dev}|${stored.ref}`)) return stored;
    const { use: _use, ...c } = connectorRead(h, stored);
    return c;
  });
}
/** Gives an LRU the values of one place for itself. The part of the description is no longer named there, and no value changes. */
export const keepAsOwn = (d: InstanceDesign, at: string): Edited => {
  const done = asEdit(d, (next) => { if (!placesOf(next).some((x) => x.at === at && x.use)) return ['There is no hardware of a description there.']; keepAt(next, new Set([at])); });
  const wrong = done.problems.length ? [] : wholeDiffers(wholeHardware(d), wholeHardware(done.design));
  return wrong.length ? { design: d, problems: [`${wrong.join(', ')} would change, as the description says that it is on this connector. Give the LRU those values for itself first.`], notes: [] } : done;
};

// ---------------------------------------------------------------------------
// Who uses what

export interface PartUser {
  /** InstalledDevice.id */
  device: string;
  name: string;
  at: string;
  title: string;
  mode?: string;
  own: (Pick<OwnValue, 'field' | 'reason'> & { label: string; text: string; sharedText: string; same: boolean; problem?: string })[];
}
export interface HardwareUsers {
  parts: { part: Part; users: PartUser[]; /** A mode without users is in the list as well. */ modes: { id: string; name: string; users: PartUser[] }[] }[];
  /** LRUs on the revision with data of their own where the description has a part for it. That is no error. */
  ownData: { device: string; name: string; places: Place[] }[];
}
/** Each part of a revision with the LRUs on it that use it, in which mode, and what they set for themselves. */
export function hardwareUsers(d: InstanceDesign, revisionId: string): HardwareUsers {
  const all = partsOf(interfaceRevision(d, revisionId)?.hardware);
  if (!all.length) return { parts: [], ownData: [] };
  const h = hardwareOf(d);
  const places = placesOf(d, new Set(d.devices.filter((x) => x.interfaceRevision === revisionId).map((x) => x.id)));
  const called = (id: string) => deviceOf(d, id)?.name ?? id;
  const parts = all.map((part) => {
    const users = places.filter((x) => x.use?.of === part.id && x.kind === part.kind).map((x): PartUser => {
      const shared = fieldsOfPart(part, x.use!.mode) ?? new Map<string, unknown>();
      const name = namesAt(d, h, x.device);
      return {
        device: x.device, name: called(x.device), at: x.at, title: x.title, ...(x.use!.mode === undefined ? {} : { mode: x.use!.mode }),
        own: (x.use!.own ?? []).map((o) => ({ field: o.field, label: fieldText(part, o.field), text: valueText(x.kind, o.field, o.value, name, shared.get('quantity')), sharedText: valueText(x.kind, o.field, shared.get(o.field), name, shared.get('quantity')), ...ownState(part, shared, o) })),
      };
    });
    return { part, users, modes: 'modes' in part ? part.modes.map((m) => ({ id: m.id, name: m.name, users: users.filter((u) => u.mode === m.id) })) : [] };
  });
  const has = (x: Place) => all.some((p) => p.kind === x.kind && (p.kind === 'connector' || (p.side === x.side && p.port === x.port)));
  const own = new Map<string, Place[]>();
  for (const x of places) if (!x.use && has(x)) own.set(x.device, [...(own.get(x.device) ?? []), x]);
  return { parts, ownData: [...own].map(([device, xs]) => ({ device, name: called(device), places: xs })) };
}
