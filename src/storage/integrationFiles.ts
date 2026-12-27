import type { Configuration, SignalBinding, SymbolList, Target } from '../core/model/types';
import { BUILT_IN_TARGETS, byId, INTEGRATION_KEYS, saysPath } from '../core/bindings/data';
import type { Held, Obj, RecordsPlace } from './layout';
import { plainText } from './recordFiles';

/**
 * Integration data in a folder: section 6 of docs/design/signal-bindings.md, and docs/data-format.md. A format of its
 * own beside that of the folder, in integration/integration.json. One that is newer than is known here is neither
 * read, written nor removed, and the design opens all the same.
 */

export const INTEGRATION_FORMAT = 3;
/** The format of a folder that holds a list of names (issue 339). Versions that know 2 say that it is newer. */
export const SYMBOLS_FORMAT = 3;
/** The format that these bindings need: 2 once one says a path, says that it has none, or is for a discrete. Versions up to 0.0.28 know 1, and would take two paths for one value. */
export const needed = (bindings: readonly object[], lists = false): number => (lists ? SYMBOLS_FORMAT : bindings.some(saysPath) ? 2 : 1);
/** The text that says the format, with what else it holds. It rises to what the bindings need, and never goes back. */
export function markerFor(stored: string | undefined, bindings: readonly object[], write: (x: Obj) => string = json, lists = false): string {
  const least = needed(bindings, lists);
  if (stored === undefined) return write({ format: least });
  const held = JSON.parse(plainText(stored)) as Obj;
  return (held.format as number) < least ? write({ ...held, format: least }) : plainText(stored);
}
const MARKER = 'integration/integration.json';
const TARGET = /^integration\/targets\/(ICD-TGT-\d+)\.json$/;
const BINDINGS = /^integration\/bindings\/(ICD-TGT-\d+)\/(ICD-DEV-\d+)\.json$/;
const CONFIGURATION = /^integration\/configurations\/(ICD-CFG-\d+)\.json$/;
const SYMBOLS = /^integration\/symbols\/(ICD-TGT-\d+)\.json$/;
export const isSymbolsFile = (name: string): boolean => SYMBOLS.test(name);
export const isIntegrationFile = (name: string): boolean => name === MARKER || TARGET.test(name) || BINDINGS.test(name) || CONFIGURATION.test(name) || isSymbolsFile(name);

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n';

