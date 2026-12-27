import { toCsv, csvRows, type Cell } from './csv';
import { sha256 } from './sha256';

/**
 * The file that the audit history of a governed project is exported to, as JSON or CSV, and what can be said about such a file.
 * It holds no time of the export and no name of whoever made it, so that one history is always the same bytes.
 */

export const AUDIT_FORMAT = 'icd-workbench-audit';
/** Goes up with every change of what is written, also with a new field: a file is held against what this version would write, to the letter. */
export const AUDIT_VERSION = 1;

/** Events by their number, both ends included. Null for an end that was not given. */
export interface Range { from: number | null; to: number | null }

/** What the database holds, see storage/governedHistory.ts. */
export interface History {
  /** `beforeSeal`: of an accepted warning that was changed or taken back, the seal of the record as it was then. */
  events: { number: number; data: string; previous: string; sum: string; beforeSeal?: string | null }[];
  records: { t: string; record: string; copy: number; name: string | null; time: string | null; revision: string | null; checksum: string | null; reason: string | null; role: string | null; label: string | null; id: string | null; seal: string }[];
  refused: { number: number; time: string; account: string; accountId: number; signedIn: string | null; action: string; reason: string }[];
}

export interface Entry {
  number: number;
  time: string | null;
  account: string | null;
  action: string;
  verified: boolean;
  recordedName?: string | null;
  ids: Record<string, unknown>;
  before: string | null;
  after: string | null;
  reason: string | null;
  [more: string]: unknown;
}
export interface Audit { project: string; range: Range | null; last: { number: number; sum: string } | null; earlier: Entry[]; events: Entry[]; refused: Entry[] }

type Data = Record<string, any>;
/** The fields of an event that name what it is about. */
const IDS: Record<string, string[]> = {
  governed: ['manager', 'required', 'selfApproval'], commit: ['commit', 'id', 'revision'], approve: ['role', 'commit', 'revision'], revoke: ['approval'],
  release: ['label', 'commit', 'revision', 'approvals'], decide: ['about'], policy: ['policy', 'required', 'selfApproval'], right: ['to', 'toId', 'right', 'role', 'given'],
};
const sumOfRecord = (v: unknown) => (v === null || v === undefined ? null : sha256(JSON.stringify(v)));

/** An event as an entry. All of it follows from the stored text, but for the message of a commit. */
function eventEntry(e: History['events'][number], message: string | null): Entry {
  const d = JSON.parse(e.data) as Data;
  const sums = d.action === 'commit' ? [d.before, d.after] : d.action === 'decide' ? [sumOfRecord(d.before), sumOfRecord(d.after)] : [null, d.action === 'governed' ? d.after : d.checksum];
  return {
    number: e.number, time: d.at, account: d.login, accountId: d.loginId, signedIn: d.signedIn, action: d.action, verified: true,
    ids: Object.fromEntries((IDS[d.action] ?? []).filter((k) => d[k] !== undefined).map((k) => [k, d[k]])),
    before: sums[0] ?? null, after: sums[1] ?? null, reason: d.reason ?? message, previous: e.previous, sum: e.sum, record: e.data,
  };
}

const KIND: Record<string, string> = { history: 'commit', baselines: 'release', approval_records: 'approval', dispositions: 'accepted warning' };

