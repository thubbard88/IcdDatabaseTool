import { applyChanges, conflictId, diff, keyOf, merge, same, valueAt, type Change, type Conflict } from '../diff';
import { withoutLinksTo } from '../blocks/bindings';
import type { SoftwareBlock } from '../model/types';
import { list, plural } from '../routing';
import { blocksInOrder } from '../stored/blocksInOrder';

/**
 * One person removes a record, and the other edits it or a part of what belongs to it. A message is several records: what
 * it is, who sends it, what it is sent on, who receives it, and its names in software. A merge of values alone asks about
 * the one that was edited, and leaves the others out. Here all that went with the removal is one choice with it.
 */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const objects = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObj) : []);
const texts = (v: unknown): string[] => (typeof v === 'string' && v !== '' ? [v] : Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x !== '') : []);
const at = (path: string[]) => path.join('/');

const COLLECTIONS = [
  'signals', 'subsystems', 'definitions', 'interfaces', 'messages', 'subscriptions', 'realizations', 'devices', 'buses', 'mappings', 'discreteLinks', 'connectors',
  'connectorTypes', 'samplingMethods', 'deviceTypes', 'busTypes', 'sourceNeeds', 'blocks', 'blockTypes', 'targets', 'signalBindings', 'configurations', 'symbolLists',
] as const;
/** Records that are named by words, and the field that holds such a name. */
const NAMED: Record<string, string> = { subsystemId: 'subsystems', protocol: 'busTypes', method: 'samplingMethods' };
/** A port has its number only within its LRU. */
const portOf = (device: unknown, port: unknown) => `${String(device)}#${String(port)}`;

/** The IDs that a record or a part brings: its own, and those of its parts. */
function idsOf(path: string[], value: unknown): string[] {
  const [collection, record] = path;
  // It is called by the endpoint that it is for.
  if (collection === 'symbolLists' || !isObj(value)) return [];
  if (path.length === 4 && path[2] === 'ports') return [portOf(record, value.id)];
  const out: string[] = [];
  const walk = (v: unknown) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (isObj(v)) { if (typeof v.id === 'string' && v.id.startsWith('ICD-')) out.push(v.id); Object.values(v).forEach(walk); }
  };
  walk(value);
  if (path.length > 2) return out;
  if (Object.values(NAMED).includes(collection)) out.push(`${collection}:${keyOf(collection, value)}`);
  if (collection === 'devices' || collection === 'deviceTypes') out.push(...objects(value.ports).map((x) => portOf(value.id, x.id)));
  return out;
}

/** The IDs that a value names. `within` is the record it stands in. */
function namedIn(collection: string, value: unknown, within: Obj | undefined): Set<string> {
  const out = new Set<string>();
  const walk = (v: unknown, key: string) => {
    if (typeof v === 'string') {
      if (key in NAMED) out.add(`${NAMED[key]}:${v}`);
      else if (v.startsWith('ICD-') && (key !== 'id' || collection === 'symbolLists')) out.add(v);
      if (key === 'port' && within?.device !== undefined) out.add(portOf(within.device, v));
      if (key === 'portId' && within?.typeId !== undefined) out.add(portOf(within.typeId, v));
    } else if (Array.isArray(v)) v.forEach((x) => walk(x, key));
    else if (isObj(v)) for (const [k, x] of Object.entries(v)) { if (k.startsWith('ICD-')) out.add(k); walk(x, k); }
  };
  walk(value, '');
  return out;
}

