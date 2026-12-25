// @vitest-environment node
import { randomBytes } from 'node:crypto';
import { expect, it } from 'vitest';
import { connect } from '../../src/storage/postgresDriver';
import { moveOverScript } from '../../src/storage/postgresMoveOver';
import { protectionScript } from '../../src/storage/postgresProtection';
import { setUpTables } from '../../src/storage/postgresRepository';
import { EMPTY } from '../../src/storage/repository';
import { hasReal, real } from '../postgresServer';
import { postgresRepository } from '../present';
import { releasable } from '../releaseFixture';

/** An administrator who is no superuser, as where somebody else runs the server: may create accounts, and owns the database. */
it.skipIf(!hasReal)('is set up by an administrator who is not a superuser', async () => {
  const run = randomBytes(4).toString('hex');
  const as = (name: string) => `${name}_${run}`;
  const own = (sql: string) => sql.replace(/\bicd_(owner|members|readers)\b/g, (x) => as(x));
  const password = randomBytes(12).toString('hex');
  const server = await real();
  await server.sql(`create role ${as('dba')} login createrole password '${password}'`);
  const [{ db }] = await server.sql('select current_database() as db');
  await server.sql(`alter database ${db} owner to ${as('dba')}`);
  const dba = await connect(server.at('', as('dba')), password, { encryption: 'auto' });
  try {
    await setUpTables(dba);
    await dba.query(own(protectionScript()));
    await dba.query(`create role ${as('ann')} login password '${password}' in role ${as('icd_members')}`);
    const open = (user: string) => postgresRepository('p', { connect: () => connect(server.at('', user), password, { encryption: 'auto' }), user });
    await open(as('ann')).save(releasable(), EMPTY);
    const [{ id }] = (await dba.query(`select id from icd_workbench.projects where name = 'p'`)).rows;
    await dba.query(`select icd_governed.govern($1, $2, '{Systems}', false, 'test')`, [id, as('ann')]);
    expect((await open(as('ann')).load())!.project.signals.length).toBeGreaterThan(0);
    // The next one with the script, which finds the protection there. Another administrator is not the one who made it.
    const second = postgresRepository('q', { connect: () => connect(server.at('', as('ann')), password, { encryption: 'auto' }), user: as('ann') });
    await second.save(releasable(), EMPTY);
    const script = own(moveOverScript({ project: 'q', manager: as('ann'), required: ['Systems'], selfApproval: false, reason: 'r' }));
    await expect(server.sql(script)).rejects.toThrow(`These accounts belong to ${as('icd_owner')}, and so could have changed all that the protection rests on: ${as('dba')}. If that is another administrator, run this with that account.`);
    await server.sql('rollback');
    await dba.query(script);
    expect((await second.load())!.project.signals.length).toBeGreaterThan(0);
    const ann = await connect(server.at('', as('ann')), password, { encryption: 'auto' });
    try {
      expect((await ann.query('select icd_governed.problems($1)', [id])).rows).toEqual([]);
      expect((await ann.query('select icd_governed.verify($1)', [id])).rows).toEqual([]);
      expect((await ann.query(`select icd_governed.set_right($1, $2, 'edit', '', true, 'x') as a`, [id, as('dba')])).rows[0].a).toMatchObject({ ok: false, why: 'This account cannot have rights here.' });
    } finally { ann.close(); }
  } finally {
    dba.close();
    await server.sql(`reassign owned by ${as('dba')} to postgres`).catch(() => {});
    const names = ['ann', 'icd_members', 'icd_readers', 'icd_owner', 'dba'].map(as);
    const there = (await server.sql('select rolname::text as n from pg_roles where rolname = any ($1::text[])', [names])).map((r) => r.n);
    await server.sql(`drop owned by ${there.join(', ')} cascade`);
    await server.sql(`drop role ${there.join(', ')}`);
    await server.stop();
  }
}, 60_000);
