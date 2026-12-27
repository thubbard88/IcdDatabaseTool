import { same } from '../diff';
import { FIELDS, labelsOf } from '../fieldWords';
import type { AnalogChannel, Connector, DiscreteLink } from '../model/types';
import {
  channelKept, channelRead, connectorKept, connectorRead, each, endFields, fieldsOfPart, fromFields, linkKept, linkRead, pinField, pinOfField, scalingOf, usesOf, WIRE_FIELD, wireField,
  type Hardware, type Part, type PartKind, type Side, type Unit, type UseAt, type WholeDesign,
} from './hardware';
import { fitsField } from '../stored/validate';
import { EditRefused } from './refused';
import type { HardwareContent, HardwareUse, InterfaceDefinition, InterfaceRevision, OwnValue, SharedAnalog, SharedConnector, SharedDiscrete } from './types';

/**
 * Edits of whole hardware records (issue 408). Whoever edits one has its whole values, and most of those may be of the
 * description. So what is given back is compared with what is worked out, and a shared value that differs is refused
 * unless the edit says whom it is for.
 */

/** Whom a change of a shared value is for: each LRU with this description, or only the one that is edited, with the reason. */
export type Say = { for: 'all' } | { for: 'here'; reason: string };

const refuse = (why: string): never => { throw new EditRefused(why); };

// ---------------------------------------------------------------------------
// Words

const { channels } = FIELDS.realizations;
/** Every field of an analog end, whichever side it is on, with its words. */
export const ANALOG = { ...channels.parts.receivers.parts, ...channels.parts.source.parts, quantity: channels.parts.quantity, scaling: channels.parts.scaling };
/** What people call a field of a part: "Errors › Offset", "Pin 4 › Signal name". */
export function fieldLabel(kind: PartKind, field: string): string {
  if (kind === 'connector') {
    const pin = pinOfField(field);
    const { connectors } = FIELDS.interfaces.revisions.parts.hardware.parts;
    return labelsOf(connectors.parts, pin ? ['pins', pin.contact, pin.field] : [field]);
  }
  if (kind === 'discrete') return WIRE_FIELD.test(field) ? labelsOf(FIELDS.interfaces.revisions.parts.hardware.parts.discretes.parts.wires.parts, field.split('.').slice(1)) : field;
  return labelsOf(ANALOG, field.split('.'));
}
const describedIn = (r: InterfaceRevision | undefined) => (r ? `the description ${r.name} ${r.label}` : 'its description');

// ---------------------------------------------------------------------------
// What an edit changes

interface Given {
  at: UseAt;
  /** What the record shows, as fields of its part. A connector is called by its name, and a contact has its bus or word under `interface`. */
  shown: Map<string, unknown>;
}
const textOfPin = (contact: string) => `pins.${contact}.interface`;
const interfaceOf = (field: string) => /^pins\.(.+)\.interface$/.exec(field)?.[1];

