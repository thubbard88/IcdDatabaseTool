// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { editRecords } from '../../src/core/editRecords';
import { designOfStored, kept } from '../../src/core/stored/records';
import { checked, postgresRepository } from '../present';
import { fuel } from '../supplierFixture';
import { setting, type Setting, type Who } from './setting';

/** Issue #407: the server does not take the name `supplier-source` yet, so a save with the record is refused as a whole. Once a form of the protection takes it, this test says the opposite. */
describe('a save with the record of a sheet in a governed project', () => {
  let s: Setting;
  let name: string;
  const open = (who: Who) => checked(postgresRepository(name, { connect: async () => ({ ...s.at[who], close: () => {}, lost: false, query: (sql, values) => s.at[who].query(sql, values) }), user: s.as(who), pollMs: 10 }));
  beforeAll(async () => { s = await setting({ embedded: true }); const made = await s.governed(fuel(2).p); name = made.name; await s.usualRights(made.id); }, 60_000);
  afterAll(() => s?.stop());

  it('is refused with the reason, and writes nothing', async () => {
    const r = open('ann');
    const got = (await r.load())!;
    const sheet = { port: 'CAN1', document: 'ICD-FQ7', revision: 'D', file: 'a.csv', sheet: 'a', sum: '0', date: '2026-12-27', rows: ['F/S\t4\tFQ-1'], left: [{ row: 9, name: 'Spare', says: '', reason: 'Not fitted' }] };
    const next = editRecords(got.project, (d) => { const design = structuredClone(d); design.interfaces[0].revisions[0].supplierSheets = [sheet]; return { design, problems: [], notes: [] }; }).project;
    await expect(r.save(next, got.revision)).rejects.toThrow(/Nothing was written.*which row of a supplier’s workbook/);
    const back = (await open('ann').load())!;
    expect(back.revision).toBe(got.revision);
    expect(designOfStored(kept(back.project)).interfaces[0].revisions[0]).not.toHaveProperty('supplierSheets');
    // Everything else goes on.
    await r.save({ ...got.project, signals: got.project.signals.map((x, i) => (i ? x : { ...x, description: 'other' })) }, got.revision);
    expect((await open('ann').load())!.project.signals[0].description).toBe('other');
  });
});
