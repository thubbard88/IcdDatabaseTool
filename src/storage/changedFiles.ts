import { keyOf } from '../core/diff';
import { deltaOf, withDelta } from '../core/delta';
import { INTEGRATION_KEYS } from '../core/bindings/data';
import type { StoredProject } from '../core/stored/storedProject';
import { instanceShapeProblems } from '../core/stored/validate';
import { isOptional, STORED_KEYS } from './checked';
import { early, extrasOf, heldBy, holds, formKeys, isAbsent, ontoStored, OWN_MARKS, pick, storedForm, toFiles, within, write, type Extras, type FileSet } from './jsonFiles';
import { formFor, hasFilesOf, isFile, isFolder, isRecords, prefixOf, PROJECT_FILE, type FolderPlace, type Had, type Held, type Layout, type Obj, type Place, type RecordsPlace } from './layout';
import { markKeys, PEOPLE_FILE, writePeople } from './peopleFile';
import { RECORDS } from './instanceFiles';
import { RAISING } from './newerForms';
import { INTEGRATION } from './integrationFiles';
import { backAgain, REMOVED } from './removedFiles';
import { SOFTWARE } from './softwareFiles';

/**
 * Which files of a folder a save has to write, and what a few changed files say, without going through all of a large
 * project (package 4 of docs/design/change-sets.md). There is no second rule here for what a file holds: the places write
 * and read themselves, as in jsonFiles.ts, and only what cannot have changed is left out.
 *
 * It rests on one thing. A folder is *settled* for a project when a whole save of that project would leave every file as it
 * is. What a whole save makes of a file depends on three things: the text that the project gives for it, the text that is
 * stored, and the values in it that are not known here. So in a settled folder a file for which another project gives the
 * same text stays as it is, too. After a Git merge or an edit by hand a folder may not be settled: then a whole save is made.
 *
 * Whatever is not plain gives undefined here, and all is read or written as before.
 */

/** Beyond so many files that others wrote, reading all of them is no slower. */
const FEW = 2000;

/** Whether a whole save of this project would leave these files as they are. As slow as such a save. */
export function isSettled(project: StoredProject, files: FileSet, extras: Extras, layout: Layout): boolean {
  try {
    const target = ontoStored(toFiles(project, layout, files), files, {}, layout, extras);
    const names = Object.keys(target);
    return names.length === Object.keys(files).length && names.every((n) => target[n] === files[n]);
  } catch {
    return false;
  }
}

export interface Given {
  /** A project for which the files are settled. */
  was: StoredProject;
  now: StoredProject;
  files: FileSet;
  extras: Extras;
  layout: Layout;
  /** Files that say something else than `was`, as somebody wrote them since. */
  anew?: ReadonlySet<string>;
}

/** Collections with a mark for each record in the file of that record, or beside what was removed. */
const IN_RECORDS = [...RECORDS.marked, ...SOFTWARE.marked];
const ofIntegration = (mark: string) => (INTEGRATION_KEYS as readonly string[]).includes(mark.split('/')[0]);
const ofRecords = (mark: string) => IN_RECORDS.some((k) => mark.startsWith(`${k}/`));
/** What is left for people.json. */
const ofPeople = (mark: string) => !ofIntegration(mark) && !ofRecords(mark);

const sameJson = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
function remarkedIn(was: Obj, now: Obj): Set<string> {
  const out = new Set<string>();
  if (was === now) return out;
  for (const k of Object.keys(now)) if (!Object.hasOwn(was, k) || !sameJson(was[k], now[k])) out.add(k);
  for (const k of Object.keys(was)) if (!Object.hasOwn(now, k)) out.add(k);
  return out;
}

/**
 * The files that a whole save of `now` would write in the place of these, with their texts, and null for one that it would
 * remove. Undefined where only a whole save can tell.
 */
