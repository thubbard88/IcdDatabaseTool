// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { layoutOf, type FilePlace } from '../src/storage/layout';
import { named } from '../src/core/stored/names';
import { NotSetUpError, setUpTables, tablesReady, type Connection } from '../src/storage/postgresRepository';
import { toParts, toRows } from '../src/storage/postgresRows';
import type { Content } from '../src/core/stored/storedProject';
import { SCHEMA, setUpScript, STEPS } from '../src/storage/postgresTables';
import { pendingChanges } from '../src/core/changes';
import { formatAnswers } from './formatAnswers';
import { servers, type Server } from './postgresServer';
import { checked, fromFiles, postgresRepository } from './present';

/** A database as version 0.0.18 left it, with a project in format 1, and what this version makes of it. */
const dir = join(__dirname, 'fixtures/format1/worked');
const files = Object.fromEntries(readdirSync(dir).map((n) => [n, readFileSync(join(dir, n), 'utf8')]));
/** The files as one object, untouched. */
const raw = (): Content => Object.assign({}, ...(layoutOf(1).places as FilePlace[]).filter((x) => files[x.file]).map(({ file: n, keys }) => {
  const value = JSON.parse(files[n]) as Content;
  if (keys.length === 1) return { [keys[0]]: value };
  const { formatVersion: _v, ...rest } = value;
  return rest;
}));

