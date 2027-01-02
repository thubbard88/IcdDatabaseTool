import { blocksInOrder } from '../core/stored/blocksInOrder';
import { nameOf } from './instanceFiles';
import { oneLine } from './integrationFiles';
import type { Obj, RecordsPlace } from './layout';

/**
 * The software of a project (docs/design/software-blocks.md):
 *
 *   blocks/ICD-BLK-100001.json        one block, with its ports and its chart or logic
 *   block-types/ICD-BTY-100001.json   one type
 *   block-places.json                 where the blocks are drawn
 *
 * Lists are by ID, so a file says no place among the others. Who last changed a block is in people.json and not here: two
 * people who change two ports of one block would otherwise always meet at that line.
 *
 * Git merges line by line, and takes one line from each of two people. Where several fields say one thing together, that
 * would be something that nobody entered. So those are written on one line, and Git stops where both changed one of them.
 *
 * Of an entry in a list, such as a port, all fields stand on the one line below its ID. With a line for each, Git takes an
 * entry that somebody put in the place of another one for the same entry with a new ID, and gives it what somebody else
 * changed in the one that is gone. Next to the line of the ID it stops. What two people change in two entries still merges.
 * The description says why and not what, so it stands apart from the other fields: on the line of the ID. On a line of its own,
 * wherever that is, Git gives it to another entry, or brings back an entry that somebody removed, without a word.
 */

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** How an object is laid out: its fields in their order, those that share a line, those with a value on one line, and how the objects in the others are. Of an `entry` of a list, all but the ID, the description of an `explained` one beside it, and what is `inside` is on one line. */
interface Shape { order: readonly string[]; entry?: true; explained?: true; together?: readonly (readonly string[])[]; whole?: readonly string[]; inside?: Record<string, Shape> }
const split = (words: string) => words.split(' ');
const entry = (fields: string | string[], inside?: Record<string, Shape>): Shape => ({ order: typeof fields === 'string' ? split(fields) : fields, entry: true, ...(inside ? { inside } : {}) });
/** One that says why it is as it is. */
const explained = (...of: Parameters<typeof entry>): Shape => { const made = entry(...of); return { ...made, order: ['id', 'description', ...made.order.slice(1)], explained: true }; };

const REQUIREMENT = entry('id title url');
const ACTION = entry('id port value unit');
const BINDING = split('id lru signal message discrete');
const BLOCK: Shape = {
  order: split('id name kind description parent lrus rateHz startStep order source ports chart logic lowLevel highLevel'), together: [['rateHz', 'startStep']],
  // Who runs it is one value as well.
  whole: ['lrus'],
  inside: {
    source: { order: ['form', 'path', 'symbol', 'target'] }, lowLevel: REQUIREMENT, highLevel: REQUIREMENT,
    // A binding has the ID of its port in its own, so with that on the same line no other can take its place.
    ports: explained('id name place direction type initial from delayed rateChange calls call optional passesOn icd', { icd: { order: BINDING, together: [BINDING] } }),
    chart: { order: split('start states transitions'), inside: { states: explained('id name outer start entry during exit', { entry: ACTION, during: ACTION, exit: ACTION }), transitions: explained('id from to condition units order') } },
    logic: { order: ['elements'], inside: { elements: explained(['id', 'name', 'kind', 'inputs', 'op', 'value', 'tolerance', 'type', 'start', 'wins', 'edge', 'time', 'from']) } },
  },
};
const EXISTING = ['header', 'cppName', 'target', 'initial'];
const TYPE: Shape = {
  order: [...split('id name kind description base'), ...EXISTING, 'members', 'values'], together: [EXISTING],
  inside: { members: entry('id name place type initial'), values: entry('id name place number description') },
};
/** Fields of any name, each on its line. */
const ANY: Shape = { order: [] };

/** A value on one line, with its keys by the alphabet, but a number before its unit. */
const inline = (v: unknown): string => oneLine(ordered(v));
const ordered = (v: unknown): unknown => (Array.isArray(v) ? v.map(ordered) : isObj(v) ? Object.fromEntries(Object.keys(v).sort((a, b) => Number(b === 'value') - Number(a === 'value') || (a < b ? -1 : 1)).map((k) => [k, ordered(v[k])])) : v);

