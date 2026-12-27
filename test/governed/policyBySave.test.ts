// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Project } from '../../src/core/model/types';
import { presetPolicy } from '../../src/core/releasePolicy';
import { SCHEMA } from '../../src/storage/postgresTables';
import { checked, postgresRepository } from '../present';
import { releasable } from '../releaseFixture';
import { setting, type Setting, type Who } from './setting';

/** Issue #403: an ordinary save brings no release policy into a governed project. Its rules are on the server. */
describe('a save with a release policy in a governed project', () => {
  let s: Setting;
  let id: number;
  let name: string;
  const open = (who: Who) => checked(postgresRepository(name, { connect: async () => ({ ...s.at[who], close: () => {}, lost: false, query: (sql, values) => s.at[who].query(sql, values) }), user: s.as(who), pollMs: 10 }));
  const withPolicy = (p: Project): Project => ({ ...p, releasePolicy: presetPolicy('controlled', 1) });
  const stored = () => s.server.sql(`select p.format, p.xmin::text as x, (select string_agg(name, ',' order by name) from ${SCHEMA}.project_parts where project_id = p.id) as parts from ${SCHEMA}.projects p where p.id = $1`, [id]);
  beforeAll(async () => { s = await setting({ embedded: true }); ({ id, name } = await s.governed(releasable())); await s.usualRights(id); }, 60_000);
  afterAll(() => s?.stop());

  it('is refused with the reason, asks nothing, and writes nothing, as a save and as a change', async () => {
    const r = open('ann');
    const got = (await r.load())!;
    const before = await stored();
    const text = /What blocks a release is a rule of this governed project/;
    expect(await r.conversion!(withPolicy(got.project))).toBeUndefined();
    await expect(r.save(withPolicy(got.project), got.revision)).rejects.toThrow(text);
    await expect(r.change!(({ project }) => withPolicy(project), { base: got.revision, known: got.project })).rejects.toThrow(text);
    expect(await stored()).toEqual(before);
    // Everything else goes on.
    await r.save({ ...got.project, signals: got.project.signals.map((x, i) => (i ? x : { ...x, description: 'other' })) }, got.revision);
    expect((await open('ann').load())!.project.signals[0].description).toBe('other');
  });
});
