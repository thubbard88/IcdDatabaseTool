import { designRead } from './stored/records';
import type { Design } from './model/types';
import { diff, PATH_FIELDS, type Change } from './diff';
import { pathName } from './pathWords';
import { FIELDS, wordsAlong, type Table } from './fieldWords';
import type { DefinitionRevision, InstanceDesign, InterfaceRevision, PublishedMessage, Subscription, Transmission } from './instances/types';
import { partsOf } from './instances/hardware';
import { inputsOf } from './instances/values';
import { localDay } from './day';
import { plural } from './routing';
import { isSoftware, namesOfSoftware, softwareSaid } from './blocks/words';

/**
 * Stored changes in the words of whoever made them. Nothing here is stored: a row says which stored changes are behind
 * it, and those are what is committed or discarded.
 *
 * A message that one LRU sends, with one revision, reads as it did before there were definitions: what is compared is
 * what is read of it. Anything shared is said by name, revision and LRU: "1.2 · Rate, for ADC-L, ADC-C, ADC-R".
 */
export interface Told {
  /** The record that the row is listed under. */
  collection: string;
  id: string;
  /** Set where the record's own name does not say enough. */
  name?: string;
  /** The change as it is shown. Its path also says what kind of change it is. */
  change: Change;
  /** Set where the path would show IDs. */
  field?: string;
  /** The path with names in place of IDs, where that is not what `change` has. */
  at?: string[];
  /** Its words are those for shared records, with the values in them. */
  shared?: boolean;
  /** The whole record came or went. */
  whole?: boolean;
  /** The stored changes behind it. */
  from: Change[];
}

type Sides = readonly [InstanceDesign, InstanceDesign];
type AnyRevision = DefinitionRevision | InterfaceRevision;
const overlap = (a: string[], b: string[]) => a.every((x, i) => i >= b.length || x === b[i]);
const both = <T,>(sides: Sides, of: (d: InstanceDesign) => T): [T, T] => [of(sides[0]), of(sides[1])];
const valued = (path: string[], before: unknown, after: unknown): Change => ({ path, ...(before === undefined ? {} : { before }), ...(after === undefined ? {} : { after }) });
const publishers = (m: PublishedMessage | undefined) => m?.publishersToSettle ?? (m?.publisher === undefined ? [] : [m.publisher]);

const inUnit = (table: Table, path: string[], v: unknown) => { const unit = wordsAlong(table, path).word?.unit; return unit && typeof v === 'number' ? `${v} ${unit}` : v; };
/** What a definition and an interface say, in one table for whichever of the two a revision is of. */
const REVISION: Table = { ...FIELDS.definitions.revisions.parts, ...FIELDS.interfaces.revisions.parts };
const FRAME: Table = FIELDS.realizations.frames.parts;

/** One version of the design, by ID. */
class Side {
  readonly messages: Map<string, PublishedMessage>;
  readonly realizations: Map<string, Transmission>;
  readonly subscriptions: Map<string, Subscription>;
  readonly revisions = new Map<string, { owner: string; r: AnyRevision; only: boolean }>();
  readonly users = new Map<string, PublishedMessage[]>();
  constructor(readonly d: InstanceDesign) {
    const byId = <T extends { id: string }>(xs: readonly T[]) => new Map([...xs].reverse().map((x) => [x.id, x]));
    this.messages = byId(d.messages);
    this.realizations = byId(d.realizations);
    this.subscriptions = byId(d.subscriptions);
    for (const x of [...d.definitions, ...d.interfaces]) for (const r of x.revisions) this.revisions.set(r.id, { owner: x.id, r, only: x.revisions.length === 1 });
    for (const m of d.messages) { const id = this.owner(m); if (id !== undefined) { const held = this.users.get(id); if (held) held.push(m); else this.users.set(id, [m]); } }
  }
  owner(m: PublishedMessage): string | undefined { return this.revisions.get(m.definition)?.owner; }
  definition(id: string): DefinitionRevision | undefined { return this.revisions.get(id)?.r as DefinitionRevision | undefined; }
  /** The LRUs that use a revision. */
  usedBy(revision: string): string[] {
    return [...this.d.messages.filter((m) => m.definition === revision).flatMap(publishers), ...this.d.devices.filter((x) => x.interfaceRevision === revision).map((x) => x.id)].map((id) => this.device(id));
  }
  device(id: string): string { return this.d.devices.find((x) => x.id === id)?.name ?? id; }
  bus(id: string): string { return this.d.buses.find((x) => x.id === id)?.name ?? id; }
}

