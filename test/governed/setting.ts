import { randomBytes } from 'node:crypto';
import type { Project } from '../../src/core/model/types';
import { FORM } from '../../src/core/stored/names';
import { connect } from '../../src/storage/postgresDriver';
import { protectionScript } from '../../src/storage/postgresProtection';
import { setUpTables, type Connection } from '../../src/storage/postgresRepository';
import { EMPTY } from '../../src/storage/repository';
import { checksum } from '../../src/core/sha256';
import { sampleProject } from '../../src/webview/model/sample';
import { embedded, postgresStorage, real, type Server } from '../postgresServer';

/** A database with the protection, and people with an account each, for the tests of governed projects. */

export const PEOPLE = ['manager', 'ann', 'bob', 'rita', 'rolf', 'max', 'eve'] as const;
/** Accounts that only read, for a second check. Until an administrator names one of them as a checker it is like any other. */
export const CHECKERS = ['checker', 'spare'] as const;
const ACCOUNTS = [...PEOPLE, ...CHECKERS];
export type Who = (typeof PEOPLE | typeof CHECKERS)[number];
export type Answer = { ok: boolean; why?: string; event?: number };
export type Setting = Awaited<ReturnType<typeof setting>>;

export const codeOf = (work: Promise<unknown>) => work.then(() => 'done', (e) => (e as { code: string }).code);

/**
 * The embedded engine asks nobody for a password, so it has no proof of who somebody is, and the protection gives such a session no right.
 * There, and only in these tests, the name of the session is taken for that proof. What a real server says is tested on a real one.
 */
const PROOF = (sql: string) => sql.replace(/\bsystem_user\b/g, `('test:' || session_user)`);
/** One session that all take turns in: each statement of a person runs as their account, and the next one is the administrator's again. */
const inTurn = (c: Connection, name: string, admin: string): Connection => ({
  query: async (sql, values) => {
    // After an error within a transaction both of these fail, and only its end goes through.
    await c.query(`set session authorization ${name}`).catch((e) => { if ((e as { code?: string }).code !== '25P02') throw e; });
    try { return await c.query(sql, values); } finally { await c.query(`set session authorization ${admin}`).catch(() => {}); }
  },
  close: () => {}, get lost() { return c.lost; },
});

