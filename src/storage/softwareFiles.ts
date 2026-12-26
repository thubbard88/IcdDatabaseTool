import { keyOf, pairsOf } from '../model/keys';
import { nameOf } from './instanceFiles';
import { oneLine } from './integrationFiles';
import type { Held, Obj, RecordsPlace } from './layout';
import { byPlace, placesFor } from './places';
import { plainText } from './recordFiles';

/**
 * The flight software variables, one file for each LRU, so that two people who each add one, for different LRUs, touch
 * different files:
 *
 *   software/ICD-DEV-0004.json    every variable of one LRU, one on each line
 *
 * The name goes by what the variables refer to, which is the lasting ID of the LRU. So a rename moves nothing, and
 * variables whose LRU is gone, or which two LRUs with one ID share, have a file like all others. Beside a variable are its
 * `place` among all of the project (places.ts) and in `changed` who last changed it.
 */

const FOLDER = 'software';
const OWN = /^software\/(?:ICD(?:[-.][A-Z0-9]+)+|x-[0-9a-f]{24})\.json$/;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
type Mapping = Obj & { device: string };

const ORDER = ['device', 'signalId', 'discreteId', 'subscriptionId', 'frameId', 'port', 'unassigned', 'variable', 'type', 'unit', 'requirement', 'simulation'];
const at = (k: string) => (ORDER.indexOf(k) + 1) || ORDER.length + 1;
const inOrder = (x: Obj): Obj => Object.fromEntries(Object.entries(x).sort(([a], [b]) => at(a) - at(b) || (a < b ? -1 : 1)));

/** Sorted by signal, not by place: what two people add to one LRU is then seldom on neighbouring lines. */
const fileText = ({ mappings, ...more }: Obj): string =>
  `{ "mappings": [\n${(mappings as unknown[]).map(oneLine).join(',\n')}\n]${Object.entries(more).map(([k, v]) => `, ${JSON.stringify(k)}: ${oneLine(v)}`).join('')} }\n`;

const idOf = (m: Obj) => JSON.stringify([m.device, m.signalId ?? m.discreteId, m.subscriptionId ?? '', ...(m.frameId === undefined ? [] : [m.frameId, ...(m.port === undefined ? [] : [m.port])])]);

/** Tells the variables apart. Only damaged data, or a Git merge, has two for one value: the later one gets a number, so that both are kept. */
function named(): (m: Obj) => string {
  const seen = new Map<string, number>();
  return (m) => {
    const id = idOf(m);
    const n = (seen.get(id) ?? 0) + 1;
    seen.set(id, n);
    return n === 1 ? id : `${id}~${n}`;
  };
}

function rowsIn(text: string): Obj[] {
  try {
    const rows = (JSON.parse(plainText(text)) as Obj).mappings;
    return Array.isArray(rows) ? rows.filter((x) => isObj(x) && isObj(x.mapping)) : [];
  } catch {
    return []; // Reading it says what is wrong.
  }
}

export const SOFTWARE: RecordsPlace = {
  records: 'software',
  keys: ['mappings'],
  folders: [FOLDER],
  files: [],
  owns: (name) => OWN.test(name),
  fixed: () => undefined,
  marked: ['mappings'],
  format: (_name, value) => fileText(value as Obj),

  write(design, stored, marks) {
    const left = { ...marks };
    const all = (design.mappings ?? []) as Mapping[];
    const id = named();
    const ids = all.map(id);
    const had = new Map<string, number>();
    const old: Obj[] = [];
    const before = named();
    for (const name of Object.keys(stored).sort()) for (const row of rowsIn(stored[name])) {
      const own = before(row.mapping as Obj);
      if (typeof row.place === 'number') had.set(own, row.place);
      old.push(row.mapping as Obj);
    }
    // One that got its path is the same variable, and stays where it is among the others.
    const now = new Map(all.map((m, i) => [keyOf('mappings', m), ids[i]]));
    const was = new Map(old.map((m) => [keyOf('mappings', m), idOf(m)]));
    for (const [from, to] of pairsOf(old, all)) { const place = had.get(was.get(from)!); if (place !== undefined) had.set(now.get(to)!, place); }
    const places = placesFor(ids, had);
    const rows = new Map<string, { id: string; row: Obj }[]>();
    all.forEach((m, i) => {
      const key = `mappings/${keyOf('mappings', m)}`;
      const mark = left[key];
      delete left[key];
      const name = `${FOLDER}/${nameOf(m.device)}.json`;
      const row = { place: places[i], mapping: inOrder(m), ...(mark === undefined ? {} : { changed: mark }) };
      rows.set(name, [...(rows.get(name) ?? []), { id: ids[i], row }]);
    });
    const files = Object.fromEntries([...rows].map(([name, own]) => [name, fileText({ mappings: own.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map((x) => x.row) })]));
    return { files, marks: left };
  },

  same: () => false,
  known: () => ['mappings'],

  read(held: Held[]) {
    const marks: Obj = {};
    const id = named();
    const all = held.flatMap(({ name, value }) => {
      const rows = isObj(value) ? value.mappings : undefined;
      if (!Array.isArray(rows)) throw new Error(`${name} has no list "mappings".`);
      return rows.map((row: unknown, i) => {
        const where = `${name} at mappings[${i}]`;
        if (!isObj(row)) throw new Error(`${where}: expected an object.`);
        if (typeof row.place !== 'number' || !Number.isFinite(row.place)) throw new Error(`${where}.place: expected a number, which gives the order.`);
        const m = row.mapping;
        if (!isObj(m) || typeof m.device !== 'string') throw new Error(`${where} has no "mapping" that names its LRU.`);
        if (`${FOLDER}/${nameOf(m.device)}.json` !== name) throw new Error(`${where} is a variable of ${m.device}, and does not belong in this file. The variables of an LRU are kept in the file with its ID as the name.`);
        const key = `mappings/${keyOf('mappings', m)}`;
        const when = (x: unknown) => String((x as Obj | undefined)?.at ?? '');
        if (row.changed !== undefined && (marks[key] === undefined || when(row.changed) >= when(marks[key]))) marks[key] = row.changed;
        return { place: row.place, id: id(m), value: m, path: `${where}.mapping` };
      });
    }).sort(byPlace);
    return {
      design: { mappings: all.map((x) => x.value) },
      marks,
      warnings: [],
      where(_key, path) {
        const [, n, rest] = /^\[(\d+)\](.*)$/.exec(path) ?? [];
        return n === undefined ? `${FOLDER}${path && ` at ${path}`}` : `${all[Number(n)].path}${rest}`;
      },
    };
  },
};