/** What a record belongs to. Without one of `needs` there is no such record. `follows` only says that it goes along. */
function belongsTo(path: string[], value: unknown): { needs: string[]; follows: string[] } {
  if (!isObj(value)) return { needs: [], follows: [] };
  // A part that names something, in a record that stays.
  if (path.length > 2) return { needs: [...namedIn(path[0], value, undefined)], follows: [] };
  const of = (...fields: string[]) => fields.flatMap((f) => texts(value[f]));
  const port = value.port === undefined ? [] : [portOf(value.device, value.port)];
  switch (path[0]) {
    case 'messages': return { needs: of('definition'), follows: of('publisher') };
    case 'realizations': return { needs: of('messageId', 'bus'), follows: [] };
    case 'subscriptions': return { needs: of('messageId', 'device'), follows: [] };
    case 'sourceNeeds': return { needs: of('signalId', 'receiver'), follows: [] };
    case 'mappings': return { needs: of('device', 'signalId'), follows: [...of('subscriptionId', 'frameId', 'discreteId'), ...port] };
    case 'signalBindings': return { needs: of('target'), follows: [...of('device', 'signalId', 'subscriptionId', 'frameId', 'discreteId'), ...port] };
    // One inside a block that is gone is in no program.
    case 'blocks': return { needs: of('parent'), follows: [] };
    case 'symbolLists': return { needs: of('id'), follows: [] };
    case 'discreteLinks': return { needs: of('bus', 'from', 'to'), follows: [] };
    case 'connectors': return { needs: of('dev'), follows: [] };
    default: return { needs: [], follows: [] };
  }
}
const isName = (path: string[]) => path[0] === 'mappings' || path[0] === 'signalBindings';

/** Whether this is a whole record, or a whole part with an ID, that one of the two removed and the other changed. */
const isRemoved = (c: Omit<Conflict, 'also'>): boolean =>
  isObj(c.base) && (c.local === undefined) !== (c.disk === undefined) && c.path.length % 2 === 0 && (COLLECTIONS as readonly string[]).includes(c.path[0]) && keyOf(c.path.at(-2)!, c.base) === c.path.at(-1);

const changesOf = (base: object, to: object): Change[] => COLLECTIONS.flatMap((k) => diff((base as Obj)[k] ?? [], (to as Obj)[k] ?? [], [k]));

interface Group {
  /** What was asked about, and what an edit cannot do without. */
  roots: Set<string>;
  paths: Map<string, string[]>;
  /** Went with the removal, and belongs to something else that was removed too. */
  others: Map<string, string[]>;
}

