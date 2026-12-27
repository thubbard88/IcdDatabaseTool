// @vitest-environment node
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import manifest from '../package.json';
import { askForDatabase, connectTo, databaseLocation, secretKey, type Questions, type Surroundings } from '../src/extension/database';
import { labelOf, sameLocation, type DatabaseLocation } from '../src/storage/location';
import { connect } from '../src/storage/postgresDriver';
import { RefusedError, tablesReady, type Connection } from '../src/storage/postgresRepository';
import { setUpScript, STEPS } from '../src/storage/postgresTables';
import { EMPTY } from '../src/storage/repository';
import { sampleProject } from '../src/webview/model/sample';
import { embedded, type Server } from './postgresServer';
import { postgresRepository } from './present';

const place: DatabaseLocation = { kind: 'postgres', host: 'db.example.com', port: 5432, database: 'icd', user: 'ann', project: 'Demo' };
let secrets: Map<string, string>;
let trusted: boolean;
const dial = vi.fn<Surroundings['connect']>();
const around: Surroundings = {
  secrets: { get: async (k) => secrets.get(k), store: async (k, v) => void secrets.set(k, v) },
  trusted: () => trusted, security: async () => ({ encryption: 'auto' }), connect: dial,
};
beforeEach(() => { secrets = new Map(); trusted = true; dial.mockReset(); });

it('reads the setting, and reports what is missing before going anywhere', async () => {
  expect(databaseLocation({ host: ' db.example.com ', database: 'icd', user: 'ann', project: 'Demo', password: 'x' })).toEqual(place);
  secrets.set(secretKey(place), 'pw');
  for (const [setting, missing] of [[undefined, 'host, database, user, project'], [{ ...place, host: 5 }, 'host'], [{ ...place, port: 'x' }, 'port'], [{ ...place, project: '' }, 'project']] as const) {
    await expect(connectTo(databaseLocation(setting), around)).rejects.toThrow(`no usable ${missing}.`);
  }
  expect(dial).not.toHaveBeenCalled();
});

it('makes no connection from a workspace that is not trusted, or without a password that was entered for that server', async () => {
  secrets.set(secretKey(place), 'pw');
  trusted = false;
  expect(await connectTo(place, around).catch((e) => e)).toBeInstanceOf(RefusedError);
  const ui = { input: vi.fn(), pick: vi.fn(), ask: vi.fn(), showSql: vi.fn() };
  await expect(askForDatabase(ui, around, place)).rejects.toThrow(/not trusted/);
  expect(ui.input).not.toHaveBeenCalled();
  trusted = true;
  for (const other of [{ ...place, host: 'evil.example.com' }, { ...place, port: 5433 }, { ...place, user: 'bob' }, { ...place, database: 'x' }]) await expect(connectTo(other, around)).rejects.toThrow(/No password is stored/);
  expect(dial).not.toHaveBeenCalled();
  await connectTo({ ...place, project: 'Another' }, around);
  expect(dial.mock.calls[0][1]).toBe('pw');
});

it('has no place for a password in the settings, and none for weakening the connection in a workspace', () => {
  const settings = manifest.contributes.configuration.properties;
  expect(Object.keys(settings['icdWorkbench.postgres'].properties)).toEqual(['host', 'port', 'database', 'user', 'project']);
  expect(settings['icdWorkbench.postgres'].additionalProperties).toBe(false);
  for (const s of ['icdWorkbench.postgresEncryption', 'icdWorkbench.postgresCertificate'] as const) expect(settings[s].scope).toBe('machine');
  expect(settings['icdWorkbench.storage'].default).toBe('folder');
  expect(manifest.capabilities.untrustedWorkspaces.supported).toBe(false);
});

it('names a location without a password, and tells one from another', () => {
  expect(labelOf(place)).toBe('Demo in database icd on db.example.com');
  expect(labelOf({ ...place, port: 1 })).toBe('Demo in database icd on db.example.com:1');
  expect(sameLocation(place, { ...place })).toBe(true);
  for (const other of [{ ...place, project: 'x' }, { ...place, host: 'x' }, { ...place, user: 'x' }]) expect(sameLocation(place, other)).toBe(false);
  expect(sameLocation(place, { kind: 'folder', path: 'x' })).toBe(false);
});

let server: Server;
beforeAll(async () => { server = await embedded(); }, 60_000);
afterAll(() => server?.stop());

