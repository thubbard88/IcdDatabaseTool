import type { Configuration, SignalBinding, Target } from '../model/types';
import { byId, INTEGRATION_KEYS, saysPath } from '../model/integration';
import type { Held, Obj, RecordsPlace } from './layout';
import { plainText } from './recordFiles';

/**
 * Integration data in a folder: section 6 of docs/design/signal-bindings.md, and docs/data-format.md. A format of its
 * own beside that of the folder, in integration/integration.json. One that is newer than is known here is neither
 * read, written nor removed, and the design opens all the same.
 */

export const INTEGRATION_FORMAT = 2;
/** The format that these bindings need: 2 once one says a path, says that it has none, or is for a discrete. Versions up to 0.0.28 know 1, and would take two paths for one value. */
const needed = (bindings: readonly object[]): number => (bindings.some(saysPath) ? 2 : 1);
/** The text that says the format, with what else it holds. It rises to what the bindings need, and never goes back. */
export function markerFor(stored: string | undefined, bindings: readonly object[], write: (x: Obj) => string = json): string {
  const least = needed(bindings);
  if (stored === undefined) return write({ format: least });
  const held = JSON.parse(plainText(stored)) as Obj;
  return (held.format as number) < least ? write({ ...held, format: least }) : plainText(stored);
}
const MARKER = 'integration/integration.json';
const TARGET = /^integration\/targets\/(ICD-TGT-\d+)\.json$/;
const BINDINGS = /^integration\/bindings\/(ICD-TGT-\d+)\/(ICD-DEV-\d+)\.json$/;
const CONFIGURATION = /^integration\/configurations\/(ICD-CFG-\d+)\.json$/;
export const isIntegrationFile = (name: string): boolean => name === MARKER || TARGET.test(name) || BINDINGS.test(name) || CONFIGURATION.test(name);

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
const bindingsText = ({ signalBindings, ...more }: Obj): string =>
  `{ "signalBindings": [\n${(signalBindings as unknown[]).map(oneLine).join(',\n')}\n]${Object.entries(more).map(([k, v]) => `, ${JSON.stringify(k)}: ${oneLine(v)}`).join('')} }\n`;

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

const KINDS = { targets: 'software endpoint', signalBindings: 'signal binding', configurations: 'configuration' } as const;
const FIELDS = {
  target: ['id', 'key', 'name', 'kind', 'names', 'place', 'description', 'adapter', 'retired', 'changed'],
  configuration: ['id', 'name', 'default', 'lrus', 'observers', 'changed'],
};
/** The fields of a record in the order in which the design lists them, then the rest. */
const ORDER = ['id', 'key', 'name', 'kind', 'names', 'place', 'device', 'signalId', 'subscriptionId', 'frameId', 'port', 'unassigned', 'discreteId', 'field', 'path', 'type', 'unit', 'conversion', 'requirement', 'note', 'optional', 'point', 'via', 'sample', 'alternates', 'default', 'lrus', 'observers', 'description', 'adapter', 'retired'];
const at = (k: string) => (ORDER.indexOf(k) + 1) || ORDER.length + 1;
const inOrder = (x: object): Obj => Object.fromEntries(Object.entries(x).sort(([a], [b]) => at(a) - at(b) || (a < b ? -1 : 1)));
const mine = (key: string) => (INTEGRATION_KEYS as readonly string[]).includes(key.split('/')[0]);

