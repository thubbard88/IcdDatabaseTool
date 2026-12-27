import { readFile, stat } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { version } from '../../package.json';
import { brief } from '../core/brief';
import { plural } from '../core/routing';
import { ProjectFileError } from '../storage/checked';
import type { Connection } from '../storage/connection';
import type { DatabaseLocation } from '../storage/location';
import { connect } from '../storage/postgresDriver';
import { RefusedError, UnreachableError } from '../storage/repository';
import { judge, type Judge } from './apart';
import type { Report } from './report';
import { NotChecked, read, record, stillSays, toCheck, WAITS, type Checker, type Due, type Reading } from './server';

/**
 * icd-checker looks once at the governed projects of a database that ask for a second check, hands in a report on each, and ends.
 * docs/checker.md is its guide.
 */

/** Goes up when a field of the JSON is removed, renamed or changes its meaning. A new field does not change it. */
export const JSON_VERSION = 1;

/** The numbers mean what they mean for the command line tool (docs/cli.md). 1 is also what Node itself ends with. */
export const EXIT = { ok: 0, fault: 1, usage: 2, blocked: 20, notChecked: 30 } as const;
type ExitCode = (typeof EXIT)[keyof typeof EXIT];
const OUTCOME: Record<ExitCode, string> = { 0: 'ok', 1: 'fault', 2: 'usage', 20: 'blocked', 30: 'not checked' };

/** The command cannot be carried out as it is written. */
class Usage extends Error {}

const text = { type: 'string' } as const;
const flag = { type: 'boolean' } as const;
const OPTIONS = { host: text, port: text, database: text, user: text, project: text, 'password-file': text, ca: text, 'time-limit': text, json: flag, help: flag, version: flag };

/** In seconds. A project with 10,000 signals takes a small part of it. */
export const TIME_LIMIT = 300;

const HELP = `icd-checker ${version}

Checks the committed design of governed projects again, by the release policy of each, and hands the report to the database.
It looks once and ends. It writes nothing but the report.

  icd-checker --host <host> --database <name> --user <account> [--project <name>]

  --host <host>            The server. The connection is encrypted, except to this very computer.
  --port <number>          Its port. 5432 when it is left out.
  --database <name>        The database.
  --user <account>         The account of the checker. PGUSER when it is left out.
  --project <name>         Only this project. All that this account is to check when it is left out.
  --password-file <file>   A file that holds the password and nothing else. PGPASSWORD when it is left out.
  --ca <file>              The root certificate of your organisation, in PEM form, if it issues its own.
  --time-limit <seconds>   How long the work on one project may take. ${TIME_LIMIT} when it is left out. A project that takes longer gets no
                           report, and the others get theirs.
  --json                   The whole answer as JSON.
  --version, --help

The password is never an argument, as other programs on the computer can read those.

Ends with 0 when every report was taken and nothing blocks, 20 when something blocks a release, 30 when a project could not be
checked or its report was refused, 2 for a command that cannot be carried out, and 1 for a fault.
`;

/** What the program is given from outside. A test takes the place of the server here. */
export interface World {
  env: Record<string, string | undefined>;
  /** The bytes of this program, to say which file it is. */
  sha256: string;
  connect?: (at: DatabaseLocation, password: string, ca?: string) => Promise<Connection>;
  /** Without it the work is done in this thread, and nothing ends it. */
  judge?: Judge;
}

interface Asked { at: DatabaseLocation; password: string; ca?: string; project?: string; seconds: number }

/** One project, as it went. */
interface Line {
  project: string;
  outcome: 'passes' | 'blocked' | 'not asked for' | 'not checked';
  /** The check that counts is from an earlier run, and nothing changed since. Then there is no report here. */
  before?: true;
  revision?: string;
  checksum?: string;
  /** The number under which the server recorded the report. */
  event?: number;
  /** Why it was not checked or not recorded, or what the server says of an earlier check that did not pass. */
  why?: string;
  report?: Report;
}