function shownEnd(c: AnalogChannel, side: Side, end: AnalogChannel['source'] | AnalogChannel['receivers'][number], shared: boolean): Map<string, unknown> {
  const out = endFields(end);
  out.set('port', end.port);
  if (side === 'source') { out.set('quantity', c.quantity); if (shared && c.scaling) out.set('scaling', c.scaling); }
  return out;
}
/** What each use shows in one record, by where it is. `like` has the uses, and `x` the values. */
function shownIn(h: Hardware, collection: keyof WholeDesign, id: string, x: Whole): Given[] {
  const uses = usesOf({ realizations: [], discreteLinks: [], connectors: [], [collection]: [collection === 'realizations' ? { id, channels: [x] } : x] });
  return uses.map((at): Given => {
    if (collection === 'realizations') {
      const c = x as AnalogChannel;
      const end = at.side === 'source' ? c.source : c.receivers.find((e) => e.device === at.device)!;
      return { at, shown: shownEnd(c, at.side!, end, scalingOf(h, c) !== undefined) };
    }
    if (collection === 'discreteLinks') {
      const l = x as DiscreteLink;
      const shown = new Map<string, unknown>(at.side === 'source' ? l.source : l.receiver);
      if (at.side === 'source') {
        const part = h.unit(at.device)?.part(at.use.of, 'discrete');
        // Of several discretes on one wire the one that says something else is the one that was edited, so each is looked at.
        const said = part && linkRead(h, linkKept(h, l));
        for (const [i, d] of l.discretes.entries()) {
          const wire = part?.wires.find((w) => w.id === d.fromWire);
          if (!wire) continue;
          for (const [f, k] of [['activeState', 'activeState'], ['unpowered', 'unpoweredSource']] as const) {
            const field = wireField(wire.id, f);
            // One that the wire does not state is of the discrete itself.
            const stated = wire[f] !== undefined || at.use.own?.some((o) => o.field === field && o.value !== null);
            if (stated && (!shown.has(field) || d[k] !== said!.discretes[i][k])) shown.set(field, d[k]);
          }
        }
      }
      return { at, shown };
    }
    const c = x as Connector;
    const shown = new Map<string, unknown>([['type', c.type], ['gender', c.gender]]);
    const part = h.unit(c.dev)?.part(at.use.of, 'connector');
    for (const contact of Object.keys(part?.pins ?? {})) {
      const pin = Object.hasOwn(c.pins, contact) ? c.pins[contact] : undefined;
      if (!pin) continue;
      shown.set(pinField(contact, 'name'), pin[0]); shown.set(textOfPin(contact), pin[1]); shown.set(pinField(contact, 'direction'), pin[2]);
    }
    return { at, shown };
  });
}

type Whole = AnalogChannel | DiscreteLink | Connector;
/** The record as it is read once it is stored. */
const again = (h: Hardware, collection: keyof WholeDesign, x: Whole): Whole =>
  (collection === 'realizations' ? channelRead(h, channelKept(h, x as AnalogChannel)) : collection === 'discreteLinks' ? linkRead(h, linkKept(h, x as DiscreteLink)) : connectorRead(h, connectorKept(h, x as Connector)));

/** A connector can be given another name, and has one use at most. */
const whereOf = (x: UseAt) => (x.kind === 'connector' ? x.kind : x.at);

interface Change { at: UseAt; field: string; value: unknown }
/** The shared values that an edit gives another value, by where the use is. */
function changesOf(h: Hardware, collection: keyof WholeDesign, id: string, before: Whole | undefined, after: Whole): Change[] {
  const given = shownIn(h, collection, id, after);
  const was = before ? new Map(shownIn(h, collection, id, before).map((x) => [whereOf(x.at), x])) : new Map<string, Given>();
  const now = new Set(given.map((x) => whereOf(x.at)));
  const devices = new Set(usesDevices(collection, after));
  for (const x of was.values()) if (!now.has(whereOf(x.at)) && devices.has(`${x.at.side ?? ''}|${x.at.device}`)) refuse(`What ${x.at.item} of ${x.at.device} is, is said by ${describedIn(h.unit(x.at.device)?.revision)}. This edit would take it from there without a word.`);
  if (!given.length) return [];
  const read = new Map(shownIn(h, collection, id, again(h, collection, after)).map((x) => [whereOf(x.at), x.shown]));
  return given.flatMap(({ at, shown }) => {
    const [computed, old] = [read.get(whereOf(at))!, was.get(whereOf(at))];
    const out: Change[] = [];
    for (const field of new Set([...shown.keys(), ...computed.keys()])) {
      const [value, is] = [shown.get(field), computed.get(field)];
      if (same(value, is)) continue;
      // A record that is made says only what it is a part of. One that had this value already is not changed by the edit.
      if (old ? same(value, old.shown.get(field)) : value === undefined) continue;
      out.push({ at, field, value: value ?? null });
    }
    return out;
  });
}
/** Where a use could stand in a record: so one that went with its LRU is told from one that was dropped. */
const usesDevices = (collection: keyof WholeDesign, x: Whole): string[] => {
  if (collection === 'realizations') { const c = x as AnalogChannel; return [`source|${c.source.device}`, ...c.receivers.map((e) => `receiver|${e.device}`)]; }
  if (collection === 'discreteLinks') { const l = x as DiscreteLink; return [`source|${l.from}`, `receiver|${l.to}`]; }
  return [`|${(x as Connector).dev}`];
};