/** Every ID that a definition, an interface or an installation refers to, with the name that people know it by. */
function namesIn(sides: readonly Side[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const s of sides) {
    const { d } = s;
    for (const x of d.signals) out.set(x.id, x.name);
    for (const x of d.deviceTypes ?? []) out.set(x.id, x.name);
    for (const x of d.devices) out.set(x.id, x.name ?? x.id);
    for (const x of d.buses) out.set(x.id, x.name);
    for (const l of d.discreteLinks) for (const x of l.discretes) out.set(x.id, x.name);
    for (const [id, x] of namesOfSoftware(d, (lru) => s.device(lru))) out.set(id, x.full);
    for (const { r } of s.revisions.values()) out.set(r.id, `${r.name} ${r.label}`);
    for (const x of d.interfaces) for (const r of x.revisions) {
      for (const i of r.inputs) out.set(i.id, i.name);
      for (const o of r.outputs) out.set(o.id, s.definition(o.definition)?.name ?? o.id);
      for (const h of partsOf(r.hardware)) { out.set(h.id, h.name || h.id); if ('modes' in h) for (const m of h.modes) out.set(m.id, m.name || m.id); if ('wires' in h) for (const w of h.wires) out.set(w.id, w.name || w.id); }
    }
    for (const x of d.definitions) for (const r of x.revisions) for (const e of r.encodings) {
      const at = e.name ?? ([...new Set(d.realizations.filter((t) => t.encodingId === e.id).map((t) => s.bus(t.bus)))].join(', ') || 'encoding');
      out.set(e.id, at);
      for (const f of e.frames) out.set(f.id, [r.encodings.length > 1 ? at : '', e.frames.length > 1 ? f.label ?? f.address ?? 'frame' : ''].filter(Boolean).join(' · '));
    }
  }
  return out;
}

/** A text that names records by ID, with what people know them by: "FCC-1 reads ADC-L.AirData". The first design that has a record names it. */
export function inWords(designs: InstanceDesign[]): (text: string) => string {
  let known: Map<string, string> | undefined;
  const names = () => {
    if (known) return known;
    const sides = [...designs].reverse().map((d) => new Side(d));
    known = namesIn(sides);
    // What a receiver or a transmission is of can be gone from the design that has it.
    for (const s of [...sides, ...sides]) {
      const message = (id: string) => { const m = s.messages.get(id); const name = m && s.definition(m.definition)?.name; return !m || !name ? undefined : m.publisher && s.d.messages.filter((x) => s.owner(x) === s.owner(m)).length > 1 ? `${s.device(m.publisher)}.${name}` : name; };
      for (const m of s.d.messages) { const name = message(m.id); if (name) known.set(m.id, name); }
      for (const x of s.d.subscriptions) known.set(x.id, `${message(x.messageId) ?? known.get(x.messageId) ?? x.messageId} to ${known.get(x.device) ?? x.device}`);
      for (const r of s.d.realizations) { const name = `${message(r.messageId) ?? known.get(r.messageId) ?? r.messageId} on ${s.bus(r.bus)}`; known.set(r.id, name); r.frames.forEach((f, i) => known!.set(f.id, r.frames.length > 1 ? `${name}, frame ${i + 1}` : name)); }
      for (const x of [...s.d.definitions, ...s.d.interfaces]) if (x.revisions.length) known.set(x.id, x.revisions.at(-1)!.name);
    }
    return known;
  };
  return (text) => text.replace(/ICD-[A-Z]+-[\w.-]*\w/g, (id) => names().get(id) || id);
}

type Variable = InstanceDesign['mappings'][number];
const withoutPath = (v: Variable) => Object.fromEntries(Object.entries(v).filter(([k]) => !(PATH_FIELDS as readonly string[]).includes(k)));
/**
 * A variable that only got its path, or that no longer has one: its path is a value of it like any other, and so is what
 * else was changed at the same time. Undefined for any other change.
 */
