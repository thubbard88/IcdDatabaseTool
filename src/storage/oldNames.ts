import type { Design, Device, LastChange, OldNames, Project, Revision } from '../model/types';
import { checksum, keyOf, valueAt } from '../model/keys';
import { busPairs, DEVICE_ID, deviceId, devicePairs, flipped, highest, idDesign, isStoredDevice, markText, namedDesign, pairsOf, shared, shownKey, TwoFormsError, unmarkText, USUAL_ID, type Names, type Pair } from './names';

/**
 * Data from before devices and buses were referred to by ID (format 1), and folders in which a Git merge put such data
 * next to newer. Working and committed design are brought to the stored form. Commits and releases stay exactly as they
 * were recorded: they are read with `oldNames`, a table of what everything was called then.
 */

const EMPTY: OldNames = { devices: {}, buses: {} };
type Table = { devices: Map<string, string>; buses: Map<string, string> };
const has = (o: object, k: string) => Object.hasOwn(o, k);

const once = <T,>(xs: T[]) => xs.filter((x) => xs.indexOf(x) === xs.lastIndexOf(x));
const twice = <T,>(xs: T[]) => new Set(xs.filter((x, i) => xs.indexOf(x) !== i));
/** Neither turned into the stored form nor read from it. */
const isOldDevice = (d: Device) => !isStoredDevice(d) && !(d.uid !== undefined && DEVICE_ID.test(d.uid));
const sorted = (xs: Iterable<string>) => [...new Set(xs)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

/** Records that a commit from before added or removed whole, by collection. */
function* wholeRecords(history: Revision[], collection: 'devices' | 'buses'): Generator<{ added: boolean; record: unknown }> {
  for (const h of [...history].reverse()) {
    if (h.format) continue;
    for (const c of h.changes ?? []) {
      if (c.path[0] !== collection || c.path.length > 2) continue;
      for (const [added, v] of [[false, c.before], [true, c.after]] as const) for (const record of Array.isArray(v) ? v : v === undefined ? [] : [v]) yield { added, record };
    }
  }
}
const textOf = (x: unknown, k: string): string[] => { const v = (x as Record<string, unknown> | null)?.[k]; return typeof v === 'string' && v !== '' ? [v] : []; };

/**
 * An ID for every name there ever was. The order does not depend on the order of any list, and what is in the committed
 * history comes before what is not. So two people who convert the same project apart from each other give the same IDs.
 */
function cover(p: Project): Table {
  const out: Table = { devices: new Map(Object.entries(p.oldNames?.devices ?? {})), buses: new Map(Object.entries(p.oldNames?.buses ?? {})) };
  const snapshots = p.baselines.flatMap((b) => (b.snapshot && !b.format ? [b.snapshot as Design] : []));
  const designs: Design[] = [p, p.committed, ...snapshots];

  const names = (d: Design) => d.devices.filter(isOldDevice).map((x) => x.id);
  const unclear = new Set(designs.flatMap((d) => [...twice(names(d))]));
  const records = [...wholeRecords(p.history, 'devices')];
  const added = [...new Set(records.filter((r) => r.added).flatMap((r) => textOf(r.record, 'id')))];
  const past = [p.committed, ...snapshots].flatMap(names).concat(records.flatMap((r) => textOf(r.record, 'id')));
  const order = [...sorted(past.filter((n) => !added.includes(n))), ...added, ...sorted(names(p).filter((n) => !past.includes(n)))];
  const missing = order.filter((n) => !unclear.has(n) && !out.devices.has(n));
  if (missing.length) {
    // Who saved what does not count: people.json can be of the newer form next to files that are not.
    let top = highest({ ...p, lastChanged: undefined });
    for (const n of missing) out.devices.set(n, deviceId(++top));
  }

  // Buses had their IDs already. The nearest record that has a name to itself says which it was.
  const known: Pair[][] = [...designs.map((d) => busPairs(d)), [...wholeRecords(p.history, 'buses')].reverse().flatMap(({ record }): Pair[] => { const [id] = textOf(record, 'id'); const [name] = textOf(record, 'name'); return id && name ? [[id, name]] : []; })];
  if (!p.oldNames || p.buses.some((b) => b.code === undefined)) {
    for (const [i, pairs] of known.entries()) {
      const [ids, all] = i < designs.length ? [once(pairs.map(([id]) => id)), once(pairs.map(([, n]) => n))] : [undefined, undefined];
      const blocked = twice(p.buses.map((b) => b.name));
      for (const [id, name] of pairs) if (!out.buses.has(name) && !blocked.has(name) && (!ids || (ids.includes(id) && all.includes(name)))) out.buses.set(name, id);
    }
  }
  return out;
}

/** Names for reading a design that has some records from before. Where the table was there first, it says what a name meant. */
function loading(d: Design, table: Table, first: boolean): Names {
  const own = { devices: devicePairs(d), buses: busPairs(d) };
  const pairs = (kind: 'devices' | 'buses', ambiguous: Set<string>) => {
    const out = pairsOf([own[kind], [...table[kind]].map(([name, id]): Pair => [id, name])]);
    for (const [name, id] of table[kind]) if (!ambiguous.has(name) && (first || (!out.idOf.has(name) && !own[kind].some((x) => x[0] === id)))) out.idOf.set(name, id);
    return out;
  };
  const codes = new Map([...d.devices, ...d.buses].flatMap((x): Pair[] => (x.code === undefined ? [] : [['uid' in x && x.uid ? x.uid : x.id, x.code]])));
  return shared(pairs('devices', twice(d.devices.map((x) => x.name ?? x.id))), pairs('buses', twice(d.buses.map((b) => b.name))), codes);
}

/** A field of an older record that has the name of one that now means something is put aside. */
function aside<T extends object>(x: T, keys: string[]): T {
  const taken = keys.filter((k) => has(x, k));
  if (!taken.length) return x;
  const entries = Object.entries(x);
  return { ...Object.fromEntries(entries.filter(([k]) => !taken.includes(k))), kept: Object.fromEntries(entries.filter(([k]) => taken.includes(k))) } as unknown as T;
}

/** Devices get their ID. Where several share a name, the first of them in each version is the same one, and so on. */
function identified(designs: Design[], table: Table, top: () => number): Design[] {
  const extra = new Map<string, string>();
  let last: number | undefined;
  return designs.map((d) => {
    const seen = new Map<string, number>();
    const devices = d.devices.map((x) => {
      if (!isOldDevice(x)) return x;
      const old = aside(x, ['uid', 'name', 'code', 'kept']);
      const uid = table.devices.get(x.id);
      if (uid !== undefined) return { ...old, uid };
      const n = (seen.get(x.id) ?? 0) + 1;
      seen.set(x.id, n);
      const key = JSON.stringify([x.id, n]);
      if (!extra.has(key)) extra.set(key, deviceId((last = (last ?? top()) + 1)));
      return { ...old, uid: extra.get(key)! };
    });
    return devices.some((x, i) => x !== d.devices[i]) ? { ...d, devices } : d;
  });
}

const refuse = (text: string): never => { throw new TwoFormsError(text); };
const BOTH = 'This comes from combining a version from before devices had permanent IDs with one from after';

/** Says why a folder that is half of one form and half of the other cannot be read for certain. */
function assertClear(p: Project, d: Design): void {
  const ids = d.devices.filter(isStoredDevice);
  for (const id of twice(ids.map((x) => x.id))) {
    const names = [...new Set(ids.filter((x) => x.id === id).map((x) => x.name!))];
    if (names.length > 1) refuse(`Two devices have the ID ${id}: ${names.join(' and ')}. Two people added a device at the same time and the files were then combined, so it is not certain which of them a reference means. Give one of them another ID, in devices.json and wherever it is referred to.`);
    refuse(`The device ${names[0]} (${id}) is there twice. ${BOTH}. Keep one of the two in devices.json.`);
  }
  for (const [kind, table] of [['device', p.oldNames?.devices]] as const) {
    const owner = new Map<string, string>();
    for (const [name, id] of Object.entries(table ?? {})) {
      if (owner.has(id)) refuse(`The names ${owner.get(id)} and ${name} of a ${kind} both stand for ${id} in project.json, under "oldNames". ${BOTH}, or two that were converted apart from each other. Give one of them another ID, there and wherever it is used.`);
      owner.set(id, name);
    }
  }
}

/**
 * A file of a design that already refers by ID, next to a project.json from before. A reference that somebody once typed
 * as an ID is not enough: it has to be the way of the whole file.
 */
function fileWithIds(d: Design): string | undefined {
  const [devices, buses] = [new Set(d.devices.map((x) => x.id)), new Set(d.buses.map((b) => b.name))];
  const all = (refs: string[], names: Set<string>, few = 1) => { const used = refs.filter(Boolean); return used.length >= few && used.every((x) => USUAL_ID.test(x) && !names.has(x)); };
  if (all(Object.values(d.roles).flatMap((row) => Object.keys(row)), devices)) return 'routing.json';
  if (all(d.mappings.map((m) => m.device), devices)) return 'software.json';
  if (all(d.connectors.map((c) => c.dev), devices)) return 'connectors.json';
  if (all(d.discreteLinks.flatMap((l) => [l.from, l.to]), devices)) return 'discretes.json';
  if (d.realizations.some((x) => USUAL_ID.test(x.bus) && x.title.startsWith(`{${x.bus}}`)) || all(d.realizations.map((x) => x.bus), buses, 2)) return 'realizations.json';
  if (d.buses.length && d.buses.every((b) => typeof b.code === 'string')) return 'buses.json';
  return undefined;
}

const MARKED = /\{ICD-(?:DEV|BUS)-\d/;
/** Collections whose records hold references, so that the same record has another checksum in each form. */
const REFERRING = new Set(['devices', 'buses', 'realizations', 'roles', 'mappings', 'discreteLinks', 'connectors', 'dispositions']);

/**
 * Marks of who saved what, moved along with their records. Only one that still described its record is made to describe
 * it again, also when it came with a people.json from before and the record did not. The same object when nothing moved.
 */
function marks(before: Project, after: Project, names: Names): Project['lastChanged'] {
  if (!before.lastChanged) return undefined;
  const refs = (from: Design, k: 'devices' | 'mappings' | 'connectors' | 'discreteLinks', key: string) => {
    const at = (from[k] as unknown[]).findIndex((x) => keyOf(k, x) === key);
    if (at >= 0) return keyOf(k, after[k][at]);
    const [first, ...rest] = key.split('|');
    const name = k === 'mappings' || k === 'connectors' ? first : key;
    if (USUAL_ID.test(name)) return key;
    const [pairs, table] = k === 'discreteLinks' ? [names.buses, after.oldNames?.buses] : [names.devices, after.oldNames?.devices];
    const id = pairs.idOf.get(name) ?? (table && has(table, name) ? table[name] : undefined);
    return id === undefined ? key : k === 'mappings' || k === 'connectors' ? [id, ...rest].join('|') : id;
  };
  let then: { project: Project; key: (k: string, key: string) => string } | undefined;
  /** What a record was in the form before. Worked out only when a mark does not fit the present one. */
  const old = (k: string, key?: string): unknown => {
    if (!then) {
      const { design, names: called } = toOldForm(after, after.oldNames);
      const plain = (x: string) => unmarkText(called, x);
      const dispositions = after.dispositions?.map((d) => ({ ...d, finding: plain(d.finding), item: plain(d.item), text: plain(d.text), evidence: plain(d.evidence) }));
      then = { project: { ...after, ...design, ...(dispositions ? { dispositions } : {}) } as Project, key: (c, x) => (c === 'dispositions' ? plain(x) : shownKey(called, c, x)) };
    }
    return valueAt(then.project, key === undefined ? [k] : [k, then.key(k, key)]);
  };
  let moved = false;
  const out = new Map<string, LastChange>();
  for (const [at, mark] of Object.entries(before.lastChanged)) {
    const cut = at.indexOf('/');
    const path = cut < 0 ? [at] : [at.slice(0, cut), at.slice(cut + 1)];
    const [k, key] = path;
    const next = key === undefined ? path
      : k === 'devices' || k === 'mappings' || k === 'connectors' || k === 'discreteLinks' ? [k, refs(before, k, key) ?? key]
        : k === 'dispositions' && !MARKED.test(key) ? [k, markText(names, key)] : path;
    const now = valueAt(after, next);
    let mine = mark;
    if (mark.content !== undefined && now !== undefined && REFERRING.has(k) && contentOf(now) !== mark.content) {
      const fits = (was: unknown) => was !== undefined && contentOf(was) === mark.content;
      if (fits(valueAt(before, path)) || fits(old(k, next[1]))) mine = { ...mark, content: contentOf(now) };
    }
    const to = next.join('/');
    if (mine !== mark || to !== at) moved = true;
    const had = out.get(to);
    if (!had || had.at <= mine.at) out.set(to, mine);
  }
  if (!moved) return before.lastChanged;
  return Object.fromEntries(out);
}
/** As people.ts marks a record. */
const contentOf = (value: unknown): string => checksum(value).slice(0, 12);

/** Brings a project to the stored form, whatever mixture it is in. The same object when it is in that form already. */
export function convertOld(p: Project): Project {
  const fresh = !p.oldNames;
  const newer = fresh ? fileWithIds(p) ?? (fileWithIds(p.committed) && 'The committed design') : undefined;
  if (newer) refuse(`${newer} refers to devices and buses by ID, but project.json is from before that and has no "oldNames", which says what everything was called. This comes from combining a folder from before devices had permanent IDs with one from after. Take project.json and devices.json from the newer of the two, then open the folder again.`);
  if (fresh && [p, p.committed].some((d) => d.devices.some(isStoredDevice))) {
    refuse('Some devices have a permanent ID, but project.json has no "oldNames", which says what everything was called before. This comes from combining a folder from before devices had permanent IDs with one from after. Take project.json from the newer of the two, then open the folder again.');
  }
  assertClear(p, p);
  if (!fresh) for (const d of [p, p.committed]) for (const x of d.devices) {
    if (isOldDevice(x) && DEVICE_ID.test(x.id) && !has(p.oldNames!.devices, x.id)) refuse(`The device ${x.id} has no name. ${BOTH}. Give it its "name" in devices.json.`);
  }
  const old = fresh || [p, p.committed].some((d) => d.devices.some(isOldDevice) || d.buses.some((b) => b.code === undefined)) || p.baselines.some((b) => b.snapshot && !b.format) || p.history.some((h) => !h.format && h.changes);
  const table = old ? cover(p) : { devices: new Map(Object.entries(p.oldNames!.devices)), buses: new Map(Object.entries(p.oldNames!.buses)) };
  const put = (d: Design) => (fresh ? { ...d, buses: d.buses.map((b) => aside(b, ['code', 'kept'])) } : d);
  const [working, committed] = identified([put(p), put(p.committed)], table, () => Math.max(highest(p), highest([...table.devices.values()])));
  // A design as the screens have it holds names and nothing else, as one from before does.
  const mixed = (d: Design) => !fresh && !(d.devices.length && d.devices.every((x) => x.uid !== undefined));
  const read = (d: Design, from: Design): [Design, Names] => { const n = loading(d, table, mixed(from)); return [idDesign(d, n, mixed(from)), n]; };
  const [[design, now], [before]] = [read(working, p), read(committed, p.committed)];
  let next = { ...p, ...design, committed: before } as Project;
  assertClear(next, next);
  if (p.dispositions) {
    const plain = (d: NonNullable<Project['dispositions']>[number]) => fresh || ![d.finding, d.item, d.text, d.evidence].some((x) => MARKED.test(x));
    const dispositions = p.dispositions.map((d) => {
      if (!plain(d)) return d;
      const [finding, item, text, evidence] = [d.finding, d.item, d.text, d.evidence].map((x) => markText(now, x));
      return finding === d.finding && item === d.item && text === d.text && evidence === d.evidence ? d : { ...d, finding, item, text, evidence };
    });
    if (dispositions.some((d, i) => d !== p.dispositions![i])) next.dispositions = dispositions;
  }
  const size = (t: Record<string, string> | undefined) => Object.keys(t ?? {}).length;
  if (fresh || table.devices.size !== size(p.oldNames!.devices) || table.buses.size !== size(p.oldNames!.buses)) next.oldNames = { devices: Object.fromEntries(table.devices), buses: Object.fromEntries(table.buses) };
  const changed = (Object.keys(next) as (keyof Project)[]).some((k) => next[k] !== p[k]);
  const lastChanged = marks(p, next, now);
  if (lastChanged !== p.lastChanged) next = { ...next, lastChanged };
  else if (!changed) return p;
  return next;
}

/* ---------- Commits and releases from before ---------- */

/** Names for a version that an old commit worked on: what things were called when references became IDs. */
function thenNames(d: Design, table: OldNames): Names {
  const pairs = (own: Pair[], known: Record<string, string>) => {
    const was = new Map<string, string>();
    for (const [name, id] of Object.entries(known)) if (!was.has(id)) was.set(id, name);
    return pairsOf([own.map(([id, name]): Pair => [id, has(known, name) && known[name] === id ? name : was.get(id) ?? name]), flipped(known)]);
  };
  const codes = [...d.devices, ...d.buses].flatMap((x): Pair[] => (x.code === undefined ? [] : [[x.id, x.code]]));
  return shared(pairs(devicePairs(d), table.devices), pairs(busPairs(d), table.buses), new Map(codes));
}

const putBack = <T extends { code?: string; uid?: string; kept?: Record<string, unknown> }>({ code: _code, uid: _uid, kept, ...x }: T): T => ({ ...x, ...kept }) as T;

export interface OldForm {
  design: Design;
  names: Names;
  /** IDs of devices, by the name they have in `design`, in list order where several share one. */
  uids: Map<string, string[]>;
}

/** A design exactly as it was stored before, down to its checksum, when nothing in it was renamed since. */
export function toOldForm(d: Design, table: OldNames = EMPTY, own = false): OldForm {
  const names = own ? thenNames(d, EMPTY) : thenNames(d, table);
  const x = namedDesign(d, names);
  const uids = new Map<string, string[]>();
  for (const y of x.devices) if (y.uid) uids.set(y.id, [...(uids.get(y.id) ?? []), y.uid]);
  return { design: { ...x, devices: x.devices.map(putBack), buses: x.buses.map(putBack) }, names, uids };
}

/** And back, after an old commit was undone in it. */
export function fromOldForm({ design, names, uids }: OldForm, table: OldNames = EMPTY): Design {
  const seen = new Map<string, number>();
  const devices = design.devices.map((x) => {
    const n = seen.get(x.id) ?? 0;
    seen.set(x.id, n + 1);
    const uid = uids.get(x.id)?.[n] ?? (has(table.devices, x.id) ? table.devices[x.id] : undefined); return uid === undefined ? x : { ...aside(x, ['uid', 'name', 'code', 'kept']), uid };
  });
  const d = { ...design, devices, buses: design.buses.map((b) => aside(b, ['code', 'kept'])) };
  const n = loading(d, { devices: new Map(Object.entries(table.devices)), buses: new Map(Object.entries(table.buses)) }, false);
  return idDesign(d, { ...n, codes: names.codes }, false);
}

/** The design a release froze, in the stored form of today. The release itself is not touched. */
export const idSnapshot = (snapshot: Design, table: OldNames = EMPTY): Design => fromOldForm({ design: snapshot, names: shared(pairsOf([[]]), pairsOf([[]]), new Map()), uids: new Map() }, table);