/** Fields that no end and no connector can be without. */
export const NEEDED: ReadonlySet<string> = new Set(['kind', 'wiring', 'quantity', 'type', 'gender']);

/** The change as fields of the part, with the connector and the port called as the description calls them. */
function asFields(h: Hardware, { at, field, value }: Change): [field: string, value: unknown][] {
  const unit = h.unit(at.device) as Unit;
  if (value === null && NEEDED.has(field)) refuse(`${quote(at.kind, field)} of ${at.item} cannot be empty.`);
  if (at.kind === 'analog' && field === 'port') refuse(`The port of ${at.item} at ${at.device} is said by ${describedIn(unit.revision)}, and cannot be changed here.`);
  if (at.kind === 'analog' && field === 'pins' && value !== null) {
    const pins = value as { connector: string };
    return [[field, { ...pins, connector: unit.connectorOf(pins.connector) ?? refuse(`${pins.connector || 'The connector'} of ${at.device} is not one of ${describedIn(unit.revision)}, so its hardware cannot be on it.`) }]];
  }
  const contact = at.kind === 'connector' ? interfaceOf(field) : undefined;
  if (contact === undefined) return [[field, value]];
  const wired = value ? unit.device.ports.filter((p) => p.bus === value) : [];
  const port = wired.find((p) => p.portId !== undefined)?.portId;
  if (wired.length && port === undefined) refuse(`No port of the LRU type of ${at.device} is on ${value}, so ${describedIn(unit.revision)} cannot name it.`);
  return [[pinField(contact, 'port'), port ?? null], [pinField(contact, 'use'), port === undefined ? value || null : null]];
}
const quote = (kind: PartKind, field: string) => { const contact = interfaceOf(field); return `"${contact === undefined ? fieldLabel(kind, field) : `Pin ${contact} › ${FIELDS.connectors.pins.columns![1]}`}"`; };

// ---------------------------------------------------------------------------
// Set here

/** Why an LRU cannot have this value for itself, or undefined when it can. */
export const ownProblem = (part: Part, x: Pick<OwnValue, 'field' | 'reason'> & { value?: unknown }): string | undefined =>
  (!part.configurable.includes(x.field) ? `The description does not allow an LRU to have its own value of "${fieldLabel(part.kind, x.field)}" of ${part.name}.`
    : x.value === null && NEEDED.has(x.field) ? `"${fieldLabel(part.kind, x.field)}" of ${part.name} cannot be empty.`
      : x.value !== undefined && !fitsField(part.kind, x.field, x.value) ? `${JSON.stringify(x.value)} cannot be "${fieldLabel(part.kind, x.field)}" of ${part.name}.`
        : !x.reason.trim() ? `"${fieldLabel(part.kind, x.field)}" of ${part.name} differs from the description. Say why.` : undefined);

/** The use with these values set here. One that is what the description says is not kept. */
export function withOwnValues(part: Part, use: HardwareUse, given: [string, unknown][], reason: string): HardwareUse {
  const shared = fieldsOfPart(part, use.mode) ?? new Map<string, unknown>();
  const own = [...(use.own ?? [])];
  for (const [field, value] of given) {
    const at = own.findIndex((x) => x.field === field);
    if (same(shared.get(field) ?? null, value)) { if (at >= 0) own.splice(at, 1); continue; }
    const next = { field, value, reason: reason.trim() };
    const wrong = ownProblem(part, next);
    if (wrong) refuse(wrong);
    if (at >= 0) own[at] = next; else own.push(next);
  }
  const { own: _own, ...rest } = use;
  return own.length ? { ...rest, own } : rest;
}

