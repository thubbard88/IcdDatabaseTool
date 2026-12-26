import { accountOf, serverOf, type DatabaseLocation } from '../storage/location';
import type { Security } from '../storage/postgresDriver';
import { projectNames, RefusedError, setUpTables, tablesFormat, type Connection } from '../storage/postgresRepository';
import { setUpScript, TABLES_FORMAT, TABLES_NEEDED } from '../storage/postgresTables';

/**
 * Finding the way to a database: settings, password and the questions asked.
 * Knows nothing of the editor, so it can be tested on its own.
 */

/** The editor's secret storage. */
export interface Secrets {
  get(key: string): PromiseLike<string | undefined>;
  store(key: string, value: string): PromiseLike<void>;
}

export interface Surroundings {
  secrets: Secrets;
  /** False in a workspace that the user has not said they trust. */
  trusted: () => boolean;
  security: () => Promise<Security>;
  /** Opens a connection. Loaded when first needed, so that who keeps files never loads the driver. */
  connect: (at: DatabaseLocation, password: string, security: Security) => Promise<Connection>;
}

/** Bound to the server and the account: settings that name another server do not get this one's password sent there. */
export const secretKey = (at: DatabaseLocation) => `icdWorkbench.postgres:${accountOf(at)}`;

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/** Reads the setting. What is missing stays empty, and is reported when it is needed. */
export function databaseLocation(setting: unknown): DatabaseLocation {
  const s = (typeof setting === 'object' && setting !== null ? setting : {}) as Record<string, unknown>;
  const port = s.port === undefined ? 5432 : Number(s.port);
  return { kind: 'postgres', host: text(s.host), port, database: text(s.database), user: text(s.user), project: text(s.project) };
}

export const goodPort = (port: number) => Number.isInteger(port) && port > 0 && port < 65536;

function mayConnect(at: DatabaseLocation, around: Surroundings): void {
  if (!around.trusted()) throw new RefusedError('No connection is made from a workspace that is not trusted.');
  const missing = [...(['host', 'database', 'user', 'project'] as const).filter((k) => !at[k]), ...(goodPort(at.port) ? [] : ['port'])];
  if (missing.length) throw new RefusedError(`The setting icdWorkbench.postgres has no usable ${missing.join(', ')}. Run "ICD Workbench: Connect to Database".`);
}

/** Connects with the stored password. Does not go near the server without one. */
export async function connectTo(at: DatabaseLocation, around: Surroundings): Promise<Connection> {
  mayConnect(at, around);
  const password = await around.secrets.get(secretKey(at));
  if (password === undefined) throw new RefusedError(`No password is stored for "${at.user}" in database ${serverOf(at)}. Run "ICD Workbench: Connect to Database" to enter it.`);
  return around.connect(at, password, await around.security());
}

export interface Questions {
  /** `check` gives what is wrong with an answer. */
  input(q: { title: string; prompt: string; value?: string; password?: boolean; check?: (value: string) => string | undefined }): PromiseLike<string | undefined>;
  pick(title: string, choices: string[]): PromiseLike<string | undefined>;
  /** A question with buttons; undefined when it is dismissed. */
  ask(message: string, detail: string, ...choices: string[]): PromiseLike<string | undefined>;
  showSql(sql: string): PromiseLike<unknown>;
}

const NEW = 'New project...';
const required = (value: string) => (value.trim() ? undefined : 'This is needed.');

/**
 * Asks for a database and a project in it, tries the connection, and makes the
 * tables if they are not there and the user agrees. The password is stored
 * once it has worked. Undefined when the user breaks off. `only: 'new'` is
 * for a copy: it asks for the name of a project that is not there yet.
 */
export async function askForDatabase(ui: Questions, around: Surroundings, before: DatabaseLocation, only?: 'new'): Promise<DatabaseLocation | undefined> {
  if (!around.trusted()) throw new RefusedError('No connection is made from a workspace that is not trusted.');
  const title = 'Connect to a PostgreSQL database';
  const host = await ui.input({ title, prompt: 'Server: name or address', value: before.host || 'localhost', check: required });
  if (host === undefined) return undefined;
  const port = await ui.input({ title, prompt: 'Port', value: String(goodPort(before.port) ? before.port : 5432), check: (v) => (goodPort(Number(v)) ? undefined : 'A number from 1 to 65535.') });
  if (port === undefined) return undefined;
  const database = await ui.input({ title, prompt: 'Database', value: before.database, check: required });
  if (database === undefined) return undefined;
  const user = await ui.input({ title, prompt: 'User name in the database', value: before.user, check: required });
  if (user === undefined) return undefined;
  const at = databaseLocation({ host, port, database, user, project: '' });

  const kept = await around.secrets.get(secretKey(at));
  const typed = await ui.input({ title, password: true, prompt: `Password of "${at.user}". It goes into the editor's secret storage, not into a settings file.${kept ? ' Leave it empty to use the one stored before.' : ''}` });
  if (typed === undefined) return undefined;
  const password = typed || kept || '';

  const c = await around.connect(at, password, await around.security());
  try {
    await around.secrets.store(secretKey(at), password);
    const format = await tablesFormat(c);
    if (format < TABLES_FORMAT) {
      const go = format ? 'Update the tables' : 'Create the tables';
      // Tables that are new enough to work with can be left as they are.
      const usable = format >= TABLES_NEEDED;
      const choice = usable
        ? await ui.ask('The tables of this database can be brought up to date.', `${serverOf(at)} has no table for software endpoints, signal bindings and configurations yet. Nothing else needs it. Add it now, or see the SQL to have someone else run it. Your account needs to own the tables. Everybody who uses this database then has to update ICD Workbench, as older versions do not open it afterwards.`, go, 'Show the SQL', 'Not now')
        : await ui.ask('This database is not ready for ICD Workbench.', format ? `The tables in ${serverOf(at)} are from an older version. Bring them up to date now, or see the SQL to have someone else run it. Your account needs to own the tables. Everybody who uses this database has to update ICD Workbench, as older versions do not open it afterwards.`
          : `${serverOf(at)} has no tables for it. Create them now, or see the SQL to have someone else run it. Your account needs the right to create a schema in the database.`, go, 'Show the SQL');
      if (choice === 'Show the SQL') await ui.showSql(setUpScript(format));
      if (!(usable && choice === 'Not now')) {
        if (choice !== go) return undefined;
        await setUpTables(c);
      }
    }
    const names = await projectNames(c);
    let project: string | undefined = NEW;
    if (!only && names.length) project = await ui.pick('Which project?', [...names, NEW]);
    if (project === NEW) {
      project = await ui.input({ title, prompt: 'Name of the new project in the database', check: (v) => required(v) ?? (names.includes(v.trim()) ? 'There is a project with this name already.' : undefined) });
    }
    return project?.trim() ? { ...at, project: project.trim() } : undefined;
  } finally {
    c.close();
  }
}