function pathGiven([was, is]: Sides, c: Change): Told[] | undefined {
  if (c.path[0] !== 'mappings') return undefined;
  const row = (field: string, before: unknown, after: unknown, at?: string[]): Told => ({ collection: 'mappings', id: c.path[1], ...(at ? { at: [...c.path, ...at] } : { shared: true }), field, change: valued([...c.path, field], before, after), from: [c] });
  if (c.path.length === 3 && c.path[2] === 'unassigned') return [row('path', c.before && 'Not assigned', c.after && 'Not assigned')];
  if (c.path.length !== 2 || c.before === undefined || c.after === undefined) return undefined;
  const [a, b] = [c.before, c.after] as Variable[];
  const [from, to] = [pathName(designRead(was), a), pathName(designRead(is), b)];
  return [...(from === to ? [] : [row('path', from, to)]), ...diff(withoutPath(a), withoutPath(b)).map((x) => row(x.path.join('.'), x.before, x.after, x.path))];
}

/** Blocks and their types stand by themselves: one row for each change, with names in place of every ID. */
function softwareTold(before: InstanceDesign, after: InstanceDesign, changes: Change[], also: InstanceDesign[]): Told[] {
  const all = [after, before, ...also];
  const parts = all.map((d) => namesOfSoftware(d, (id) => d.devices.find((x) => x.id === id)?.name ?? id));
  const [had, has] = [inWords([before, after, ...also]), inWords(all)];
  return changes.map((c): Told => {
    const { at, change } = softwareSaid(c, (id) => parts.map((x) => x.get(id)).find((x) => x), had, has);
    return { ...asIs(c), change, ...(at.length > 2 ? { at, field: at.slice(2).join(' › ') } : {}) };
  });
}

/** `also` holds what the changes name and neither side has, such as a signal that somebody else added. */
export function told(before: InstanceDesign, after: InstanceDesign, changes: Change[], also: InstanceDesign[] = []): Told[] {
  const software = changes.filter(isSoftware);
  if (!software.length) return toldOfIcd(before, after, changes, also);
  const rest = changes.filter((c) => !isSoftware(c));
  return [...(rest.length ? toldOfIcd(before, after, rest, also) : []), ...softwareTold(before, after, software, also)];
}

