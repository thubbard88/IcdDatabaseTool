import { createHash } from 'node:crypto';
import type { DefinitionRevision, InterfaceRevision, Transmission } from '../core/instances/types';
import { inFixedOrder, sameValue } from './keyOrder';
import type { Obj, RecordsPlace } from './layout';
import { byPlace, placesFor } from './places';
import { intact, plainText, sealed } from './recordFiles';

/**
 * The records that several people add at the same time, one file for each:
 *
 *   definitions/ICD-DEF-0142/R1.json    one revision. Never changed after its release
 *   interfaces/ICD-IFC-0001/R1.json     one revision. The same
 *   devices/ICD-DEV-0004.json           one LRU
 *   messages/ICD-MSG-0142.json          one published instance, with its realizations
 *   subscriptions/ICD-SUB-0142-0004.json
 *   sourceNeeds/ICD-SRC-0611-0009.json  how many sources of a signal one LRU needs. No such folder without one
 *   unplaced.json                       what belongs to no message. Absent when there is nothing
 *
 * Beside the record, a file holds its `place` (places.ts) and in `changed` who
 * last changed it: a list of those in one file would conflict in Git whenever
 * two people add a record each.
 */

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n';
const short = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 24);

/** An ID that the workbench gives is a file name on every disk, also one that takes "a" and "A" for the same. Any other text stands for itself through its checksum. */
export const nameOf = (id: string) => (id.length <= 80 && /^ICD(?:[-.][A-Z0-9]+)+$/.test(id) ? id : `x-${short(id)}`);
const revisionName = (owner: string, id: string) => (id.startsWith(`${owner}-`) && /^R\d{1,15}$/.test(id.slice(owner.length + 1)) ? id.slice(owner.length + 1) : `x-${short(id)}`);

/** Only damaged data has two records with one ID. The later one gets a file of its own all the same, so that nothing is lost before somebody has decided. */
function counted(): (name: string) => string {
  const seen = new Map<string, number>();
  return (name) => { const n = (seen.get(name) ?? 0) + 1; seen.set(name, n); return n === 1 ? name : `${name}~${n}`; };
}

const NAME = String.raw`(?:ICD(?:[-.][A-Z0-9]+)+|x-[0-9a-f]{24})(?:~\d+)?`;
const OWN = new RegExp(String.raw`^(?:(?:devices|messages|subscriptions|sourceNeeds)/${NAME}|(?:definitions|interfaces)/${NAME}/(?:R\d{1,15}|x-[0-9a-f]{24})(?:~\d+)?)\.json$`);
const UNPLACED = 'unplaced.json';

type Rec = { id: string } & Obj;
const FLAT = [['devices', 'device'], ['messages', 'message'], ['subscriptions', 'subscription'], ['sourceNeeds', 'need']] as const;
const REVISED = ['definitions', 'interfaces'] as const;
const WHAT = { definitions: 'a definition', interfaces: 'an interface' };

/** Whether a text is that of a released revision. It is asked of the file and not of the project, so that nothing in memory can talk it out of being released. */
const isReleased = (name: string, text: string) => REVISED.some((k) => name.startsWith(`${k}/`)) && plainText(text).startsWith('{\n  "sum": ');