/** The use at a place in a whole record, changed. */
function withUse(x: Whole, at: UseAt, change: (u: HardwareUse) => HardwareUse): Whole {
  if (at.kind === 'connector') { const c = x as Connector; return { ...c, use: change(c.use!) }; }
  if (at.kind === 'discrete') { const l = x as DiscreteLink; return at.side === 'source' ? { ...l, sourceUse: change(l.sourceUse!) } : { ...l, receiverUse: change(l.receiverUse!) }; }
  const c = x as AnalogChannel;
  return at.side === 'source' ? { ...c, source: { ...c.source, use: change(c.source.use!) } } : { ...c, receivers: c.receivers.map((e) => (e.device === at.device && e.use ? { ...e, use: change(e.use) } : e)) };
}

// ---------------------------------------------------------------------------
// For all

function setIn<T extends object>(x: T, field: string, value: unknown): T {
  const next = { ...x } as Record<string, unknown>;
  if (value === null) delete next[field]; else next[field] = value;
  return next as T;
}
const partWith = {
  connector: (x: SharedConnector, field: string, value: unknown): SharedConnector => {
    const pin = pinOfField(field);
    if (!pin) return setIn(x, field, value);
    // A name and a direction are always there, empty or not.
    const given = value ?? (pin.field === 'name' || pin.field === 'direction' ? '' : null);
    return { ...x, pins: { ...x.pins, [pin.contact]: setIn(x.pins[pin.contact], pin.field, given) } };
  },
  discrete: (x: SharedDiscrete, field: string, value: unknown, mode: string | undefined): SharedDiscrete => {
    if (WIRE_FIELD.test(field)) return { ...x, wires: x.wires.map((w) => { const f = (['activeState', 'unpowered'] as const).find((k) => wireField(w.id, k) === field); return f ? setIn(w, f, value) : w; }) };
    const rows = (all: [string, string][]): [string, string][] => (value === null ? all.filter(([k]) => k !== field) : all.some(([k]) => k === field) ? all.map((r) => (r[0] === field ? [field, String(value)] : r)) : [...all, [field, String(value)]]);
    return { ...x, modes: x.modes.map((m) => (m.id === mode ? { ...m, rows: rows(m.rows) } : m)) };
  },
  analog: (x: SharedAnalog, field: string, value: unknown, mode: string | undefined, signalId: string | undefined): SharedAnalog => ({
    ...x, modes: x.modes.map((m) => {
      if (m.id !== mode) return m;
      if (field === 'quantity') return { ...m, quantity: value as typeof m.quantity };
      if (field === 'scaling') return setIn(m, 'scaling', value === null ? null : { signalId: m.scaling?.signalId ?? signalId, ...(value as object) });
      const fields = endFields(m.end);
      if (value === null) fields.delete(field); else fields.set(field, value);
      return { ...m, end: fromFields(fields) as unknown as typeof m.end };
    }),
  }),
};
const LIST = { connector: 'connectors', discrete: 'discretes', analog: 'analog' } as const;

/** The descriptions with a value changed for each LRU that is on this revision. */
function changedForAll(interfaces: InterfaceDefinition[], revision: InterfaceRevision, at: UseAt, given: [string, unknown][], signalId?: string): InterfaceDefinition[] {
  if (revision.state === 'released') return refuse(`${revision.name} ${revision.label} is released and cannot be changed. Make a new revision.`);
  const list = LIST[at.kind];
  const hardware = (h: HardwareContent): HardwareContent => ({
    ...h, [list]: (h[list] as (SharedConnector | SharedDiscrete | SharedAnalog)[]).map((x) => (x.id !== at.use.of ? x : given.reduce((y, [field, value]) => partWith[at.kind](y as never, field, value, at.use.mode, signalId), x))),
  });
  return interfaces.map((x) => (x.revisions.some((r) => r.id === revision.id) ? { ...x, revisions: x.revisions.map((r) => (r.id === revision.id ? { ...r, hardware: hardware(r.hardware!) } : r)) } : x));
}