function laidOut(v: unknown, shape: Shape | undefined, indent: string): string {
  const deeper = `${indent}  `;
  if (!shape) return inline(v);
  if (Array.isArray(v)) return v.length ? `[\n${v.map((x) => deeper + laidOut(x, shape, deeper)).join(',\n')}\n${indent}]` : '[]';
  if (!isObj(v)) return inline(v);
  const at = (k: string) => (shape.order.indexOf(k) + 1) || shape.order.length + 1;
  const keys = Object.keys(v).filter((k) => v[k] !== undefined).sort((a, b) => at(a) - at(b) || (a < b ? -1 : 1));
  if (!keys.length) return '{}';
  const done = new Set<string>();
  const withId = (k: string) => k === 'id' || (!!shape.explained && k === 'description');
  const onOne = (k: string) => (!shape.entry || shape.inside?.[k] ? undefined : keys.filter((x) => withId(x) === withId(k) && !shape.inside?.[x]));
  const lines: string[] = [];
  for (const k of keys) {
    if (done.has(k)) continue;
    const group = onOne(k) ?? shape.together?.find((g) => g.includes(k));
    const own = group ? keys.filter((x) => group.includes(x)) : [k];
    for (const x of own) done.add(x);
    // What is not known here is laid out as everywhere else.
    const inside = (x: string) => (group || shape.whole?.includes(x) ? undefined : shape.inside?.[x] ?? (shape.order.includes(x) ? undefined : ANY));
    lines.push(deeper + own.map((x) => `${JSON.stringify(x)}: ${laidOut(v[x], inside(x), deeper)}`).join(', '));
  }
  return `{\n${lines.join(',\n')}\n${indent}}`;
}

const KINDS = [
  { key: 'blocks', folder: 'blocks', what: 'block', shape: BLOCK, own: /^blocks\/ICD-BLK-\d{6}(?:~\d+)?\.json$/ },
  { key: 'blockTypes', folder: 'block-types', what: 'type', shape: TYPE, own: /^block-types\/ICD-BTY-\d{6}(?:~\d+)?\.json$/ },
] as const;
const kindOf = (name: string) => KINDS.find((k) => name.startsWith(`${k.folder}/`))!;
const fileText = (name: string, value: unknown): string => { const { what, shape } = kindOf(name); return `${laidOut(value, { order: [what], inside: { [what]: shape } }, '')}\n`; };

export const BLOCKS: RecordsPlace = {
  records: 'blocks',
  keys: KINDS.map((k) => k.key),
  folders: KINDS.map((k) => k.folder),
  files: [],
  owns: (name) => KINDS.some((k) => k.own.test(name)),
  fixed: () => undefined,
  marked: [],
  format: fileText,

  write(design, _stored, marks) {
    const own = blocksInOrder({ blocks: design.blocks, blockTypes: design.blockTypes } as Parameters<typeof blocksInOrder>[0]) as Obj;
    const files: Record<string, string> = {};
    for (const { key, folder, what } of KINDS) for (const x of (own[key] ?? []) as (Obj & { id: string })[]) {
      // Only damaged data has two records with one ID. Both are kept until somebody has decided.
      let name = `${folder}/${nameOf(x.id)}.json`;
      for (let n = 2; files[name] !== undefined; n++) name = `${folder}/${nameOf(x.id)}~${n}.json`;
      files[name] = fileText(name, { [what]: x });
    }
    return { files, marks };
  },

  same: () => false,
  known: (name) => [kindOf(name).what],

  read(held) {
    const design: Obj = {};
    const paths: Record<string, string[]> = {};
    for (const { key, folder, what } of KINDS) {
      const all = held.filter((h) => h.name.startsWith(`${folder}/`)).sort((a, b) => (a.name < b.name ? -1 : 1)).map(({ name, value }) => {
        if (!isObj(value)) throw new Error(`${name} must hold an object.`);
        const x = value[what];
        if (!isObj(x)) throw new Error(`${name} has no "${what}".`);
        if (typeof x.id !== 'string' || x.id === '') throw new Error(`${name} at ${what}.id: expected non-empty text.`);
        if (`${folder}/${x.id}.json` !== name.replace(/~\d+\.json$/, '.json')) throw new Error(`${name} does not hold the record it is named after, but ${x.id}. A record is kept in the file with its ID as the name.`);
        return { name, x };
      });
      // A project without any has no list of them.
      if (all.length) design[key] = all.map((h) => h.x);
      paths[key] = all.map((h) => `${h.name} at ${what}`);
    }
    return {
      design, marks: {}, warnings: [],
      where(key, path) {
        const [, n, rest] = /^\[(\d+)\](.*)$/.exec(path) ?? [];
        return n === undefined ? `${KINDS.find((k) => k.key === key)?.folder ?? key}${path && ` at ${path}`}` : `${paths[key][Number(n)]}${rest}`;
      },
    };
  },
};