function parsed(args: string[]) {
  try {
    return parseArgs({ args, options: OPTIONS, strict: true, allowPositionals: false }).values;
  } catch (e) {
    // What Node says can hold what was typed, and somebody may have typed the password.
    const { code = '', message } = e as { code?: string; message: string };
    const option = /'(--?[a-z][a-z-]*)/i.exec(message)?.[1];
    if (/^--?pass/i.test(option ?? '') && option !== '--password-file') throw new Usage('The password is never an argument. Give it in PGPASSWORD, or in a file with --password-file. If it was a real one, change it: other programs can have read it.');
    if (code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION') throw new Usage(`There is no option ${option ?? 'of that name'}.`);
    if (code === 'ERR_PARSE_ARGS_UNEXPECTED_POSITIONAL') throw new Usage('Something on the command line belongs to no option.');
    throw new Usage(`The option ${option ?? 'that was given'} needs a value, or takes none.`);
  }
}

async function passwordFrom(file: string | undefined, env: World['env']): Promise<string> {
  if (file === undefined) {
    if (!env.PGPASSWORD) throw new Usage('Give the password of the account in PGPASSWORD, or in a file with --password-file.');
    return env.PGPASSWORD;
  }
  const [mode, held] = await Promise.all([stat(file), readFile(file, 'utf8')]).then(([s, t]) => [s.mode, t] as const, () => { throw new Usage(`The file ${file} cannot be read.`); });
  // Windows has no such bits. There the rights of the folder count, and the guide says how to set them.
  if (process.platform !== 'win32' && mode & 0o007) throw new Usage(`Every account of this computer may use the file ${file}. Take that right away, for example with chmod 600.`);
  const password = held.replace(/^\uFEFF/, '').replace(/\r?\n$/, '');
  if (!password || /[\r\n]/.test(password)) throw new Usage(`The file ${file} has to hold the password in one line, and nothing else.`);
  return password;
}

async function askedOf(v: ReturnType<typeof parsed>, env: World['env']): Promise<Asked> {
  const user = v.user ?? env.PGUSER;
  if (!v.host || !v.database || !user) throw new Usage('Name the server with --host, the database with --database and the account with --user. --help lists all options.');
  const port = Number(v.port ?? 5432);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Usage('--port has to be a whole number from 1 to 65535.');
  const seconds = Number(v['time-limit'] ?? TIME_LIMIT);
  // A timer of Node takes no longer one than 24 days.
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > 86400) throw new Usage('--time-limit has to be a whole number of seconds from 1 to 86400.');
  if (v.project === '') throw new Usage('--project needs the name of a project.');
  const ca = v.ca === undefined ? undefined : await readFile(v.ca, 'utf8').catch(() => { throw new Usage(`The file ${v.ca} cannot be read.`); });
  return { at: { kind: 'postgres', host: v.host, port, database: v.database, user, project: '' }, password: await passwordFrom(v['password-file'], env), ca, project: v.project, seconds };
}

const code = (e: unknown) => (e as { code?: unknown }).code;
/** What the driver advises is for the workbench. */
const inOurWords = (message: string) => message.replace(/ Run "ICD Workbench: Connect to Database" to enter it again\./, ' Look at PGPASSWORD or the file of --password-file.').replace(/in the setting icdWorkbench\.postgresCertificate\./, 'with --ca.');

/** Why something could not be done, for one of the reasons that are no fault of this program. */
function reasonOf(e: unknown, user: string): string | undefined {
  if (e instanceof RefusedError || e instanceof UnreachableError) return inOurWords(e.message);
  if (e instanceof NotChecked || e instanceof ProjectFileError) return e.message;
  if (code(e) === '42501') return `The database does not let "${user}" do this. The administrator of the database names the account as a checker, and the project manager gives it the right to check. It said: ${(e as Error).message}`;
  // Any other answer of the server has a code of five characters and a severity.
  if (typeof (e as { severity?: unknown }).severity === 'string') return `The database said: ${(e as Error).message}`;
  return undefined;
}

/** With a limit where the work is done apart. */
type Work = (r: Reading) => ReturnType<Judge>;

async function check(c: Connection, { name, revision, evidence }: Partial<Due> & Pick<Due, 'name'>, checker: Checker, work: Work): Promise<Line> {
  // The timer comes often, and most often nothing changed. The same report again would add nothing.
  if (typeof evidence === 'number') {
    const why = await stillSays(c, name);
    return { project: name, outcome: why === null ? 'passes' : 'blocked', before: true, revision, event: evidence, ...(why === null ? {} : { why }) };
  }
  const reading = await read(c, name);
  const made = await work(reading);
  if (!made) return { project: name, outcome: 'not asked for', revision: reading.revision };
  const { checksum, report } = made;
  const said = await record(c, reading, checksum, checker, report);
  const line = { project: name, revision: reading.revision, checksum, report };
  return said.ok ? { ...line, outcome: report.result, event: said.event } : { ...line, outcome: 'not checked', why: `The server refused the report: ${said.why}` };
}

async function connected(at: DatabaseLocation, password: string, ca?: string): Promise<Connection> {
  const c = await connect(at, password, { encryption: 'auto', ...(ca ? { ca } : {}) });
  await c.query(WAITS);
  return c;
}

