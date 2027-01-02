/**
 * Structural differences between two versions of a project, by stable item key
 * and field path. Used to review pending changes, to discard or commit some of
 * them, and to merge edits made at the same time by someone else.
 *
 * A path names the way down from the project: ['signals', 'ICD-SIG-0611',
 * 'rateHz']. Elements of a list are named by their key (ID, name, tag), never
 * by position. A list whose elements have no unique key, or which has been
 * reordered, is compared as one value. The order of the records of a design
 * says nothing, so those are compared one by one in any order.
 *
 * The key of a flight software variable is what it is for, its physical path
 * included. One that only gets its path has another key then, and is one
 * change all the same: at the key it has afterwards, with the whole record on
 * both sides. See `pairsOf`.
 */

export interface Change {
  path: string[];
  /** Absent when the value was added. */
  before?: unknown;
  /** Absent when the value was removed. Of a variable that got its path, or lost it, both are the whole record, and the key in `path` is that of this one. */
  after?: unknown;
  /** For a list element added or removed: the key of the element before it, or '' for the first. */
  prev?: string;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Key of a list element, from the name of the list it is in. */
export function keyOf(list: string, el: unknown): string | undefined {
  if (!isObj(el)) return undefined;
  const text = (...names: string[]) => {
    const parts = names.map((n) => el[n]);
    return parts.every((x) => typeof x === 'string' && x !== '') ? parts.join('|') : undefined;
  };
  switch (list) {
    // One for each source, where a device receives the signal from several, and for each physical path of it. Without a path
    // it is the key from before there were any, which old commits, marks and releases go by. That of a discrete has its ID
    // in the place of the signal: the two cannot be taken for each other, as ICD-DSC- is no signal.
    case 'mappings': {
      const value = text('device', 'signalId', 'subscriptionId') ?? text('device', 'signalId') ?? text('device', 'discreteId');
      if (value === undefined || !text('frameId')) return value;
      return [value, ...(text('subscriptionId') ? [] : ['']), el.frameId, ...(text('port') ? [el.port] : [])].join('|');
    }
    // One that a description has is of no LRU.
    case 'connectors': return text('dev', 'ref') ?? text('id');
    case 'discreteLinks': return text('bus');
    // Two commits can have the same label. See core/commits.ts, which combines histories.
    case 'history': return text('id') ?? text('rev');
    case 'baselines': return text('label');
    case 'dispositions': case 'decisions': return text('finding');
    case 'approvalRecords': case 'given': return text('role', 'checksum');
    case 'fields': return text('tag');
    case 'supplierSheets': return text('port', 'sum', 'sheet');
    // The receiver ends of an analog channel.
    case 'receivers': return text('device');
    // What one LRU has for itself of its hardware, and the LRUs of which a need for sources says that they make the value themselves.
    case 'own': return text('field') ?? text('device');
    // The names of a list are read from one file, and are one value.
    case 'symbols': return undefined;
    default: return text('id') ?? text('name');
  }
}

/** The parts of the key of a variable: `source`, `frame` and `port` are absent where it has none. `signalId` is the ID of a discrete for the variable of one. */
export function partsOfVariable(key: string): { device: string; signalId: string; source?: string; frame?: string; port?: string } {
  const [device, signalId, source, frame, port] = key.split('|');
  return { device, signalId, ...(source ? { source } : {}), ...(frame ? { frame } : {}), ...(port ? { port } : {}) };
}

/** What says which path a record is for. It is one value: nobody takes the frame from one place and the port from another. */
export const PATH_FIELDS = ['subscriptionId', 'frameId', 'port', 'unassigned'] as const;
const hasPath = (x: unknown) => isObj(x) && typeof x.frameId === 'string' && x.frameId !== '';
/** Whether one of these is the other with a path: a variable for the same value, of which one says no path. An old one may not name its source either. */
function isWithPath(bare: unknown, x: unknown): boolean {
  return isObj(bare) && isObj(x) && !hasPath(bare) && hasPath(x) && bare.device === x.device && bare.signalId === x.signalId && (bare.subscriptionId === x.subscriptionId || bare.subscriptionId === undefined);
}
export const beyondPath = (x: object) => Object.fromEntries(Object.entries(x).filter(([k]) => !(PATH_FIELDS as readonly string[]).includes(k)));

/**
 * The variables that are one record in both lists though their keys differ, as one got its path between the two or lost
 * it: the later key by the earlier one. Of several that it could be, it is the one that says the same otherwise, then
 * one with the same name, then the first by its key. One that goes from a path to another is not among them.
 */
export function pairsOf(before: readonly unknown[], after: readonly unknown[]): Map<string, string> {
  const by = (xs: readonly unknown[]) => new Map(xs.flatMap((x) => { const k = keyOf('mappings', x); return k === undefined ? [] : [[k, x] as const]; }));
  const [a, b] = [by(before), by(after)];
  const left = [...a].filter(([k]) => !b.has(k));
  const came = left.length ? [...b].filter(([k]) => !a.has(k)) : [];
  const out = new Map<string, string>();
  if (!came.length) return out;
  const places = new Map<string, typeof came>();
  const value = (x: unknown) => JSON.stringify([(x as Obj).device, (x as Obj).signalId]);
  for (const y of came) { const at = value(y[1]); const held = places.get(at); if (held) held.push(y); else places.set(at, [y]); }
  const found = left.flatMap(([k, x]) => (places.get(value(x)) ?? []).filter(([, y]) => isWithPath(x, y) || isWithPath(y, x)).map(([to, y]) => {
    const [p, q] = [x as Obj, y as Obj];
    return { k, to, order: [p.subscriptionId === q.subscriptionId ? 0 : 1, same(beyondPath(p), beyondPath(q)) ? 0 : p.variable === q.variable ? 1 : 2] };
  }));
  found.sort((x, y) => x.order[0] - y.order[0] || x.order[1] - y.order[1] || (x.k < y.k ? -1 : x.k > y.k ? 1 : x.to < y.to ? -1 : 1));
  const taken = new Set<string>();
  for (const { k, to } of found) if (!out.has(k) && !taken.has(to)) { out.set(k, to); taken.add(to); }
  return out;
}

/** The keys under which the record of a change stands: two for a variable that got its path. */
const pathsOf = (c: Change): string[][] => {
  const [list, own] = [c.path.at(-2), c.path.at(-1)];
  const was = list === 'mappings' && c.before !== undefined && c.after !== undefined ? keyOf(list, c.before) : undefined;
  return was === undefined || was === own ? [c.path] : [c.path, [...c.path.slice(0, -1), was]];
};
/** Whether two changes are about one value, or one about a part of the other's. */
export const overlapping = (a: Change, b: Change): boolean => pathsOf(a).some((x) => pathsOf(b).some((y) => within(x, y) || within(y, x)));

/** Where the elements of lists are, by key, for whoever looks up many in the same lists. Only as long as nobody changes these: it is made for one round of lookups and then dropped. */
export class Places {
  private known = new Map<readonly unknown[], { list: string; at?: Map<string, number> }>();
  of(list: string, xs: readonly unknown[], key: string): number {
    const known = this.known.get(xs);
    // Of a list that is asked once, going through it as far as the element is all there is to do.
    if (known?.list !== list) { this.known.set(xs, { list }); return xs.findIndex((x) => keyOf(list, x) === key); }
    if (!known.at) {
      known.at = new Map();
      for (const [i, x] of xs.entries()) { const k = keyOf(list, x); if (k !== undefined && !known.at.has(k)) known.at.set(k, i); }
    }
    return known.at.get(key) ?? -1;
  }
}

/**
 * Where an element of a list is. For a value in a variable that has its path by now, the key without one finds it too, as
 * long as that can be only one: a commit on another Git branch may have changed the variable before it had a path.
 */
function placeOf(list: string, xs: readonly unknown[], key: string, inside: boolean, places?: Places): number {
  const at = places ? places.of(list, xs, key) : xs.findIndex((x) => keyOf(list, x) === key);
  if (at >= 0 || !inside || list !== 'mappings') return at;
  const { device, signalId, source, frame } = partsOfVariable(key);
  if (frame !== undefined) return -1;
  const bare = { device, signalId, ...(source === undefined ? {} : { subscriptionId: source }) };
  const all = xs.flatMap((x, i) => (isWithPath(bare, x) ? [i] : []));
  return all.length === 1 ? all[0] : -1;
}

function keys(list: string, xs: unknown[]): string[] | undefined {
  const ks = xs.map((x) => keyOf(list, x));
  return ks.every((k): k is string => k !== undefined) && new Set(ks).size === ks.length ? ks : undefined;
}

export function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (!isObj(a) || !isObj(b)) return false;
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) => same(a[k], b[k]));
}

