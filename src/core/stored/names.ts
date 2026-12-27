import type { Bus, Connector, Design, Device, Project, Realization } from '../model/types';
import { finder, tokensIn, type Rename, type Token } from './findNames';
import type { Records } from '../instances/types';
import { convertOld } from './oldNames';
import { freeCode } from './requirementCodes';

/**
 * Devices and buses are referred to by permanent ID in everything that is stored, so that a name can change in one
 * place. The screens and lib/ read a project in which every reference is the name, as it was before there were IDs.
 * This is the only place that turns the one form into the other: `named` for reading, `stored` for keeping.
 *
 * What stays in stored form everywhere: the committed design, commits, releases, marks and old names. Differences are
 * always taken between stored forms, so that a rename is one changed value.
 *
 * A reference that leads to no single record stays the text it was: a missing name, one in another case, or one that two
 * records have. In stored data such a text would be mistaken for an ID only if it looks like one that exists; it is then
 * written as "name:ICD-BUS-0001". An ID of another form than the usual is written as "id:…".
 *
 * In running text a name is written as {ICD-DEV-0003}. That is done where the text names a record: where a pin goes to,
 * the start of a realization's title, a bus setting that is a device, and an accepted warning. Not in descriptions.
 */

/**
 * What a commit or a release says of itself: that it refers to devices and buses by ID, and holds the records of format 4.
 * One with 2 refers by ID to messages with their content, roles and whole frames. One without any is from before that.
 */
export const FORM = 4;
export const DEVICE_ID = /^ICD-DEV-\d+$/;
export const USUAL_ID = /^ICD-(?:DEV|BUS)-\d+$/;
const ESCAPED = /^name:(?:name:)*ICD-(?:DEV|BUS)-\d+$/;

/** Names and IDs of one kind of record, one to one. */
interface Pairs {
  nameOf: Map<string, string>;
  idOf: Map<string, string>;
}
export interface Names {
  devices: Pairs;
  buses: Pairs;
  /** By device or bus ID. */
  codes: Map<string, string>;
  /** Devices as stored by ID, for what a name alone does not say. */
  words?: Rename;
}

export type Pair = readonly [id: string, name: string];

/**
 * The first list holds the records themselves, the rest what others were called. A name or an ID that two records of the
 * first list have leads to neither, and nothing further down can claim it. Below that, whatever comes first holds.
 */
export function pairsOf([own, ...others]: Pair[][]): Pairs {
  const nameOf = new Map<string, string>();
  const idOf = new Map<string, string>();
  const count = (xs: string[]) => { const n = new Map<string, number>(); for (const x of xs) n.set(x, (n.get(x) ?? 0) + 1); return n; };
  const ids = count(own.map(([id]) => id));
  const names = count(own.map(([, name]) => name));
  for (const [id, name] of own) if (ids.get(id) === 1 && names.get(name) === 1) { nameOf.set(id, name); idOf.set(name, id); }
  for (const [id, name] of others.flat()) {
    if (nameOf.has(id) || idOf.has(name) || ids.has(id) || names.has(name)) continue;
    nameOf.set(id, name);
    idOf.set(name, id);
  }
  return { nameOf, idOf };
}