const blocking = (r: Report) => r.reasons.filter((x) => x.effect === 'blocks');
/** In one line, whatever a name holds. */
const oneLine = (s: string) => s.replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, ' ');
/** The same value as JSON, in which every character shows: one that moves the cursor, hides text or turns its direction is written as an escape. */
const shownJson = (value: unknown) => JSON.stringify(value, null, 2).replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, (c) => (c === '\n' ? c : c.replace(/[^]/g, (x) => `\\u${x.charCodeAt(0).toString(16).padStart(4, '0')}`)));
/** A name in a line. In the JSON it is whole. */
const inLine = (name: string) => brief(name, 200);
function said(l: Line): string {
  const at = l.revision === undefined ? inLine(l.project) : `${inLine(l.project)}: ${inLine(l.revision)}`;
  if (l.before) return `${at} was checked already, and nothing changed since. ${l.why ?? 'Nothing in it blocks a release.'}`;
  switch (l.outcome) {
    case 'passes': return `${at} was checked again, and nothing in it blocks a release.`;
    case 'blocked': { const all = blocking(l.report!); return `${at} was checked again, and ${plural(all.length, 'thing')} ${all.length === 1 ? 'blocks' : 'block'} a release. The first: ${inLine(all[0].item)}: ${all[0].text}`; }
    case 'not asked for': return `${inLine(l.project)}: its release policy asks for no second check.`;
    case 'not checked': return `${at} has no new report. ${l.why}`;
  }
}

export interface Said { code: ExitCode; stdout: string; stderr: string }

export async function run(args: string[], world: World): Promise<Said> {
  const checker: Checker = { version, sha256: world.sha256 };
  const json = args.includes('--json');
  let password = '';
  /** Whatever a server or the system says, the password is not in it. */
  const safe = (s: string) => (password ? s.split(password).join('[password]') : s);
  const answer = (exit: ExitCode, lines: Line[], error?: string): Said => {
    const shown = lines.map((l) => (l.why === undefined ? l : { ...l, why: brief(safe(l.why)) }));
    const why = error === undefined ? undefined : brief(safe(error));
    if (json) return { code: exit, stdout: `${shownJson({ tool: 'icd-checker', jsonVersion: JSON_VERSION, checker, outcome: OUTCOME[exit], projects: shown, error: why ?? null })}\n`, stderr: '' };
    return { code: exit, stdout: shown.map((l) => `${oneLine(said(l))}\n`).join(''), stderr: why === undefined ? '' : `${oneLine(why)}\n` };
  };
  let c: Connection | undefined;
  const lines: Line[] = [];
  let [user, faulty] = ['', false];
  try {
    const v = parsed(args);
    if (v.help) return { code: EXIT.ok, stdout: HELP, stderr: '' };
    if (v.version) return { code: EXIT.ok, stdout: json ? `${JSON.stringify(checker)}\n` : `${version}\nsha256 ${checker.sha256}\n`, stderr: '' };
    const asked = await askedOf(v, world.env);
    ({ password } = asked);
    ({ user } = asked.at);
    c = await (world.connect ?? connected)(asked.at, password, asked.ca);
    const work: Work = async (r) => (world.judge ? world.judge(r, checker, asked.seconds) : judge(r, checker));
    const all = await toCheck(c);
    const mine = asked.project === undefined ? all : all.filter((x) => x.name === asked.project);
    // Asked for by name, it gets a line with the reason in any case.
    for (const one of mine.length || asked.project === undefined ? mine : [{ name: asked.project }]) {
      try {
        lines.push(await check(c, one, checker, work));
      } catch (e) {
        // Without the server there is no use in going on. A fault in one project does not keep the others from being checked.
        if (e instanceof UnreachableError) throw e;
        lines.push({ project: one.name, outcome: 'not checked', why: reasonOf(e, user) ?? `This is a fault in the checker: ${e instanceof Error ? e.message : String(e)}` });
        if (reasonOf(e, user) === undefined) faulty = true;
      }
    }
  } catch (e) {
    if (e instanceof Usage) return answer(EXIT.usage, lines, e.message);
    const why = reasonOf(e, user);
    return why === undefined ? answer(EXIT.fault, lines, `This is a fault in the checker: ${e instanceof Error ? e.message : String(e)}`) : answer(EXIT.notChecked, lines, why);
  } finally {
    c?.close();
  }
  const has = (o: Line['outcome']) => lines.some((l) => l.outcome === o);
  if (!json && !lines.length) return { code: EXIT.ok, stdout: 'No project asks this account for a second check.\n', stderr: '' };
  return answer(faulty ? EXIT.fault : has('not checked') ? EXIT.notChecked : has('blocked') ? EXIT.blocked : EXIT.ok, lines);
}