/** All that goes with what `gone` removed and `edited` changed. */
function groupOf(clash: string[], base: object, gone: object, edited: object, [byGone, byEdited]: [Change[], Change[]]): Group {
  /** In a revision that one of the two released. That never changes, so nothing goes into it or out of it. */
  const isFixed = (path: string[]) => path.length > 4 && path[2] === 'revisions' && [gone, edited].some((d) => (valueAt(d, path.slice(0, 4)) as Obj | undefined)?.state === 'released');
  const removed = byGone.filter((c) => c.after === undefined && isObj(c.before) && c.prev !== undefined && !isFixed(c.path));
  const holder = new Map<string, Change>();
  for (const c of removed) {
    // A part has the same ID in each revision, so what another one still has did not go.
    const left = c.path.length > 2 ? new Set(idsOf(c.path.slice(0, 2), valueAt(gone, c.path.slice(0, 2)))) : undefined;
    for (const id of idsOf(c.path, c.before)) if (!left?.has(id)) holder.set(id, c);
  }
  const g: Group = { roots: new Set(), paths: new Map(), others: new Map() };
  const ids = new Set<string>();
  /** Signals that a message cannot do without. What else they were in stays as it is. */
  const carried = new Set<string>();
  const take = (c: Change, root: boolean) => {
    const key = at(c.path);
    if (g.paths.has(key) && (!root || g.roots.has(key))) return;
    g.paths.set(key, c.path);
    if (root) g.roots.add(key);
    const signal = c.path[0] === 'signals' && !root;
    for (const id of idsOf(c.path, c.before)) if (holder.get(id) === c) (signal ? carried : ids).add(id);
    const now = valueAt(edited, c.path) ?? c.before;
    for (const id of namedIn(c.path[0], now, c.path.length === 2 ? now as Obj : undefined)) {
      const up = holder.get(id);
      // What was edited needs all that it names. What comes along brings only what a message is made of.
      if (up && up !== c && (root || up.path[0] === 'definitions' || up.path[0] === 'signals')) take(up, root && up.path[0] !== 'signals');
    }
  };
  const first = removed.find((c) => at(c.path) === at(clash));
  if (!first) return g;
  take(first, true);
  for (let size = -1; size !== g.paths.size;) {
    size = g.paths.size;
    for (const c of removed) {
      if (g.paths.has(at(c.path))) continue;
      const { needs, follows } = belongsTo(c.path, c.before);
      const reached = [...needs, ...follows].some((id) => ids.has(id));
      if (!reached && !(isName(c.path) && needs.some((id) => carried.has(id)))) continue;
      const there = (id: string) => { const up = holder.get(id); return !up || g.paths.has(at(up.path)); };
      if (needs.every(there) && (reached || follows.every(there))) { take(c, false); g.others.delete(at(c.path)); } else if (reached) g.others.set(at(c.path), c.path);
    }
    // What the other person made for it since.
    for (const c of byEdited) {
      if (c.before !== undefined || !isObj(c.after) || c.prev === undefined || g.paths.has(at(c.path)) || isFixed(c.path) || valueAt(gone, c.path) !== undefined) continue;
      const { needs, follows } = belongsTo(c.path, c.after);
      if (![...needs, ...follows].some((id) => ids.has(id))) continue;
      g.paths.set(at(c.path), c.path);
      idsOf(c.path, c.after).forEach((id) => ids.add(id));
    }
  }
  const lost = (c: Change, from: unknown, to: unknown, whole: object) => {
    const record = c.path.length > 2 ? valueAt(whole, c.path.slice(0, 2)) as Obj : undefined;
    const still = namedIn(c.path[0], wrapped(c, to), record);
    return [...namedIn(c.path[0], wrapped(c, from), record)].filter((id) => !still.has(id));
  };
  for (const c of byGone) {
    // A value that was taken away because it named what is gone. One that names something else instead is a choice of its own.
    if (c.before === undefined || g.paths.has(at(c.path)) || c.prev !== undefined || isFixed(c.path) || !same(valueAt(edited, c.path), c.before)) continue;
    const named = lost(c, c.before, c.after, base);
    const cleared = c.after === undefined || c.after === '' || (Array.isArray(c.after) && Array.isArray(c.before) && c.after.every((x) => (c.before as unknown[]).some((y) => same(x, y))));
    if (cleared && named.length && named.every((id) => ids.has(id))) g.paths.set(at(c.path), c.path);
  }
  // A sender goes with what it says of the sender.
  const sent = new Set([...g.paths.values()].filter((p) => p[0] === 'messages' && p[2] === 'publisher').map((p) => p[1]));
  if (sent.size) for (const c of byGone) if (c.after === undefined && c.path.length === 3 && same(valueAt(edited, c.path), c.before) && ((c.path[0] === 'messages' && c.path[2] === 'output' && sent.has(c.path[1])) || (c.path[0] === 'realizations' && c.path[2] === 'port' && sent.has(String((valueAt(base, c.path.slice(0, 2)) as Obj).messageId))))) g.paths.set(at(c.path), c.path);
  for (const c of byEdited) {
    if (c.after === undefined || Array.isArray(c.after) || isObj(c.after) || g.paths.has(at(c.path)) || isFixed(c.path) || !same(valueAt(gone, c.path), c.before)) continue;
    if (lost(c, c.after, c.before, edited).some((id) => ids.has(id))) g.paths.set(at(c.path), c.path);
  }
  return g;
}
/** A value with the name of its field, which says what a text in it is. */
const wrapped = (c: Change, value: unknown) => ({ [/^ICD-/.test(c.path.at(-1)!) ? 'value' : c.path.at(-1)!]: value });