/** The same names give the same object, so that what was worked out with them can be used again. */
const known = new Map<string, Names>();
const KNOWN = 50;
export function shared(devices: Pairs, buses: Pairs, codes: Map<string, string>): Names {
  const key = JSON.stringify([[...devices.nameOf], [...buses.nameOf], [...codes]]);
  const had = known.get(key);
  if (had) return had;
  const both = [...devices.idOf.keys(), ...buses.idOf.keys()].filter((n) => n !== '' && !(devices.idOf.has(n) && buses.idOf.has(n)));
  // A damaged record without a name stops the work here, before anything is remembered of the records that are in order.
  if (both.some((n) => typeof n !== 'string')) throw new TypeError('An LRU or a bus has no name.');
  const names: Names = { devices, buses, codes, ...(both.length ? { words: finder(both) } : {}) };
  if (known.size >= KNOWN) known.delete(known.keys().next().value!);
  known.set(key, names);
  return names;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
export const isStoredDevice = (d: Device): boolean => d.name !== undefined && DEVICE_ID.test(d.id);
/** Every device has its permanent ID in place of its name. True of a design without devices as well. */
const holdsIds = (d: Pick<Design, 'devices'>) => d.devices.every(isStoredDevice);

/* ---------- References and text ---------- */

/** How a device or a bus is referred to by its ID. */
export const refTo = (id: string) => (USUAL_ID.test(id) ? id : `id:${id}`);
const idIn = (ref: string) => (USUAL_ID.test(ref) ? ref : ref.startsWith('id:') ? ref.slice(3) : undefined);

/** The name a stored reference stands for. One to a record that is gone, and that nobody remembers, stays an ID. */
function refName(pairs: Pairs, ref: string): string {
  if (ESCAPED.test(ref)) return ref.slice(5);
  const id = idIn(ref);
  return (id !== undefined && pairs.nameOf.get(id)) || ref;
}

/** The stored reference for a name. In a design that holds IDs already, an ID is one. */
function nameRef(pairs: Pairs, name: string, ids: boolean): string {
  if (name === '' || (ids && (idIn(name) !== undefined || ESCAPED.test(name)))) return name;
  const id = pairs.idOf.get(name);
  if (id !== undefined) return refTo(id);
  return (USUAL_ID.test(name) && pairs.nameOf.has(name)) || ESCAPED.test(name) ? `name:${name}` : name;
}

const tokenName = (n: Names, ref: string) => { const id = idIn(ref)!; return n.devices.nameOf.get(id) ?? n.buses.nameOf.get(id); };
const tokenOf = (n: Names, name: string) => {
  const id = n.devices.idOf.get(name) ?? n.buses.idOf.get(name);
  return id === undefined || /[{}]/.test(id) ? name : `{${refTo(id)}}`;
};
/** With something else in the place of each ID in braces, and of what stands between them. */
function replaced(text: string, token: (t: Token, all: string) => string, between = (x: string) => x): string {
  let out = '';
  let at = 0;
  for (const t of tokensIn(text)) {
    out += between(text.slice(at, t.at)) + token(t, text.slice(t.at, t.end));
    at = t.end;
  }
  return at ? out + between(text.slice(at)) : between(text);
}
const unmarked = (n: Names, text: string) => replaced(text, (t, all) => (t.doubled ? all.slice(1) : tokenName(n, t.ref) ?? all));
/** Braces that somebody typed around an ID that exists are doubled, so that they stay what they are. */
const doubled = (n: Names) => (t: Token, all: string) => (t.doubled || tokenName(n, t.ref) !== undefined ? `{${all}` : all);
const escaped = (n: Names, text: string) => replaced(text, doubled(n));
const marked = (n: Names, text: string) => {
  const { words } = n;
  // What is escaped holds no name to replace, so the text is taken in the pieces between.
  return words && text ? replaced(text, doubled(n), (x) => words(x, (name) => tokenOf(n, name))) : text;
};

/* ---------- One walk over everything that refers to a device or a bus ---------- */

interface Turn {
  device: (d: Device) => Device;
  bus: (b: Bus) => Bus;
  deviceRef: (x: string) => string;
  busRef: (x: string) => string;
  /** Running text that names records, and the connector it is on. */
  text: (x: string, of: Connector) => string;
  /** A value that is the name of a device and nothing else. */
  setting: (x: string, of: Bus) => string;
  title: (r: Realization) => string;
}

/** The same object when nothing in it changed. */
function patch<T extends object>(x: T, next: Partial<T>): T {
  return (Object.keys(next) as (keyof T)[]).some((k) => next[k] !== x[k]) ? { ...x, ...next } : x;
}
const each = <T,>(xs: T[], f: (x: T) => T): T[] => {
  const next = xs.map(f);
  return next.some((x, i) => x !== xs[i]) ? next : xs;
};

const RECORDS: { [K in 'devices' | 'buses' | 'realizations' | 'mappings' | 'discreteLinks' | 'connectors']: (t: Turn, x: Design[K][number]) => Design[K][number] } = {
  devices: (t, d) => t.device(patch(d, { ports: each(d.ports, (x) => patch(x, { bus: t.busRef(x.bus) })) })),
  buses: (t, b) => t.bus(patch(b, { settings: each(b.settings, (x) => { const v = t.setting(x[1], b); return v === x[1] ? x : [x[0], v]; }) })),
  realizations: (t, r) => patch(r, {
    bus: t.busRef(r.bus), title: t.title(r),
    ...(r.channels ? {
      channels: each(r.channels, (c) => patch(c, { source: patch(c.source, { device: t.deviceRef(c.source.device) }), receivers: each(c.receivers, (e) => patch(e, { device: t.deviceRef(e.device) })) })),
    } : {}),
  }),
  mappings: (t, m) => patch(m, { device: t.deviceRef(m.device) }),
  discreteLinks: (t, l) => patch(l, { bus: t.busRef(l.bus), from: t.deviceRef(l.from), to: t.deviceRef(l.to) }),
  connectors: (t, c) => {
    const pins = Object.entries(c.pins).map(([n, x]): [string, typeof x] => {
      const [bus, to] = [t.busRef(x[1]), t.text(x[4], c)];
      return [n, bus === x[1] && to === x[4] ? x : [x[0], bus, x[2], x[3], to]];
    });
    return patch(c, { dev: t.deviceRef(c.dev), ...(pins.some(([n, x]) => x !== c.pins[n]) ? { pins: Object.fromEntries(pins) } : {}) });
  },
};

/** Two names for one device in a row can only come from a merge of an old folder with a new one. */
export class TwoFormsError extends Error {}

function roleRow(t: Turn, message: string, row: Design['roles'][string]): Design['roles'][string] {
  const out = new Map<string, Design['roles'][string][string]>();
  let same = true;
  for (const [d, role] of Object.entries(row)) {
    const key = t.deviceRef(d);
    if (key !== d) same = false;
    if (out.has(key) && out.get(key) !== role) throw new TwoFormsError(`The routing of ${message} gives ${d} two different roles, once under its name and once under its ID ${key}. This comes from combining a folder from before LRUs had IDs with one from after. Keep one of the two in routing.json.`);
    out.set(key, role);
  }
  return same ? row : Object.fromEntries(out);
}

/** `from`: the record was made from `out`, and not the other way round. `first`: the same from before names came in which that does not fit. */
type Done = { by: object; out: object; from: boolean; first: Done | undefined };

interface Cache { done: WeakMap<object, Done>; undone: WeakMap<object, Done>; back: Turn; /** Turns a name that has found its record since into the ID. */ found?: Turn; /** Takes each record that is remembered anew. */ made?: object[] }

/** Turns one record. With a cache, one that did not change gives back exactly what it was made from. */
const turner = (names: Names, make: Turn, cache?: Cache) => <T extends object>(x: T, f: (t: Turn, x: T) => T): T => {
  if (!cache) return f(make, x);
  const { done, undone, back, found, made } = cache;
  const had = done.get(x);
  if (had?.by === names) return had.out as T;
  if (had) {
    // The names changed, but not for this record. What it was first counts before what came of it in between: with names that
    // do not fit, as in a damaged project, a reference stays a plain name, and that reads the same as the ID it had. A plain
    // name that was read stays one.
    for (let y = had.first ?? had; ; y = had) {
      if (y.by === names || (alike(f(back, y.out as T), x) && (y.from || !found || f(found, y.out as T) === y.out))) {
        done.set(x, { by: names, out: y.out, from: y.from, first: y.first });
        return y.out as T;
      }
      if (y === had) break;
    }
  }
  const out = f(make, x);
  done.set(x, { by: names, out, from: false, first: had && (had.first ?? had) });
  made?.push(x);
  undone.set(out, { by: names, out: x, from: true, first: undefined });
  return out;
};

function turnDesign<D extends Design>(d: D, names: Names, make: Turn, cache?: Cache): D {
  const record = turner(names, make, cache);
  const next: Partial<Design> = {};
  for (const k of Object.keys(RECORDS) as (keyof typeof RECORDS)[]) (next as Record<string, unknown>)[k] = each(d[k] as object[], (x) => record(x, RECORDS[k] as (t: Turn, x: object) => object));
  const rows = Object.entries(d.roles).map(([m, row]): [string, typeof row] => [m, record(row, (t, x) => roleRow(t, m, x))]);
  next.roles = rows.some(([m, row]) => row !== d.roles[m]) ? Object.fromEntries(rows) : d.roles;
  return patch(d, next as Partial<D>);
}

export function alike(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => alike(x, b[i]));
  if (!isObj(a) || !isObj(b)) return false;
  const keys = Object.keys(a).filter((k) => a[k] !== undefined);
  return keys.length === Object.keys(b).filter((k) => b[k] !== undefined).length && keys.every((k) => Object.hasOwn(b, k) && alike(a[k], b[k]));
}