describe.each(servers)('a database with tables of form 1, on %s', (_name, start) => {
  let server: Server;
  let c: Connection;
  const repo = () => checked(postgresRepository('p', { connect: () => server.connect(), user: 'me' }));
  const rows = async (table: string) => server.sql(`select record, copy, data::text as data, xmin::text as written from ${SCHEMA}.${table} order by record, copy`);
  /** What the views say, with devices and buses by name, as their IDs came with format 2. */
  const views = () => Promise.all([
    'select message_id, device_name, role from routing order by 1, 2, 3', 'select message_id, signal_id, place from message_signals order by 1, 3',
    'select realization_id, message_id, bus_name, id, label, address, rate_hz, payload_bytes from frames order by 1, 4', 'select device_name, name, bus_name, role from ports order by 1, 2, 3',
  ].map(ask));
  const ask = (sql: string) => server.sql(sql.replaceAll('from ', `from ${SCHEMA}.`));

  beforeAll(async () => {
    server = await start();
    c = await server.connect();
    await c.query(STEPS[0]);
    const id = (await c.query(`insert into ${SCHEMA}.projects (name, format) values ('p', 1) returning id`)).rows[0].id;
    for (const x of toParts(raw())) await c.query(`insert into ${SCHEMA}.project_parts (project_id, name, kind, value) values ($1, $2, $3, $4)`, [id, x.name, x.kind, x.value]);
    for (const [table, list] of Object.entries(toRows(raw(), {}))) {
      for (const r of list) await c.query(`insert into ${SCHEMA}.${table} (project_id, record, copy, position, data) values ($1, $2, $3, $4, $5)`, [id, r.record, r.copy, r.position, r.data]);
    }
  }, 60_000);
  afterAll(async () => { c?.close(); await server?.stop(); });

  it('is not opened until its tables are brought up to date, which changes no record', async () => {
    expect(await tablesReady(c)).toBe(false);
    const e = await repo().load().catch((x: unknown) => x);
    expect(e).toBeInstanceOf(NotSetUpError);
    expect((e as Error).message).toMatch(/format 1, from an older version.*brought up to date/);
    const data = async () => Object.fromEntries(await Promise.all(['devices', 'buses', 'history', 'baselines', 'last_changed', 'message_roles'].map(async (t) => [t, (await rows(t)).map((r) => r.data)])));
    const before = await data();
    await c.query('grant usage on schema icd_workbench to public; grant select on icd_workbench.routing, icd_workbench.messages to public; grant update on icd_workbench.messages to public');
    // What an administrator is given to run is the second step alone.
    expect(setUpScript(1)).not.toContain('create schema');
    await setUpTables(c);
    expect(await tablesReady(c)).toBe(true);
    expect(await data()).toEqual(before);
    expect(await server.sql(`select has_table_privilege('public', 'icd_workbench.routing', 'select') as kept`)).toEqual([{ kept: true }]);
    expect(await server.sql(`select has_table_privilege('public', 'icd_workbench.' || t, 'select') as reads, has_table_privilege('public', 'icd_workbench.' || t, 'update') as writes, has_table_privilege('public', 'icd_workbench.' || t, 'delete') as deletes from unnest(array['subscriptions', 'definition_revisions', 'interface_revisions']) t`)).toEqual(Array(3).fill({ reads: true, writes: true, deletes: false }));
    expect(await server.sql(`select format from ${SCHEMA}.projects`)).toEqual([{ format: 1 }]);
  });

  it('answers questions by name, also while the project is in format 1', async () => {
    expect(await ask(`select distinct device_name from routing where device = 'FCC-A'`)).toEqual([{ device_name: 'FCC-A' }]);
    expect(await ask(`select distinct bus_name from ports where bus = 'CAN-A'`)).toEqual([{ bus_name: 'CAN-A' }]);
  });

  it('gives the same design and answers as the folder, and is not written by opening it', async () => {
    const written = async () => (await Promise.all(['devices', 'buses', 'history', 'baselines', 'last_changed'].map(rows))).flat().map((r) => r.written);
    const before = await written();
    const { project } = (await repo().load())!;
    expect(project).toEqual(fromFiles(files));
    expect(formatAnswers(named(project))).toEqual(formatAnswers(named(fromFiles(files))));
    expect(await written()).toEqual(before);
    expect(await server.sql(`select format from ${SCHEMA}.projects`)).toEqual([{ format: 1 }]);
  });

  it('gets the new form with the next save, and commits and releases stay as they were', async () => {
    const [history, baselines, marks] = [await rows('history'), await rows('baselines'), await rows('last_changed')];
    const { project, revision } = (await repo().load())!;
    const pending = pendingChanges(named(project)).length;
    const answers = await views();
    await repo().save({ ...project, signals: project.signals.map((s, i) => (i ? s : { ...s, description: 'edited' })) }, revision);
    expect(await server.sql(`select format from ${SCHEMA}.projects`)).toEqual([{ format: 4 }]);
    expect(await rows('history')).toEqual(history);
    expect(await rows('baselines')).toEqual(baselines);
    // Nobody is named for the new form. A mark goes by the ID now, with the same person and time, and that of a message to its definition as well.
    const who = (xs: Record<string, unknown>[]) => [...new Set(xs.map((r) => { const { by, at } = JSON.parse(r.data as string); return `${by} ${at}`; }))].sort();
    expect(who(await rows('last_changed'))).toEqual(who(marks));
    // The views say what they said, though they are made from other tables now.
    expect(await views()).toEqual(answers);
    expect(answers.map((x) => x.length > 5)).toEqual([true, true, true, true]);
    expect(await rows('message_roles')).toEqual([]);
    expect((await rows('subscriptions')).length).toBeGreaterThan(5);
    const back = (await repo().load())!.project;
    expect(pendingChanges(named(back))).toHaveLength(pending + 1);
    expect(await ask(`select id, name, code from devices where name = 'FCC-A'`)).toEqual([{ id: 'ICD-DEV-0004', name: 'FCC-A', code: 'FCC-A' }]);
    expect(await ask(`select distinct device_name from routing where device = 'ICD-DEV-0004'`)).toEqual([{ device_name: 'FCC-A' }]);
    expect(await ask(`select distinct bus_name from ports where bus = 'ICD-BUS-0001'`)).toEqual([{ bus_name: 'CAN-A' }]);
    expect(await ask(`select distinct bus_name from frames where bus = 'ICD-BUS-0001'`)).toEqual([{ bus_name: 'CAN-A' }]);
  });
});