/** The records from before the project was governed, as the event that governed it lists them. */
function earlierEntries(h: History): Entry[] {
  const first = h.events[0] && JSON.parse(h.events[0].data) as Data;
  if (first?.action !== 'governed') return [];
  // An accepted warning that was changed or taken back since stands in the event that did it.
  const before = new Map<string, { was: Data; seal: string | null | undefined }>();
  for (const e of h.events) {
    const d = JSON.parse(e.data) as Data;
    if (d.action === 'decide' && d.before && !before.has(d.about)) before.set(d.about, { was: d.before as Data, seal: e.beforeSeal });
  }
  const held = new Map(h.records.map((r) => [JSON.stringify([r.t, r.record, r.copy]), r]));
  return (first.earlier as { in: string; record: string; copy: number; seal: string }[]).map((x, i): Entry => {
    const now = held.get(JSON.stringify([x.in, x.record, x.copy]));
    const changed = x.in === 'dispositions' ? before.get(x.record) : undefined;
    // Only when it was still the record that was sealed.
    const was = changed?.seal === x.seal ? changed.was : undefined;
    const r = was ? { name: was.reviewer ?? null, time: was.date ?? null, revision: null, checksum: null, reason: was.reason ?? null, role: null, label: null, id: null } : now?.seal === x.seal ? now : undefined;
    const ids: Data = x.in === 'history' ? { id: r?.id ?? x.record, revision: r?.revision } : x.in === 'baselines' ? { label: r?.label ?? x.record, revision: r?.revision }
      : x.in === 'approval_records' ? { record: x.record, role: r?.role, revision: r?.revision } : { about: x.record };
    return {
      number: i + 1, time: r?.time ?? null, account: null, action: KIND[x.in] ?? x.in, verified: false, recordedName: r?.name ?? null,
      ids: Object.fromEntries(Object.entries(ids).filter(([, v]) => v !== null && v !== undefined)),
      before: null, after: r?.checksum ?? null, reason: r?.reason ?? null, seal: x.seal, asSealed: !!r,
    };
  });
}

/** What goes into a file. A range holds events only. */
export function auditOf(project: string, h: History, range: Range | null): Audit {
  const messages = new Map(h.records.filter((r) => r.t === 'history').map((r) => [r.record, r]));
  const events = h.events.filter((e) => !range || (e.number >= (range.from ?? 1) && e.number <= (range.to ?? Infinity))).map((e) => {
    const d = JSON.parse(e.data) as Data;
    const commit = d.action === 'commit' ? messages.get(d.id) : undefined;
    return eventEntry(e, commit && commit.seal === d.seal ? commit.reason : null);
  });
  const last = events.at(-1);
  return {
    project, range, last: last ? { number: last.number, sum: last.sum as string } : null,
    earlier: range ? [] : earlierEntries(h), events,
    refused: range ? [] : h.refused.map(({ number, time, account, accountId, signedIn, action, reason }) => ({ number, time, account, accountId, signedIn, action, verified: true, ids: {}, before: null, after: null, reason })),
  };
}

const PARTS = ['earlier', 'events', 'refused'] as const;
const CONTROL = '"control": ';

/** JSON with each entry on one line, and the control number over all that stands before it. */
export function auditJson(a: Audit): string {
  const line = (k: string, v: unknown) => `"${k}": ${JSON.stringify(v)},\n`;
  const list = (k: string, v: Entry[]) => `"${k}": [${v.map((x) => `\n${JSON.stringify(x)}`).join(',')}${v.length ? '\n' : ''}],\n`;
  const body = `{\n${line('format', AUDIT_FORMAT)}${line('formatVersion', AUDIT_VERSION)}${line('project', a.project)}${line('range', a.range)}${line('last', a.last)}${PARTS.map((k) => list(k, a[k])).join('')}`;
  return `${body}${CONTROL}"${sha256(body)}"\n}\n`;
}

const HEADER = ['kind', 'number', 'time (UTC)', 'account', 'verified', 'recorded name', 'action', 'IDs', 'checksum before', 'checksum after', 'reason', 'previous sum', 'sum'];
const KINDS = { earlier: 'from before governed', events: 'event', refused: 'refused' };

/** For a spreadsheet. A text that would run as a formula gets an apostrophe in front, see core/csv.ts. The last row holds the control number. */
export function auditCsv(a: Audit): string {
  const rows: Cell[][] = [HEADER, ...PARTS.flatMap((k) => a[k].map((e): Cell[] => [
    KINDS[k], e.number, e.time ?? '', e.account ?? '', e.verified ? 'yes' : 'not verified', e.recordedName ?? '', e.action, Object.keys(e.ids).length ? JSON.stringify(e.ids) : '',
    e.before ?? '', e.after ?? '', e.reason ?? '', (e.previous as string | undefined) ?? '', (e.sum as string | undefined) ?? '',
  ]))];
  const body = toCsv(rows);
  const about = [a.project, a.range?.from ?? '', a.range?.to ?? ''];
  return body + toCsv([['control', sha256(body + toCsv([about])), ...about]]);
}