function toldOfIcd(before: InstanceDesign, after: InstanceDesign, changes: Change[], also: InstanceDesign[]): Told[] {
  const sides: Sides = [before, after];
  const kinds = new Set(changes.map((c) => c.path[0]));
  if (!['definitions', 'interfaces', 'messages', 'subscriptions', 'realizations', 'devices', 'unplaced', 'roles'].some((k) => kinds.has(k))) return changes.flatMap((c) => pathGiven(sides, c) ?? [asIs(c)]);
  const [was, is] = both(sides, (d) => new Side(d));
  const pair = [was, is] as const;
  let known: Map<string, string> | undefined;
  /** IDs in a value or a path, as names. */
  const say = (v: unknown): unknown => {
    known ??= namesIn([...also.map((d) => new Side(d)), ...pair]);
    if (typeof v === 'string') return known.get(v) || v;
    if (Array.isArray(v)) return v.map(say);
    return v !== null && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'id' ? x : say(x)])) : v;
  };
  /** An empty one says that the name adds nothing, as of the only frame. */
  const nameOf = (id: string): string => { say(id); return known!.get(id) ?? id; };
  const words = (table: Table, path: string[]) => wordsAlong(table, path, nameOf).labels;

  const messageOf = (id: string) => is.messages.get(id) ?? was.messages.get(id);
  /** The one message that a definition is for, on both sides, where there is nothing that a version before format 4 could not say. */
  const plainOf = new Map<string, string | undefined>();
  const plain = (definition: string | undefined): string | undefined => {
    if (definition === undefined) return undefined;
    if (!plainOf.has(definition)) {
      const users = new Set(pair.flatMap((s) => (s.users.get(definition) ?? []).map((m) => m.id)));
      const single = pair.every((s) => { const x = s.d.definitions.find((y) => y.id === definition); return !x || (x.revisions.length === 1 && x.revisions[0].state === 'working'); });
      plainOf.set(definition, single && users.size === 1 && pair.every((s) => (s.users.get(definition)?.length ?? 0) < 2) ? [...users][0] : undefined);
    }
    return plainOf.get(definition);
  };
  const isPlain = (id: string): boolean => {
    const owners = pair.flatMap((s) => { const m = s.messages.get(id); return m ? [s.owner(m)] : []; });
    return owners.length > 0 && owners.every((o) => plain(o) === id) && !pair.some((s) => s.d.subscriptions.some((x) => x.messageId === id && x.input !== undefined));
  };
  const plainMessage = new Map<string, boolean>();
  const isPlainMessage = (id: string) => plainMessage.get(id) ?? (plainMessage.set(id, isPlain(id)), plainMessage.get(id)!);
  /** "ADC-L.AirData_Status" */
  const label = (id: string): string => {
    const s = is.messages.has(id) ? is : was;
    const m = s.messages.get(id);
    if (!m) return id;
    const name = s.definition(m.definition)?.name ?? id;
    if (isPlainMessage(id)) return name;
    // One that has lost its publisher goes by the one it had.
    const by = m.publisher ? s.device(m.publisher) : was.messages.get(id)?.publisher && was.device(was.messages.get(id)!.publisher!);
    return by ? `${by}.${name}` : `${name} (${id})`;
  };

  /** Which message a stored change is about, where it reads as before. */
  const readAs = (c: Change): string | undefined => {
    const [collection, id] = c.path;
    if (id === undefined) return undefined;
    const message = collection === 'definitions' ? plain(id) : collection === 'messages' ? id
      : collection === 'subscriptions' ? (is.subscriptions.get(id) ?? was.subscriptions.get(id))?.messageId
        : collection === 'realizations' ? (is.realizations.get(id) ?? was.realizations.get(id))?.messageId : undefined;
    return message !== undefined && messageOf(message) && isPlainMessage(message) ? message : undefined;
  };
  const groups = new Map<string, Change[]>();
  const rest: Change[] = [];
  const unplaced = changes.filter((c) => c.path[0] === 'unplaced');
  for (const c of unplaced) {
    const [a, b] = both(sides, (d) => d.unplaced ?? []);
    const differ = [...new Set([...a, ...b].map((u) => u.messageId))].filter((m) => diff(a.filter((u) => u.messageId === m), b.filter((u) => u.messageId === m)).length);
    for (const m of differ) if (!messageOf(m) || isPlainMessage(m)) groups.set(m, [...(groups.get(m) ?? []), c]);
  }
  for (const c of changes) { if (c.path[0] === 'unplaced') continue; const m = readAs(c); if (m === undefined) rest.push(c); else groups.set(m, [...(groups.get(m) ?? []), c]); }

  const rows = [...[...groups].flatMap(([m, own]) => asBefore(sides, pair, m, own)), ...shared()];
  // Roles without a message that read as they did have no row above.
  return inOrder(sides, [...rows, ...unplaced.filter((c) => !rows.some((x) => x.from.includes(c))).map(asIs)], changes);

  function shared(): Told[] {
    const done = new Set<Change>();
    const out: Told[] = [];
    const take = (cs: Change[], x: Omit<Told, 'from'>) => { cs.forEach((c) => done.add(c)); out.push({ ...x, from: cs }); };
    const at = (...path: string[]) => rest.filter((c) => c.path.length === path.length && path.every((x, i) => x === c.path[i]));

    /** What one revision says differently from another, a row for each value. */
    const contrast = (a: AnyRevision, b: AnyRevision) => {
      // Which workbook it is from is said by its description.
      const content = ({ id: _i, label: _l, state: _s, released: _r, basedOn: _b, origin: _from, ...x }: AnyRevision) => { const { supplierSheets: _sheets, ...rest } = x as typeof x & Pick<InterfaceRevision, 'supplierSheets'>; return rest; };
      return diff(content(a), content(b));
    };
    const revisionField = (path: string[]) => {
      const [first, , list, frame, ...value] = path;
      if (first === 'encodings' && list === 'frames' && frame !== undefined) return [nameOf(frame), ...(value.length ? words(FRAME, value) : ['frame'])].filter(Boolean);
      // Which message an output is of, its name says.
      if (first === 'outputs' || first === 'inputs') return [first === 'outputs' ? 'sends' : 'needs', ...words(REVISION, path.at(-1) === 'definition' ? path.slice(0, -1) : path)];
      return words(REVISION, path);
    };
    const reach = (id: string) => { const xs = [...new Set([...is.usedBy(id), ...was.usedBy(id)])]; return xs.length ? `, for ${xs.join(', ')}` : ', not used yet'; };
    const revisionRows = (collection: string, owner: string, r: AnyRevision, cs: Change[], differences: Change[]) => {
      for (const x of differences) {
        const path = [collection, owner, 'revisions', r.id, ...x.path];
        take(cs, { collection, id: owner, shared: true, change: valued(path, inUnit(REVISION, x.path, say(x.before)), inUnit(REVISION, x.path, say(x.after))), field: `${[r.label, ...revisionField(x.path)].join(' · ')}${reach(r.id)}` });
      }
    };

    // An LRU given another revision of its interface sends the messages of that one.
    for (const x of is.d.devices) {
      const old = was.d.devices.find((y) => y.id === x.id);
      const pin = at('devices', x.id, 'interfaceRevision');
      if (!old || !pin.length) continue;
      take(pin, { collection: 'devices', id: x.id, shared: true, field: 'interface', change: valued(['devices', x.id, 'interfaceRevision'], say(old.interfaceRevision), say(x.interfaceRevision)) });
    }
    for (const c of rest.filter((y) => y.path[0] === 'messages' && y.path[2] === 'definition' && y.path.length === 3)) {
      const m = is.messages.get(c.path[1])!;
      const [a, b] = [was.definition(String(c.before)), is.definition(String(c.after))];
      const publisher = m.publisher;
      const on = publisher !== undefined && at('devices', publisher, 'interfaceRevision').length ? { collection: 'devices', id: publisher } : { collection: 'messages', id: m.id, name: label(m.id) };
      take([c], { ...on, shared: true, field: on.collection === 'devices' ? 'sends' : 'definition', change: valued(c.path, say(c.before), say(c.after)) });
      // What a revision that was there before says is news to this LRU. A new one says it itself.
      if (a && b && was.revisions.has(b.id)) for (const x of contrast(a, b)) {
        take([c], { ...on, shared: true, field: [b.name, ...revisionField(x.path)].join(' · '), change: valued(['definitions', '', 'revisions', b.id, ...x.path], inUnit(REVISION, x.path, say(x.before)), inUnit(REVISION, x.path, say(x.after))) });
      }
    }

    // A variable under another source is another record. What it says beside that is told on its own.
    const [left, came] = (['before', 'after'] as const).map((side) => rest.filter((c) => c.path[0] === 'mappings' && c.path.length === 2 && c[side] !== undefined && c[side === 'before' ? 'after' : 'before'] === undefined));
    const moved = left.flatMap((c) => {
      const x = c.before as Variable;
      const to = came.filter((y) => { const v = y.after as Variable; return v.device === x.device && v.signalId === x.signalId; });
      return to.length === 1 && left.filter((y) => { const v = y.before as Variable; return v.device === x.device && v.signalId === x.signalId; }).length === 1 ? [{ pair: [c, to[0]], was: x, is: to[0].after as Variable }] : [];
    });
    const sourceOfVariable = (s: Side, v: Variable) => { const x = s.subscriptions.get(v.subscriptionId ?? ''); return x && label(x.messageId); };

    // One input of one LRU, whatever happened to the subscriptions behind it.
    const inputs = new Map<string, Change[]>();
    for (const c of rest) {
      const [collection, id] = c.path;
      if (collection !== 'subscriptions' || id === undefined || c.path.length > 2) continue;
      const s = (is.subscriptions.get(id) ?? was.subscriptions.get(id))!;
      const key = JSON.stringify([s.device, s.input ?? s.messageId]);
      inputs.set(key, [...(inputs.get(key) ?? []), c]);
    }
    for (const [key, cs] of inputs) {
      const [device, input] = JSON.parse(key) as [string, string];
      const sources = (s: Side) => cs.flatMap((c) => { const x = s.subscriptions.get(c.path[1]); return x ? [label(x.messageId)] : []; });
      const [a, b] = [sources(was), sources(is)];
      const named = pair.flatMap((s) => inputsOf(s.d, device)).find((x) => x.id === input)?.name;
      const lru = is.d.devices.some((x) => x.id === device) ? is.device(device) : was.device(device);
      const ids = cs.map((c) => c.path[1]);
      // Its variables go along with the source.
      const along = moved.filter((v) => ids.includes(v.was.subscriptionId ?? '') && ids.includes(v.is.subscriptionId ?? ''));
      take([...cs, ...along.flatMap((v) => v.pair)], {
        collection: 'subscriptions', id: cs.at(-1)!.path[1], name: named ? `${lru}: ${named}` : `${lru}: ${[...a, ...b][0]}`, shared: true, whole: !a.length || !b.length, field: 'source',
        change: valued(cs.at(-1)!.path, a.length ? a.join(', ') : undefined, b.length ? b.join(', ') : undefined),
      });
    }

    for (const v of moved) {
      const path = v.pair[1].path;
      const row = (field: string, before: unknown, after: unknown, at?: string[]) => take(v.pair, { collection: 'mappings', id: path[1], shared: true, field, ...(at ? { at: [...path, ...at] } : {}), change: valued([...path, field], before, after) });
      if (!done.has(v.pair[0]) && v.was.subscriptionId !== v.is.subscriptionId) row('source', sourceOfVariable(was, v.was), sourceOfVariable(is, v.is));
      const [from, to] = [pathName(designRead(was.d), v.was), pathName(designRead(is.d), v.is)];
      if (from !== to) row('path', from, to);
      for (const c of diff(withoutPath(v.was), withoutPath(v.is))) row(c.path.join('.'), c.before, c.after, c.path);
    }

    for (const c of rest) {
      if (done.has(c)) continue;
      const [collection, id, ...path] = c.path;
      if (collection === 'definitions' || collection === 'interfaces') {
        const [, revision, ...inside] = path;
        const known = revision === undefined ? undefined : is.revisions.get(revision) ?? was.revisions.get(revision);
        if (id !== undefined && !path.length) {
          const mine = (v: unknown) => (v as { revisions: AnyRevision[] } | undefined)?.revisions.map(summary).join('; ');
          take([c], { collection, id, shared: true, whole: true, change: valued(c.path, mine(c.before), mine(c.after)) });
        } else if (known && !inside.length) {
          const { r } = known;
          const base = r.basedOn === undefined ? undefined : (is.revisions.get(r.basedOn) ?? was.revisions.get(r.basedOn))?.r;
          const text = `${summary(r)}${base ? `, made from ${base.label}` : ''}`;
          take([c], { collection, id, shared: true, field: `${r.label}${c.after === undefined ? '' : reach(r.id)}`, change: valued(c.path, c.before === undefined ? undefined : text, c.after === undefined ? undefined : text) });
          if (base && c.after !== undefined) revisionRows(collection, id, r, [c], contrast(base, r));
        } else if (known && (inside[0] === 'state' || inside[0] === 'released')) {
          const cs = [...at(collection, id, 'revisions', revision, 'state'), ...rest.filter((x) => overlap([collection, id, 'revisions', revision, 'released'], x.path) && x.path.length > 4)];
          const state = (s: Side) => { const r = s.revisions.get(revision)?.r; return r && (r.released ? `released by ${r.released.by}, ${localDay(r.released.date)}` : r.state); };
          take(cs, { collection, id, shared: true, field: `${known.r.label} · state`, change: valued([collection, id, 'revisions', revision, 'state'], state(was), state(is)) });
        } else if (known && inside[0] === 'supplierSheets') {
          const said = (s: Side) => (s.revisions.get(revision)?.r as InterfaceRevision | undefined)?.supplierSheets?.map((x) => `${x.file}, sheet ${x.sheet}, for ${x.port}: ${plural(x.rows.length, 'row')}${x.left?.length ? `, ${x.left.length} left out` : ''}`).join('; ');
          take(rest.filter((y) => overlap([collection, id, 'revisions', revision, 'supplierSheets'], y.path) && y.path.length > 4), { collection, id, shared: true, field: `${known.r.label} · sheets of the supplier`, change: valued([collection, id, 'revisions', revision, 'supplierSheets'], said(was), said(is)) });
        } else if (known) revisionRows(collection, id, known.r, [c], [{ ...c, path: inside }]);
        else take([c], asIs(c));
        continue;
      }
      if (collection === 'messages' && id !== undefined && messageOf(id)) {
        const mine = (m: PublishedMessage | undefined, s: Side) => m && [say(m.definition), m.publisher === undefined ? 'nobody sends it' : `sent by ${s.device(m.publisher)}`].join(', ');
        const name = label(id);
        if (!path.length) take([c], { collection, id, name, shared: true, whole: true, change: valued(c.path, mine(c.before as PublishedMessage, was), mine(c.after as PublishedMessage, is)) });
        else take([c], { collection, id, name, shared: true, field: words(FIELDS.messages, path).join(' › '), change: valued(c.path, say(c.before), say(c.after)) });
        continue;
      }
      const r = collection === 'realizations' && id !== undefined ? is.realizations.get(id) ?? was.realizations.get(id) : undefined;
      if (r && messageOf(r.messageId)) {
        const name = `${label(r.messageId)} on ${(is.realizations.has(id) ? is : was).bus(r.bus)}`;
        const frames = (s: Side) => designRead(s.d).realizations.find((x) => x.id === id)?.frames;
        if (!path.length) {
          const mine = (s: Side) => frames(s)?.map((f) => [f.label ?? f.address, `${f.rateHz} Hz`].filter(Boolean).join(', ')).join('; ');
          take([c], { collection, id, name, shared: true, whole: true, change: valued(c.path, mine(was), mine(is)) });
        } else if (path[0] === 'frames' && path[2] !== undefined && path[2] !== 'of') {
          // A value set for one LRU stands over that of the definition, so both sides say what is sent.
          const own = (s: Side) => { const f = s.realizations.get(id)?.frames.find((x) => x.id === path[1]); return f && (f as unknown as Record<string, unknown>)[path[2]] !== undefined; };
          const value = (s: Side) => { const v = (frames(s)?.find((x) => x.id === path[1]) as Record<string, unknown> | undefined)?.[path[2]]; return own(s) || v === undefined || typeof v === 'object' ? inUnit(FIELDS.realizations, path, v) : `${String(inUnit(FIELDS.realizations, path, v))}, from the definition`; };
          const several = r.frames.length > 1 ? [String((frames(is) ?? frames(was))?.find((x) => x.id === path[1])?.label ?? path[1])] : [];
          take([c], { collection, id, name, shared: true, field: [...several, ...words(FRAME, path.slice(2))].join(' · ') + ', set here', change: path.length > 3 ? { ...c } : valued(c.path, value(was), value(is)) });
        } else take([c], { collection, id, name, shared: true, field: words(FIELDS.realizations, path).join(' › '), change: valued(c.path, say(c.before), say(c.after)) });
        continue;
      }
      if (collection === 'devices' && path[0] === 'ports' && path[1] !== undefined) {
        const port = pair.flatMap((s) => s.d.devices.filter((x) => x.id === id)).flatMap((x) => x.ports).find((x) => x.id === path[1]);
        take([c], { ...asIs(c), field: ['ports', port?.name ?? path[1], ...path.slice(2)].join(' › '), at: [collection, id, 'ports', port?.name ?? path[1], ...path.slice(2)], change: path.length > 2 ? c : { ...c, ...valued(c.path, portSaid(c.before), portSaid(c.after)) } });
        continue;
      }
      if (collection === 'devices' && path[0] === 'redundancy' && path.length === 1) {
        const mine = (v: unknown) => { const x = v as { group: string; channel: string } | undefined; return x && `${x.group}, channel ${x.channel}`; };
        take([c], { ...asIs(c), change: valued(c.path, mine(c.before), mine(c.after)) });
        continue;
      }
      if (collection === 'devices' && id !== undefined && !path.length) {
        const mine = (v: unknown) => {
          const x = v as InstanceDesign['devices'][number] | undefined;
          return x && { ...x, ports: x.ports.map(portSaid), ...(x.interfaceRevision === undefined ? {} : { interfaceRevision: say(x.interfaceRevision) }) };
        };
        take([c], { ...asIs(c), change: { ...c, ...valued(c.path, mine(c.before), mine(c.after)) } });
        continue;
      }
      const given = pathGiven(sides, c);
      if (given) for (const { from, ...x } of given) take(from, x);
      else take([c], asIs(c));
    }
    return out;
  }

  /** What a revision is, in one line. */
  function summary(r: AnyRevision): string {
    if ('signalIds' in r) return `${r.name} ${r.label}, ${r.state}: ${r.signalIds.map(say).join(', ') || 'no signals'}`;
    const names = (xs: unknown[]) => xs.map(say).join(', ');
    return `${r.name} ${r.label}, ${r.state}${r.outputs.length ? `: sends ${names(r.outputs.map((o) => o.definition))}` : ''}${r.inputs.length ? `${r.outputs.length ? ',' : ':'} needs ${r.inputs.map((i) => i.name).join(', ')}` : ''}`;
  }
}