/* ---------- The two directions ---------- */

/** Two records with one name, both referred to by ID: the name alone does not tell them apart, so the ID goes with it. */
const suffix = (id: string) => ` (${id})`;
export const withId = (name: string, id: string | undefined) => (id === undefined ? name : name + suffix(id));
const withoutSuffix = (name: string, id: string | undefined) => (id && name.endsWith(suffix(id)) ? name.slice(0, -suffix(id).length) : name);

function toNames(n: Names, called: Map<object, string>): Turn {
  return {
    device: (d) => {
      const { id, name, code, kept, ...rest } = d;
      return isStoredDevice(d) ? { id: called.get(d) ?? n.devices.nameOf.get(id) ?? name!, uid: id, ...(code === undefined ? {} : { code }), ...rest, ...(kept ? { kept } : {}) } : d;
    },
    bus: (b) => patch(b, { name: called.get(b) ?? n.buses.nameOf.get(b.id) ?? b.name }),
    deviceRef: (x) => refName(n.devices, x), busRef: (x) => refName(n.buses, x),
    text: (x) => unmarked(n, x), setting: (x) => unmarked(n, x), title: (r) => unmarked(n, r.title),
  };
}

/**
 * `ids`: the design may hold IDs already, as when part of it is from before there were any. A plain name in a reference
 * is then still read as one. Running text is left alone in a record that refers by ID, where a name can be just a word.
 */
