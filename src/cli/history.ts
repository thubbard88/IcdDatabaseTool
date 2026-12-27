import { readFile } from 'node:fs/promises';
import { basename, dirname } from 'node:path';
import { auditCsv, auditJson, auditOf, compareExport, entriesOf, NotAnExport, readExport, type Range } from '../core/auditExport';
import type { AuditSaid, MarkedRelease } from '../core/model/governed';
import { plural } from '../core/routing';
import { sha256 } from '../core/sha256';
import { NoHistory, readHistory, readMark } from '../storage/governedHistory';
import type { DatabaseLocation } from '../storage/location';
import { connect } from '../storage/postgresDriver';
import { noMark, RefusedError, type Connection } from '../storage/postgresRepository';
import { UnreachableError } from '../storage/repository';
import { Output } from './output';
import { EXIT, Refusal, section, type Classes, type Result } from './result';
import { readManifest } from './verify';

/** `govern history` writes the audit history of a governed project to a file, and `govern verify` looks at such a file. Both only read the database. */

const PASSWORD = 'ICD_WORKBENCH_PASSWORD';
/** A test takes the place of the server here. */
export const database = { connect: (at: DatabaseLocation, password: string, ca?: string): Promise<Connection> => connect(at, password, { encryption: 'auto', ...(ca ? { ca } : {}) }) };

export const HISTORY_CLASSES: Classes = { changed: 'failing', altered: 'failing', missing: 'failing', different: 'failing', untold: 'unassessed' };

/** postgresql://account@server:port/database. The password is never part of it. */
function placeOf(url: string): DatabaseLocation {
  const wrong = () => new Refusal(EXIT.usage, `Name the database as postgresql://account@server:port/database, without a password. The password comes from the environment variable ${PASSWORD}.`);
  let u: URL;
  try { u = new URL(url); } catch { throw wrong(); }
  let [name, user] = ['', ''];
  try { [name, user] = [u.pathname.slice(1), u.username].map(decodeURIComponent); } catch { throw wrong(); }
  if (!/^postgres(ql)?:$/.test(u.protocol) || !u.hostname || !u.username || u.password || !name || u.search || u.hash) throw wrong();
  return { kind: 'postgres', host: u.hostname.replace(/^\[|\]$/g, ''), port: Number(u.port || 5432), database: name, user, project: '' };
}

/** What is wrong with the command is said here, before anything is done. */
async function wayTo(url: string, ca: string | undefined) {
  const at = placeOf(url);
  const password = process.env[PASSWORD];
  if (password === undefined) throw new Refusal(EXIT.usage, `Give the password of the account "${at.user}" in the environment variable ${PASSWORD}.`);
  const trusted = ca === undefined ? undefined : await readFile(ca, 'utf8').catch(() => { throw new Refusal(EXIT.usage, `The file ${ca} cannot be read.`); });
  return { at, connected: async <T>(work: (c: Connection) => Promise<T>): Promise<T> => {
    let c: Connection | undefined;
    try { c = await database.connect(at, password, trusted); return await work(c); } finally { c?.close(); }
  } };
}

async function withDatabase<T>(url: string, ca: string | undefined, work: (c: Connection) => Promise<T>): Promise<T> {
  const { at, connected } = await wayTo(url, ca);
  try {
    return await connected(work);
  } catch (e) {
    // First, as it is also an UnreachableError. What it advises is for the workbench.
    if (e instanceof RefusedError) throw new Refusal(EXIT.invalid, e.message.replace(/ Run "ICD Workbench: Connect to Database" to enter it again\./, ` Look at ${PASSWORD}.`).replace(/in the setting icdWorkbench\.postgresCertificate\./, 'with --ca.'));
    if (e instanceof NoHistory || e instanceof UnreachableError) throw new Refusal(EXIT.invalid, e.message);
    if ((e as { code?: string }).code === '42501') throw new Refusal(EXIT.invalid, `The database does not let "${at.user}" read the records. Its administrator gives the account the role icd_readers or icd_members.`);
    throw e;
  }
}