/** Groups that have something in common that was asked about are one, and so is what was one choice already. */
function joined(groups: Group[], units: string[][][]): { groups: Group[]; units: string[][][] } {
  const all = [...groups];
  for (let i = 0; i < all.length; i++) for (let k = i + 1; k < all.length; k++) {
    const [a, b] = [all[i], all[k]];
    const shares = (u: string[][]) => [a, b].every((g) => u.some((p) => g.paths.has(at(p))));
    if (![...b.roots].some((x) => a.paths.has(x)) && ![...a.roots].some((x) => b.paths.has(x)) && !units.some(shares)) continue;
    b.roots.forEach((x) => a.roots.add(x));
    b.paths.forEach((p, x) => a.paths.set(x, p));
    b.others.forEach((p, x) => a.others.set(x, p));
    a.paths.forEach((_p, x) => a.others.delete(x));
    all.splice(k, 1);
    k = i;
  }
  const left = units.filter((u) => {
    const own = all.find((g) => u.some((p) => g.paths.has(at(p))));
    if (own) for (const p of u) own.paths.set(at(p), p);
    return !own;
  });
  return { groups: all, units: left };
}

export interface Kept<T> {
  merged: T;
  conflicts: Conflict[];
  /** What came back or went beside what was asked about, and what could not come back. With IDs, for `inWords`. */
  told: string[];
}

/**
 * `merge`, where a record that one removed and the other changed goes or comes back with all that belongs to it. `choose`
 * is as there, or gives the side for each question.
 */
export function mergeWhole<T extends object>(...versions: Parameters<typeof wholeOf<T>>): Kept<T> {
  const made = wholeOf(...versions);
  // What came is put behind what was before it in its own list, which is not always its place.
  return { ...made, merged: blocksInOrder(made.merged) };
}

function wholeOf<T extends object>(start: T, local: T, disk: T, choose: Record<string, 'local' | 'disk'> | ((c: Conflict) => 'local' | 'disk'), whole: string[][] = [], units: string[][][] = []): Kept<T> {
  // Both made the first record of a kind: two records, and no question about the list.
  const lists = COLLECTIONS.filter((k) => (start as Obj)[k] === undefined && Array.isArray((local as Obj)[k]) && Array.isArray((disk as Obj)[k]));
  const base = lists.length ? { ...start, ...Object.fromEntries(lists.map((k) => [k, []])) } : start;
  const answers = (conflicts: Conflict[]) => (typeof choose === 'function' ? Object.fromEntries(conflicts.map((c) => [conflictId(c), choose(c)])) : choose);
  const none = typeof choose !== 'function' && !Object.keys(choose).length;
  const first = merge(base, local, disk, {}, whole, units);
  const clashes = first.conflicts.flatMap((c) => [c, ...(c.also ?? [])].filter(isRemoved).map((x) => ({ ...x, unit: !!c.also })));
  if (!clashes.length) return { ...(none || !first.conflicts.length ? first : merge(base, local, disk, answers(first.conflicts), whole, units)), told: [] };

  const [ours, theirs] = [changesOf(base, local), changesOf(base, disk)];
  // A receiver that only has another source now was not removed with anything: that is the choice of a source, as it was.
  const found = clashes.flatMap((c) => {
    const g = c.local === undefined ? groupOf(c.path, base, local, disk, [ours, theirs]) : groupOf(c.path, base, disk, local, [theirs, ours]);
    return g.paths.size && !(c.unit && g.roots.size === 1) ? [g] : [];
  });
  if (!found.length) return { ...(none ? first : merge(base, local, disk, answers(first.conflicts), whole, units)), told: [] };
  const { groups, units: rest } = joined(found, units);
  const all = [...rest, ...groups.map((g) => [...g.paths.values()])];
  const asked = merge(base, local, disk, {}, whole, all);
  const mark = (conflicts: Conflict[]) => conflicts.map((c) => (groups.some((g) => g.roots.has(conflictId(c)) || (c.also && g.paths.has(conflictId(c)))) && isRemoved(c) ? { ...c, whole: true as const } : c));
  if (none) return { merged: asked.merged, conflicts: mark(asked.conflicts), told: [] };
  const chosen = answers(asked.conflicts);
  const { merged, conflicts } = merge(base, local, disk, chosen, whole, all);
  const settled = conflicts.flatMap((c) => {
    const group = groups.find((g) => g.paths.has(conflictId(c)) && isRemoved(c));
    const side = chosen[conflictId(c)];
    return group && side ? [{ group, clash: c, from: side === 'local' ? local : disk, other: side === 'local' ? disk : local }] : [];
  });
  return { ...finished(merged, settled, base), conflicts: mark(conflicts) };
}

