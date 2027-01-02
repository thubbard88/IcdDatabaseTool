import { createHash } from 'node:crypto';
import { RECORDS } from './instanceFiles';
import type { Obj, RecordsPlace } from './layout';
import { plainText } from './recordFiles';
import { SOFTWARE } from './softwareFiles';

/**
 * What was taken out of the project, so that its ID is never given out again
 * (`removedIds`), and who took it out where the record had its mark in a file
 * of its own, which is gone with it:
 *
 *   removed/4f0c1f9e2ab7d6305c1be8a4.json    what one save took out
 *
 * One list would conflict in Git whenever two branches each remove something.
 * A file here is only ever added or removed as a whole, and is named by its
 * content, so two branches cannot change the same one. All of them together
 * count, and one entry may be in several.
 */

type Entries = Record<string, unknown>;
interface Group { ids: Entries; changed: Entries }

const FOLDER = 'removed';
const OWN = new RegExp(`^${FOLDER}/[0-9a-f]{24}\\.json$`);
/** From here on small files are put together. */
export const MANY_REMOVED = 40;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const some = (x: Entries) => Object.keys(x).length > 0;
const json = ({ ids, changed }: Group) => JSON.stringify({ ...(some(ids) ? { ids } : {}), ...(some(changed) ? { changed } : {}) }, null, 2) + '\n';
const nameOf = (text: string) => `${FOLDER}/${createHash('sha256').update(text).digest('hex').slice(0, 24)}.json`;
const without = (from: Entries, held: Entries): Entries => Object.fromEntries(Object.entries(from).filter(([k]) => !Object.hasOwn(held, k)));

const groupIn = (value: unknown): Group | undefined => {
  if (!isObj(value)) return undefined;
  const { ids = {}, changed = {} } = value;
  return isObj(ids) && isObj(changed) ? { ids, changed } : undefined;
};
const storedGroup = (text: string): Group | undefined => {
  try { return groupIn(JSON.parse(plainText(text))); } catch { return undefined; }
};

/** Collections whose records are looked for by an ID that was removed. */
const HOLDERS = ['signals', 'definitions', 'interfaces', 'messages', 'devices', 'buses', 'realizations', 'deviceTypes', 'blocks', 'blockTypes'] as const;

/** Records that are noted as removed, and are there: brought back in the workbench, or by the way a Git merge was settled. */
export function backAgain(project: Obj): string[] {
  const removed = project.removedIds;
  if (!isObj(removed) || !some(removed)) return [];
  return HOLDERS.flatMap((k) => (Array.isArray(project[k]) ? project[k] : []) as unknown[]).flatMap((x) => (isObj(x) && typeof x.id === 'string' && Object.hasOwn(removed, x.id) ? [x.id] : []));
}

/** What a message is made of. A signal, an LRU or a bus is there without it. */
const PARTS = ['definitions', 'interfaces', 'messages', 'realizations', 'subscriptions'];

/** What was removed together with these records, belongs to them, and is not back. It is known from the commit that removed them, or is still in the committed design. */
export function stillRemoved(project: Obj, back: readonly string[]): string[] {
  const listed = (d: unknown, k: string): Obj[] => { const all = isObj(d) ? d[k] : undefined; return Array.isArray(all) ? all.filter(isObj) : []; };
  const there = new Set(PARTS.flatMap((k) => listed(project, k).map((x) => x.id)));
  const gone = new Map<unknown, string>(PARTS.flatMap((k) => listed(project.committed, k).map((x) => [x.id, JSON.stringify(x)] as const)));
  for (const h of listed(project, 'history')) {
    const removed = listed(h, 'changes').filter((c) => Array.isArray(c.path) && c.path.length === 2 && c.after === undefined && isObj(c.before));
    if (!removed.some((c) => back.includes(String((c.path as unknown[])[1])))) continue;
    for (const c of removed) { const [k, id] = c.path as string[]; if (PARTS.includes(k)) gone.set(id, JSON.stringify(c.before)); }
  }
  for (const id of there) gone.delete(id);
  const text = new Map<unknown, string>(PARTS.flatMap((k) => listed(project, k)).filter((x) => back.includes(String(x.id))).map((x) => [x.id, JSON.stringify(x)]));
  // A revision is named by its own ID, which begins with that of its definition.
  const names = (a: string, id: unknown) => new RegExp(`"${String(id).replace(/[^\w-]/g, '\\$&')}(?:-R\\w+)?"`).test(a);
  const out: string[] = [];
  for (let size = -1; size !== out.length;) {
    size = out.length;
    for (const [id, value] of gone) if (!text.has(id) && [...text].some(([x, other]) => names(value, x) || names(other, id))) { text.set(id, value); out.push(String(id)); }
  }
  return out;
}