/** For `export`: what reads the last event of the audit history for the manifest. Undefined where no database is named. */
export async function markFor(v: { database?: string; project?: string; ca?: string; label?: string }): Promise<((b: MarkedRelease) => Promise<AuditSaid>) | undefined> {
  const { database: url, project, ca, label } = v;
  if (url === undefined && project === undefined && ca === undefined) return undefined;
  if (url === undefined || !project || label === undefined) throw new Refusal(EXIT.usage, 'The number of the audit history needs the database with --database, the governed project in it with --project, and --baseline.');
  const { connected } = await wayTo(url, ca);
  return (b) => connected((c) => readMark(c, project, b)).catch(noMark);
}

export interface Asked { project: string; database: string; ca?: string; format: 'json' | 'csv'; range: Range | null }

export async function history(asked: Asked, out: Output, file: string): Promise<Result> {
  const audit = await withDatabase(asked.database, asked.ca, async (c) => auditOf(asked.project, await readHistory(c, asked.project), asked.range));
  const text = (asked.format === 'csv' ? auditCsv : auditJson)(audit);
  const bytes = new TextEncoder().encode(text);
  const state = await out.put(basename(file), bytes);
  const made = { key: 'history', path: basename(file), state, sha256: sha256(bytes), bytes: bytes.length, reason: null };
  const { control, altered } = readExport(text);
  const counts = { events: audit.events.length, earlier: audit.earlier.length, refused: audit.refused.length };
  return {
    data: { project: asked.project, format: asked.format, range: asked.range, control, last: audit.last, entries: counts, files: [made], findings: altered },
    text: [
      ...section('The records in the database do not fit together', altered),
      ...section('Files', [`${made.path}: ${state}, sha256 ${made.sha256}`]),
      ...section('History', [
        `${plural(counts.events, 'event')}, ${plural(counts.earlier, 'record')} from before the project was governed, ${plural(counts.refused, 'refused attempt')}.`,
        `Control number: ${control}`,
        audit.last ? `Last event: ${audit.last.number}, sum ${audit.last.sum}` : 'It holds no event.',
      ]),
      '', 'Keep the control number somewhere the administrator of the database cannot change it. With it, "govern verify" shows a later change to the file.',
    ],
    counts: {}, fault: false,
  };
}