interface Settled { group: Group; clash: Conflict; from: object; other: object }

/** The merged version once the questions are answered: what was chosen is there as a whole, and nothing points to what is not. */
function finished<T extends object>(merged: T, settled: Settled[], base: object): { merged: T; told: string[] } {
  let next = merged;
  const put = (path: string[], from: object) => { next = applyChanges(next, [{ path, after: valueAt(from, path), prev: '' }], from); };
  /** Records that came back, with who had them. */
  const back = new Map<string, Settled>();
  for (const s of settled) for (const [key, path] of s.group.paths) {
    const value = valueAt(s.from, path);
    if (value === undefined) continue;
    if (!same(valueAt(next, path), value)) put(path, s.from);
    if (valueAt(s.other, path) === undefined) back.set(key, s);
  }
  // Two answers together can bring back what neither can alone.
  const present = () => new Set(COLLECTIONS.flatMap((k) => objects((next as Obj)[k]).flatMap((x) => idsOf([k, ''], x))));
  const had = new Set([base, ...settled.map((s) => s.from)].flatMap((d) => COLLECTIONS.flatMap((k) => objects((d as Obj)[k]).flatMap((x) => idsOf([k, ''], x)))));
  let ids = present();
  for (let more = true; more;) {
    more = false;
    for (const s of settled) for (const [key, path] of s.group.others) {
      const value = valueAt(s.from, path);
      if (value === undefined || back.has(key) || !belongsTo(path, value).needs.every((id) => ids.has(id) || !had.has(id))) continue;
      put(path, s.from);
      back.set(key, s);
      ids = present();
      more = true;
    }
  }

  const lost = new Map<Settled, string[]>();
  const along = new Map<Settled, string[]>();
  const say = (into: Map<Settled, string[]>, s: Settled, text: string) => { const all = into.get(s) ?? []; into.set(s, all); if (!all.includes(text)) all.push(text); };
  const gone = new Map<string, Settled>();
  for (const s of settled) for (const [key, path] of s.group.paths) {
    if (valueAt(s.from, path) !== undefined) continue;
    const value = valueAt(s.other, path);
    for (const id of idsOf(path, value)) if (!ids.has(id)) gone.set(id, s);
    // Not in what both started from: somebody made it meanwhile, and does not find it any more.
    if (valueAt(base, path) === undefined && key !== conflictId(s.clash) && valueAt(next, path) === undefined) say(along, s, called(path, value));
  }
  for (let more = true; more;) {
    more = false;
    const unfit = unfitIn(next);
    const missing = (id: string, s: Settled | undefined) => !ids.has(id) && (gone.has(id) || (!!s && had.has(id)));
    for (const k of COLLECTIONS) {
      const records = objects((next as Obj)[k]);
      let changed = false;
      const left = records.flatMap((x): Obj[] => {
        const path = [k, keyOf(k, x) ?? ''];
        const s = back.get(at(path));
        const without = belongsTo(path, x).needs.filter((id) => missing(id, s));
        // The message has another definition by now, and this is a way of sending the old one.
        if (s && k === 'realizations' && unfit(k, x) && !unfitIn(s.from)(k, x)) without.push(String(x.encodingId));
        if (without.length) {
          const of = s ?? gone.get(without[0])!;
          // A name that whoever removed it kept is set aside, and stays so.
          if (!s && isName(path) && valueAt(of.from, path) !== undefined) return [x];
          changed = true;
          idsOf(path, x).forEach((id) => gone.set(id, of));
          back.delete(at(path));
          if (s) say(lost, s, called(path, x, without)); else if (valueAt(of.from, path) === undefined) say(along, of, called(path, x));
          return [];
        }
        const named: string[] = [];
        const { record, dropped } = cleared(k, x, (id) => (missing(id, s) || (!!s && (id === x.input || id === x.output) && unfit(k, x) && !unfitIn(s.from)(k, x))) && !!named.push(id));
        if (record === x) return [x];
        changed = true;
        if (s) for (const text of dropped) say(lost, s, text);
        // What the other person made with it stays, without what it says of it.
        else say(along, gone.get(named[0])!, `what ${called(path, x)} says of it`);
        return [record];
      });
      if (!changed) continue;
      next = { ...next, [k]: left };
      if (['sourceNeeds', 'blocks', 'blockTypes'].includes(k) && !left.length) delete (next as Obj)[k];
      ids = present();
      more = true;
    }
  }
  for (const s of settled) for (const [key, path] of s.group.others) {
    const value = valueAt(s.from, path);
    if (value !== undefined && valueAt(next, path) === undefined && !back.has(key)) say(lost, s, called(path, value, belongsTo(path, value).needs.filter((id) => !ids.has(id))));
  }

  const told = settled.flatMap((s) => {
    const name = called(s.clash.path, s.clash.base);
    const came = [...back].filter(([key, x]) => x === s && key !== conflictId(s.clash)).map(([key]) => key.split('/'));
    const counts = counted(came);
    const some = (xs: string[]) => (xs.length > SAID ? [...xs.slice(0, SAID - 1), `and ${xs.length - SAID + 1} more`] : xs);
    const [no, went] = [some(lost.get(s) ?? []), some(along.get(s) ?? [])];
    return [
      ...(counts.length ? [`${name} is kept, with what was removed with it: ${list(counts)}.`] : []),
      ...(no.length ? [`This does not come back with ${name}, because something else was removed too: ${no.join('; ')}.`] : []),
      ...(went.length ? [`${name} stays removed, and what was added for it meanwhile goes too: ${went.join('; ')}.`] : []),
    ];
  });
  return { merged: next, told };
}