// ---------------------------------------------------------------------------

/**
 * For an import of a spreadsheet, which shows whole values and can give no reason: a value that the LRU sets for itself
 * already gets the new one, with the reason it has. Any other change of a shared value is refused, with the LRU, the
 * description and what to do. The record comes back with the uses that have the new values.
 */
export function ownTaken<T extends AnalogChannel | DiscreteLink | Connector>(h: Hardware, collection: keyof WholeDesign, before: T, after: T): T {
  let out: Whole = after;
  for (const change of changesOf(h, collection, '', before, after)) {
    const { at } = change;
    const unit = h.unit(at.device);
    const part = unit?.part(at.use.of, at.kind);
    const lru = at.device;
    if (!unit?.revision || !part) return refuse(`${at.item} of ${lru} is a part of a description that is not there, so it cannot be changed. Checks says which.`);
    for (const [field, value] of asFields(h, change)) {
      if (same(valueNow(part, at.use, field), value)) continue;
      const own = at.use.own?.find((x) => x.field === field);
      const allowed = part.configurable.includes(field);
      if (!own || !allowed) {
        const what = allowed ? `To change it for ${lru} only, edit it in the workbench, say that it is for ${lru} only, and give a reason. To change it for every LRU, change the description.` : 'The description does not let an LRU have its own value of it. To change it for every LRU, change the description.';
        return refuse(`${quote(at.kind, change.field)} of ${lru} is said by ${describedIn(unit.revision)}, so an import does not change it. ${what}`);
      }
      out = withUse(out, at, (u) => withOwnValues(part, u, [[field, value]], own.reason));
    }
  }
  return out as T;
}

/**
 * Whole records as an edit gives them, held against what the descriptions say. Records without a use come back as they
 * are. Otherwise they have their uses with what is set here, and are to be read again with the descriptions given back:
 * what they show of a shared value counts no more.
 */