export async function verifyHistory(file: string, asked: { database?: string; ca?: string; control?: string }): Promise<Result> {
  const bytes = await readFile(file).catch(() => { throw new Refusal(EXIT.invalid, `The file ${file} cannot be read.`); });
  let read;
  // A byte that is no text would otherwise be read as the sign that stands for any such byte.
  try { read = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); } catch { throw new Refusal(EXIT.invalid, new NotAnExport().message); }
  if (read.startsWith('# ')) return verifyMark(read, asked);
  let exported;
  try { exported = readExport(read); } catch (e) { throw e instanceof NotAnExport ? new Refusal(EXIT.invalid, e.message) : e; }
  const { form, project, range, last, control } = exported;
  const changed = [
    ...(exported.unchanged ? [] : ['The control number does not fit what the file holds. The file was changed after it was written.']),
    ...(asked.control !== undefined && asked.control.trim().toLowerCase() !== control ? ['The control number of the file is not the one you gave.'] : []),
  ];
  const altered = [...exported.altered];
  let against;
  if (asked.database !== undefined) {
    against = await withDatabase(asked.database, asked.ca, async (c) => {
      const now = await readHistory(c, project, last);
      altered.push(...now.altered.map((x) => `In the database: ${x}`));
      return compareExport(exported, entriesOf(auditOf(project, now, range), form));
    });
  }
  const missing = against ? [...against.inDatabase.map((k) => `The database does not hold "${k}".`), ...against.inFile.map((k) => `The file does not hold "${k}".`)] : [];
  const different = against?.different.map((k) => `"${k}" is not the same in the file and in the database.`) ?? [];
  const counts = { changed: changed.length, altered: altered.length, missing: missing.length, different: different.length };
  const fine = !Object.values(counts).some(Boolean);
  return {
    data: { project, range, control, last, unchanged: !changed.length, database: against ? { missingFromDatabase: against.inDatabase, missingFromFile: against.inFile, different: against.different, newer: against.newer } : null, findings: [...changed, ...altered, ...missing, ...different] },
    text: [
      ...section('The file', [`Project ${JSON.stringify(project)}, ${range ? `only events from ${range.from ?? 1}${range.to === null ? '' : ` to ${range.to}`}, without earlier records and refused attempts` : 'the whole history'}${last ? `. Last event: ${last.number}` : ''}.`]),
      ...section('Findings', [...changed, ...altered, ...missing, ...different]),
      ...section('What it shows', [
        ...(changed.length ? [] : [asked.control === undefined ? 'The file fits its control number. Whoever changes a file can work the number out again: give the one you kept with --control.' : 'The file is the one with the control number you gave.']),
        ...(form === 'json' && !altered.length ? ['The events in the file fit their sums. The message of a commit is in no sum of an event.'] : []),
        ...(form === 'csv' ? ['A CSV file has no sums of single events to check by itself. The JSON export has.'] : []),
        ...(against ? [`${fine ? 'The database agrees with the file. ' : ''}The database holds ${plural(against.newer, 'newer entry', 'newer entries')}.${against.newer && asked.control === undefined ? ' A file whose end was cut off looks like an older one. Only the control number you kept tells them apart.' : ''}`] : ['It was not compared with the database. Name it with --database.']),
      ]),
      '', 'A governed project is protected against changes by users. The administrator of the database is trusted, and can change its records and all sums. Only a copy kept out of their reach shows that.',
    ],
    counts, fault: false,
  };
}

/** The manifest of a release (issue 182): whether the history in the database still leads to the event that it names. */
async function verifyMark(manifest: string, asked: { database?: string; ca?: string; control?: string }): Promise<Result> {
  if (asked.control !== undefined) throw new Refusal(EXIT.usage, 'The manifest of a release has no control number, so --control is for an exported audit history only.');
  const { audit, identity } = readManifest(manifest);
  if (audit === null) throw new Refusal(EXIT.invalid, 'What the manifest says of the audit history is not written as ICD Workbench writes it.');
  const mark = audit && !('missing' in audit) ? audit : undefined;
  const untold = !audit ? 'The manifest holds no number of an audit history. The project was not governed, the files were exported without the database, or an older version made them.'
    : 'missing' in audit ? `The manifest says that the number is missing. ${audit.missing}`.trim() : asked.database === undefined ? 'It was not compared with the database. Name it with --database.' : undefined;
  let [altered, different, newer]: [string[], string[], number | null] = [[], [], null];
  if (mark && asked.database !== undefined) {
    const now = await withDatabase(asked.database, asked.ca, (c) => readHistory(c, mark.project, mark));
    // The sums are worked out here as well, up to that event, and not only by the server.
    const upTo = auditOf(mark.project, now, { from: null, to: mark.number });
    const end = now.events.at(-1)?.number ?? 0;
    if (end < mark.number) different = [`The database does not hold event ${mark.number}. ${end ? `Its last event is ${end}.` : 'It holds no event.'}`];
    else if (upTo.last?.number !== mark.number || upTo.last.sum !== mark.sum) different = [`Event ${mark.number} in the database is not the one that the manifest names.`];
    altered = [...new Set([...now.altered, ...readExport(auditJson(upTo)).altered])].map((x) => `In the database: ${x}`);
    newer = now.events.filter((e) => e.number > mark.number).length;
  }
  const verdict = untold !== undefined ? 'cannot be told' : altered.length || different.length ? 'does not match' : 'matches';
  return {
    data: {
      release: { baseline: identity.get('# Baseline') || null, revision: identity.get('# Revision') || null, checksum: identity.get('# Checksum') || null },
      project: mark?.project ?? null, last: mark ? { number: mark.number, sum: mark.sum } : null, read: mark?.read ?? null, verdict, why: untold ?? null, database: newer === null ? null : { newer }, findings: [...different, ...altered],
    },
    text: [
      ...section('The manifest', [`Baseline ${identity.get('# Baseline') || 'not named'}.`, ...(mark ? [`Project ${JSON.stringify(mark.project)}, event ${mark.number}, sum ${mark.sum}, read ${mark.read}.`] : [])]),
      ...section('Findings', [...different, ...altered]),
      ...section('What it shows', [
        untold !== undefined ? `Whether the history matches cannot be told. ${untold}` : verdict === 'matches' ? `The history matches: it still leads to event ${mark!.number}.` : 'The history does not match. Records were changed in the database, or the number in the manifest was.',
        ...(newer === null ? [] : [`The database holds ${plural(newer, 'newer event')}.`]),
      ]),
      '', 'This does not look at the files of the release. "release verify" does. Whoever can change the manifest can change the number in it, so keep it out of reach of the administrator of the database.',
    ],
    counts: { altered: altered.length, different: different.length, untold: untold === undefined ? 0 : 1 }, fault: false,
  };
}