function toIds(n: Names, ids: boolean, strip = withoutSuffix, d?: Design): Turn {
  // A reference that leads nowhere is the same in both forms, so there the rest of the record tells, and then the rest of the file.
  const plain = (pairs: Pairs, refs: string[] | undefined) => !refs || refs.some((x) => idIn(x) === undefined && pairs.idOf.has(x));
  const [connectors, titles] = [plain(n.devices, d?.connectors.map((c) => c.dev)), plain(n.buses, d?.realizations.map((r) => r.bus))];
  const converted = (c: Connector) => idIn(c.dev) !== undefined || (!n.devices.idOf.has(c.dev) && (!connectors || Object.values(c.pins).some((x) => idIn(x[1]) !== undefined)));
  return {
    device: (d) => {
      if (isStoredDevice(d)) return d.code === undefined ? { ...d, code: n.codes.get(d.id) ?? d.name! } : d;
      const { id, uid, code, ...rest } = d;
      const own = uid ?? n.devices.idOf.get(id);
      if (own === undefined) return d;
      const name = strip(id, uid);
      return { id: own, name, code: code ?? n.codes.get(own) ?? name, ...rest };
    },
    bus: (b) => { const name = strip(b.name, b.id); return patch(b, { name, code: b.code ?? n.codes.get(b.id) ?? name }); },
    deviceRef: (x) => nameRef(n.devices, x, ids), busRef: (x) => nameRef(n.buses, x, ids),
    text: (x, c) => (ids && converted(c) ? x : marked(n, x)),
    setting: (x, b) => (ids && b.code !== undefined ? x : n.devices.idOf.has(x) ? tokenOf(n, x) : escaped(n, x)),
    title: (r) => {
      if (ids && (idIn(r.bus) !== undefined || (!titles && !n.buses.idOf.has(r.bus)))) return r.title;
      const id = n.buses.idOf.get(r.bus);
      const rest = r.title.slice(r.bus.length);
      const own = r.bus && id !== undefined && r.title.startsWith(r.bus) && !/^[\p{L}\p{N}_-]/u.test(rest) && !/[{}]/.test(id);
      return own ? `{${refTo(id)}}${escaped(n, rest)}` : escaped(n, r.title);
    },
  };
}

/** Only references, in stored form: a plain name that a record has now becomes its ID. */
const toFound = (n: Names): Turn => {
  const same = <T,>(x: T) => x;
  return { device: same, bus: same, deviceRef: (x) => nameRef(n.devices, x, true), busRef: (x) => nameRef(n.buses, x, true), text: same, setting: same, title: (r) => r.title };
};

const viewed = new WeakMap<object, Done>();
const kept = new WeakMap<object, Done>();