/** A file that was read back. */
export interface Exported {
  form: 'json' | 'csv';
  project: string;
  range: Range | null;
  last: Audit['last'];
  control: string;
  /** Whether the control number fits what the file holds. */
  unchanged: boolean;
  /** Each entry by its kind and number, as one text to compare. */
  entries: Map<string, string>;
  /** What does not fit together within the file. */
  altered: string[];
}

export class NotAnExport extends Error {
  constructor(message = 'This is not an export of an audit history that this version can read, or it is damaged.') { super(message); }
}

const jsonEntries = (a: Pick<Audit, (typeof PARTS)[number]>) => new Map(PARTS.flatMap((k) => a[k].map((e) => [`${KINDS[k]} ${e.number}`, JSON.stringify(e)] as const)));
/** The rows of the entries of a CSV export, without the header and the control row. */
const csvEntries = (rows: string[][]) => new Map(rows.slice(1, -1).map((r) => [`${r[0]} ${r[1]}`, JSON.stringify(r)]));

/** The entries of what the database holds, in the form of the file, to compare with. */
export const entriesOf = (a: Audit, form: Exported['form']): Map<string, string> => (form === 'json' ? jsonEntries(a) : csvEntries(csvRows(auditCsv(a)).rows));

const FORM = 'The file is not written as an export is. Something in it is there twice, or does not belong there.';
const isNumber = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) > 0;
const isSum = (v: unknown) => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
/** What is shown, or asked of the database, has to be what it says it is. */
function sound(range: Range | null, last: Audit['last'], entries: { number: number }[]): void {
  const ends = range ? [range.from, range.to].filter((n) => n !== null) : [];
  if (!ends.every(isNumber) || (last && !(isNumber(last.number) && isSum(last.sum))) || !entries.every((e) => isNumber(e.number))) throw new NotAnExport();
}

/** The same for the rows of a CSV file, as far as they tell it: they do not hold the stored text that the sums are made of. */
function withinCsv(rows: string[][], range: Range | null): string[] {
  const found: string[] = [];
  const kinds = PARTS.map((k) => KINDS[k]);
  rows.forEach((r, i) => {
    const before = rows[i - 1] as string[] | undefined;
    const [kind, number] = [kinds.indexOf(r[0]), Number(r[1])];
    const first = before?.[0] !== r[0];
    if (before && (kinds.indexOf(before[0]) > kind || (!first && Number(before[1]) >= number))) found.push(`"${r[0]} ${r[1]}" is there twice, or out of its place.`);
    else if (r[0] === KINDS.events && (first ? number !== (range?.from ?? 1) : number !== Number(before![1]) + 1 || r[11] !== before![12])) found.push(`Event ${number} does not follow the one before.`);
  });
  return found;
}

/** Whether the events in a file fit each other: their sums, their order, and that each line says what its stored text says. */
function within(a: Audit): string[] {
  const found: string[] = [];
  a.events.forEach((e, i) => {
    const before = a.events[i - 1];
    const says = eventEntry({ number: e.number, data: e.record as string, previous: e.previous as string, sum: e.sum as string }, null);
    // The message of a commit is no part of its event.
    if (e.action === 'commit') says.reason = e.reason;
    if (e.sum !== sha256(`${e.previous}${e.record}`) || JSON.stringify(says) !== JSON.stringify(e) || (JSON.parse(e.record as string) as Data).number !== e.number) found.push(`Event ${e.number} was changed.`);
    if (before ? e.number !== before.number + 1 || e.previous !== before.sum : e.number !== (a.range?.from ?? 1)) found.push(`Event ${e.number} does not follow the one before.`);
  });
  const end = a.events.at(-1);
  if ((a.last?.number ?? null) !== (end?.number ?? null) || (a.last?.sum ?? null) !== (end?.sum ?? null)) found.push('The last event is not the one that the file names.');
  for (const k of ['earlier', 'refused'] as const) {
    if (a[k].some((e, i) => i > 0 && !(e.number > a[k][i - 1].number))) found.push(`An entry of "${k}" is there twice, or out of its place.`);
  }
  if (!a.range) {
    const listed = a.events[0] ? (JSON.parse(a.events[0].record as string) as { earlier?: { seal: string }[] }).earlier ?? [] : [];
    if (JSON.stringify(listed.map((x) => x.seal)) !== JSON.stringify(a.earlier.map((x) => x.seal))) found.push('The records from before the project was governed are not the ones that the first event lists.');
  }
  return found;
}