type Values = Record<string, string | string[] | boolean | undefined>;
const str = (v: Values, name: string) => v[name] as string | undefined;
const needed = (v: Values, name: string, what: string) => { const got = str(v, name); if (!got) throw new Refusal(EXIT.usage, `Name ${what} with --${name}.`); return got; };
const number = (v: Values, name: string): number | null => {
  const got = str(v, name);
  if (got === undefined) return null;
  if (!/^[1-9]\d{0,14}$/.test(got)) throw new Refusal(EXIT.usage, `--${name} is the number of an event, such as 12.`);
  return Number(got);
};
const text = { type: 'string' } as const;

export const HISTORY_COMMANDS = {
  'govern history': {
    usage: 'govern history <project> --database <url> --out <file> [--format json|csv] [--from <event>] [--to <event>] [--ca <file>] [--replace]', what: 'The audit history of a governed project, read from its database',
    one: 'the project, as it is called in the database', options: { database: text, out: text, format: text, from: text, to: text, ca: text, replace: { type: 'boolean' } as const }, classes: {}, failOn: [] as string[], noFolder: true,
    run: async (project: string, v: Values) => {
      const [url, file, format] = [needed(v, 'database', 'the database'), needed(v, 'out', 'the file to write'), str(v, 'format') ?? 'json'];
      if (format !== 'json' && format !== 'csv') throw new Refusal(EXIT.usage, '--format is json or csv.');
      const [from, to] = [number(v, 'from'), number(v, 'to')];
      if (from !== null && to !== null && from > to) throw new Refusal(EXIT.usage, '--from comes after --to.');
      const output = new Output(dirname(file), [], v.replace === true);
      await output.check(basename(file));
      return { result: await history({ project, database: url, ca: str(v, 'ca'), format, range: from === null && to === null ? null : { from, to } }, output, file) };
    },
  },
  'govern verify': {
    usage: 'govern verify <file> [--database <url>] [--control <number>] [--ca <file>]', what: 'Whether an exported audit history is unchanged, and whether it still agrees with the database. With the manifest of a release: whether the history in the database still leads to the event that it names',
    one: 'the exported file, or the manifest of a release', options: { database: text, control: text, ca: text }, classes: HISTORY_CLASSES, failOn: Object.keys(HISTORY_CLASSES), noFolder: true,
    run: async (file: string, v: Values) => ({ result: await verifyHistory(file, { database: str(v, 'database'), control: str(v, 'control'), ca: str(v, 'ca') }) }),
  },
};