/** Every ID that a design in stored form refers to. */
function referred(d: Design): Set<string> {
  const out = new Set<string>();
  const add = (x: string) => { const id = idIn(x); if (id !== undefined) out.add(id); return x; };
  const same = <T,>(x: T) => x;
  const text = (x: string) => { for (const t of tokensIn(x)) if (!t.doubled) add(t.ref); return x; };
  const turn: Turn = { device: same, bus: same, deviceRef: add, busRef: add, text, setting: text, title: (r) => text(r.title) };
  for (const k of Object.keys(RECORDS) as (keyof typeof RECORDS)[]) for (const x of d[k]) (RECORDS[k] as (t: Turn, x: unknown) => unknown)(turn, x);
  for (const [m, row] of Object.entries(d.roles)) roleRow(turn, m, row);
  return out;
}

export const devicePairs = (d: Pick<Design, 'devices'>): Pair[] => d.devices.flatMap((x): Pair[] => (isStoredDevice(x) ? [[x.id, x.name!]] : x.uid ? [[x.uid, x.id]] : []));
export const busPairs = (d: Pick<Design, 'buses'>): Pair[] => d.buses.map((b) => [b.id, b.name]);
export const flipped = (table: Record<string, string> | undefined): Pair[] => Object.entries(table ?? {}).map(([name, id]) => [id, name]);
const codesOf = (...designs: Design[]) => new Map(designs.flatMap((d) => [...d.devices.flatMap((x): Pair[] => (x.code !== undefined ? [[x.uid ?? x.id, x.code]] : [])), ...d.buses.flatMap((b): Pair[] => (b.code !== undefined ? [[b.id, b.code]] : []))]).reverse());

/** What is remembered of records that are gone, closest first. */
const memories = (p: Pick<Project, 'committed' | 'removedIds' | 'oldNames'>) => {
  const removed = Object.entries(p.removedIds ?? {});
  return {
    devices: [devicePairs(p.committed), removed.filter(([id]) => DEVICE_ID.test(id)), flipped(p.oldNames?.devices)] as Pair[][],
    buses: [busPairs(p.committed), removed.filter(([id]) => /^ICD-BUS-/.test(id)), flipped(p.oldNames?.buses)] as Pair[][],
  };
};

/** Names for reading: of the records themselves, and for references to one that is gone what it was last called. */
export function namesOf(d: Design, p?: Pick<Project, 'committed' | 'removedIds' | 'oldNames'>): Names {
  const past = p ? memories(p) : { devices: [], buses: [] };
  return shared(pairsOf([devicePairs(d), ...past.devices]), pairsOf([busPairs(d), ...past.buses]), codesOf(d, ...(p ? [p.committed] : [])));
}

/** Names in which two versions are read together: of the later one, and for what only the earlier has, of that. */
export const namesAcross = (after: Design, before: Design, p?: Pick<Project, 'committed' | 'removedIds' | 'oldNames'>): Names => {
  const past = p ? memories(p) : { devices: [], buses: [] };
  return shared(pairsOf([devicePairs(after), devicePairs(before), ...past.devices]), pairsOf([busPairs(after), busPairs(before), ...past.buses]), codesOf(after, before));
};

/** A record's key as people know it: "ADC-1|ICD-SIG-0611". */
export function shownKey(n: Names, collection: string, key: string): string {
  if (collection === 'discreteLinks') return refName(n.buses, key);
  if (collection !== 'mappings' && collection !== 'connectors' && collection !== 'devices') return key;
  const at = key.indexOf('|');
  return at < 0 ? refName(n.devices, key) : refName(n.devices, key.slice(0, at)) + key.slice(at);
}

/** Any stored value, to be shown: IDs of devices and buses are names, except where a record says what its own is. */
export function shownValue(n: Names, v: unknown): unknown {
  if (typeof v === 'string') {
    const name = refName(n.devices, v);
    return name !== v ? name : refName(n.buses, v) !== v ? refName(n.buses, v) : unmarked(n, v);
  }
  if (Array.isArray(v)) return v.map((x) => shownValue(n, x));
  if (!isObj(v)) return v;
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [DEVICE_ID.test(k) ? refName(n.devices, k) : k, k === 'id' ? x : shownValue(n, x)]));
}

/** The design itself, or that of a project, in stored form. */
export const asStored = (d: Design | Project): Design => ('committed' in d ? stored(d) : d);