export function readExport(text: string): Exported {
  try {
    if (text.startsWith('{')) {
      const at = text.lastIndexOf(`\n${CONTROL}`) + 1;
      const a = JSON.parse(text) as Audit & { format: string; formatVersion: number; control: string };
      if (a.format === AUDIT_FORMAT && a.formatVersion > AUDIT_VERSION) throw new NotAnExport('This export was written by a newer version of ICD Workbench. Update the command line tool to check it.');
      if (a.format !== AUDIT_FORMAT || a.formatVersion !== AUDIT_VERSION || typeof a.project !== 'string') throw new NotAnExport();
      sound(a.range, a.last, PARTS.flatMap((k) => a[k]));
      // Read and written again it is the same, unless a name is there twice, of which only the last is read, or something was added.
      const same = auditJson({ ...a, range: a.range && { from: a.range.from, to: a.range.to }, last: a.last && { number: a.last.number, sum: a.last.sum } }).startsWith(text.slice(0, at));
      return { form: 'json', project: a.project, range: a.range, last: a.last, control: a.control, unchanged: text.slice(at) === `${CONTROL}"${sha256(text.slice(0, at))}"\n}\n`, entries: jsonEntries(a), altered: [...(same ? [] : [FORM]), ...within(a)] };
    }
    const { rows, open } = csvRows(text);
    const control = rows.at(-1) ?? [];
    if (open || rows[0]?.join() !== HEADER.join() || control[0] !== 'control' || control.length !== 5) throw new NotAnExport();
    const [, sum, project, from, to] = control;
    const about = toCsv([[project, from && Number(from), to && Number(to)]]);
    const at = text.lastIndexOf('\ncontrol,') + 1;
    const range = from || to ? { from: from ? Number(from) : null, to: to ? Number(to) : null } : null;
    const end = rows.filter((r) => r[0] === KINDS.events).at(-1);
    const last = end ? { number: Number(end[1]), sum: end[12] } : null;
    const held = rows.slice(1, -1);
    if (!held.every((r) => Object.values(KINDS).includes(r[0]) && /^[1-9]\d*$/.test(r[1]))) throw new NotAnExport();
    sound(range, last, held.map((r) => ({ number: Number(r[1]) })));
    return {
      form: 'csv', project, range, last, control: sum,
      unchanged: text.slice(at) === toCsv([['control', sha256(text.slice(0, at) + about), project, from && Number(from), to && Number(to)]]), entries: csvEntries(rows), altered: [...(toCsv(rows) === text ? [] : [FORM]), ...withinCsv(held, range)],
    };
  } catch (e) {
    throw e instanceof NotAnExport ? e : new NotAnExport();
  }
}

export interface Difference { inFile: string[]; inDatabase: string[]; different: string[]; newer: number }

/** A file against what the database holds now, both as `entriesOf` has them. */
export function compareExport(file: Exported, now: Map<string, string>): Difference {
  const number = (key: string) => Number(key.slice(key.lastIndexOf(' ') + 1));
  const kind = (key: string) => key.slice(0, key.lastIndexOf(' '));
  const ends = new Map<string, number>();
  for (const key of file.entries.keys()) ends.set(kind(key), Math.max(ends.get(kind(key)) ?? 0, number(key)));
  const d: Difference = { inFile: [], inDatabase: [], different: [], newer: 0 };
  for (const [key, text] of file.entries) {
    const there = now.get(key);
    if (there === undefined) d.inDatabase.push(key);
    else if (there !== text) d.different.push(key);
  }
  for (const key of now.keys()) {
    if (file.entries.has(key)) continue;
    if (number(key) > (ends.get(kind(key)) ?? 0) && kind(key) !== KINDS.earlier) d.newer += 1;
    else d.inFile.push(key);
  }
  return d;
}