/** The ID of a port says nothing to a person. */
const portSaid = (v: unknown) => { if (v === undefined) return undefined; const { id: _id, ...x } = v as InstanceDesign['devices'][number]['ports'][number]; return x; };

/** Kinds of record in the order in which changes are listed. */
const ORDER = ['signals', 'subsystems', 'definitions', 'interfaces', 'messages', 'devices', 'buses', 'realizations', 'roles', 'subscriptions', 'sourceNeeds', 'unplaced', 'mappings', 'discreteLinks', 'connectors', 'connectorTypes', 'samplingMethods', 'deviceTypes', 'busTypes', 'requirementIds'];
/** In the order of the screens of before: by kind, and routing in the order of the messages that have any. */
function inOrder(sides: Sides, rows: Told[], changes: Change[]): Told[] {
  const first = new Map(changes.map((c, i) => [c, i]));
  let seats: Map<string, number> | undefined;
  const seat = (id: string) => (seats ??= new Map(sides.flatMap((d) => Object.keys(designRead(d).roles)).reverse().map((x, i, all) => [x, all.length - i]))).get(id) ?? Infinity;
  const place = (x: Told) => Math.min(...x.from.map((c) => first.get(c)!));
  return rows.map((x) => ({ x, at: x.collection === 'roles' ? seat(x.id) : place(x) })).sort((a, b) => rank(a.x.collection) - rank(b.x.collection) || a.at - b.at).map(({ x }) => x);
}
const rank = (collection: string) => { const at = ORDER.indexOf(collection); return at < 0 ? ORDER.length : at; };