/* ---------- Where they are drawn ---------- */

export const PLACES_FILE = 'block-places.json';
/** Always last, so that no other line ever gains or loses a comma. */
const END = '~end';
const WHOLE = /^("(?:[^"\\]|\\.)*"):\s*(\{.*\}|null),?$/;
const KEY = /^("(?:[^"\\]|\\.)*"):$/;
const PLACE = /^(\{.*\}|null),?$/;
const MARKER = /^(<{7}|\|{7}|={7}|>{7})( |$)/;

/** What the file holds, as the checks of a file go by it. `partly`: something in it could not be read, and is left out. */
interface PlacesRead { places: Record<string, unknown>; partly?: true }

/** The form of people.json: a line with the key, which stays, and a line with the place. So what two people move never touches. */
function placesText({ places }: PlacesRead): string {
  const keys = Object.keys(places).sort();
  return `{\n${keys.map((k) => `  ${JSON.stringify(k)}:\n    ${inline(places[k])},\n`).join('')}  ${JSON.stringify(END)}: null\n}\n`;
}

const isPlace = (v: unknown): v is { x: number; y: number } => isObj(v) && Number.isFinite(v.x) && Number.isFinite(v.y);
/** A box by the block that it is drawn in. */
const isKey = (k: string) => /^[^/]+\/[^/]+$/.test(k);

/** Reads the file whatever a merge did to it, also with the lines of Git in it, and takes the later place of a box. It never throws: a place is nothing to keep a project closed for. */
export function readPlaces(text: string): PlacesRead {
  const places: Record<string, unknown> = {};
  let partly = false;
  const take = (k: string, v: unknown) => { if (k === END && v === null) return; if (isKey(k) && isPlace(v)) places[k] = v; else partly = true; };
  const plain = text.replace(/^\uFEFF/, '');
  let key: string | undefined;
  for (const line of plain.split('\n').map((x) => x.trim())) {
    if (!line || line === '{' || line === '}' || MARKER.test(line)) continue;
    const [whole, start, own] = [WHOLE.exec(line), KEY.exec(line), PLACE.exec(line)];
    try {
      if (whole) { take(JSON.parse(whole[1]) as string, JSON.parse(whole[2])); key = undefined; }
      else if (start) key = JSON.parse(start[1]) as string;
      // Of two places between the lines of Git both belong to the key above them.
      else if (own && key !== undefined) take(key, JSON.parse(own[1]));
      else partly = true;
    } catch { partly = true; }
  }
  if (!partly) return { places };
  // An editor may have laid it out in another way.
  try {
    const all = JSON.parse(plain) as unknown;
    if (isObj(all) && Object.entries(all).every(([k, v]) => (k === END ? v === null : isKey(k) && isPlace(v)))) return { places: Object.fromEntries(Object.entries(all).filter(([k]) => k !== END)) };
  } catch { /* What could be read line by line. */ }
  return { places, partly: true };
}

export const BLOCK_PLACES: RecordsPlace = {
  records: 'blockPlaces',
  keys: ['blockPlaces'],
  folders: [],
  files: [PLACES_FILE],
  owns: (name) => name === PLACES_FILE,
  fixed: () => undefined,
  marked: [],
  format: (_name, value) => placesText(value as PlacesRead),

  write(project, _stored, marks) {
    const all = (project.blockPlaces ?? []) as { id: string; at: Record<string, unknown> }[];
    const places = Object.fromEntries(all.flatMap(({ id, at }) => Object.entries(at).map(([k, v]) => [`${id}/${k}`, v])));
    const files: Record<string, string> = Object.keys(places).length ? { [PLACES_FILE]: placesText({ places }) } : {};
    return { files, marks };
  },
  same: () => false,
  known: () => ['places', 'partly'],

  read(held) {
    const { places, partly } = (held[0]?.value ?? { places: {} }) as PlacesRead;
    const by = new Map<string, [string, unknown][]>();
    for (const k of Object.keys(places).sort()) { const [id, box] = k.split('/'); const held = by.get(id); if (held) held.push([box, places[k]]); else by.set(id, [[box, places[k]]]); }
    return {
      design: by.size ? { blockPlaces: [...by].map(([id, at]) => ({ id, at: Object.fromEntries(at) })) } : {}, marks: {},
      warnings: partly ? [`${PLACES_FILE} could not be read in full. It says only where the blocks are drawn. Those without a place are arranged anew, and the next save writes the file properly.`] : [],
      where: (_key, path) => `${PLACES_FILE}${path && ` at ${path}`}`,
    };
  },
};