/** JSON on one line, with spaces for people. */
export function oneLine(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(oneLine).join(', ')}]`;
  if (!isObj(v)) return JSON.stringify(v ?? null);
  const all = Object.entries(v).filter(([, x]) => x !== undefined);
  return all.length ? `{ ${all.map(([k, x]) => `${JSON.stringify(k)}: ${oneLine(x)}`).join(', ')} }` : '{}';
}
/** Bindings are one on each line, so that Git merges what two people add, and a conflict is about one binding. */
const bindingsText = ({ signalBindings, ...more }: Obj): string => linesText('signalBindings', signalBindings, more);
const linesText = (key: string, list: unknown, more: Obj): string =>
  `{ "${key}": [\n${(list as unknown[]).map(oneLine).join(',\n')}\n]${Object.entries(more).map(([k, v]) => `, ${JSON.stringify(k)}: ${oneLine(v)}`).join('')} }\n`;
/** A list of names, one on each line too. */
const symbolsText = ({ symbols, ...more }: Obj): string => linesText('symbols', symbols, more);

/** The format a folder's integration data says it has, when that is one from a newer version. */
function newerFormat(stored: Record<string, string>): number | undefined {
  const text = stored[MARKER];
  if (text === undefined) return undefined;
  try {
    const format = (JSON.parse(text.replace(/^\uFEFF/, '')) as Obj).format;
    return typeof format === 'number' && Number.isInteger(format) && format > INTEGRATION_FORMAT ? format : undefined;
  } catch {
    return undefined; // Reading it says what is wrong.
  }
}

const KINDS = { targets: 'software endpoint', signalBindings: 'signal binding', configurations: 'configuration', symbolLists: 'list of names' } as const;
const FIELDS = {
  target: ['id', 'key', 'name', 'kind', 'names', 'place', 'description', 'adapter', 'retired', 'changed'],
  configuration: ['id', 'name', 'default', 'lrus', 'observers', 'changed'],
  symbols: ['id', 'file', 'read', 'symbols', 'changed'],
};
/** The fields of a record in the order in which the design lists them, then the rest. */
const ORDER = ['id', 'key', 'name', 'kind', 'names', 'place', 'device', 'signalId', 'subscriptionId', 'frameId', 'port', 'unassigned', 'discreteId', 'field', 'path', 'type', 'unit', 'conversion', 'requirement', 'note', 'optional', 'point', 'via', 'sample', 'alternates', 'default', 'lrus', 'observers', 'description', 'adapter', 'retired'];
const at = (k: string) => (ORDER.indexOf(k) + 1) || ORDER.length + 1;
const inOrder = (x: object): Obj => Object.fromEntries(Object.entries(x).sort(([a], [b]) => at(a) - at(b) || (a < b ? -1 : 1)));
const mine = (key: string) => (INTEGRATION_KEYS as readonly string[]).includes(key.split('/')[0]);

export const INTEGRATION: RecordsPlace = {
  records: 'integration',
  keys: INTEGRATION_KEYS,
  folders: ['integration/targets', 'integration/bindings', 'integration/configurations', 'integration/symbols'],
  files: [MARKER],
  owns: isIntegrationFile,
  fixed: () => undefined,
  marked: [...INTEGRATION_KEYS],
  frozen: (stored) => (newerFormat(stored) === undefined ? undefined : [MARKER]),
  format: (name, value) => (BINDINGS.test(name) ? bindingsText(value as Obj) : SYMBOLS.test(name) ? symbolsText(value as Obj) : json(value)),

  write(project, stored, marks) {
    // A record has its mark in its file. That of one that was removed goes with it.
    const left = Object.fromEntries(Object.entries(marks).filter(([k]) => !mine(k)));
    if (newerFormat(stored) !== undefined) return { files: stored, marks: left };
    const mark = (key: string) => (marks[key] === undefined ? {} : { changed: marks[key] });
    const files: Record<string, string> = {};
    const record = (key: 'targets' | 'configurations', x: { id: string }) => { files[`integration/${key}/${x.id}.json`] = json({ ...inOrder(x), ...mark(`${key}/${x.id}`) }); };
    for (const x of (project.targets ?? []) as Target[]) record('targets', x);
    for (const x of (project.configurations ?? []) as Configuration[]) record('configurations', x);
    const lists = (project.symbolLists ?? []) as SymbolList[];
    for (const x of lists) files[`integration/symbols/${x.id}.json`] = symbolsText({ ...x, ...mark(`symbolLists/${x.id}`) });
    const rows = new Map<string, Obj[]>();
    for (const { target, ...x } of byId((project.signalBindings ?? []) as SignalBinding[])) {
      const name = `integration/bindings/${target}/${x.device}.json`;
      rows.set(name, [...(rows.get(name) ?? []), { ...inOrder(x), ...mark(`signalBindings/${x.id}`) }]);
    }
    for (const [name, signalBindings] of rows) files[name] = bindingsText({ signalBindings });
    // Nothing is made in a folder that has none, and the format stays where there was one.
    if (Object.keys(files).length || stored[MARKER] !== undefined) files[MARKER] = markerFor(stored[MARKER], (project.signalBindings ?? []) as SignalBinding[], json, lists.length > 0);
    return { files, marks: left };
  },

  same: () => false,
  known: (name) => (name === MARKER ? ['format'] : BINDINGS.test(name) ? ['signalBindings'] : FIELDS[TARGET.test(name) ? 'target' : SYMBOLS.test(name) ? 'symbols' : 'configuration']),

  read(held: Held[]) {
    const marker = held.find((f) => f.name === MARKER);
    if (marker) {
      const format = isObj(marker.value) ? marker.value.format : undefined;
      if (typeof format !== 'number' || !Number.isInteger(format) || format < 1) throw new Error(`${MARKER} at format: expected a whole number from 1 up.`);
      if (format > INTEGRATION_FORMAT) return { design: { integrationNewer: format }, marks: {}, warnings: [], where: () => MARKER };
    }
    const lists: Record<string, { record: Obj; file: string; at: string }[]> = { targets: [], signalBindings: [], configurations: [], symbolLists: [] };
    const marks: Obj = {};
    const seen = new Map<string, string>();
    const take = (key: keyof typeof KINDS, raw: unknown, file: string, at: string, more: Obj = {}) => {
      if (!isObj(raw)) throw new Error(`${file}${at}: expected an object.`);
      const { changed, ...record } = raw;
      const id = String(record.id);
      // A list of names has the ID of its endpoint.
      const own = key === 'symbolLists' ? `symbols of ${id}` : id;
      if (seen.has(own)) throw new Error(`${file} holds the ${KINDS[key]} ${id}, which ${seen.get(own)} holds too. A Git merge can do that. Keep one of the two.`);
      seen.set(own, file);
      lists[key].push({ record: { ...record, ...more }, file, at });
      if (changed !== undefined) marks[`${key}/${id}`] = changed;
    };
    for (const { name, value } of held) {
      if (name === MARKER) continue;
      const bindings = BINDINGS.exec(name);
      if (bindings) {
        const rows = isObj(value) ? value.signalBindings : undefined;
        if (!Array.isArray(rows)) throw new Error(`${name} has no list "signalBindings".`);
        rows.forEach((row, i) => take('signalBindings', row, name, ` at signalBindings[${i}]`, { target: bindings[1] }));
        continue;
      }
      const key = TARGET.test(name) ? 'targets' : SYMBOLS.test(name) ? 'symbolLists' : 'configurations';
      const id = (TARGET.exec(name) ?? SYMBOLS.exec(name) ?? CONFIGURATION.exec(name)!)[1];
      if (!isObj(value) || value.id !== id) throw new Error(`${name} must hold the ${KINDS[key]} ${id}, as its name says.`);
      take(key, value, name, '');
    }
    // One side of a Git merge deleted the endpoint, and the other gave it a list. No screen has a place for that one.
    const there = new Set([...BUILT_IN_TARGETS, ...lists.targets.map((x) => x.record)].map((x) => x.id));
    const warnings = lists.symbolLists.filter((x) => !there.has(String(x.record.id))).map((x) => `${x.file} is the list of names of an endpoint that is not in the project, so it is not used. A Git merge can do that. Remove the file, or take the endpoint back.`);
    for (const list of Object.values(lists)) list.sort((a, b) => (String(a.record.id) < String(b.record.id) ? -1 : 1));
    return {
      design: Object.fromEntries(Object.entries(lists).filter(([, l]) => l.length).map(([k, l]) => [k, l.map((x) => x.record)])),
      marks,
      warnings,
      where: (key: string, path: string) => {
        const [, n, rest] = /^\[(\d+)\](.*)$/.exec(path) ?? [];
        const x = n === undefined ? undefined : lists[key][Number(n)];
        return x ? `${x.file}${x.at}${rest ? `${x.at ? '' : ' at '}${x.at ? rest : rest.slice(1)}` : ''}` : `integration ${key}`;
      },
    };
  },
};