export const asIs = (c: Change): Told => ({ collection: c.path[0], id: c.path[1] ?? '', change: c, whole: c.path.length === 2, from: [c] });

/** The changes of a plain message as a difference of what is read of it: the message, its roles and what it is sent in. */
function asBefore(sides: Sides, pair: readonly [Side, Side], message: string, changes: Change[]): Told[] {
  const sent = new Set(pair.flatMap((s) => s.d.realizations.filter((r) => r.messageId === message).map((r) => r.id)));
  const part = (d: InstanceDesign) => {
    const read: Design = designRead(d);
    const row = read.roles[message];
    return { messages: read.messages.filter((m) => m.id === message), roles: row ? { [message]: row } : {}, realizations: read.realizations.filter((r) => sent.has(r.id)) };
  };
  const rows = diff(part(sides[0]), part(sides[1]));
  /** Where a stored change shows. */
  const shows = (c: Change): string[][] => {
    const [collection, id, ...rest] = c.path;
    if (collection === 'definitions') {
      const [, , encodings, encoding, , frame, ...value] = rest;
      if (encodings !== 'encodings') return [['messages', message, ...rest.slice(2)]];
      return pair.flatMap((s) => s.d.realizations.filter((r) => sent.has(r.id) && (encoding === undefined || r.encodingId === encoding)))
        .flatMap((r) => (frame === undefined ? [['realizations', r.id]] : r.frames.filter((f) => f.of === frame).map((f) => ['realizations', r.id, 'frames', f.id, ...value])));
    }
    if (collection === 'unplaced') return pair.flatMap((s) => (s.d.unplaced ?? []).filter((u) => u.messageId === message).map((u) => ['roles', message, ...(u.device === undefined ? [] : [u.device])]));
    if (collection === 'subscriptions') return pair.flatMap((s) => { const x = s.subscriptions.get(id); return x ? [['roles', message, x.device]] : []; });
    if (collection === 'realizations') return [rest[0] === 'encodingId' || rest[2] === 'of' ? ['realizations', id, 'frames'] : c.path];
    if (!rest.length) return [['messages', message], ['roles', message]];
    return rest[0].startsWith('publisher') ? pair.flatMap((s) => publishers(s.messages.get(message)).map((x) => ['roles', message, x])) : [c.path];
  };
  const from = rows.map((): Change[] => []);
  const lost: Change[] = [];
  for (const c of changes) {
    const places = shows(c);
    const hit = rows.flatMap((r, i) => (places.some((x) => overlap(r.path, x)) ? [i] : []));
    hit.forEach((i) => from[i].push(c));
    if (!hit.length && c.path[0] !== 'unplaced') lost.push(c);
  }
  // What reads the same on both sides goes with the message, as when its frames keep the values of a definition that is gone.
  const lead = Math.max(0, rows.findIndex((r) => r.path[0] === 'messages'));
  if (rows.length) from[lead].push(...lost);
  return [
    ...rows.map((change, i): Told => ({ ...asIs(change), from: from[i].length ? from[i] : changes })),
    ...(rows.length ? [] : lost.map(asIs)),
  ];
}
