// @vitest-environment node
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { run } from '../src/cli/run';
import { LIMITS } from '../src/core/stored/acts';
import { governedOf, standingOf, type Standing } from '../src/storage/postgresGoverned';
import { moveOverScript, protectionUpdateScript } from '../src/storage/postgresMoveOver';
import { protectionForms, PROTECTION_FORMAT } from '../src/storage/postgresProtection';
import { setUpTables, type Connection } from '../src/storage/postgresRepository';
import { EMPTY } from '../src/storage/repository';
import { shapeOf } from '../src/core/stored/validate';
import { withDiscreteName } from '../src/core/discreteVariables';
import { releasable } from './releaseFixture';
import { embedded, type Server } from './postgresServer';
import { checked, postgresRepository } from './present';
import { asBefore, rightsIn } from './rightsIn';

/**
 * What brings a database with form 1 of the protection of governed projects to the form of today. Form 2 takes the flight software
 * variable of a discrete (#338), form 3 looks at more of what an account can have (#391), form 4 takes a release policy and a second check (#403, #405), and form 5 takes software as blocks (#428). The embedded engine has no accounts with rights, so what each of them may do is in test/governed.
 */

const [HEALTHY, FCCA] = ['ICD-DSC-0001', 'ICD-DEV-0004'];

it('form 1 is to the letter what version 0.0.30 put into databases', () => {
  // Never change this sum: what such a database has does not change with this program. A new rule goes into a new form.
  expect(createHash('sha256').update(protectionForms(1)).digest('hex')).toBe('cc7bfa5454f3c8fd73ec807841459912f0d45ad1e5cf41e559b979c3ea977d95');
});

it('form 2 differs from it in five functions, and in what the checks learned since', () => {
  const shapesOf = (sql: string) => JSON.parse(sql.slice(sql.indexOf('$shapes$') + 8, sql.lastIndexOf('$shapes$')));
  const two = protectionForms(2).slice(protectionForms(1).length);
  expect([...two.matchAll(/^create (?:or replace )?(\w+ [\w.]+)/gm)].map((m) => m[1])).toEqual(['function icd_governed.shapes', 'function icd_governed.saved', 'function icd_governed.govern', 'function icd_governed.unreadable', 'function icd_governed.wrote']);
  // Beside them it only looks at the form, sets it, and has the protection set up again.
  const beside = two.replace(/^create or replace function [^]*?\$\$;$/gm, '').replace(/^do \$\$[^]*?^end \$\$;$/m, 'LOOK');
  expect(beside.split('\n').filter(Boolean)).toEqual(['LOOK', 'update icd_governed.meta set format = 2;', 'select icd_governed.protect();']);
  /** The functions as form 1 has them, but for the numbers of the project formats. */
  for (const f of ['saved', 'govern']) {
    const of = (sql: string) => { const at = sql.indexOf(`function icd_governed.${f}(`); return sql.slice(at, sql.indexOf('end $$;', at)); };
    expect(of(two)).not.toBe(of(protectionForms(1)));
    expect(of(two).replace('1004, 1005, 1006', '1004, 1005').replace('4, 5, 6', '4, 5')).toBe(of(protectionForms(1)));
  }
  const full = (v: unknown, again: Record<string, unknown>): unknown => {
    if (typeof v !== 'object' || v === null) return v;
    const same = (v as { same?: string }).same;
    if (typeof same === 'string') return full(again[same], again);
    return Array.isArray(v) ? v.map((x) => full(x, again)) : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, full(x, again)]));
  };
  const [a, b] = [protectionForms(1), two].map((sql) => { const { again, ...rest } = shapesOf(sql); return full(rest, again); });
  const found = new Set<string>();
  const walk = (x: any, y: any, name: string) => {
    if (JSON.stringify(x) === JSON.stringify(y)) return;
    if (name === 'mappings' || typeof x !== 'object' || typeof y !== 'object' || !x || !y) { found.add(name); return; }
    for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) walk(x[k], y[k], k);
  };
  walk(a, b, '');
  expect([...found].sort()).toEqual(['configurable', 'mappings', 'minRateHz', 'portChanges', 'resolution', 'strapped', 'symbolList', 'symbolLists', 'timeoutMs']);
});

