import { randomBytes } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import type { Project } from '../src/core/model/types';
import type { DatabaseLocation } from '../src/storage/location';
import { connect } from '../src/storage/postgresDriver';
import { type Connection } from '../src/storage/postgresRepository';
import { SCHEMA, TABLES } from '../src/storage/postgresTables';
import { EMPTY } from '../src/storage/repository';
import type { AsyncStorage } from './storages';
import { postgresRepository } from './present';

/**
 * PostgreSQL to test against, always through the real driver over a socket.
 *
 * embedded: PGlite, which is PostgreSQL compiled to run inside Node. It has
 *   one session that all connections take turns in, and no passwords or TLS,
 *   so it says nothing about two transactions at the same moment.
 * real: the server named by ICD_TEST_POSTGRES, such as
 *   postgres://postgres:secret@localhost:5432/postgres. The account must be
 *   allowed to create databases and roles: each test file gets a database of
 *   its own, which is removed afterwards. CI has such a server.
 */
export interface Server {
  at(project: string, user?: string): DatabaseLocation;
  password: string;
  connect(): Promise<Connection>;
  sql(text: string, values?: unknown[]): Promise<Record<string, unknown>[]>;
  stop(): Promise<void>;
}

const given = process.env.ICD_TEST_POSTGRES;
const REAL = given === 'none' ? undefined : given;
/** On the build server a missing database must fail, not skip, unless the job says that it has none. */
export const hasReal = !!REAL || (!!process.env.CI && given !== 'none');

const OPEN = { encryption: 'auto' } as const;

async function serve(place: Omit<DatabaseLocation, 'kind' | 'project'>, password: string, after: () => Promise<void>): Promise<Server> {
  const at = (project: string, user = place.user): DatabaseLocation => ({ kind: 'postgres', ...place, user, project });
  const open = () => connect(at(''), password, OPEN);
  const c = await open();
  return {
    at, password, connect: open, sql: async (text, values) => (await c.query(text, values)).rows,
    stop: async () => { c.close(); await after(); },
  };
}

export async function embedded(): Promise<Server> {
  const db = await PGlite.create();
  const server = new PGLiteSocketServer({ db, host: '127.0.0.1', port: 0, maxConnections: 50 });
  await server.start();
  const port = Number(server.getServerConn().split(':').pop());
  return serve({ host: '127.0.0.1', port, database: 'postgres', user: 'postgres' }, '', async () => { await server.stop(); await db.close(); });
}

export async function real(): Promise<Server> {
  if (!REAL) throw new Error('ICD_TEST_POSTGRES does not name a server.');
  const url = new URL(REAL);
  const place = { host: url.hostname, port: Number(url.port || 5432), user: decodeURIComponent(url.username) };
  const password = decodeURIComponent(url.password);
  const admin = await connect({ kind: 'postgres', ...place, database: url.pathname.slice(1), project: '' }, password, OPEN);
  const database = `icd_test_${randomBytes(6).toString('hex')}`;
  await admin.query(`create database ${database}`);
  return serve({ ...place, database }, password, async () => { await admin.query(`drop database ${database} with (force)`); admin.close(); });
}

export const servers: [string, () => Promise<Server>][] = [['the embedded engine', embedded], ...(hasReal ? [['a real server', real] as [string, () => Promise<Server>]] : [])];

let made = 0;
/** One project in a database that has its tables. */
export function postgresStorage(server: Server): AsyncStorage {
  const path = `project ${++made}`;
  const open = (wrap: (c: Connection) => Connection = (c) => c) => postgresRepository(path, { connect: async () => wrap(await server.connect()), user: server.at('').user, pollMs: 10 });
  const mine = `project_id = (select id from ${SCHEMA}.projects where name = $1)`;
  const setPart = (name: string, value: unknown) => server.sql(`insert into ${SCHEMA}.project_parts (project_id, name, kind, value) select id, $2, 'value', $3 from ${SCHEMA}.projects where name = $1
    on conflict (project_id, name) do update set kind = 'value', value = excluded.value`, [path, name, JSON.stringify(value)]);
  return {
    path, open,
    openBroken: () => {
      let writes = 0;
      return open((c) => ({
        close: c.close, get lost() { return c.lost; },
        query: async (sql, values) => { if (/^(insert|delete)/.test(sql) && ++writes === 3) throw new Error('disk full'); return c.query(sql, values); },
      }));
    },
    // By other means than a save from the present state: whatever is there goes first.
    put: async (p: Project) => { await server.sql(`delete from ${SCHEMA}.projects where name = $1`, [path]); await open().save(p, EMPTY); },
    held: async () => {
      const all: Record<string, unknown> = { projects: await server.sql(`select * from ${SCHEMA}.projects where name = $1`, [path]) };
      for (const t of ['project_parts', ...Object.values(TABLES).map((x) => x.table)]) all[t] = await server.sql(`select * from ${SCHEMA}.${t} where ${mine} order by ${t === 'project_parts' ? 'name' : 'record, copy'}`, [path]);
      return all;
    },
    label: async () => (await server.sql(`select value #>> '{}' as label from ${SCHEMA}.project_parts where name = 'baselineLabel' and ${mine}`, [path]))[0].label as string,
    spoil: async (collection, value) => { await setPart(collection, value); },
    addUnknown: async (text) => { await setPart('unknownThing', text); },
    makeNewer: async () => { await server.sql(`update ${SCHEMA}.projects set format = 99 where name = $1`, [path]); },
    notify: () => {},
    dispose: async () => { await server.sql(`delete from ${SCHEMA}.projects where name = $1`, [path]); },
  };
}