export const INTEGRATION: RecordsPlace = {
  records: 'integration',
  keys: INTEGRATION_KEYS,
  folders: ['integration/targets', 'integration/bindings', 'integration/configurations'],
  files: [MARKER],
  owns: isIntegrationFile,
  fixed: () => undefined,
  marked: [...INTEGRATION_KEYS],
  frozen: (stored) => (newerFormat(stored) === undefined ? undefined : [MARKER]),
  format: (name, value) => (BINDINGS.test(name) ? bindingsText(value as Obj) : json(value)),

  write(project, stored, marks) {
    // A record has its mark in its file. That of one that was removed goes with it.
    const left = Object.fromEntries(Object.entries(marks).filter(([k]) => !mine(k)));
    if (newerFormat(stored) !== undefined) return { files: stored, marks: left };
    const mark = (key: string) => (marks[key] === undefined ? {} : { changed: marks[key] });
    const files: Record<string, string> = {};
    const record = (key: 'targets' | 'configurations', x: { id: string }) => { files[`integration/${key}/${x.id}.json`] = json({ ...inOrder(x), ...mark(`${key}/${x.id}`) }); };
    for (const x of (project.targets ?? []) as Target[]) record('targets', x);
    for (const x of (project.configurations ?? []) as Configuration[]) record('configurations', x);
    const rows = new Map<string, Obj[]>();
    for (const { target, ...x } of byId((project.signalBindings ?? []) as SignalBinding[])) {
      const name = `integration/bindings/${target}/${x.device}.json`;
      rows.set(name, [...(rows.get(name) ?? []), { ...inOrder(x), ...mark(`signalBindings/${x.id}`) }]);
    }
    for (const [name, signalBindings] of rows) files[name] = bindingsText({ signalBindings });
    // Nothing is made in a folder that has none, and the format stays where there was one.
    if (Object.keys(files).length || stored[MARKER] !== undefined) files[MARKER] = markerFor(stored[MARKER], (project.signalBindings ?? []) as SignalBinding[]);
    return { files, marks: left };
  },

  same: () => false,
  known: (name) => (name === MARKER ? ['format'] : BINDINGS.test(name) ? ['signalBindings'] : FIELDS[TARGET.test(name) ? 'target' : 'configuration']),

  read(held: Held[]) {
    const marker = held.find((f) => f.name === MARKER);
    if (marker) {
      const format = isObj(marker.value) ? marker.value.format : undefined;
      if (typeof format !== 'number' || !Number.isInteger(format) || format < 1) throw new Error(`${MARKER} at format: expected a whole number from 1 up.`);
      if (format > INTEGRATION_FORMAT) return { design: { integrationNewer: format }, marks: {}, warnings: [], where: () => MARKER };
    }
    const lists: Record<string, { record: Obj; file: string; at: string }[]> = { targets: [], signalBindings: [], configurations: [] };
    const marks: Obj = {};
    const seen = new Map<string, string>();
    const take = (key: keyof typeof KINDS, raw: unknown, file: string, at: string, more: Obj = {}) => {
      if (!isObj(raw)) throw new Error(`${file}${at}: expected an object.`);
      const { changed, ...record } = raw;
      const id = String(record.id);
      if (seen.has(id)) throw new Error(`${file} holds the ${KINDS[key]} ${id}, which ${seen.get(id)} holds too. A Git merge can do that. Keep one of the two.`);
      seen.set(id, file);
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
      const key = TARGET.test(name) ? 'targets' : 'configurations';
      const id = (TARGET.exec(name) ?? CONFIGURATION.exec(name)!)[1];
      if (!isObj(value) || value.id !== id) throw new Error(`${name} must hold the ${KINDS[key]} ${id}, as its name says.`);
      take(key, value, name, '');
    }
    for (const list of Object.values(lists)) list.sort((a, b) => (String(a.record.id) < String(b.record.id) ? -1 : 1));
    return {
      design: Object.fromEntries(Object.entries(lists).filter(([, l]) => l.length).map(([k, l]) => [k, l.map((x) => x.record)])),
      marks,
      warnings: [],
      where: (key: string, path: string) => {
        const [, n, rest] = /^\[(\d+)\](.*)$/.exec(path) ?? [];
        const x = n === undefined ? undefined : lists[key][Number(n)];
        return x ? `${x.file}${x.at}${rest ? `${x.at ? '' : ' at '}${x.at ? rest : rest.slice(1)}` : ''}` : `integration ${key}`;
      },
    };
  },
};