/** Two devices or buses that share a name but have references by ID, as after two people renamed at once. */
function called(d: Design): Map<object, string> {
  const out = new Map<object, string>();
  const twice = (xs: { id: string; name?: string }[]) => {
    const names = xs.map((x) => x.name);
    return xs.filter((x) => x.name !== undefined && names.indexOf(x.name) !== names.lastIndexOf(x.name));
  };
  const same = [...twice(d.devices.filter(isStoredDevice)), ...twice(d.buses)];
  if (!same.length) return out;
  const refs = referred(d);
  for (const x of same) if (refs.has(x.id)) out.set(x, x.name + suffix(x.id));
  return out;
}

/** A design in stored form, with names. `names` puts it in the words of another version of it. */
export function namedDesign<D extends Design>(d: D, names?: Names, p?: Pick<Project, 'committed' | 'removedIds' | 'oldNames'>): D {
  const special = names ? new Map<object, string>() : called(d);
  const withSpecial = special.size ? { ...d, devices: d.devices.map((x) => (special.has(x) ? { ...x, name: special.get(x) } : x)), buses: d.buses.map((b) => (special.has(b) ? { ...b, name: special.get(b)! } : b)) } : d;
  const n = names ?? namesOf(withSpecial, p);
  const turn = toNames(n, special);
  return turnDesign(d, n, turn, special.size ? undefined : { done: viewed, undone: kept, back: toIds(n, false, (name) => name) });
}

/** A design with names in stored form. What has no ID yet, and no name in `names`, stays as it is. */
export function idDesign<D extends Design>(d: D, names: Names, ids = d.devices.some(isStoredDevice) || !d.devices.length, fresh = true, made?: object[]): D {
  return turnDesign(d, names, toIds(names, ids, withoutSuffix, d), fresh ? undefined : { done: kept, undone: viewed, back: toNames(names, new Map()), found: toFound(names), made });
}

/** What came to be remembered of single records when a project was brought to the stored form, by that form. */
const madeWith = new WeakMap<Project, { by: Names; made: object[] }>();
const forget = ({ by, made }: { by: Names; made: object[] }) => {
  for (const x of made) {
    const at = kept.get(x);
    if (at?.by !== by) continue;
    if (at.first) kept.set(x, at.first); else kept.delete(x);
  }
};
/**
 * Whether a project in stored form can be kept. Where it cannot, its names do not fit its references, so what was
 * remembered with them must not count for the versions before it, which have the same records.
 */
export function judged(p: Project, good: boolean): void {
  const had = madeWith.get(p);
  if (had && !good) forget(had);
  madeWith.delete(p);
}

export interface OneByOne {
  realization: (r: Realization) => Realization;
  row: (message: string, row: Design['roles'][string]) => Design['roles'][string];
}
/** The two directions for one transmission or one row of roles, with the same results and the same objects as for a whole design. */
export function oneByOne(names: Names): { named: OneByOne; stored: OneByOne } {
  const [reading, keeping] = [toNames(names, new Map()), toIds(names, false)];
  const both = (record: ReturnType<typeof turner>): OneByOne => ({ realization: (r) => record(r, RECORDS.realizations), row: (m, row) => record(row, (t, x) => roleRow(t, m, x)) });
  return {
    named: both(turner(names, reading, { done: viewed, undone: kept, back: toIds(names, false, (name) => name) })),
    stored: both(turner(names, keeping, { done: kept, undone: viewed, back: reading, found: toFound(names) })),
  };
}
/** Any text or reference in a record, brought to the stored form again: a name that led nowhere can have found its record since. */
export function again(n: Names): { device: (x: string) => string; bus: (x: string) => string; realization: <T extends Pick<Records['realizations'][number], 'bus' | 'title' | 'channels'>>(r: T) => T } {
  const [reading, keeping] = [toNames(n, new Map()), toIds(n, false)];
  return {
    device: (x) => keeping.deviceRef(reading.deviceRef(x)), bus: (x) => keeping.busRef(reading.busRef(x)),
    realization: (r) => { const turn = RECORDS.realizations as unknown as (t: Turn, x: typeof r) => typeof r; return turn(keeping, turn(reading, r)); },
  };
}
export const markText = marked;
export const unmarkText = unmarked;

const texts = (p: Project, f: (x: string) => string): Partial<Project> =>
  (p.dispositions ? { dispositions: each(p.dispositions, (d) => patch(d, { finding: f(d.finding), item: f(d.item), text: f(d.text), evidence: f(d.evidence) })) } : {});