/** Whether a record names a part that its LRU, or its message, does not have: an input, an output or an encoding. */
function unfitIn(d: object): (collection: string, x: Obj) => boolean {
  const known = fits.get(d);
  if (known) return known;
  const by = (k: string) => new Map(objects((d as Obj)[k]).map((x) => [x.id, x]));
  const revisions = (k: string) => new Map(objects((d as Obj)[k]).flatMap((x) => objects(x.revisions)).map((x) => [x.id, x]));
  const [devices, messages, definitions, interfaces] = [by('devices'), by('messages'), revisions('definitions'), revisions('interfaces')];
  const has = (parts: unknown, id: unknown) => objects(parts).some((y) => y.id === id);
  const pinned = (device: unknown) => interfaces.get(devices.get(device)?.interfaceRevision);
  const unfit = (k: string, x: Obj): boolean =>
    (k === 'messages' ? x.output !== undefined && !has(pinned(x.publisher)?.outputs, x.output)
      : k === 'subscriptions' ? x.input !== undefined && !has(pinned(x.device)?.inputs, x.input)
        : k === 'realizations' && x.encodingId !== undefined && !has(definitions.get(messages.get(x.messageId)?.definition)?.encodings, x.encodingId));
  fits.set(d, unfit);
  return unfit;
}
const fits = new WeakMap<object, (collection: string, x: Obj) => boolean>();

/** How many things are named in one sentence. */
const SAID = 12;
const WORDS: [collection: string, one: string, many: string][] = [
  ['signals', 'signal', 'signals'], ['devices', 'LRU', 'LRUs'], ['buses', 'bus', 'buses'], ['deviceTypes', 'LRU type', 'LRU types'], ['interfaces', 'description', 'descriptions'], ['definitions', 'message definition', 'message definitions'],
  ['messages', 'message', 'messages'], ['realizations', 'message on a bus', 'messages on a bus'], ['subscriptions', 'receiver', 'receivers'], ['sourceNeeds', 'need for sources', 'needs for sources'], ['blocks', 'block', 'blocks'], ['blockTypes', 'type of blocks', 'types of blocks'], ['mappings', 'software variable', 'software variables'],
  ['signalBindings', 'name at a software endpoint', 'names at software endpoints'], ['symbolLists', 'list of names', 'lists of names'], ['targets', 'software endpoint', 'software endpoints'], ['discreteLinks', 'discrete link', 'discrete links'], ['connectors', 'connector', 'connectors'],
];