export function heldAgainst(h: Hardware, interfaces: InterfaceDefinition[], before: WholeDesign, after: WholeDesign, say?: Say): { interfaces: InterfaceDefinition[]; after: WholeDesign } {
  let all = interfaces;
  const settled = <T extends Whole>(collection: keyof WholeDesign, id: string, was: T | undefined, x: T): T => {
    if (was === x) return x;
    const byUse = new Map<string, Change[]>();
    for (const c of changesOf(h, collection, id, was, x)) byUse.set(c.at.at, [...(byUse.get(c.at.at) ?? []), c]);
    let out: Whole = x;
    for (const changes of byUse.values()) {
      const [{ at }] = changes;
      const unit = h.unit(at.device);
      const part = unit?.part(at.use.of, at.kind);
      if (!unit?.revision || !part) return refuse(`${at.item} of ${at.device} is a part of a description that is not there, so it cannot be changed. Checks says which.`);
      if (!say) refuse(`${[...new Set(changes.map((c) => quote(at.kind, c.field)))].join(', ')} of ${at.item} at ${at.device} is said by ${describedIn(unit.revision)}, for every LRU that has it. Say whether to change it for all of them or only here.`);
      const fields = changes.flatMap((c) => asFields(h, c)).filter(([field, value]) => !same(valueNow(part, at.use, field), value));
      if (say!.for === 'here') { const { reason } = say as { reason: string }; out = withUse(out, at, (u) => withOwnValues(part, u, fields, reason)); continue; }
      all = changedForAll(all, unit.revision, at, fields, collection === 'realizations' ? (x as AnalogChannel).signalId : undefined);
      const changed = new Set(fields.map(([f]) => f));
      out = withUse(out, at, ({ own, ...u }) => { const left = own?.filter((o) => !changed.has(o.field)); return left?.length ? { ...u, own: left } : u; });
    }
    return out as T;
  };
  let place = -1;
  const realizations = after.realizations === before.realizations ? after.realizations : each(after.realizations, (r) => {
    const beside = before.realizations[place += 1];
    if (beside === r) return r;
    const old = beside?.id === r.id ? beside : before.realizations.find((x) => x.id === r.id);
    if (old === r || (!r.channels && !old?.channels)) return r;
    const list = each(r.channels ?? [], (c) => settled('realizations', r.id, old?.channels?.find((x) => x.id === c.id), c));
    return list === r.channels || !r.channels ? r : { ...r, channels: list };
  });
  const links = new Map(before.discreteLinks.map((l) => [l.bus, l]));
  const discreteLinks = after.discreteLinks === before.discreteLinks ? after.discreteLinks : each(after.discreteLinks, (l) => settled('discreteLinks', l.bus, links.get(l.bus), l));
  const [byName, byPart] = [new Map(before.connectors.map((c) => [`${c.dev}|${c.ref}`, c])), new Map(before.connectors.flatMap((c) => (c.use ? [[`${c.dev}|${c.use.of}`, c] as const] : [])))];
  const connectors = after.connectors === before.connectors ? after.connectors : each(after.connectors, (c) => {
    const old = byName.get(`${c.dev}|${c.ref}`) ?? (c.use && byPart.get(`${c.dev}|${c.use.of}`));
    if (old?.use && c.use && old !== c) {
      const part = h.unit(c.dev)?.part(c.use.of, 'connector');
      const gone = Object.keys(old.pins).find((k) => !Object.hasOwn(c.pins, k) && part && Object.hasOwn(part.pins, k));
      if (gone !== undefined) refuse(`Pin ${gone} of ${c.ref} at ${c.dev} is said by ${describedIn(h.unit(c.dev)?.revision)}, for every LRU that has it, so it cannot be taken away here.`);
    }
    return settled('connectors', '', old, c);
  });
  return { interfaces: all, after: { realizations, discreteLinks, connectors } };
}
const valueNow = (part: Part, use: HardwareUse, field: string): unknown => { const own = use.own?.find((x) => x.field === field); return own ? own.value ?? null : fieldsOfPart(part, use.mode)?.get(field) ?? null; };

/** One use, changed as such: another mode, or what is set here. What it says then has to be allowed. */
export function useChanged(h: Hardware, d: WholeDesign, place: string, change: (u: HardwareUse) => HardwareUse): WholeDesign {
  const at = usesOf(d).find((x) => x.at === place);
  if (!at) return refuse('There is no hardware of a description there.');
  const next = change(at.use);
  const part = h.unit(at.device)?.part(next.of, at.kind);
  if (!part || (at.side && (part as { side?: Side }).side !== at.side) || !fieldsOfPart(part, next.mode)) return refuse(`${describedIn(h.unit(at.device)?.revision)} does not have that hardware.`.replace(/^./, (x) => x.toUpperCase()));
  for (const x of next.own ?? []) { const wrong = at.use.own?.includes(x) ? undefined : ownProblem(part, x); if (wrong) refuse(wrong); }
  const [collection, id, item] = [place.slice(0, place.indexOf('/')), ...place.slice(place.indexOf('/') + 1).split('/')];
  const put = <T extends Whole>(x: T) => withUse(x, at, () => next) as T;
  // A scaling that the description gave is not one of the channel once it is in another mode.
  const withoutShared = (c: AnalogChannel): AnalogChannel => { if (scalingOf(h, c) === undefined) return c; const { scaling: _shared, ...rest } = c; return rest; };
  if (collection === 'realizations') return { ...d, realizations: each(d.realizations, (r) => (r.id === id ? { ...r, channels: r.channels!.map((c) => (c.id === item ? put(withoutShared(c)) : c)) } : r)) };
  if (collection === 'discreteLinks') return { ...d, discreteLinks: each(d.discreteLinks, (l) => (l.bus === id ? put(l) : l)) };
  return { ...d, connectors: each(d.connectors, (c) => (place === `connectors/${c.dev}|${c.ref}` ? put(c) : c)) };
}