export function changedFiles({ was, now, files, extras, layout, anew = new Set() }: Given): Map<string, string | null> | undefined {
  const [before, after] = [was, now] as unknown as [Obj, Obj];
  const form = storedForm(files, layout);
  // Whatever is in another form, or was made by a newer version, is not plain.
  if (!layout.places.includes(RECORDS) || !hasFilesOf(layout, form.format)) return undefined;
  if (before.integrationNewer !== undefined || after.integrationNewer !== undefined || !before.committed || !after.committed) return undefined;
  const differs = (keys: readonly string[], p: { committed?: true } = {}) => { const [a, b] = p.committed ? [before.committed as Obj, after.committed as Obj] : [before, after]; return keys.some((k) => a[k] !== b[k]); };
  if (differs([...RAISING, 'baselines', 'history']) || differs(RAISING, { committed: true })) {
    const next = formFor(now, layout, form);
    if (next.format !== form.format || next.needs !== form.needs) return undefined;
  }

  const [oldMarks, marks] = [before.lastChanged ?? {}, after.lastChanged ?? {}] as [Obj, Obj];
  const remarked = remarkedIn(oldMarks, marks);
  const isAnew = (p: Place) => anew.size > 0 && [...anew].some((n) => holds(p, n));
  const marked = (test: (mark: string) => boolean) => [...remarked].some(test);
  const own: FileSet = {};
  const gone: string[] = [];
  const made = (name: string, text: string) => { if (text !== files[name] || anew.has(name)) own[name] = text; };

  const recordsDiffer = (p: RecordsPlace & Place) => differs(p.keys, p) || isAnew(p) || (!p.committed && marked((m) => p.marked.some((k) => m.startsWith(`${k}/`))));
  const lost = () => { const [a, b] = [before, after].map((x) => backAgain(x)); return !sameJson(a, b); };
  const removed = layout.places.find((p) => p === REMOVED)! as RecordsPlace & Place;
  // Marks of records that are gone are beside what was removed, so that goes by those records as well.
  const removedDiffers = recordsDiffer(removed) || [RECORDS, SOFTWARE].some(recordsDiffer) || lost();

  let left = marks;
  for (const p of layout.places) {
    if (!isRecords(p)) continue;
    const touched = p === removed ? removedDiffers : p === INTEGRATION ? recordsDiffer(p) || marked(ofIntegration) : recordsDiffer(p);
    // Its marks go no further, whatever it makes of them.
    if (!touched && !(removedDiffers && (p === RECORDS || p === SOFTWARE))) continue;
    const at = prefixOf(p);
    const there = heldBy(p, files);
    const [design, old] = p.committed ? [after.committed as Obj, before.committed as Obj] : [after, before];
    const had: Had = { design: old, remarked: p.committed ? new Set() : remarked, anew: new Set([...anew].flatMap((n) => within(p, n) ?? [])) };
    const done = p.write(design, there, p.committed ? {} : left, had);
    if (!p.committed) left = done.marks;
    for (const [name, text] of Object.entries(done.files)) made(at + name, text);
    for (const name of Object.keys(there)) if (!Object.hasOwn(done.files, name) && !done.still?.some((x) => name.startsWith(x))) gone.push(at + name);
  }

  let main = anew.has(PROJECT_FILE);
  const index: Obj = {};
  const known = new Set(layout.places.flatMap((p) => (!p.committed ? [] : isFolder(p) ? [p.key] : p.keys)));
  const writeFolder = (p: FolderPlace & Place) => {
    const from = p.committed ? [before.committed, after.committed] as [Obj, Obj] : [before, after];
    const [old, list] = from.map((x) => (x[p.key] ?? []) as unknown[]);
    return p.write(list, { records: old, text: (name) => { const n = `${p.folder}/${name}`; return anew.has(n) ? undefined : files[n]; } });
  };
  for (const p of layout.places) {
    if (isRecords(p)) continue;
    if (isFolder(p)) {
      if (!differs([p.key], p) && !isAnew(p)) continue;
      const done = writeFolder(p);
      for (const [name, text] of Object.entries(done.files)) made(`${p.folder}/${name}`, text);
      for (const name of Object.keys(files)) if (holds(p, name) && !Object.hasOwn(done.files, name.slice(p.folder.length + 1))) gone.push(name);
      if (p.index) main = true;
    } else if (p.file === PEOPLE_FILE) {
      const inFiles = new Set<string>(layout.places.flatMap((x) => (isRecords(x) ? x.marked : [])));
      const placed = STORED_KEYS.filter((k) => !OWN_MARKS.has(k));
      if (!marked(ofPeople) && !anew.has(p.file) && !differs(placed.filter((k) => !inFiles.has(k)))) continue;
      made(p.file, writePeople(Object.fromEntries(Object.entries(marks).filter(([k]) => ofPeople(k))), markKeys(after, placed, inFiles)));
    } else if (p.file === PROJECT_FILE) {
      main ||= differs(p.keys);
    } else {
      const from = (p.committed ? after.committed : after) as Obj;
      if (isAbsent(p, from)) { if (files[p.file] !== undefined) gone.push(p.file); continue; }
      const more = p.file === `committed/${PROJECT_FILE}` ? Object.keys({ ...before.committed as Obj, ...from }).filter((k) => !known.has(k)) : [];
      if (!differs([...p.keys, ...more], p) && !anew.has(p.file)) continue;
      made(p.file, write(p.keys.length === 1 ? from[p.keys[0]] : { ...pick(from, p.keys), ...pick(from, more.filter((k) => k in from)) }));
    }
  }
  // What is not known here and has no file any more goes there.
  main ||= gone.some((name) => Object.keys(extras[name] ?? {}).length > 0);
  if (main) {
    for (const p of layout.places) if (isFolder(p) && p.index) index[p.index] = writeFolder(p).index;
    const { keys } = layout.places.filter(isFile).find((p) => p.file === PROJECT_FILE)!;
    own[PROJECT_FILE] = write({ ...formKeys(form), ...pick(after, keys), ...index });
  }

  const some = [...Object.keys(own), ...gone];
  const of = <T,>(all: Record<string, T>): Record<string, T> => Object.fromEntries(some.flatMap((n) => (all[n] === undefined ? [] : [[n, all[n]]])));
  const out = new Map<string, string | null>(gone.map((n) => [n, null]));
  if (some.length) for (const [name, text] of Object.entries(ontoStored(own, of(files), {}, layout, of(extras)))) if (text !== files[name]) out.set(name, text);
  return out;
}