const counted = (paths: string[][]): string[] => WORDS.flatMap(([k, one, many]) => { const n = paths.filter((p) => p[0] === k && p.length === 2).length; return n ? [plural(n, one, many)] : []; });

/** What each answer to a question about a removal does, before it is given. With IDs, for `inWords`. */
export function answersOf(c: Conflict): Record<'why' | 'local' | 'disk', string> {
  const name = called(c.path, c.base);
  const all = [c, ...(c.also ?? [])];
  const said = (side: 'local' | 'disk'): string => {
    const other = side === 'local' ? 'disk' : 'local';
    const goes = all.filter((x) => x !== c && x[side] === undefined && x[other] !== undefined && (x.base === undefined || c[side] !== undefined));
    const more = goes.length ? `${goes.length > 5 ? list(counted(goes.map((x) => x.path))) || plural(goes.length, 'record') : list(goes.map((x) => called(x.path, x[other])))}` : '';
    if (c[side] === undefined) return `${name} stays removed, with all that was removed with it.${more ? ` What was added for it meanwhile goes too: ${more}.` : ''}`;
    const back = counted(all.filter((x) => x !== c && x[side] !== undefined && x[other] === undefined).map((x) => x.path));
    return `${name} is kept${back.length ? `, with ${list(back)}` : ''}.${more ? ` This goes: ${more}.` : ''}`;
  };
  const [who, by] = c.local === undefined ? ['You', 'someone else'] : ['Someone else', 'you'];
  return { why: `${who} removed ${name}, and ${by} changed it or what belongs to it.`, local: said('local'), disk: said('disk') };
}

/** A record in a sentence. `without` are the things it needs that are gone. */
export function called(path: string[], value: unknown, without: string[] = []): string {
  const x = (isObj(value) ? value : {}) as Record<string, string | undefined>;
  const why = without.length ? ` (${list([...new Set(without)])} ${without.length === 1 ? 'is' : 'are'} removed)` : '';
  const text = (): string => {
    switch (path[0]) {
      case 'mappings': return `the variable ${x.variable || 'without a name'} of ${x.device}`;
      case 'signalBindings': return `the name ${x.path} at ${x.target}`;
      case 'connectors': return `the connector ${x.ref} of ${x.dev}`;
      case 'subscriptions': return `the receiver ${x.id}`;
      case 'sourceNeeds': return `the need for sources of ${x.signalId} at ${x.receiver}`;
      case 'symbolLists': return `the list of names of ${x.id}`;
      case 'targets': case 'configurations': case 'busTypes': return x.name ?? path[1];
      default: return path.length > 2 ? `${x.name ?? path.at(-1)} in ${path[1]}` : x.id ?? path[1];
    }
  };
  return text() + why;
}

