import type { AnyDesign } from './stored/records';
import { readDesign } from './stored/records';
import { collectionOf, kindLabel, showValue, type ChangedItem, type ChangedRow, type Collection } from './changes';
import { keyOf } from './diff';
import { frameName } from './pathWords';
import { fieldsOf, labelled, textOf, type NameOf } from './fieldWords';

/** What the Changes screen shows of the changed values, under the labels that the fields have where they are edited: see fieldWords.ts. */

export interface Line {
  key: string;
  label: string;
  kind: string;
  before?: string;
  after?: string;
  /** Of the stored changes behind it. */
  ids: string[];
  /** Of how many lines, itself included, it is the first that are ticked as one. None on the others of them. */
  span?: number;
  /** What a tick on it is for. */
  about: string;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isPairs = (v: unknown): v is [string, unknown][] => Array.isArray(v) && v.length > 0 && v.every((x) => Array.isArray(x) && x.length === 2);
const capital = (s: string) => s.slice(0, 1).toUpperCase() + s.slice(1);

/** What kind of change it is. For one that came or went it says which. */
export function kindOf(r: Pick<ChangedRow, 'nature' | 'path' | 'before' | 'after'>): string {
  const whole = r.path.length === 2 && (r.before === undefined) !== (r.after === undefined);
  if (r.nature !== 'Added or removed' && !whole) return r.nature;
  if (r.path.length > 2 && (r.path[2] === 'retiredBy' || r.path[2] === 'replaces')) return 'Replacement';
  return r.before === undefined ? 'Added' : r.after === undefined ? 'Removed' : 'Changed';
}

/** The lines of one value: one, or for a whole record one for each field it has. */
export function linesOf(r: ChangedRow, nameOf?: NameOf): Line[] {
  const kind = kindOf(r);
  const collection = r.path[0] as Collection;
  const { label: found, word } = labelled(r.at ?? r.path);
  // The name of a shared record says already which one it is, so what it is stands before its content.
  const label = r.shared && !r.at ? (r.field === 'Whole record' ? kindLabel(collection) : capital(r.field)) : found || kindLabel(collection);
  const base = { kind, ids: r.ids };
  const key = r.path.at(-1) ?? '';
  const text = (v: unknown) => (v === undefined ? undefined : textOf(word, v, key, nameOf));
  const sides = [r.before, r.after];
  const [record, other] = r.before === undefined ? [r.after, r.before] : [r.before, r.after];
  const parts = r.path.length === 2 && isObject(record) && other === undefined
    // The roles of a message are by LRU.
    ? collection === 'roles' ? Object.entries(record).map(([k, v]) => ({ label: k, text: textOf(labelled(['roles', '', k]).word, v) })) : fieldsOf(word?.parts, record, nameOf)
    : undefined;
  if (parts?.length) {
    const side = r.before === undefined ? 'after' : 'before';
    return parts.map((f, i) => ({ ...base, key: `${r.key}/${i}`, label: f.label, [side]: f.text, about: kindLabel(collection), ...(i ? {} : { span: parts.length }) }));
  }
  if (sides.every(isPairs)) {
    const [was, is] = sides.map((v) => new Map(v as [string, unknown][]));
    const differ = [...new Set([...was.keys(), ...is.keys()])].filter((k) => was.get(k) !== is.get(k));
    if (differ.length) return differ.map((k, i) => ({ ...base, key: `${r.key}/${i}`, label: k, about: label, ...Object.fromEntries((['before', 'after'] as const).flatMap((side, n) => { const m = [was, is][n]; return m.has(k) ? [[side, textOf(undefined, m.get(k))]] : []; })), ...(i ? {} : { span: differ.length }) }));
  }
  return [{ ...base, key: r.key, label, before: text(r.before), after: text(r.after), about: label, span: 1 }];
}

/** What IDs in fields are called, in the later version that has them. */
export function namesFrom(before: AnyDesign, after: AnyDesign): NameOf {
  const [a, b] = [readDesign(before), readDesign(after)];
  const of = (xs: (d: typeof a) => readonly { id: string; name: string }[] | undefined, withId: boolean) => new Map([a, b].flatMap((d) => (xs(d) ?? []).map((x) => [x.id, withId ? `${x.name} (${x.id})` : x.name] as const)));
  const [signals, messages, subsystems, types] = [of((d) => d.signals, true), of((d) => d.messages, true), of((d) => d.subsystems, false), of((d) => d.deviceTypes, false)];
  const by: Record<string, Map<string, string>> = { signalId: signals, signalIds: signals, retiredBy: signals, replaces: signals, messageId: messages, subsystemId: subsystems, typeId: types, typeIds: types };
  return (field, id) => (field === 'frameId' ? frameName(b, id) ?? frameName(a, id) : Object.hasOwn(by, field) ? by[field].get(id) : undefined);
}

/** The first records of a kind are one stored change of the whole list. Each is named by itself, and they are ticked together. */
export function eachNamed(items: ChangedItem[]): ChangedItem[] {
  return items.flatMap((item) => {
    const [row] = item.rows;
    if (item.id || item.rows.length !== 1 || row.path.length !== 1) return [item];
    const lists = [row.before, row.after].map((v) => (Array.isArray(v) ? v : []) as unknown[]);
    const [was, is] = lists.map((xs) => new Map(xs.map((x) => [keyOf(item.collection, x), x] as const)));
    const ids = [...new Set([...was.keys(), ...is.keys()])];
    if (!ids.length || ids.includes(undefined) || [...was.keys()].some((k) => is.has(k))) return [item];
    return ids.map((id): ChangedItem => {
      const [before, after] = [was.get(id), is.get(id)];
      const { name, label } = (after ?? before) as { name?: string; label?: string };
      return {
        ...item, key: `${item.collection}/${id}`, id: id!, label: id!, name: name ?? label ?? id!, kind: before === undefined ? 'added' : 'removed',
        rows: [{ ...row, key: `${row.key}/${id}`, path: [item.collection, id!], nature: 'Added or removed', before, after }],
      };
    });
  });
}

/** The label of one value for a list without columns. A record as a whole is what it is a record of. */
export const labelOf = (r: ChangedRow): string => (r.shared ? r.field : labelled(r.at ?? r.path).label || 'All of it');

/** What of a project is beside its design. */
const BESIDE: Record<string, string> = {
  history: 'Commit', baselines: 'Release', baselineLabel: 'Baseline it is based on', baseline: 'Baseline it is based on', nextRelease: 'Next release', approvals: 'Approvals asked for', approvalRecords: 'Approval given', dispositions: 'Accepted warning',
  missingApprovals: 'Rule on missing approvals', releasePolicy: 'Release policy', commitDraft: 'Commit message being written', library: 'Name this project exports libraries under',
  blockSettings: 'Settings of the blocks', sourceRoot: 'Folder of the source files', generatedFolder: 'Folder of the generated files', bazel: 'Writes BUILD.bazel', bazelVisibility: 'Who may use the libraries', tests: 'Writes the test programs', requirementFiles: 'Requirement files', requirementBlocks: 'More StrictDoc blocks that are requirements',
  requirementLevels: 'Level of a requirement', by: 'Follows from', high: 'High level', low: 'Low level', retiredStatuses: 'Statuses of a retired requirement',
};

/** A clash of two edits, whose path has names already: what it is about, and a value of it as the forms show it. */
export function clashWords(path: readonly string[], nameOf?: NameOf): { label: string; text: (v: unknown) => string } {
  const early = path[0] === 'committed' || path[0] === 'Committed';
  const [first, name, ...field] = early ? path.slice(1) : path;
  const collection = collectionOf(first);
  if (!collection) return { label: [BESIDE[path[0]] ?? path[0], ...path.slice(1).map((x) => (path[0] === 'blockSettings' ? BESIDE[x] ?? x : x))].join(' › '), text: showValue };
  // What Changes calls a value can have several parts in one text.
  const { label, word } = labelled([collection, name, ...field.flatMap((x) => x.split(' › '))]);
  return { label: [...(early ? ['Committed'] : []), kindLabel(collection), name, label].filter(Boolean).join(' › '), text: (v) => (word ? textOf(word, v, field.at(-1), nameOf) : showValue(v)) };
}