/** The same list, with the records of before wherever they are the same to the letter: in such a file the order of keys is that of the project. */
function sameRecords(key: string, before: unknown, after: unknown): unknown {
  if (!Array.isArray(before) || !Array.isArray(after)) return sameJson(before, after) ? before : after;
  const had = new Map(before.map((x: unknown, i) => [keyOf(key, x) ?? i, x]));
  const next = after.map((x: unknown, i) => { const old = had.get(keyOf(key, x) ?? i); return old !== undefined && sameJson(old, x) ? old : x; });
  return next.length === before.length && next.every((x, i) => x === before[i]) ? before : next;
}

/**
 * The project in `files`, from the one in files of which only `changed` were others. Undefined where all has to be read:
 * when somebody committed or released, something is wrong with a file, or the folder is not settled for what comes out.
 * That last look is what makes this safe: only a project that a whole save would store as these very files is given.
 */
export function readChanged(was: StoredProject, files: FileSet, changed: ReadonlySet<string>, extras: Extras, layout: Layout): { project: StoredProject; extras: Extras } | undefined {
  if (changed.size > FEW) return undefined;
  const before = was as unknown as Obj;
  const places = new Set<Place>();
  for (const name of changed) {
    const p = layout.places.find((x) => holds(x, name));
    // Who committed or released wrote much more, and what can be wrong with it is said when all is read.
    if (!p || p.committed || isFolder(p) || (isFile(p) && files[name] === undefined)) return undefined;
    places.add(p);
  }
  const next: Obj = { ...before };
  const oldMarks = (before.lastChanged ?? {}) as Obj;
  const some = (test: (mark: string) => boolean): Obj => Object.fromEntries(Object.entries(oldMarks).filter(([k]) => test(k)));
  try {
    const valueOf = (name: string): unknown => {
      const file = early(name, files[name]);
      // Such as one with a key twice, which is said when all is read.
      if (!file?.laid) throw new Error(name);
      return file.value;
    };
    let people = places.size ? some(ofPeople) : {};
    const marks: Obj[] = [];
    for (const p of layout.places) {
      if (p.committed || isFolder(p)) continue;
      if (isFile(p)) {
        if (!places.has(p)) continue;
        const value = valueOf(p.file);
        if (p.file === PEOPLE_FILE) people = value as Obj;
        else if (p.keys.length === 1) next[p.keys[0]] = sameRecords(p.keys[0], before[p.keys[0]], value);
        else {
          const held = value as Obj;
          // A release was made, or taken out.
          if (p.file === PROJECT_FILE && !sameJson(held.releases, releasesOf(was, layout))) return undefined;
          for (const k of p.keys) if (k in held) next[k] = sameRecords(k, before[k], held[k]); else if (isOptional(k)) delete next[k]; else return undefined;
        }
        continue;
      }
      if (!places.has(p) && p !== REMOVED) { marks.push(some((k) => p.marked.some((c) => k.startsWith(`${c}/`)) && isThere(before, k))); continue; }
      // Of the records only those collections, as nearly all files of a project are there.
      const folder = (name: string) => (p !== RECORDS ? '' : name === 'unplaced.json' ? 'messages' : name.slice(0, name.indexOf('/')));
      const read = new Set([...changed].flatMap((n) => (holds(p, n) ? [folder(n)] : [])));
      const held: Held[] = [];
      for (const name of Object.keys(files)) {
        const own = within(p, name);
        if (own !== undefined && (p === REMOVED || read.has(folder(own)))) held.push({ name: own, text: files[name], value: changed.has(name) ? valueOf(name) : JSON.parse(files[name].replace(/^\uFEFF/, '')) as unknown });
      }
      const got = p.read(held.sort((a, b) => (a.name < b.name ? -1 : 1)));
      if (got.design.integrationNewer !== undefined) return undefined;
      const keys = p !== RECORDS ? p.keys : [...read].flatMap((f) => (f === 'messages' ? ['messages', 'realizations', 'unplaced'] : [f]));
      for (const k of keys) {
        if (got.design[k] === undefined) { delete next[k]; continue; }
        const d = deltaOf(before[k], got.design[k], k);
        next[k] = before[k] === undefined || !d ? before[k] ?? got.design[k] : withDelta(before[k], d);
      }
      if (p === RECORDS) marks.push(some((k) => RECORDS.marked.some((c) => !keys.includes(c) && k.startsWith(`${c}/`)) && isThere(before, k)));
      marks.push(got.marks);
    }
    const lastChanged = Object.assign({}, people, ...marks) as Obj;
    if (Object.keys(lastChanged).length) next.lastChanged = lastChanged; else delete next.lastChanged;
  } catch {
    return undefined;
  }
  for (const k of Object.keys(next)) if (next[k] !== before[k] && next[k] !== undefined && instanceShapeProblems(k, next[k]).length) return undefined;

  const project = next as unknown as StoredProject;
  const [others, own]: Extras[] = [{ ...extras }, extrasOf(subset(files, [...changed, PROJECT_FILE]), layout)];
  for (const name of changed) { delete others[name]; if (own[name]) others[name] = own[name]; }
  const left = changedFiles({ was, now: project, files, extras: others, layout, anew: changed });
  return left && !left.size ? { project, extras: others } : undefined;
}