/**
 * The lists of records in a design. Nobody can put them in another order, but Git can: each has a file of its own that says
 * its place, and after a merge the committed records and those worked on can stand in another order.
 */
const RECORDS = new Set([
  'signals', 'subsystems', 'definitions', 'interfaces', 'messages', 'subscriptions', 'realizations', 'devices', 'buses', 'mappings', 'discreteLinks', 'connectors',
  'connectorTypes', 'samplingMethods', 'deviceTypes', 'busTypes', 'sourceNeeds', 'blocks', 'blockTypes', 'blockPlaces', 'targets', 'signalBindings', 'configurations', 'symbolLists',
]);
/**
 * Lists that a design does not have while they are empty. The first record that comes and the last one that goes are a change
 * to that record all the same, and not to the list: two people can both make the first one, and each commit takes back its own.
 */
const NONE_IS_ABSENT = new Set(['sourceNeeds', 'blocks', 'blockTypes', 'blockPlaces']);
const isRecords = (path: string[]) => RECORDS.has(path.at(-1) ?? '') && (path.length === 1 || (path.length === 2 && path[0] === 'committed'));

export function diff(before: unknown, after: unknown, path: string[] = []): Change[] {
  if (Object.is(before, after)) return [];
  if (isObj(before) && isObj(after)) {
    return [...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap((k) => diff(before[k], after[k], [...path, k]));
  }
  if ((before === undefined) !== (after === undefined) && NONE_IS_ABSENT.has(path.at(-1) ?? '') && isRecords(path)) return Array.isArray(before ?? after) ? diff(before ?? [], after ?? [], path) : [{ path, ...(before === undefined ? { after } : { before }) }];
  if (Array.isArray(before) && Array.isArray(after)) {
    const list = path[path.length - 1] ?? '';
    const a = keys(list, before);
    const b = keys(list, after);
    if (a && b && (a.length || b.length)) {
      const inA = new Set(a);
      const inB = new Map(b.map((k, j) => [k, j]));
      // A variable that got its path is one change, at its new key.
      const moved = list === 'mappings' && isRecords(path) ? pairsOf(before, after) : new Map<string, string>();
      const arrived = new Set(moved.values());
      if (isRecords(path) || same(a.filter((k) => inB.has(k)), b.filter((k) => inA.has(k)))) {
        return [
          ...a.flatMap((k, i): Change[] => {
            const to = moved.get(k);
            if (to !== undefined) return [{ path: [...path, to], before: before[i], after: after[inB.get(to)!] }];
            const j = inB.get(k);
            return j === undefined ? [{ path: [...path, k], before: before[i], prev: a[i - 1] ?? '' }] : diff(before[i], after[j], [...path, k]);
          }),
          ...b.flatMap((k, j): Change[] => (inA.has(k) || arrived.has(k) ? [] : [{ path: [...path, k], after: after[j], prev: b[j - 1] ?? '' }])),
        ];
      }
    }
  }
  if (same(before, after)) return [];
  return [{ path, ...(before === undefined ? {} : { before }), ...(after === undefined ? {} : { after }) }];
}

/** `was` is the key that the element had, where it is another. */
function setAt(node: unknown, path: string[], value: unknown, prev: string | undefined, list: string, was?: string): unknown {
  const [head, ...rest] = path;
  if (Array.isArray(node)) {
    const own = placeOf(list, node, head, rest.length > 0);
    const at = own < 0 && was !== undefined && rest.length === 0 ? placeOf(list, node, was, false) : own;
    if (rest.length === 0) {
      if (value === undefined) return at < 0 ? node : node.filter((_, i) => i !== at);
      if (at >= 0) return node.map((x, i) => (i === at ? value : x));
      const after = prev === '' ? 0 : node.findIndex((x) => keyOf(list, x) === prev) + 1 || node.length;
      return [...node.slice(0, after), value, ...node.slice(after)];
    }
    return at < 0 ? node : node.map((x, i) => (i === at ? setAt(x, rest, value, prev, head, was) : x));
  }
  // The parent has gone: there is nowhere to put a value, and a removal is already done.
  if (!isObj(node)) return node;
  if (rest.length === 0) {
    if (value !== undefined) return { ...node, [head]: value };
    const { [head]: _gone, ...left } = node;
    return left;
  }
  if (NONE_IS_ABSENT.has(head)) {
    const next = setAt(node[head] ?? [], rest, value, prev, head, was);
    const { [head]: _none, ...left } = node;
    return Array.isArray(next) && !next.length ? left : { ...node, [head]: next };
  }
  return head in node ? { ...node, [head]: setAt(node[head], rest, value, prev, head, was) } : value === undefined ? node : { ...node, [head]: setAt({}, rest, value, prev, head, was) };
}

/**
 * Applies changes to a version of the project, leaving everything else as it
 * is. Elements put into a list go after the nearest one before them in
 * `order`, the version the changes came from; otherwise after `prev`.
 */
export const applyChanges = <T,>(target: T, changes: Change[], order?: unknown): T =>
  changes.reduce<unknown>((t, c) => setAt(t, c.path, c.after, c.prev === undefined || order === undefined ? c.prev : placeAfter(t, order, c), '', pathsOf(c)[1]?.at(-1)), target) as T;

/** The key, among those in the target list, that comes closest before this element in the reference version. */
function placeAfter(target: unknown, order: unknown, c: Change): string | undefined {
  const parent = c.path.slice(0, -1);
  const list = parent[parent.length - 1] ?? '';
  const [want, have] = [valueAt(order, parent), valueAt(target, parent)];
  if (!Array.isArray(want) || !Array.isArray(have)) return c.prev;
  const present = new Set(have.map((x) => keyOf(list, x)));
  const ks = want.map((x) => keyOf(list, x));
  for (let i = ks.indexOf(c.path[c.path.length - 1]) - 1; i >= 0; i--) if (present.has(ks[i])) return ks[i];
  return '';
}

export const invert = (c: Change): Change => ({
  path: c.path, ...(c.after === undefined ? {} : { before: c.after }), ...(c.before === undefined ? {} : { after: c.before }), ...(c.prev === undefined ? {} : { prev: c.prev }),
});

/**
 * Undoes changes made by one `diff`. What was added goes first; what was removed
 * then comes back in list order, so that each finds the one before it in place.
 */
export const revertChanges = <T,>(target: T, changes: Change[]): T =>
  applyChanges(target, [...changes.filter((c) => c.before === undefined), ...changes.filter((c) => c.before !== undefined)].map(invert));

/** Elements that came back to a list while the one before them was not there: they stand at its end until that one comes back too. */
export interface Waiting { list: string[]; prev: string; keys: string[] }

/**
 * `revertChanges` for several commits one after the other, of which some were made beside each other: each of two Git
 * branches may have removed one of two neighbours. `waiting` holds what has no place yet, and is kept from one to the next.
 */
export function revertWaiting<T>(target: T, changes: Change[], waiting: Waiting[]): T {
  const isIn = (t: unknown, list: string[], key: string) => { const held = valueAt(t, list); return !Array.isArray(held) || held.some((x) => keyOf(list.at(-1)!, x) === key); };
  const back = changes.filter((c) => c.before !== undefined && c.after === undefined && c.prev);
  let next = revertChanges(target, changes);
  if (!back.length && !waiting.length) return next;
  const [here, gone] = [new Set(back.map(changeId)), new Set(changes.filter((c) => c.before === undefined).map(changeId))];
  for (const w of waiting) w.keys = w.keys.filter((k) => !gone.has([...w.list, k].join('/')));
  for (const c of back) {
    const [list, key] = [c.path.slice(0, -1), c.path.at(-1)!];
    const own = waiting.find((w) => w.list.join('/') === list.join('/') && w.keys.includes(c.prev!));
    if (waiting.some((w) => w.list.join('/') === list.join('/') && w.keys.includes(key))) continue;
    if (own) own.keys.splice(own.keys.indexOf(c.prev!) + 1, 0, key);
    // It was not there before, and does not come back with these.
    else if (!here.has([...list, c.prev!].join('/')) && !isIn(target, list, c.prev!)) waiting.push({ list, prev: c.prev!, keys: [key] });
  }
  for (let i = 0; i < waiting.length;) {
    const { list, prev, keys: moved } = waiting[i];
    if (!isIn(next, list, prev)) { i += 1; continue; }
    const name = list.at(-1)!;
    const held = valueAt(next, list) as unknown[] | undefined;
    if (Array.isArray(held)) {
      const own = moved.flatMap((k): unknown[] => { const x = held.find((y) => keyOf(name, y) === k); return x === undefined ? [] : [x]; });
      const rest = held.filter((x) => !own.includes(x));
      const at = rest.findIndex((x) => keyOf(name, x) === prev) + 1;
      next = setAt(next, list, [...rest.slice(0, at), ...own, ...rest.slice(at)], undefined, '') as T;
    }
    waiting.splice(i, 1);
    i = 0;
  }
  return next;
}

export const changeId = (c: Change) => c.path.join('/');

export interface Conflict {
  /** Path of the wider of the two edits. */
  path: string[];
  base: unknown;
  local: unknown;
  disk: unknown;
  /** What else goes along with this choice, as the variables of a source do. */
  also?: Omit<Conflict, 'also'>[];
  /** One of the two removed it, with what is in `also`: only what the other changed is worth showing. */
  whole?: true;
}
export const conflictId = (c: Conflict) => c.path.join('/');

export function valueAt(node: unknown, path: string[], list = '', places?: Places): unknown {
  if (path.length === 0) return node;
  const [head, ...rest] = path;
  if (Array.isArray(node)) return valueAt(node[placeOf(list, node, head, rest.length > 0, places)], rest, head, places);
  return isObj(node) ? valueAt(node[head], rest, head, places) : undefined;
}

const within = (a: string[], b: string[]) => a.length <= b.length && a.every((x, i) => x === b[i]);

/** Lists whose order says nothing. One that was only put in another order is no change to all of it. */
const UNORDERED = new Set(['subscriptions', 'mappings']);
/** A list in the order of another one, with what only it has at the end. */
export function inOrderOf<T>(like: unknown, xs: T, list: string): T {
  const [a, b] = [like, xs].map((x) => (Array.isArray(x) ? keys(list, x) : undefined));
  if (!a || !b) return xs;
  const at = new Map(a.map((k, i) => [k, i]));
  const place = (k: string) => at.get(k) ?? a.length;
  const order = b.map((k, i) => [k, i] as const).sort((x, y) => place(x[0]) - place(y[0]) || x[1] - y[1]).map(([, i]) => i);
  return order.every((from, i) => from === i) ? xs : order.map((i) => (xs as unknown[])[i]) as T;
}

/** What says which value at which path a signal binding is for. It goes as one: half of it from each of two people is a place that nobody chose. */
const PLACE_FIELDS = ['device', 'signalId', 'discreteId', ...PATH_FIELDS] as const;

const withPathOf = (x: Obj, like: Obj): Obj => {
  const next = { ...x };
  for (const f of PATH_FIELDS) if (like[f] === undefined) delete next[f]; else next[f] = like[f];
  return next;
};
const samePath = (a: Obj, b: Obj) => PATH_FIELDS.every((f) => same(a[f], b[f]));

/**
 * Makes ready for `merge` what one of two people, or both, gave a path to. Where that says nothing against what the other
 * did, all three versions get the path, so that the rest is combined field by field. Otherwise it is one question about
 * the whole record; and where the path is taken by another record of the other person, one about all of them.
 */
function settlePaths(versions: [unknown, unknown, unknown], given: string[][][]) {
  let next = versions;
  const units = given.map((u) => [...u]);
  const asked: Conflict[] = [];
  /** The changes that `asked` is about. */
  const done: string[][] = [];
  for (const list of [['mappings'], ['committed', 'mappings']]) {
    const lists = next.map((x) => valueAt(x, list));
    if (!lists.every(Array.isArray)) continue;
    const [base, local, disk] = lists as Obj[][];
    const [ours, theirs] = [pairsOf(base, local), pairsOf(base, disk)];
    if (!ours.size && !theirs.size) continue;
    const [was, own, other] = [base, local, disk].map((xs) => new Map(xs.map((x) => [keyOf('mappings', x)!, x])));
    const instead = [base, local, disk].map(() => new Map<string, Obj>());
    for (const k of new Set([...ours.keys(), ...theirs.keys()])) {
      const [toOwn, toOther] = [ours.get(k) ?? k, theirs.get(k) ?? k];
      const [b, l, d] = [was.get(k)!, own.get(toOwn), other.get(toOther)];
      const paths = [...new Set([k, toOwn, toOther])].map((x) => [...list, x]);
      const held = units.filter((u) => u.some((x) => paths.some((y) => same(x, y))));
      const taken = toOwn !== toOther && (other.has(toOwn) || own.has(toOther));
      if (held.length || taken) {
        // One choice for all that has to do with these places.
        for (const u of held) units.splice(units.indexOf(u), 1);
        units.push([...new Map([...held.flat(), ...paths].map((x) => [x.join('/'), x])).values()]);
        continue;
      }
      if (same(l, b) || same(d, b)) continue;
      const like = l && d && (samePath(l, d) || samePath(d, b) ? l : samePath(l, b) ? d : undefined);
      if (like) {
        [b, l!, d!].forEach((x, i) => instead[i].set([k, toOwn, toOther][i], withPathOf(x, like)));
        continue;
      }
      asked.push({ path: [...list, k], base: b, local: l, disk: d });
      done.push(...paths);
    }
    if (instead[0].size) next = next.map((x, i) => applyChanges(x, [{ path: list, after: [base, local, disk][i].map((y) => instead[i].get(keyOf('mappings', y)!) ?? y) }])) as typeof next;
  }
  const bindings = next.map((x) => { const held = valueAt(x, ['signalBindings']); return new Map((Array.isArray(held) ? held as Obj[] : []).map((y) => [y.id as string, y])); });
  for (const [id, b] of bindings[0]) {
    const [l, d] = [bindings[1].get(id), bindings[2].get(id)];
    const differ = (x: Obj, y: Obj) => PLACE_FIELDS.some((f) => !same(x[f], y[f]));
    if (l && d && l !== b && d !== b && differ(l, b) && differ(d, b) && differ(l, d)) units.push(PLACE_FIELDS.map((f) => ['signalBindings', id, f]));
  }
  return { versions: next, units, asked, done };
}

/**
 * Combines two sets of edits to the same base. Edits to different values are
 * both kept. Where both sides changed the same value differently, `choose`
 * decides; until every conflict has an answer the merge is not complete.
 * Two versions of a project are combined with `mergeProjects` in commits.ts,
 * which knows that commit records are all kept. `whole` names values of which nobody can take half: where both sides
 * changed something in one, it is one conflict. Each of `units` is several values that are chosen together.
 */
export function merge<T>(before: T, own: T, stored: T, choose: Record<string, 'local' | 'disk'> = {}, whole: string[][] = [], together: string[][][] = []): { merged: T; conflicts: Conflict[] } {
  const { versions, units, asked, done } = settlePaths([before, own, stored], together);
  const base = versions[0] as T;
  let [local, disk] = versions.slice(1) as [T, T];
  let [mine, theirs] = [diff(base, local), diff(base, disk)];
  // Both changed one of these lists, and one of the two has it in another order: then it is compared by its elements.
  const moved = [...mine, ...theirs].map((c) => c.path).filter((p) => UNORDERED.has(p.at(-1)!) && p.length <= 2 && [mine, theirs].every((cs) => cs.some((c) => within(p, c.path))));
  if (moved.length) {
    [local, disk] = [local, disk].map((x) => applyChanges(x, moved.map((path) => ({ path, after: inOrderOf(valueAt(base, path), valueAt(x, path), path.at(-1)!) }))));
    [mine, theirs] = [diff(base, local), diff(base, disk)];
  }
  const conflicts: Conflict[] = [...asked];
  const keep: Change[] = [];
  for (const u of units) {
    const parts = u.map((path) => ({ path, base: valueAt(base, path), local: valueAt(local, path), disk: valueAt(disk, path) })).filter((x) => !same(x.local, x.base) || !same(x.disk, x.base));
    const first = parts.find((x) => !same(x.local, x.disk));
    if (first) conflicts.push({ ...first, also: parts.filter((x) => x !== first) });
  }
  for (const m of mine) {
    if (done.some((w) => within(w, m.path)) || units.some((u) => u.some((w) => within(w, m.path)))) continue;
    const unit = whole.find((w) => within(w, m.path) && theirs.some((t) => within(w, t.path)));
    const hit = unit ? [{ path: unit }] : theirs.filter((t) => within(m.path, t.path) || within(t.path, m.path));
    if (hit.length === 0) {
      keep.push(m);
      continue;
    }
    const path = hit.reduce((shortest, t) => (t.path.length < shortest.length ? t.path : shortest), m.path);
    const c: Conflict = { path, base: valueAt(base, path), local: valueAt(local, path), disk: valueAt(disk, path) };
    if (!same(c.local, c.disk) && !conflicts.some((x) => conflictId(x) === conflictId(c))) conflicts.push(c);
  }
  // Take the wider value whole where the local side was chosen.
  const chosen = conflicts.filter((c) => choose[conflictId(c)] === 'local').flatMap((c) => [c, ...(c.also ?? [])]).map((c): Change => {
    // The question about a variable that got its path is asked at the key it had, and the record stands at another.
    const key = asked.includes(c) ? keyOf('mappings', c.local ?? c.disk) : undefined;
    // Back at its place, and not at the end of its list.
    const place = c.disk === undefined && c.local !== undefined && key === undefined && Array.isArray(valueAt(local, c.path.slice(0, -1))) ? { prev: '' } : {};
    return { ...place, path: key === undefined ? c.path : [...c.path.slice(0, -1), key], ...(key === undefined || c.disk === undefined ? {} : { before: c.disk }), ...(c.local === undefined ? {} : { after: c.local }) };
  });
  return { merged: applyChanges(disk, [...keep, ...chosen], local), conflicts };
}
