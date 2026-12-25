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
 */

export interface Change {
  path: string[];
  /** Absent when the value was added. */
  before?: unknown;
  /** Absent when the value was removed. */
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
    // One for each source, where a device receives the signal from several.
    case 'mappings': return text('device', 'signalId', 'subscriptionId') ?? text('device', 'signalId');
    case 'connectors': return text('dev', 'ref');
    case 'discreteLinks': return text('bus');
    // Two commits can have the same label. See lib/commits.ts, which combines histories.
    case 'history': return text('id') ?? text('rev');
    case 'baselines': return text('label');
    case 'dispositions': case 'decisions': return text('finding');
    case 'approvalRecords': case 'given': return text('role', 'checksum');
    case 'fields': return text('tag');
    // The receiver ends of an analog channel.
    case 'receivers': return text('device');
    default: return text('id') ?? text('name');
  }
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
  'connectorTypes', 'samplingMethods', 'deviceTypes', 'busTypes', 'targets', 'signalBindings', 'configurations',
]);
const isRecords = (path: string[]) => RECORDS.has(path.at(-1) ?? '') && (path.length === 1 || (path.length === 2 && path[0] === 'committed'));

export function diff(before: unknown, after: unknown, path: string[] = []): Change[] {
  if (Object.is(before, after)) return [];
  if (isObj(before) && isObj(after)) {
    return [...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap((k) => diff(before[k], after[k], [...path, k]));
  }
  if (Array.isArray(before) && Array.isArray(after)) {
    const list = path[path.length - 1] ?? '';
    const a = keys(list, before);
    const b = keys(list, after);
    if (a && b && (a.length || b.length)) {
      const inA = new Set(a);
      const inB = new Map(b.map((k, j) => [k, j]));
      if (isRecords(path) || same(a.filter((k) => inB.has(k)), b.filter((k) => inA.has(k)))) {
        return [
          ...a.flatMap((k, i): Change[] => {
            const j = inB.get(k);
            return j === undefined ? [{ path: [...path, k], before: before[i], prev: a[i - 1] ?? '' }] : diff(before[i], after[j], [...path, k]);
          }),
          ...b.flatMap((k, j): Change[] => (inA.has(k) ? [] : [{ path: [...path, k], after: after[j], prev: b[j - 1] ?? '' }])),
        ];
      }
    }
  }
  if (same(before, after)) return [];
  return [{ path, ...(before === undefined ? {} : { before }), ...(after === undefined ? {} : { after }) }];
}

function setAt(node: unknown, path: string[], value: unknown, prev: string | undefined, list: string): unknown {
  const [head, ...rest] = path;
  if (Array.isArray(node)) {
    const at = node.findIndex((x) => keyOf(list, x) === head);
    if (rest.length === 0) {
      if (value === undefined) return at < 0 ? node : node.filter((_, i) => i !== at);
      if (at >= 0) return node.map((x, i) => (i === at ? value : x));
      const after = prev === '' ? 0 : node.findIndex((x) => keyOf(list, x) === prev) + 1 || node.length;
      return [...node.slice(0, after), value, ...node.slice(after)];
    }
    return at < 0 ? node : node.map((x, i) => (i === at ? setAt(x, rest, value, prev, head) : x));
  }
  // The parent has gone: there is nowhere to put a value, and a removal is already done.
  if (!isObj(node)) return node;
  if (rest.length === 0) {
    if (value !== undefined) return { ...node, [head]: value };
    const { [head]: _gone, ...left } = node;
    return left;
  }
  return head in node ? { ...node, [head]: setAt(node[head], rest, value, prev, head) } : value === undefined ? node : { ...node, [head]: setAt({}, rest, value, prev, head) };
}

/**
 * Applies changes to a version of the project, leaving everything else as it
 * is. Elements put into a list go after the nearest one before them in
 * `order`, the version the changes came from; otherwise after `prev`.
 */
export const applyChanges = <T,>(target: T, changes: Change[], order?: unknown): T =>
  changes.reduce<unknown>((t, c) => setAt(t, c.path, c.after, c.prev === undefined || order === undefined ? c.prev : placeAfter(t, order, c), ''), target) as T;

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
}
export const conflictId = (c: Conflict) => c.path.join('/');

export function valueAt(node: unknown, path: string[], list = ''): unknown {
  if (path.length === 0) return node;
  const [head, ...rest] = path;
  if (Array.isArray(node)) return valueAt(node.find((x) => keyOf(list, x) === head), rest, head);
  return isObj(node) ? valueAt(node[head], rest, head) : undefined;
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

/**
 * Combines two sets of edits to the same base. Edits to different values are
 * both kept. Where both sides changed the same value differently, `choose`
 * decides; until every conflict has an answer the merge is not complete.
 * Two versions of a project are combined with `mergeProjects` in commits.ts,
 * which knows that commit records are all kept. `whole` names values of which nobody can take half: where both sides
 * changed something in one, it is one conflict. Each of `units` is several values that are chosen together.
 */
export function merge<T>(base: T, own: T, stored: T, choose: Record<string, 'local' | 'disk'> = {}, whole: string[][] = [], units: string[][][] = []): { merged: T; conflicts: Conflict[] } {
  let [local, disk] = [own, stored];
  let [mine, theirs] = [diff(base, local), diff(base, disk)];
  // Both changed one of these lists, and one of the two has it in another order: then it is compared by its elements.
  const moved = [...mine, ...theirs].map((c) => c.path).filter((p) => UNORDERED.has(p.at(-1)!) && p.length <= 2 && [mine, theirs].every((cs) => cs.some((c) => within(p, c.path))));
  if (moved.length) {
    [local, disk] = [local, disk].map((x) => applyChanges(x, moved.map((path) => ({ path, after: inOrderOf(valueAt(base, path), valueAt(x, path), path.at(-1)!) }))));
    [mine, theirs] = [diff(base, local), diff(base, disk)];
  }
  const conflicts: Conflict[] = [];
  const keep: Change[] = [];
  for (const u of units) {
    const parts = u.map((path) => ({ path, base: valueAt(base, path), local: valueAt(local, path), disk: valueAt(disk, path) })).filter((x) => !same(x.local, x.base) || !same(x.disk, x.base));
    const first = parts.find((x) => !same(x.local, x.disk));
    if (first) conflicts.push({ ...first, also: parts.filter((x) => x !== first) });
  }
  for (const m of mine) {
    if (units.some((u) => u.some((w) => within(w, m.path)))) continue;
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
  const chosen = conflicts.filter((c) => choose[conflictId(c)] === 'local').flatMap((c) => [c, ...(c.also ?? [])]).map((c): Change => ({ path: c.path, ...(c.local === undefined ? {} : { after: c.local }) }));
  return { merged: applyChanges(disk, [...keep, ...chosen], local), conflicts };
}