const PLACE = /^\{\s*(?:"sum": "[0-9a-f]{64}",\s*)?"place": (-?[\d.eE+-]+),(?:\s*"order": (-?[\d.eE+-]+),)?/;
/** What a stored file says of its place and order. The workbench writes them first, so that not all of the text has to be read. */
function placeIn(text: string): { place?: number; order?: number } {
  const found = PLACE.exec(plainText(text));
  if (found) return { place: Number(found[1]), ...(found[2] === undefined ? {} : { order: Number(found[2]) }) };
  try {
    const v = JSON.parse(plainText(text)) as Obj;
    return { ...(typeof v.place === 'number' ? { place: v.place } : {}), ...(typeof v.order === 'number' ? { order: v.order } : {}) };
  } catch {
    return {};
  }
}
const alike = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
const known = (entries: [string, number | undefined][]) => new Map(entries.filter((e): e is [string, number] => e[1] !== undefined));

export const RECORDS: RecordsPlace = {
  records: 'instances',
  keys: ['definitions', 'interfaces', 'devices', 'messages', 'realizations', 'subscriptions', 'sourceNeeds', 'unplaced'],
  folders: ['definitions', 'interfaces', 'devices', 'messages', 'subscriptions', 'sourceNeeds'],
  files: [UNPLACED],
  owns: (name) => name === UNPLACED || OWN.test(name),
  fixed: (name, text) => (isReleased(name, text) ? 'a released revision' : undefined),
  marked: ['definitions', 'interfaces', 'devices', 'messages', 'realizations', 'subscriptions', 'sourceNeeds'],

  write(design, stored, marks, had) {
    const files: Record<string, string> = {};
    const left = { ...marks };
    const mark = (key: string) => { const m = left[key]; delete left[key]; return m === undefined ? {} : { changed: m }; };
    const list = (k: string, of = design) => (of[k] ?? []) as Rec[];
    // Half of a project is mostly what is stored already, and one of two equal texts is let go at once.
    const put = (name: string, text: string) => { files[name] = text === stored[name] ? stored[name] : text; };
    const keep = (name: string) => { files[name] = stored[name]; };

    // What is in here is only for a save that knows what the stored files say.
    const still: string[] = [];
    const written = (at: string) => !!had && [...had.anew].some((n) => n.startsWith(at));
    /** Nothing of these collections is different, and nobody wrote into their files, which begin with `at`. */
    const untouched = (keys: string[], at: string[]) => {
      if (!had || keys.some((k) => design[k] !== had.design[k] || [...had.remarked].some((m) => m.startsWith(`${k}/`))) || at.some(written)) return false;
      still.push(...at);
      return true;
    };
    /** The marks of records that are there, whose files are not made. */
    const drop = (key: string, ids: () => (string | undefined)[]) => {
      let there: Set<string | undefined> | undefined;
      for (const k of Object.keys(left)) if (k.startsWith(`${key}/`) && (there ??= new Set(ids())).has(k.slice(key.length + 1))) delete left[k];
    };

    for (const [key, what] of FLAT) {
      const own = key === 'messages' ? ['messages', 'realizations', 'unplaced'] : [key];
      if (untouched(own, key === 'messages' ? ['messages/', UNPLACED] : [`${key}/`])) {
        drop(key, () => list(key).map((x) => x.id));
        if (key === 'messages') drop('realizations', () => list('realizations').map((x) => x.id));
        continue;
      }
      const namesOf = (xs: Rec[]) => { const name = counted(); return xs.map((x) => `${key}/${name(nameOf(x.id))}.json`); };
      const names = namesOf(list(key));
      const was = had && list(key, had.design);
      const wasNames = was && namesOf(was);
      // The same records in the same order stay in the places that they have.
      const standing = !!wasNames && alike(names, wasNames) && !written(`${key}/`);
      const at = standing ? undefined : known(names.map((n) => [n, stored[n] === undefined ? undefined : placeIn(stored[n]).place]));
      const places = at && placesFor(names, at);
      const placeOf = (i: number) => (places ? places[i] : placeIn(stored[names[i]]).place!);
      const before = was && new Map(was.map((x, i) => [wasNames![i], x]));
      const isStored = (x: Rec, i: number) => !!before && before.get(names[i]) === x && !had!.anew.has(names[i]) && !had!.remarked.has(`${key}/${x.id}`) && (!places || places[i] === at!.get(names[i]));
      if (key !== 'messages') {
        list(key).forEach((x, i) => {
          const changed = mark(`${key}/${x.id}`);
          if (isStored(x, i)) keep(names[i]); else put(names[i], json({ place: placeOf(i), [what]: inFixedOrder(x), ...changed }));
        });
        continue;
      }
      // The first message of an ID counts, as it does everywhere else.
      const holders = (xs: Rec[], by: string[]) => { const of = new Map<string, string>(); xs.forEach((x, i) => { if (!of.has(x.id)) of.set(x.id, by[i]); }); return of; };
      const of = holders(list(key), names);
      const holderIn = (by: Map<string, string>) => (r: Transmission) => by.get(r.messageId) ?? UNPLACED;
      const realizations = list('realizations') as unknown as Transmission[];
      const wasRealizations = was && list('realizations', had!.design) as unknown as Transmission[];
      const holds = holderIn(of);
      const held = holders(was ?? [], wasNames ?? []);
      const counting = counted();
      const ids = realizations.map((r) => counting(r.id));
      const once = new Set(realizations.map((r) => r.id)).size === realizations.length;
      const rowsStand = standing && once && !written(UNPLACED) && wasRealizations!.length === realizations.length && realizations.every((r, i) => { const old = wasRealizations![i]; return r === old || (r.id === old.id && holds(r) === holderIn(held)(old)); });
      const beforeAt = new Map<string, number>();
      const read = new Set<string>();
      const readPlaces = (n: string) => { if (read.has(n)) return; read.add(n); if (stored[n] !== undefined) for (const [id, place] of realizationPlaces(stored[n])) if (!beforeAt.has(id)) beforeAt.set(id, place); };
      if (!rowsStand) for (const n of new Set([...of.values(), UNPLACED])) readPlaces(n);
      const where = rowsStand ? undefined : placesFor(ids, beforeAt);
      const grouped = (all: Transmission[], by: (r: Transmission) => string) => { const out = new Map<string, number[]>(); all.forEach((r, i) => { const n = by(r); const had = out.get(n); if (had) had.push(i); else out.set(n, [i]); }); return out; };
      const rows = grouped(realizations, holds);
      const wasRows = wasRealizations && grouped(wasRealizations, holderIn(held));
      const changed = realizations.map((r) => mark(`realizations/${r.id}`));
      const rowsOf = (n: string) => rows.get(n)?.map((i): Obj => {
        if (rowsStand) readPlaces(n);
        return { place: where ? where[i] : beforeAt.get(ids[i])!, realization: inFixedOrder(realizations[i]), ...changed[i] };
      });
      const rowsStored = (n: string) => {
        const [now, then] = [rows.get(n) ?? [], wasRows?.get(n) ?? []];
        return once && now.length === then.length && now.every((i, k) => realizations[i] === wasRealizations![then[k]] && !had!.remarked.has(`realizations/${realizations[i].id}`) && (!where || where[i] === beforeAt.get(ids[i])));
      };
      list(key).forEach((x, i) => {
        const own = mark(`${key}/${x.id}`);
        if (isStored(x, i) && rowsStored(names[i])) keep(names[i]);
        else put(names[i], json({ place: placeOf(i), [what]: inFixedOrder(x), ...own, realizations: rowsOf(names[i]) ?? [] }));
      });
      const [roles, orphans] = [design.unplaced as unknown[] | undefined, rowsOf(UNPLACED)];
      if (roles || orphans) put(UNPLACED, json({ ...(roles ? { roles: inFixedOrder(roles) } : {}), ...(orphans ? { realizations: orphans } : {}) }));
    }

    type Revised = { id: string; revisions: (DefinitionRevision | InterfaceRevision)[] };
    for (const key of REVISED) {
      const records = list(key) as unknown as Revised[];
      if (untouched([key], [`${key}/`])) { drop(key, () => records.map((x) => (x.revisions.length && !x.revisions.at(-1)!.origin ? x.id : undefined))); continue; }
      const foldersOf = (xs: Revised[]) => { const folder = counted(); return xs.map((x) => `${key}/${folder(nameOf(x.id))}`); };
      const namesIn = (folder: string, x: Revised) => { const name = counted(); return x.revisions.map((r) => `${folder}/${name(revisionName(x.id, r.id))}.json`); };
      const folders = foldersOf(records);
      const storedIn = new Map<string, Map<string, { place?: number; order?: number }>>();
      for (const n of Object.keys(stored)) {
        if (!n.startsWith(`${key}/`)) continue;
        const at = n.slice(0, n.lastIndexOf('/'));
        storedIn.set(at, (storedIn.get(at) ?? new Map()).set(n, placeIn(stored[n])));
      }
      const lowest = (at: string) => { const all = [...(storedIn.get(at)?.values() ?? [])].flatMap((x) => x.place ?? []); return all.length ? Math.min(...all) : undefined; };
      const places = placesFor(folders, known(folders.map((f) => [f, lowest(f)])));
      const was = had && list(key, had.design) as unknown as Revised[];
      const wasIn = was && new Map(foldersOf(was).map((f, i) => [f, was[i]]));
      records.forEach((x, i) => {
        const names = namesIn(folders[i], x);
        const there = storedIn.get(folders[i]);
        const orders = placesFor(names, known(names.map((n) => [n, there?.get(n)?.order])));
        const old = wasIn?.get(folders[i]);
        const oldNames = old && old !== x ? namesIn(folders[i], old) : names;
        const same = old === x && !had!.remarked.has(`${key}/${x.id}`);
        x.revisions.forEach((r, k) => {
          // The mark is about all of it, and goes with the latest revision. One from a library has none, but in
          // people.json: two people who import the same package on two branches so write the same file.
          const changed = k === x.revisions.length - 1 && !r.origin ? mark(`${key}/${x.id}`) : {};
          const at = there?.get(names[k]);
          const isStored = !!old && !had!.anew.has(names[k]) && old.revisions[oldNames.indexOf(names[k])] === r
            // A released one stays as it was made, whatever became of its place and of the others.
            && (r.state === 'released' || (same && at?.place === places[i] && at?.order === orders[k]));
          if (isStored) { keep(names[k]); return; }
          const body = { place: places[i], order: orders[k], of: x.id, revision: inFixedOrder(r), ...changed };
          put(names[k], r.state === 'released' ? sealed(body) : json(body));
        });
      });
    }
    return { files, marks: left, still };
  },

  same(name, stored, next) {
    if (!isReleased(name, stored)) return false;
    // Who changed something about its later revisions, and its place among others, are no reason to touch a released one.
    const content = (text: string) => { const { of, revision } = JSON.parse(plainText(text)) as Obj; return [of, revision]; };
    return sameValue(content(next), content(stored));
  },
  known: (name) => (name === UNPLACED ? ['roles', 'realizations'] : REVISED.some((k) => name.startsWith(`${k}/`)) ? ['sum', 'place', 'order', 'of', 'revision', 'changed'] : ['place', 'device', 'message', 'subscription', 'need', 'realizations', 'changed']),

  read(held) {
    const design: Obj = {};
    const marks: Obj = {};
    const warnings: string[] = [];
    const paths: Record<string, string[]> = {};
    const revisionPaths: Record<string, string[][]> = {};
    const take = (key: string, m: unknown) => {
      if (m === undefined) return;
      const [was, now] = [marks[key], m].map((x) => String((x as Obj | undefined)?.at ?? ''));
      if (marks[key] === undefined || now >= was) marks[key] = m;
    };
    const object = (name: string, value: unknown): Obj => { if (!isObj(value)) throw new Error(`${name} must hold an object.`); return value; };
    const number = (name: string, v: Obj, key: string): number => {
      if (typeof v[key] !== 'number' || !Number.isFinite(v[key])) throw new Error(`${name} at ${key}: expected a number, which gives the order.`);
      return v[key];
    };
    const record = (name: string, v: Obj, key: string): Rec => {
      const x = v[key];
      if (!isObj(x)) throw new Error(`${name} has no "${key}".`);
      if (typeof x.id !== 'string' || x.id === '') throw new Error(`${name} at ${key}.id: expected non-empty text.`);
      return x as Rec;
    };
    const base = (name: string) => name.slice(name.lastIndexOf('/') + 1, -'.json'.length).replace(/~\d+$/, '');
    const misnamed = (name: string, id: string) => new Error(`${name} does not hold the record it is named after, but ${id}. A record is kept in the file with its ID as the name.`);

    const realizations: { place: number; id: string; value: unknown; path: string }[] = [];
    const takeRealizations = (name: string, v: Obj) => {
      if (v.realizations === undefined) return;
      if (!Array.isArray(v.realizations)) throw new Error(`${name} at realizations: expected a list.`);
      v.realizations.forEach((x: unknown, i) => {
        const at = `${name} at realizations[${i}]`;
        if (!isObj(x)) throw new Error(`${at}: expected an object.`);
        if (typeof x.place !== 'number' || !Number.isFinite(x.place)) throw new Error(`${at}.place: expected a number, which gives the order.`);
        if (!isObj(x.realization) || typeof x.realization.id !== 'string') throw new Error(`${at} has no "realization" with an "id".`);
        realizations.push({ place: x.place, id: x.realization.id, value: x.realization, path: `${at}.realization` });
        take(`realizations/${x.realization.id}`, x.changed);
      });
    };

    for (const [key, what] of FLAT) {
      const all = held.filter((h) => h.name.startsWith(`${key}/`)).map(({ name, value }) => {
        const v = object(name, value);
        const x = record(name, v, what);
        if (nameOf(x.id) !== base(name)) throw misnamed(name, x.id);
        take(`${key}/${x.id}`, v.changed);
        if (key === 'messages') takeRealizations(name, v);
        return { place: number(name, v, 'place'), id: name, value: x };
      }).sort(byPlace);
      // A project without a need has no list of them.
      if (all.length || key !== 'sourceNeeds') design[key] = all.map((x) => x.value);
      paths[key] = all.map((x) => `${x.id} at ${what}`);
    }
    const loose = held.find((h) => h.name === UNPLACED);
    if (loose) {
      const v = object(UNPLACED, loose.value);
      if (v.roles !== undefined) design.unplaced = v.roles;
      takeRealizations(UNPLACED, v);
    }
    realizations.sort(byPlace);
    design.realizations = realizations.map((x) => x.value);
    paths.realizations = realizations.map((x) => x.path);

    for (const key of REVISED) {
      const folders = new Map<string, { id: string; place: number; revisions: { place: number; id: string; value: Obj }[] }>();
      for (const { name, text, value } of held.filter((h) => h.name.startsWith(`${key}/`))) {
        const v = object(name, value);
        const r = record(name, v, 'revision');
        const folder = name.split('/')[1];
        if (typeof v.of !== 'string' || nameOf(v.of) !== folder.replace(/~\d+$/, '')) throw new Error(`${name} at of: expected the ID of ${WHAT[key]}, the one that the folder is named after.`);
        if (revisionName(v.of, r.id) !== base(name)) throw misnamed(name, r.id);
        if ((r.state === 'released') !== isReleased(name, text)) throw new Error(`${name} at revision.state: a revision is released in the workbench, which seals the file with a checksum. This one ${r.state === 'released' ? 'has none' : 'has one, but is not released'}. Put back the version from Git.`);
        if (r.state === 'released' && !intact(text)) warnings.push(`${name} has been changed since it was released, and a released revision never is. Put back the version from Git.`);
        const own = folders.get(folder) ?? { id: v.of, place: Infinity, revisions: [] };
        folders.set(folder, own);
        own.place = Math.min(own.place, number(name, v, 'place'));
        own.revisions.push({ place: number(name, v, 'order'), id: name, value: r });
        take(`${key}/${v.of}`, v.changed);
      }
      const all = [...folders].map(([folder, x]) => ({ ...x, record: x.id, id: `${key}/${folder}` })).sort(byPlace);
      for (const x of all) x.revisions.sort(byPlace);
      design[key] = all.map((x) => ({ id: x.record, revisions: x.revisions.map((r) => r.value) }));
      revisionPaths[key] = all.map((x) => x.revisions.map((r) => `${r.id} at revision`));
    }

    return {
      design, marks, warnings,
      where(key, path) {
        const [, n, rest] = /^\[(\d+)\](.*)$/.exec(path) ?? [];
        if (key === 'unplaced') return `${UNPLACED} at roles${path}`;
        if (n === undefined) return `${key}${path && ` at ${path}`}`;
        if (!revisionPaths[key]) return `${paths[key][Number(n)]}${rest}`;
        const [, k, below] = /^\.revisions\[(\d+)\](.*)$/.exec(rest) ?? [];
        return k === undefined ? `${revisionPaths[key][Number(n)][0]}, its definition${rest}` : `${revisionPaths[key][Number(n)][Number(k)]}${below}`;
      },
    };
  },
};

/** Places of the realizations in a stored file, by ID, with a later one of the same ID counted as in `write`. */
function realizationPlaces(text: string): [string, number][] {
  try {
    const all = (JSON.parse(plainText(text)) as { realizations?: { place?: unknown; realization?: { id?: unknown } }[] }).realizations ?? [];
    const own = counted();
    return all.flatMap((x): [string, number][] => (typeof x?.place === 'number' && typeof x.realization?.id === 'string' ? [[own(x.realization.id), x.place]] : []));
  } catch {
    return [];
  }
}