const views = new WeakMap<Project, Project>();
const stores = new WeakMap<Project, Project>();


/** The project as the screens and lib/ read it: every reference to a device or a bus is its name. */
export function named(p: Project): Project {
  const had = views.get(p);
  if (had) return had;
  if (p.oldNames && !p.devices.some(isStoredDevice) && p.devices.length) return p;
  const from = stored(p);
  const made = views.get(from);
  if (made) { views.set(p, made); return made; }
  const design = namedDesign(from, undefined, from);
  const n = namesOf(design, from);
  const next = patch(design, texts(from, (x) => unmarked(n, x)));
  const view = next === from ? { ...from } : next;
  for (const x of [p, from, view]) views.set(x, view);
  stores.set(view, from);
  return view;
}

/** The project as it is kept: every reference to a device or a bus is its ID. A device without one is given one. */
export function stored(p: Project): Project {
  const had = stores.get(p);
  if (had) return had;
  if (!p.committed) {
    const { committed: _none, ...rest } = stored({ ...p, committed: p });
    return rest as Project;
  }
  let next: Project;
  // A design with names in it. Everything else, an older folder among it, is brought to the stored form as when it is read.
  if (!p.oldNames || !p.devices.length || !p.devices.every((d) => !isStoredDevice(d)) || !holdsIds(p.committed)) next = convertOld(p);
  else {
    const whole = settled(p);
    const n = namesOf(whole, whole);
    const made: object[] = [];
    let design: Project;
    try { design = idDesign(whole, n, false, false, made); } catch (e) { forget({ by: n, made }); throw e; }
    next = patch(design, texts(design, (x) => marked(n, x)));
    if (whole === p && !views.has(next)) views.set(next, p);
    if (made.length) madeWith.set(next, { by: n, made });
  }
  stores.set(p, next);
  stores.set(next, next);
  return next;
}

/** Where requirement IDs are made of permanent IDs: a code that nothing else ever had, for a device or bus without one. */
export function coded(p: Project): Project {
  if (!p.requirementIds) return p;
  const fill = <T extends { id: string; uid?: string; code?: string }>(kind: 'devices' | 'buses', xs: T[], nameOf: (x: T) => string): T[] => {
    if (xs.every((x) => x.code !== undefined)) return xs;
    const code = freeCode(p, kind);
    // It may have been committed with one.
    const own = new Map((p.committed?.[kind] ?? []).map((x) => [x.id, x.code]));
    return xs.map((x) => (x.code === undefined ? { ...x, code: own.get(x.uid ?? x.id) ?? code(nameOf(x)) } : x));
  };
  return patch(p, { devices: fill('devices', p.devices, (d) => d.name ?? d.id), buses: fill('buses', p.buses, (b) => b.name) });
}

/** Gives a permanent ID and a code to a device made without them, and a code to such a bus. */
export function settled(given: Project): Project {
  const p = coded(given);
  if (p.devices.every((d) => d.uid !== undefined || isStoredDevice(d)) && p.buses.every((b) => b.code !== undefined)) return p;
  const coder = (xs: { code?: string }[]) => {
    const codes = new Set(xs.flatMap((x) => (x.code === undefined ? [] : [x.code])));
    return (name: string) => {
      let text = name;
      for (let n = 2; codes.has(text); n++) text = `${name}-${n}`;
      codes.add(text);
      return text;
    };
  };
  const [device, bus] = [coder(p.devices), coder(p.buses)];
  let top = highest(p);
  return {
    ...p,
    devices: each(p.devices, (d) => (d.uid !== undefined || isStoredDevice(d) ? d : { ...d, uid: deviceId(++top), code: d.code ?? device(d.id) })),
    buses: each(p.buses, (b) => (b.code !== undefined ? b : { ...b, code: bus(b.name) })),
  };
}

export const deviceId = (n: number) => 'ICD-DEV-' + String(n).padStart(4, '0');
/** The highest number any device ID in this value has, wherever it is written. */
export function highest(value: unknown): number {
  let top = 0;
  for (const m of JSON.stringify(value).matchAll(/ICD-DEV-(\d+)/g)) if (m[1].length < 16) top = Math.max(top, Number(m[1]));
  return top;
}