/**
 * Puts small files together, so that there are never many. Both branches may do
 * so with the same files. Git then sees them removed twice, which merges, as
 * long as none makes up half of the new file: it would take that for a rename,
 * and stop at two different ones.
 */
function together(files: Record<string, string>): Record<string, string> {
  const all = Object.entries(files).sort(([a, x], [b, y]) => x.length - y.length || (a < b ? -1 : 1));
  if (all.length <= MANY_REMOVED) return files;
  let [sum, take] = [0, 0];
  all.forEach(([, text], i) => { if (text.length <= sum * 0.6) take = i + 1; sum += text.length; });
  if (!take) return files;
  const groups = all.slice(0, take).map(([, text]) => storedGroup(text)!);
  const text = json({ ids: Object.assign({}, ...groups.map((g) => g.ids)) as Entries, changed: Object.assign({}, ...groups.map((g) => g.changed)) as Entries });
  return { ...Object.fromEntries(all.slice(take)), [nameOf(text)]: text };
}

/** `kept` are the collections whose records have their mark in a file of their own. */
const removedOf = (kept: readonly string[]): RecordsPlace => ({
  records: 'removed',
  keys: ['removedIds'],
  folders: [FOLDER],
  files: [],
  owns: (name) => OWN.test(name),
  fixed: () => undefined,
  marked: [],

  /** `marks` are those that no record took. One of a record that would have it in its own file is about one that is gone. */
  write(project, stored, marks) {
    const back = new Set(backAgain(project));
    const ids = Object.fromEntries(Object.entries((project.removedIds ?? {}) as Entries).filter(([id]) => !back.has(id)));
    const isGone = (key: string) => kept.some((k) => key.startsWith(`${k}/`));
    const changed = Object.fromEntries(Object.entries(marks).filter(([k]) => isGone(k)));
    const files: Record<string, string> = {};
    const left: Group = { ids, changed };
    const holds = (part: Entries, all: Entries) => Object.entries(part).every(([k, v]) => Object.hasOwn(all, k) && JSON.stringify(all[k]) === JSON.stringify(v));
    for (const name of Object.keys(stored).sort()) {
      const group = storedGroup(stored[name]);
      if (!group || !holds(group.ids, ids) || !holds(group.changed, changed) || (!some(group.ids) && !some(group.changed))) continue;
      files[name] = json(group);
      left.ids = without(left.ids, group.ids);
      left.changed = without(left.changed, group.changed);
    }
    if (some(left.ids) || some(left.changed)) { const text = json(left); files[nameOf(text)] = text; }
    return { files: together(files), marks: Object.fromEntries(Object.entries(marks).filter(([k]) => !isGone(k))) };
  },
  same: () => false,
  known: () => ['ids', 'changed'],

  read(held) {
    const all: Group = { ids: {}, changed: {} };
    const from = new Map<string, string>();
    for (const { name, value } of held) {
      const group = groupIn(value);
      if (!group) throw new Error(`${name}: expected an object with "ids" and "changed", each an object.`);
      for (const [id, what] of Object.entries(group.ids)) { all.ids[id] = what; from.set(id, name); }
      for (const [key, mark] of Object.entries(group.changed)) {
        const at = (m: unknown) => String((m as Obj | undefined)?.at ?? '');
        if (!Object.hasOwn(all.changed, key) || at(mark) >= at(all.changed[key])) all.changed[key] = mark;
      }
    }
    return {
      design: { removedIds: all.ids }, marks: all.changed, warnings: [],
      where: (_key, path) => { const id = Object.keys(all.ids).find((x) => path === x || path === `.${x}` || path.startsWith(`${x}.`)); return id ? `${from.get(id)} at ids.${id}` : `${FOLDER} at ${path}`; },
    };
  },
});

/** Up to format 4 the software variables had their marks in people.json. */
export const REMOVED_4 = removedOf(RECORDS.marked);
export const REMOVED = removedOf([...RECORDS.marked, ...SOFTWARE.marked]);