const subset = (files: FileSet, names: string[]): FileSet => Object.fromEntries(names.flatMap((n) => (files[n] === undefined ? [] : [[n, files[n]]])));
const releasesOf = (p: StoredProject, layout: Layout) => { const at = layout.places.filter(isFolder).find((x) => x.index); return at?.write(p.baselines, { records: p.baselines, text: () => '' }).index; };
/** Whether the record of a mark is in the project. */
function isThere(project: Obj, mark: string): boolean {
  const [key, id] = [mark.slice(0, mark.indexOf('/')), mark.slice(mark.indexOf('/') + 1)];
  let ids = idsOf.get(project[key] as object);
  if (!ids && Array.isArray(project[key])) idsOf.set(project[key], ids = new Set((project[key] as unknown[]).map((x) => keyOf(key, x))));
  return !!ids?.has(id);
}
const idsOf = new WeakMap<object, Set<string | undefined>>();

/** What is not known here in the files after a save, from what it was before it. */
export function extrasAfter(extras: Extras, target: FileSet, written: Iterable<string>, layout: Layout): Extras {
  const names = [...written];
  const [next, own] = [{ ...extras }, extrasOf(subset(target, [...names, PROJECT_FILE]), layout)];
  for (const name of names) { delete next[name]; if (own[name]) next[name] = own[name]; }
  return next;
}
