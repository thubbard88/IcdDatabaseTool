// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { editRecords } from '../../src/core/editRecords';
import { designOfStored, kept } from '../../src/core/stored/records';
import { SCHEMA } from '../../src/storage/postgresTables';
import { checked, postgresRepository } from '../present';
import { fuel } from '../supplierFixture';
import { setting, type Setting, type Who } from './setting';

/** Issue #407: a governed project takes the record of a supplier's sheet with an ordinary save. */
describe('a save with the record of a sheet in a governed project', () => {
  let s: Setting;
  let id: number;
  let name: string;
  const open = (who: Who) => checked(postgresRepository(name, { connect: async () => ({ ...s.at[who], close: () => {}, lost: false, query: (sql, values) => s.at[who].query(sql, values) }), user: s.as(who), pollMs: 10 }));
  beforeAll(async () => { s = await setting({ embedded: true }); ({ id, name } = await s.governed(fuel(2).p)); await s.usualRights(id); }, 60_000);
  afterAll(() => s?.stop());

  it('is kept as it is, and names what it needs', async () => {
    const r = open('ann');
    const got = (await r.load())!;
    const sheet = { port: 'CAN1', document: 'ICD-FQ7', revision: 'D', file: 'a.csv', sheet: 'a', sum: '0', date: '2026-12-27', rows: ['F/S\t4\tFQ-1'], left: [{ row: 9, name: 'Spare', says: '', reason: 'Not fitted' }] };
    const next = editRecords(got.project, (d) => { const design = structuredClone(d); design.interfaces[0].revisions[0].supplierSheets = [sheet]; return { design, problems: [], notes: [] }; }).project;
    await r.save(next, got.revision);
    const back = (await open('ann').load())!.project;
    expect(designOfStored(kept(back)).interfaces[0].revisions[0].supplierSheets).toEqual([sheet]);
    const [{ value }] = await s.server.sql(`select value::text as value from ${SCHEMA}.project_parts where project_id = $1 and name = 'needs'`, [id]) as { value: string }[];
    expect(JSON.parse(value)).toEqual(['supplier-source']);
  });
});
