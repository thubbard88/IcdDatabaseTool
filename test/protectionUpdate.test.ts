// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { run } from '../src/cli/run';
import { moveOverScript, protectionUpdateScript } from '../src/storage/postgresMoveOver';
import { protectionForms } from '../src/storage/postgresProtection';
import { setUpTables, type Connection } from '../src/storage/postgresRepository';
import { EMPTY } from '../src/storage/repository';
import { shapeOf } from '../src/storage/validate';
import { withDiscreteName } from '../src/webview/lib/discreteVariables';
import { releasable } from './releaseFixture';
import { embedded, type Server } from './postgresServer';
import { checked, postgresRepository } from './present';

/**
 * Form 2 of the protection of governed projects, which takes the flight software variable of a discrete (#338), put into a
 * database that has form 1. The embedded engine has no accounts with rights, so what each of them may do is in test/governed.
 */

const [HEALTHY, FCCA] = ['ICD-DSC-0001', 'ICD-DEV-0004'];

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

  const takes = async (mapping: object) => one(`select icd_governed.readable($1::json, icd_governed.shapes() -> 'parts' -> 'mappings') as x`, [JSON.stringify([mapping])]);
  const variable = { device: FCCA, discreteId: HEALTHY, variable: 'dout.healthy' };

  it('is asked for in form 1, where nothing is written of a project with such a variable', async () => {
    expect(await one('select format from icd_governed.meta')).toBe(1);
    // What the server says to an editor, who the embedded engine does not have.
    const standing = { format: 1, mayEdit: true, rights: [], releases: 0, approvals: [], earlier: [], required: ['Systems'], selfApproval: false };
    const editor = async (): Promise<Connection> => { const x = await s.connect(); return { query: (sql, v) => (sql.includes('.standing($1)') ? Promise.resolve({ rows: [{ standing }] }) : x.query(sql, v)), close: () => x.close(), get lost() { return x.lost; } }; };
    const got = (await open(editor).load())!;
    const before = await held();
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

  it('takes such a variable afterwards, refuses one with a type, and changed no record', async () => {
    const before = await held();
    expect(await attempt(protectionUpdateScript())).toBe('done');
    expect(await one('select format from icd_governed.meta')).toBe(2);
    expect(await held()).toBe(before);
    expect([await takes(variable), await takes({ ...variable, simulation: 'x' }), await takes({ ...variable, type: '' }), await takes({ ...variable, signalId: 'x' }), await takes({ device: FCCA, variable: 'x' })]).toEqual([true, true, false, false, false]);
    expect(shapeOf('mappings')).toBeTruthy();
    expect(await one(`select data ->> 'protection' from icd_governed.events where action = 'protected' order by number desc limit 1`)).toBe('2');
    expect(await attempt(`update icd_workbench.projects set format = 1006`)).toBe('done');
    expect(await attempt(`update icd_workbench.projects set format = 1005`)).toContain('its form does not go back');
  });

  it('is not run twice', async () => {
    expect(await attempt(protectionUpdateScript())).toContain('up to date already. Nothing was changed.');
  });
});

it('the command govern update writes the script, and connects to nothing', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'govern-update-'));
  try {
    const out = join(folder, 'u.sql');
    const r = await run(['govern', 'update', '--out', out]);
    expect([r.code, r.stderr]).toEqual([0, '']);
    expect(readFileSync(out, 'utf8')).toBe(protectionUpdateScript());
    expect(r.stdout).toContain('It changes no record, right, rule or approval.');
    expect((await run(['govern', 'update'])).stderr).toContain('--out');
    expect((await run(['govern', 'update', '--check', '--out', join(folder, 'c.sql')])).code).toBe(0);
    expect(readFileSync(join(folder, 'c.sql'), 'utf8').trim().endsWith('rollback;')).toBe(true);
  } finally { rmSync(folder, { recursive: true, force: true }); }
});