/** A record without the values that name something that is not there. The same one when there are none. */
function cleared(collection: string, x: Obj, missing: (id: string) => boolean): { record: Obj; dropped: string[] } {
  const next: Obj = { ...x };
  const dropped: string[] = [];
  const lacks = (v: unknown) => typeof v === 'string' && missing(v);
  const drop = (field: string, what?: (v: string) => string) => { if (!lacks(next[field])) return; if (what) dropped.push(what(next[field] as string)); delete next[field]; };
  const only = (v: unknown, keep: (y: Obj) => boolean) => { const all = objects(v); const left = all.filter(keep); return left.length === all.length ? v : left; };
  switch (collection) {
    case 'signals': drop('retiredBy', (v) => `what replaces ${x.id as string} (${v} is removed)`); drop('replaces'); break;
    case 'messages': {
      if (lacks(next.publisher)) { drop('publisher', (v) => `the sender of ${x.id as string} (${v} is removed)`); delete next.output; }
      drop('output');
      break;
    }
    case 'subscriptions': {
      drop('input');
      const bindings = only(next.bindings, (b) => !lacks(b.realizationId) && !lacks(portOf(next.device, b.port)));
      if (bindings !== next.bindings) { if ((bindings as unknown[]).length) next.bindings = bindings; else delete next.bindings; }
      break;
    }
    case 'sourceNeeds': {
      const own = only(next.own, (o) => !lacks(o.device));
      if (own !== next.own) { if ((own as unknown[]).length) next.own = own; else delete next.own; }
      break;
    }
    case 'blocks': {
      const lost = new Set([...texts(next.lrus), ...objects(next.ports).flatMap((port) => objects(port.icd)).flatMap((b) => texts([b.lru, b.signal, b.message, b.discrete]))].filter(missing));
      if (!lost.size) break;
      dropped.push(`what ${x.id as string} has to do with ${list([...lost])}`);
      const { blocks } = withoutLinksTo({ blocks: [next as unknown as SoftwareBlock] }, lost);
      return { record: blocks![0] as unknown as Obj, dropped };
    }
    case 'devices': {
      drop('interfaceRevision', (v) => `the description of ${x.id as string} (${v} is removed)`);
      if (lacks(next.typeId)) { drop('typeId', (v) => `the type of ${x.id as string} (${v} is removed)`); next.ports = objects(next.ports).map(({ portId: _of, ...p }) => p); }
      // Without the port of its type, the port of the LRU is one of its own.
      else if (next.typeId !== undefined && objects(next.ports).some((p) => p.portId !== undefined && lacks(portOf(next.typeId, p.portId)))) next.ports = objects(next.ports).map((p) => { if (p.portId === undefined || !lacks(portOf(next.typeId, p.portId))) return p; const { portId: _of, ...own } = p; return own; });
      if (objects(next.ports).some((p) => lacks(p.bus))) next.ports = objects(next.ports).map((p) => { if (!lacks(p.bus)) return p; dropped.push(`the wiring of ${p.name as string} of ${x.id as string} (${p.bus as string} is removed)`); return { ...p, bus: '' }; });
      break;
    }
    case 'interfaces': {
      const revisions = objects(next.revisions).map((r) => {
        // A released one never changes.
        if (r.state === 'released') return r;
        const outputs = only(r.outputs, (o) => !lacks(o.definition));
        const inputs = objects(r.inputs).some((i) => texts(i.accepts).some(missing)) ? objects(r.inputs).map((i) => ({ ...i, accepts: texts(i.accepts).filter((id) => !missing(id)) })) : r.inputs;
        return outputs === r.outputs && inputs === r.inputs ? r : { ...r, outputs, inputs };
      });
      if (revisions.some((r, i) => r !== objects(next.revisions)[i])) next.revisions = revisions;
      break;
    }
    case 'realizations': {
      const channels = only(next.channels, (c) => !lacks((c.source as Obj | undefined)?.device) && !lacks(c.signalId));
      if (channels !== next.channels) next.channels = channels;
      if (objects(next.channels).some((c) => objects(c.receivers).some((r) => lacks(r.device)))) next.channels = objects(next.channels).map((c) => ({ ...c, receivers: objects(c.receivers).filter((r) => !lacks(r.device)) }));
      break;
    }
    case 'configurations': {
      const observers = texts(next.observers);
      if (observers.some(missing)) { const left = observers.filter((id) => !missing(id)); if (left.length) next.observers = left; else delete next.observers; }
      const lrus = isObj(next.lrus) ? next.lrus : {};
      if (Object.entries(lrus).some(([d, t]) => missing(d) || lacks(t))) next.lrus = Object.fromEntries(Object.entries(lrus).filter(([d, t]) => !missing(d) && !lacks(t)));
      break;
    }
    default:
  }
  return { record: same(next, x) ? x : next, dropped };
}