/** `change`: for a fault put into the script. `embedded`: on the engine inside Node, where two people cannot do something at the same moment. */
export async function setting({ before = async (_c: Connection, _as: (name: string) => string) => {}, change = (sql: string) => sql, embedded: inside = false } = {}) {
  const run = randomBytes(4).toString('hex');
  const as = (name: string) => `${name}_${run}`;
  const server: Server = await (inside ? embedded() : real());
  const c = await server.connect();
  const password = randomBytes(12).toString('hex');
  const at = {} as Record<Who, Connection>;
  const stop = async () => {
    for (const x of Object.values(at)) x.close();
    c.close();
    const names = [...ACCOUNTS, 'icd_members', 'icd_readers', 'icd_owner'].map(as);
    const there = (await server.sql('select rolname::text as n from pg_roles where rolname = any ($1::text[])', [names])).map((r) => r.n);
    if (there.length) { await server.sql(`drop owned by ${there.join(', ')} cascade`); await server.sql(`drop role ${there.join(', ')}`); }
    await server.stop();
  };
  // Accounts belong to the whole server, so each run has names of its own.
  const own = (sql: string) => (inside ? PROOF(sql) : sql).replace(/\bicd_(owner|members|readers)\b/g, (x) => as(x));
  try {
    await setUpTables(c);
    await c.query(ACCOUNTS.map((x) => `create role ${as(x)} login password '${password}';`).join('\n'));
    await before(c, as);
    await c.query(own(change(protectionScript())));
    await c.query(`grant ${as('icd_members')} to ${PEOPLE.map(as).join(', ')}; grant ${as('icd_readers')} to ${CHECKERS.map(as).join(', ')}`);
    for (const x of ACCOUNTS) at[x] = inside ? inTurn(c, as(x), server.at('').user) : await connect(server.at('', as(x)), password, { encryption: 'auto' });
  } catch (e) { await c.query('rollback'); await stop(); throw e; }

  /** One more session of an account, on a real server. */
  const session = (who: Who) => connect(server.at('', as(who)), password, { encryption: 'auto' });
  const rows = async (who: Who, sql: string, values?: unknown[]) => (await at[who].query(sql, values)).rows;
  /** From form 4 on set_policy() wants the number of the rules that were looked at. Where a test says none, those are the rules of now. */
  const seenRules = async (who: Who, p: unknown) => (Number((await rows(who, "select format from icd_governed.meta"))[0].format) < 4 ? [] : [null, await rulesSeen(who, p)]);
  /** As that account sees it, in its own session: another one could wait for a transaction of this one. */
  const rulesSeen = async (who: Who, p: unknown): Promise<number> => (await rows(who, 'select policy_no from icd_governed.projects where project_id = $1', [p]))[0]?.policy_no as number ?? 1;
  const call = async (who: Who, f: string, ...given: unknown[]) => callWith(who, f, f === 'set_policy' && given.length === 4 ? [...given, ...await seenRules(who, given[0])] : given);
  const callWith = async (who: Who, f: string, values: unknown[]) => (await rows(who, `select icd_governed.${f}(${values.map((_, i) => `$${i + 1}`)}) as a`, values))[0].a as Answer;
  /** "denied", or how many rows a statement changed: under row security a refusal can be silent. */
  const attempt = async (who: Who, sql: string, values?: unknown[]) => {
    try { return (await at[who].query(`with x as (${sql} returning 1) select count(*)::int as n from x`, values)).rows[0].n as number; } catch (e) { return (e as { code: string }).code === '42501' ? 'denied' : Promise.reject(e); }
  };
  const state = async (p: number) => (await server.sql('select * from icd_governed.projects where project_id = $1', [p]))[0] as { commit_no: number; checksum: string; policy_no: number; decisions_no: number };
  /** What was refused is beside the events. */
  const events = async (p: number, action: string) => (action === 'refused' ? await server.sql('select row_to_json(x) as data from icd_governed.refused x where project_id = $1 order by number', [p]) : await server.sql('select data from icd_governed.events where project_id = $1 and action = $2 order by number', [p, action])).map((r) => r.data as Record<string, any>);
  const commit = async (p: number, who: Who, name: string) => {
    const now = (await server.sql(`select value from icd_workbench.project_parts where project_id = $1 and name = 'committed'`, [p]))[0].value as { signals: object[] };
    const next = { ...now, signals: now.signals.map((s, i) => (i ? s : { ...s, description: name })) };
    const [was] = now.signals as { id: string; description?: string }[];
    const changes = [{ path: ['signals', was.id, 'description'], before: was.description, after: name }];
    return call(who, 'commit', p, (await state(p)).commit_no, JSON.stringify({ id: name, rev: name, format: FORM, message: name, design: checksum(next), changes }), JSON.stringify(next));
  };
  const approve = async (p: number, who: Who, role: string) => { const s = await state(p); return call(who, 'approve', p, s.commit_no, s.checksum, s.policy_no, s.decisions_no, role); };
  const release = async (p: number, who: Who, label: string) => { const s = await state(p); return call(who, 'release', p, s.commit_no, s.checksum, s.policy_no, label, '{"errors":0,"warnings":0}', 'test'); };
  const right = (p: number, who: Who, what: string, role = '', give = true) => call('manager', 'set_right', p, as(who), what, role, give, 'test');
  /** What an administrator does about edits that nobody is noted for. */
  const settle = (p: number, who: string[] = ['ann'], reason = 'test') => server.sql('select icd_governed.settle($1, $2, $3)', [p, who.map(as), reason]);
  const usualRights = async (p: number) => {
    for (const [who, what, role] of [['ann', 'edit'], ['bob', 'edit'], ['rita', 'review', 'Systems'], ['rolf', 'review', 'Safety'], ['max', 'release'], ['eve', 'read']] as [Who, string, string?][]) {
      const answer = await right(p, who, what, role);
      if (!answer.ok) throw new Error(answer.why);
    }
  };
  const project = async (given?: Project) => {
    const s = postgresStorage(server);
    await s.open().save(given ?? { ...sampleProject(), approvalRecords: [{ role: 'Systems', name: 'Rita', date: '2026-01-01', revision: 'r1', checksum: 'x' }] }, EMPTY);
    return { id: Number((await server.sql('select id from icd_workbench.projects where name = $1', [s.path]))[0].id), name: s.path };
  };
  const governed = async (given?: Project) => {
    const made = await project(given);
    await server.sql(`select icd_governed.govern($1, $2, array['Systems', 'Safety'], false, 'test')`, [made.id, as('manager')]);
    return made;
  };
  /** Somebody, or with nobody named the administrator, in another database of this server. */
  const into = (database: string, who?: Who) => connect({ ...server.at('', who && as(who)), database }, who ? password : server.password, { encryption: 'auto' });
  return { server, at, as, own, session, into, password, rows, call, rulesSeen, attempt, state, events, commit, approve, release, right, settle, usualRights, project, governed, stop };
}
