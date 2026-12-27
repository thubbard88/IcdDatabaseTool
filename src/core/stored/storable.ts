import { keyOf } from '../diff';
import type { Project } from '../model/types';
import type { StoredProject } from './storedProject';
import { instanceShapeProblems, shapeProblems } from './validate';

/**
 * What stands in the way of storing a project, whichever storage it goes to.
 * A project that could not be read back is not written: the edits stay on
 * screen, where they can be put right, and what is stored stays usable.
 */

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** "signals ICD-SIG-0611, latencyMs": list elements go by their key, as people know them, or else by their place. */
const place = (path: string[]) => (path.length > 2 ? `${path[0]} ${path[1]}, ${path.slice(2).join(' › ')}` : path.join(' '));
const step = (list: string, el: unknown, i: number) => keyOf(list, el) ?? `number ${i + 1}`;

const hasOddNumber = (v: unknown): boolean => {
  if (typeof v === 'number') return !Number.isFinite(v);
  if (Array.isArray(v)) return v.some(hasOddNumber);
  if (isObj(v)) for (const k of Object.keys(v)) if (hasOddNumber(v[k])) return true;
  return false;
};

/**
 * Numbers that are not ordinary ones. JSON turns NaN and Infinity into null
 * without a word, and so does the way from the webview to the extension, so
 * the webview asks this before it sends a project off.
 */
export function numberProblems(project: Project | StoredProject): string[] {
  // Where they are takes far longer to say than that there are none.
  if (!hasOddNumber(project)) return [];
  const out: string[] = [];
  const walk = (v: unknown, path: string[]) => {
    if (typeof v === 'number' && !Number.isFinite(v)) out.push(`${place(path)} is ${v}, which is not a number that can be stored.`);
    else if (Array.isArray(v)) v.forEach((x, i) => walk(x, [...path, step(path[path.length - 1] ?? '', x, i)]));
    else if (isObj(v)) for (const [k, x] of Object.entries(v)) walk(x, [...path, k]);
  };
  walk(project, []);
  return out;
}

/** Turns "[3].frames[0].rateHz" into names. Gives the path as it is when it does not lead anywhere, as with a dot inside a key. */
function named(collection: string, value: unknown, path: string): string {
  const names = [collection];
  let at = value;
  for (const [, index, key] of path.matchAll(/\[(\d+)\]|([^.[\]]+)/g)) {
    if (index !== undefined && Array.isArray(at) && Number(index) < at.length) {
      const el: unknown = at[Number(index)];
      names.push(step(names[names.length - 1], el, Number(index)));
      at = el;
    } else if (key !== undefined && isObj(at)) {
      names.push(key);
      at = at[key];
    } else return `${collection} at ${path}`;
  }
  return place(names);
}

/**
 * Records, and lists of them, that were found to have the shape and no odd number. A record is never changed in place, which
 * `contentSum` relies on as well, so one that was found good stays good. All that is new is looked at: what was read from
 * storage, also after a change by hand or by an older program, and what an edit made anew. Another version of the program is
 * another process, which knows of none. So a save looks only at what was touched.
 */
type Shapes = typeof shapeProblems;
const found = new WeakMap<Shapes, Map<string, WeakSet<object>>>();

/**
 * False when `storeProblems` or a shape check would have something to say about this part of a project, and so whoever gets
 * false asks them for what that is. A check of a list looks at each record by itself.
 */
export function isSound(collection: string, value: unknown, shapes: Shapes): boolean {
  if (value === undefined) return true;
  if (typeof value !== 'object' || value === null) return !hasOddNumber(value) && !shapes(collection, value).length;
  let by = found.get(shapes);
  if (!by) found.set(shapes, by = new Map());
  let good = by.get(collection);
  if (!good) by.set(collection, good = new WeakSet());
  if (good.has(value)) return true;
  if (!Array.isArray(value)) {
    if (hasOddNumber(value) || shapes(collection, value).length) return false;
  } else {
    // Whether a list is wanted here at all.
    if (shapes(collection, []).length) return false;
    for (const x of value as unknown[]) {
      const known = typeof x === 'object' && x !== null;
      if (known && good.has(x)) continue;
      if (hasOddNumber(x) || shapes(collection, [x]).length) return false;
      if (known) good.add(x);
    }
  }
  good.add(value);
  return true;
}

const shapesFor = (project: Project | StoredProject): Shapes => ('definitions' in project ? instanceShapeProblems : shapeProblems);

/** Everything that makes a project impossible to store, in words that name the record. */
export function storeProblems(project: Project | StoredProject): string[] {
  const shapes = shapesFor(project);
  return Object.entries(project).every(([collection, value]) => isSound(collection, value, shapes)) ? [] : allStoreProblems(project);
}

/** The same with every record looked at. */
export function allStoreProblems(project: Project | StoredProject): string[] {
  const numbers = numberProblems(project);
  if (numbers.length) return numbers;
  const shapes = shapesFor(project);
  return Object.entries(project).flatMap(([collection, value]) =>
    value === undefined ? [] : shapes(collection, value).map((x) => `${named(collection, value, x.path)}: expected ${x.expected}, found ${x.actual}.`));
}

const MAX_SHOWN = 3;

/** One message for all of them. */
export const refusal = (problems: string[]) =>
  `Nothing was written, because it could not be read back. ${problems.slice(0, MAX_SHOWN).join(' ')}${problems.length > MAX_SHOWN ? ` And ${problems.length - MAX_SHOWN} more.` : ''} Correct this and save again.`;