it('goes from nothing to a project: asks, makes the tables only when told to, and keeps the password once it has worked', async () => {
  const { host, port, database, user } = server.at('');
  let answers: Record<string, string | undefined> = { Server: host, Port: String(port), Database: database, 'User name': user, Password: 'pw', 'Name of the new project': 'First' };
  let button: string | undefined;
  const shown: string[] = [];
  const checks: (string | undefined)[] = [];
  const ui: Questions = {
    input: async ({ prompt, value, check }) => {
      const key = Object.keys(answers).find((k) => prompt.startsWith(k))!;
      const answer = key in answers ? answers[key] : value;
      if (answer !== undefined) checks.push(check?.(answer));
      return answer;
    },
    pick: async (_title, choices) => { shown.push(...choices); return choices[0]; },
    ask: async (_m, _d, ...choices) => { expect(choices).toEqual(['Create the tables', 'Show the SQL']); return button; },
    showSql: async (sql) => shown.push(sql),
  };
  const nowhere = databaseLocation(undefined);

  dial.mockRejectedValueOnce(new Error('no'));
  await expect(askForDatabase(ui, around, nowhere)).rejects.toThrow('no');
  expect(secrets.size).toBe(0);

  dial.mockImplementation((...how): Promise<Connection> => connect(...how));
  const tables = async () => (await server.sql(`select 1 from information_schema.schemata where schema_name = 'icd_workbench'`)).length;
  expect(await askForDatabase(ui, around, nowhere)).toBeUndefined();
  button = 'Show the SQL';
  expect(await askForDatabase(ui, around, nowhere)).toBeUndefined();
  expect(shown.pop()).toMatch(/^begin;[^]*create table icd_workbench\.signals[^]*commit;\n$/);
  expect(await tables()).toBe(0);
  button = 'Create the tables';
  const at = (await askForDatabase(ui, around, nowhere))!;
  expect(at).toEqual(server.at('First'));
  expect(await tables()).toBe(1);
  expect([...secrets]).toEqual([[secretKey(at), 'pw']]);

  await postgresRepository(at.project, { connect: () => connectTo(at, around), user }).save(sampleProject(), EMPTY);
  answers = { ...answers, Password: '' };
  expect(await askForDatabase(ui, around, at)).toEqual(at);
  expect(shown).toEqual(['First', 'New project...']);
  expect(dial.mock.calls.at(-1)![1]).toBe('pw');
  // For a copy the name must be a new one.
  await askForDatabase(ui, around, at, 'new');
  expect(checks.pop()).toMatch(/already/);
  answers = { ...answers, Password: undefined };
  expect(await askForDatabase(ui, around, at)).toBeUndefined();
});

it('offers to update tables of an older version, and shows only the SQL that they need', async () => {
  const older = await embedded();
  try {
    const { host, port, database, user } = older.at('');
    const c = await older.connect();
    await c.query(STEPS[0]);
    const answers: Record<string, string> = { Server: host, Port: String(port), Database: database, 'User name': user, Password: 'pw', 'Name of the new project': 'First' };
    const shown: string[] = [];
    let button = 'Show the SQL';
    const ui: Questions = {
      input: async ({ prompt }) => answers[Object.keys(answers).find((k) => prompt.startsWith(k))!],
      pick: async (_title, choices) => choices[0],
      ask: async (_m, detail, ...choices) => { expect(detail).toMatch(/Everybody who uses this database has to update/); expect(choices).toEqual(['Update the tables', 'Show the SQL']); return button; },
      showSql: async (sql) => shown.push(sql),
    };
    dial.mockImplementation(() => older.connect());
    expect(await askForDatabase(ui, around, databaseLocation(undefined))).toBeUndefined();
    expect(shown).toEqual([setUpScript(1)]);
    expect(await tablesReady(c)).toBe(false);
    button = 'Update the tables';
    expect((await askForDatabase(ui, around, databaseLocation(undefined)))!.project).toBe('First');
    expect(await tablesReady(c)).toBe(true);
    c.close();
  } finally { await older.stop(); }
}, 60_000);

it('offers to add the table for targets and bindings to tables that work without it, and goes on without', async () => {
  const older = await embedded();
  try {
    const { host, port, database, user } = older.at('');
    const c = await older.connect();
    for (const step of STEPS.slice(0, 3)) await c.query(step);
    const answers: Record<string, string> = { Server: host, Port: String(port), Database: database, 'User name': user, Password: 'pw', 'Name of the new project': 'First' };
    const shown: string[] = [];
    let button: string | undefined;
    const ui: Questions = {
      input: async ({ prompt }) => answers[Object.keys(answers).find((k) => prompt.startsWith(k))!],
      pick: async (_title, choices) => choices[0],
      ask: async (_m, detail, ...choices) => { expect(detail).toMatch(/software endpoints, signal bindings.*has to update/); expect(choices).toEqual(['Update the tables', 'Show the SQL', 'Not now']); return button; },
      showSql: async (sql) => shown.push(sql),
    };
    dial.mockImplementation(() => older.connect());
    const ask = () => askForDatabase(ui, around, databaseLocation(undefined));
    expect(await ask()).toBeUndefined();
    button = 'Show the SQL';
    expect(await ask()).toBeUndefined();
    expect(shown).toEqual([setUpScript(3)]);
    button = 'Not now';
    expect((await ask())!.project).toBe('First');
    expect(await tablesReady(c)).toBe(false);
    button = 'Update the tables';
    expect((await ask())!.project).toBe('First');
    expect(await tablesReady(c)).toBe(true);
    c.close();
  } finally { await older.stop(); }
}, 60_000);