describe('the protection of a database, brought up to date', () => {
  let s: Server;
  let c: Connection;
  let id: unknown;
  const open = (connect = () => s.connect()) => checked(postgresRepository('air', { connect, user: 'me' }));
  const attempt = async (sql: string) => { try { await c.query(sql); return 'done'; } catch (e) { await c.query('rollback'); return (e as Error).message; } };
  const one = async (sql: string, values?: unknown[]) => Object.values((await s.sql(sql, values))[0])[0];
  const held = async () => JSON.stringify([await s.sql('select record, data::text from icd_workbench.history order by 1'), await s.sql('select record, data::text from icd_workbench.baselines order by 1'), await s.sql('select record, data::text from icd_workbench.software_mappings order by 1'),
    await s.sql('select * from icd_governed.rights'), await s.sql('select project_id, commit_no, checksum, policy_no, required from icd_governed.projects')]);

  beforeAll(async () => {
    s = await embedded();
    c = await s.connect();
    await setUpTables(c);
    await c.query('create role mia login');
    await open().save(releasable(), EMPTY);
    id = await one(`select id from icd_workbench.projects where name = 'air'`);
    await c.query(`begin;\n${protectionForms(1)}\ncommit;`);
    await s.sql(`select icd_governed.govern($1, 'mia', array['Systems'], false, 'test')`, [id]);
  }, 60_000);
  afterAll(async () => { c?.close(); await s?.stop(); });

  const allowed = () => rightsIn(s);

  const takes = async (mapping: object) => one(`select icd_governed.readable($1::json, icd_governed.shapes() -> 'parts' -> 'mappings') as x`, [JSON.stringify([mapping])]);
  const variable = { device: FCCA, discreteId: HEALTHY, variable: 'dout.healthy' };

  it('is asked for in form 1, where nothing is written of a project with such a variable', async () => {
    expect(await one('select format from icd_governed.meta')).toBe(1);
    // What the server says to an editor, who the embedded engine does not have.
    const standing = { format: 1, mayEdit: true, rights: [], releases: 0, approvals: [], earlier: [], required: ['Systems'], selfApproval: false };
    const editor = async (): Promise<Connection> => { const x = await s.connect(); return { query: (sql, v) => (sql.includes('.standing($1)') ? Promise.resolve({ rows: [{ standing }] }) : x.query(sql, v)), close: () => x.close(), get lost() { return x.lost; } }; };
    const got = (await open(editor).load())!;
    const before = await held();
    // Whether older versions may be shut out is not asked where the save is refused all the same.
    expect(await open(editor).conversion!(withDiscreteName(got.project, 'FCC-A', HEALTHY, { variable: 'dout.healthy' }))).toBeUndefined();
    await expect(open(editor).save(withDiscreteName(got.project, 'FCC-A', HEALTHY, { variable: 'dout.healthy' }), got.revision)).rejects.toThrow(/Nothing was written\. The protection .* older form.*icd-workbench govern update/);
    expect(await held()).toBe(before);
    expect(await one('select format from icd_workbench.projects')).not.toBe(1006);
    expect(await attempt(`update icd_workbench.projects set format = 1006`)).toContain('its form does not go back');
    expect(await attempt(moveOverScript({ project: 'air', manager: 'mia', required: ['Systems'], selfApproval: false, reason: 'r' }))).toContain('icd-workbench govern update');
  });

  it('is only tried with --check', async () => {
    expect(await attempt(protectionUpdateScript(true))).toBe('done');
    expect(await one('select format from icd_governed.meta')).toBe(1);
  });

  it('refuses a form that was never made or is newer, a protection that was changed, and keeps nothing of a run that fails', async () => {
    const before = [await held(), await allowed(), await one('select shape from icd_governed.meta')];
    for (const [format, says] of [[0, 'has a form that ICD Workbench never made'], [-1, 'has a form that ICD Workbench never made'], [PROTECTION_FORMAT + 1, 'of a newer form than this script knows']] as const) {
      await s.sql('update icd_governed.meta set format = $1', [format]);
      expect(await attempt(protectionUpdateScript())).toContain(says);
      expect(await one('select format from icd_governed.meta')).toBe(format);
    }
    await s.sql('update icd_governed.meta set format = 1');
    await c.query('begin; delete from icd_governed.meta');
    await expect(c.query(protectionUpdateScript().slice(protectionUpdateScript().indexOf('do $icd_look$')))).rejects.toThrow('never made');
    await c.query('rollback');
    await c.query('alter table icd_governed.rights disable trigger all; grant select on icd_governed.rights to mia');
    await s.sql(`create function icd_governed.other() returns int language sql as 'select 1'`);
    expect(await attempt(protectionUpdateScript())).not.toBe('done');
    await s.sql('drop function icd_governed.other()');
    await c.query('alter table icd_governed.rights enable trigger all; revoke select on icd_governed.rights from mia');
    // A fault in a step takes back all before it.
    for (const step of Array.from({ length: PROTECTION_FORMAT - 1 }, (_, i) => i + 2)) {
      const faulty = protectionUpdateScript().replace(`update icd_governed.meta set format = ${step};`, (x) => `${x} select 1 / 0;`);
      expect(faulty).not.toBe(protectionUpdateScript());
      expect(await attempt(faulty)).toContain('division by zero');
    }
    expect(await takes(variable)).toBe(false);
    expect([await held(), await allowed(), await one('select shape from icd_governed.meta')]).toEqual(before);
  });

  it('takes such a variable afterwards, refuses one with a type, and changed no record', async () => {
    const before = await held();
    const could = await allowed();
    expect(await takes(variable)).toBe(false);
    expect(await attempt(protectionUpdateScript())).toBe('done');
    expect(asBefore(await allowed())).toEqual(asBefore(could));
    // Nothing that is new is hidden from this comparison once it is open to somebody.
    for (const [right, more] of [['execute on function icd_governed.faults(bigint)', 1], ['select on icd_governed.tally', 1], ['select on icd_governed.checkers', 1], ['insert on icd_governed.evidence', 1], ['execute on function icd_governed.name_checker(name, boolean, text)', 1]] as const) {
      await s.sql(`grant ${right} to icd_readers`);
      expect(asBefore(await allowed())).toHaveLength(asBefore(could).length + more);
      await s.sql(`revoke ${right} from icd_readers`);
    }
    expect(could.length).toBeGreaterThan(500);
    expect(await one('select format from icd_governed.meta')).toBe(PROTECTION_FORMAT);
    expect(await held()).toBe(before);
    expect([await takes(variable), await takes({ ...variable, simulation: 'x' }), await takes({ ...variable, type: '' }), await takes({ ...variable, signalId: 'x' }), await takes({ device: FCCA, variable: 'x' })]).toEqual([true, true, false, false, false]);
    expect(shapeOf('mappings')).toBeTruthy();
    expect(await one(`select data ->> 'protection' from icd_governed.events where action = 'protected' order by number desc limit 1`)).toBe(String(PROTECTION_FORMAT));
    expect(await attempt(`update icd_workbench.projects set format = 1006`)).toBe('done');
    expect(await attempt(`update icd_workbench.projects set format = 1005`)).toContain('its form does not go back');
  });

  it('takes a list of names with known fields, of a sensible size, and quickly', async () => {
    const ID = 'ICD-TGT-0001';
    const list = (symbols: unknown[], more = {}) => ({ id: ID, file: 'build.csv', read: '2026-01-02', symbols, ...more });
    // Past the triggers, which ask for an account that the embedded engine does not have.
    const read = async (data: unknown, kind = 'symbolList', record = ID) => {
      await c.query('begin; set local session_replication_role = replica');
      try {
        await c.query(`insert into icd_workbench.integration_records (project_id, kind, id, data) values ($1, $2, $3, $4)`, [id, kind, record, JSON.stringify(data)]);
        return (await c.query('select icd_governed.unreadable($1) as x', [id])).rows[0].x === null;
      } finally { await c.query('rollback'); }
    };
    const good = { name: 'a', type: 'float32', access: 'read' };
    expect(await read(list([]))).toBe(true);
    for (const access of ['read', 'write', 'both']) expect(await read(list([{ ...good, access }, { name: 'b' }]))).toBe(true);
    for (const bad of [list([good], { more: 1 }), list([{ ...good, unit: 'm' }]), list([{ ...good, access: 'rw' }]), list([{ ...good, type: 1 }]), list([{ type: 'x' }]), list([{ name: '' }]), list([good], { file: '' }), list([good], { read: 1 }),
      list([good], { symbols: {} }), list([good], { id: 'ICD-TGT-0002' }), list([null]), list(['a']), 'x', null, []]) expect([bad, await read(bad)]).toEqual([bad, false]);
    expect([await read({ format: 3 }, 'format', 'integration'), await read({ format: 4 }, 'format', 'integration'), await read({ format: 2 }, 'format', 'other')]).toEqual([true, false, false]);
    const many = (n: number) => list(Array.from({ length: n }, (_, i) => ({ name: `adc.group${i % 40}.signal_${i}`, type: 'float32', access: 'read' })));
    const began = performance.now();
    expect(await read(many(10_000))).toBe(true);
    expect(performance.now() - began).toBeLessThan(5000);
    expect(await read(list([{ name: 'x'.repeat(LIMITS.list) }]))).toBe(false);
  }, 60_000);

  it('is not run twice', async () => {
    expect(await attempt(protectionUpdateScript())).toContain('up to date already. Nothing was changed.');
  });
});

it('the workbench works with each form it knows, says that an update is there, and leaves a newer form alone', async () => {
  const standing = (format: number) => ({ format, mayEdit: true, rights: [], releases: 0, commit: 1, approvals: [], earlier: [], required: ['Systems'], selfApproval: false }) as unknown as Standing;
  const asked = (format: number) => standingOf({ query: async (sql: string) => ({ rows: [sql.includes('to_regclass') ? { there: true } : { standing: standing(format) }] }), close: () => {}, lost: false } as unknown as Connection, 'air');
  for (let f = 1; f <= PROTECTION_FORMAT; f++) expect([f, governedOf((await asked(f))!).updateDue]).toEqual([f, f < PROTECTION_FORMAT ? true : undefined]);
  await expect(asked(PROTECTION_FORMAT + 1)).rejects.toThrow('made by a newer version of ICD Workbench');
});

it('the command govern update writes the script, and connects to nothing', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'govern-update-'));
  try {
    const out = join(folder, 'u.sql');
    const r = await run(['govern', 'update', '--out', out]);
    expect([r.code, r.stderr]).toEqual([0, '']);
    expect(readFileSync(out, 'utf8')).toBe(protectionUpdateScript());
    expect(r.stdout).toContain('It changes no record, rule, approval or right in a project.');
    expect((await run(['govern', 'update'])).stderr).toContain('--out');
    expect((await run(['govern', 'update', '--check', '--out', join(folder, 'c.sql')])).code).toBe(0);
    expect(readFileSync(join(folder, 'c.sql'), 'utf8').trim().endsWith('rollback;')).toBe(true);
  } finally { rmSync(folder, { recursive: true, force: true }); }
});
