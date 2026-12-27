// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { checksum } from '../../src/core/sha256';
import { FORM } from '../../src/core/stored/names';
import { protectionUpdateScript } from '../../src/storage/postgresMoveOver';
import { protectionForms, PROTECTION_FORMAT } from '../../src/storage/postgresProtection';
import { sampleProject } from '../../src/webview/model/sample';
import { checked, postgresRepository } from '../present';
import { fuel } from '../supplierFixture';
import { checking, policyWith } from './checking';
import { setting, type Setting, type Who } from './setting';

/** What the update to form 4 makes of projects that are governed already: what they need by name, the sums over their working copies, and whether each can be read. */
const from = async (form: number, work: (s: Setting) => Promise<void>) => {
  const s = await setting({ embedded: true, change: (sql) => sql.replace(protectionForms(), () => protectionForms(form)) });
  try { await work(s); } finally { await s.stop(); }
};
const make = async (s: Setting) => { const made = await s.governed(fuel(2).p); await s.usualRights(made.id); return made; };
const openIn = (s: Setting, name: string, who: Who = 'eve') => checked(postgresRepository(name, { connect: async () => ({ ...s.at[who], close: () => {}, lost: false, query: (sql, values) => s.at[who].query(sql, values) }), user: s.as(who), pollMs: 10 }));
const opens = (s: Setting, name: string) => openIn(s, name).load().then((x) => (x ? 'opens' : 'is not there'), (e) => (e as Error).message);
const update = async (s: Setting, change = (sql: string) => sql) => {
  const c = await s.server.connect();
  try { return { said: 'done', rows: (await c.query(change(s.own(protectionUpdateScript()))) as unknown as { rows: object[] }[]).flatMap((x) => x.rows ?? []) }; } catch (e) { await c.query('rollback'); return { said: (e as Error).message, rows: [] }; } finally { c.close(); }
};
const part = (s: Setting, id: number, name: string, value: unknown) => s.at.ann.query(`insert into icd_workbench.project_parts (project_id, name, kind, value) values ($1, $2, 'value', $3)`, [id, name, JSON.stringify(value)]);
const stored = async (s: Setting, id: number) => (await s.server.sql(`select p.format % 1000 as format, p.saved_by, (select n.value from icd_workbench.project_parts n where n.project_id = p.id and n.name = 'needs') as needs from icd_workbench.projects p where p.id = $1`, [id]))[0];
const committed = async (s: Setting, id: number) => (await s.server.sql(`select value from icd_workbench.project_parts where project_id = $1 and name = 'committed'`, [id]))[0].value as object;
const commit = async (s: Setting, id: number, more: object, path: string) => {
  const design = { ...await committed(s, id), ...more };
  return s.call('ann', 'commit', id, (await s.state(id)).commit_no, JSON.stringify({ id: path, rev: path, format: FORM, message: path, design: checksum(design), changes: [{ path: [path], after: 'x' }] }), JSON.stringify(design));
};
const lines = async (s: Setting, f: 'problems' | 'verify', id: number) => (await s.rows('eve', `select icd_governed.${f}($1) as x`, [id])).map((r) => r.x as string);
const NEED = [{ id: 'ICD-SRC-0001', signalId: 'x', receiver: 'y', nominal: 2, minimum: 1 }];

describe.each([1, 2, 3])('the update from form %i', (form) => {
  it('makes the list of what a project needs from what is in it', () => from(form, async (s) => {
    const [a, b, c] = [await make(s), await make(s), await make(s)];
    await part(s, a.id, 'needs', ['later', 'sources']);
    await part(s, b.id, 'needs', ['later']);
    await part(s, b.id, 'sourceNeeds', NEED);
    const before = [await stored(s, a.id), await stored(s, b.id), await stored(s, c.id)];
    expect((await update(s)).said).toBe('done');
    expect([await stored(s, a.id), await stored(s, b.id), await stored(s, c.id)]).toEqual([{ ...before[0], needs: null }, { ...before[1], format: 7, needs: ['sources'] }, before[2]]);
    // One waits that already holds a part which comes with form 4.
    expect((await lines(s, 'problems', b.id)).join()).toMatch(/nobody is noted|settle/);
    expect(await lines(s, 'problems', a.id)).toEqual([]);
    for (const x of [a, b, c]) if ((await lines(s, 'problems', x.id)).length) await s.settle(x.id);
    for (const x of [a, b, c]) expect([await opens(s, x.name), await lines(s, 'problems', x.id), await lines(s, 'verify', x.id)]).toEqual(['opens', [], []]);
    // A release policy adds its name to what is known, and the project goes on opening.
    expect(await checking(s).setPolicy(b.id, policyWith())).toMatchObject({ ok: true });
    expect([(await stored(s, b.id)).needs, await opens(s, b.name)]).toEqual([['sources', 'release-policy'], 'opens']);
  }), 60_000);

  it('stops whole where a project could not be read after it, names each one, and goes on where that is meant', () => from(form, async (s) => {
    const [a, b, c] = [await make(s), await make(s), await make(s)];
    expect(await commit(s, a.id, { sourceNeeds: 'x' }, 'sourceNeeds')).toMatchObject({ ok: true });
    await part(s, b.id, 'sourceNeeds', 'x');
    const before = await s.server.sql('select project_id, events, last_sum from icd_governed.projects order by 1');
    const { said } = await update(s);
    expect(said).toContain(`"${a.name}": the part "committed" of the project`);
    expect(said).toContain(`"${b.name}": the part "sourceNeeds" of the project`);
    expect(said).not.toContain(c.name);
    expect(said).toMatch(/mends it or takes it out, and commits that, before this script runs again\..*Nothing was changed\.$/s);
    expect(await s.server.sql('select format from icd_governed.meta')).toEqual([{ format: form }]);
    expect(await s.server.sql('select project_id, events, last_sum from icd_governed.projects order by 1')).toEqual(before);
    // One is mended with a commit, and nobody needs the other.
    expect(await commit(s, a.id, { sourceNeeds: undefined }, 'mended')).toMatchObject({ ok: true });
    expect((await update(s)).said).toContain(b.name);
    expect((await update(s)).said).not.toContain(a.name);
    const { said: then, rows } = await update(s, (sql) => sql.replace(`'icd_update.may_stay_closed', '[]'`, `'icd_update.may_stay_closed', '${JSON.stringify([b.name])}'`));
    expect([then, rows.filter((x) => 'project_that_stays_closed' in x)]).toEqual(['done', [{ project_that_stays_closed: b.name, cannot_be_read: 'the part "sourceNeeds" of the project' }]]);
    expect(await s.server.sql('select format from icd_governed.meta')).toEqual([{ format: PROTECTION_FORMAT }]);
    expect([await opens(s, a.name), await opens(s, c.name)]).toEqual(['opens', 'opens']);
  }), 60_000);
});

describe('the update from form 3', () => {
  it('leaves the sums over the working copies as they are, those that are right and those that are not', () => from(3, async (s) => {
    const [a, b, c] = [await make(s), await make(s), await make(s)];
    await s.at.ann.query('update icd_workbench.signals set position = position + 1 where project_id = $1', [a.id]);
    // Changed while the protection did not run, so nobody is noted for it.
    await s.server.sql('alter table icd_workbench.signals disable trigger user');
    await s.server.sql('update icd_workbench.signals set position = position + 1 where project_id = $1', [b.id]);
    await s.server.sql('alter table icd_workbench.signals enable trigger user');
    const unnoted = async () => { await s.server.sql('discard plans'); return Promise.all([a, b, c].map(async (x) => (await s.server.sql('select icd_governed.unnoted($1) as x', [x.id]))[0].x)); };
    expect(await unnoted()).toEqual([false, true, false]);
    expect((await update(s)).said).toBe('done');
    expect(await unnoted()).toEqual([false, true, false]);
    // Edits count on from there.
    await s.at.ann.query('update icd_workbench.signals set position = position + 1 where project_id = $1', [a.id]);
    expect(await unnoted()).toEqual([false, true, false]);
  }), 60_000);

  it('has a project wait that already holds a part which comes to the design with form 4, in the working copy or in what is committed, until it is settled', () => from(3, async (s) => {
    const [a, b, c] = [await make(s), await make(s), await make(s)];
    await part(s, a.id, 'sourceNeeds', NEED);
    expect(await commit(s, b.id, { sourceNeeds: NEED }, 'sourceNeeds')).toMatchObject({ ok: true });
    // Somebody is noted in each, for another edit.
    for (const x of [a, b, c]) await s.at.bob.query('update icd_workbench.signals set position = position + 1 where project_id = $1', [x.id]);
    expect((await update(s)).said).toBe('done');
    for (const [x, sources] of [[a, NEED], [b, NEED], [c, undefined]] as const) {
      const waits = x !== c;
      expect([x === c, (await lines(s, 'problems', x.id)).length]).toEqual([!waits, waits ? 1 : 0]);
      const again = () => commit(s, x.id, { sourceNeeds: sources }, 'next');
      if (waits) {
        expect(await again()).toMatchObject({ ok: false, why: expect.stringContaining('edits that nobody is noted for') });
        await s.settle(x.id, ['rita']);
      }
      expect(await again()).toMatchObject({ ok: true });
      const { authors } = (await s.events(x.id, 'commit')).at(-1) as { authors: { login: string }[] };
      expect(authors.map((y) => y.login).sort()).toEqual(['ann', 'bob', ...(waits ? ['rita'] : [])].map((y) => s.as(y)).sort());
    }
  }), 60_000);

  it('names shared hardware in what a project needs, and stops where the hardware cannot be read', () => from(3, async (s) => {
    const sample = async () => { const made = await s.governed(sampleProject()); await s.usualRights(made.id); return made; };
    const [a, b, c] = [await sample(), await sample(), await make(s)];
    const link = (id: number, use: unknown) => s.at.ann.query(`update icd_workbench.discrete_links set data = jsonb_set(data::jsonb, '{receiverUse}', $2::jsonb)::json where ctid = (select min(ctid) from icd_workbench.discrete_links where project_id = $1)`, [id, JSON.stringify(use)]);
    const described = (id: number, hardware: unknown) => s.at.ann.query(`update icd_workbench.interface_revisions set data = jsonb_set(data::jsonb, '{revision,hardware}', $2::jsonb)::json where ctid = (select min(ctid) from icd_workbench.interface_revisions where project_id = $1)`, [id, JSON.stringify(hardware)]);
    await link(a.id, { of: 'ICD-IFC-1-H1' });
    await link(b.id, { of: 5 });
    await described(c.id, { connectors: 'x' });
    const { said } = await update(s);
    expect(said).not.toContain(a.name);
    expect(said).toMatch(new RegExp(`"${b.name}": the row "[^"]+" of the table discrete_links`));
    expect(said).toMatch(new RegExp(`"${c.name}": the row "[^"]+" of the table interface_revisions`));
    await link(b.id, { of: 'ICD-IFC-1-H1' });
    await described(c.id, { discretes: [] });
    expect((await update(s)).said).toBe('done');
    for (const x of [a, b, c]) {
      expect(await stored(s, x.id)).toMatchObject({ format: 7, needs: ['shared-hardware'] });
      expect(await opens(s, x.name)).toBe('opens');
      expect(await lines(s, 'problems', x.id)).toEqual([]);
    }
  }), 60_000);
});

it('a commit is refused where a number is written in another way than the program writes it, as its sum would be another one', () => from(PROTECTION_FORMAT, async (s) => {
  const { id } = await s.governed();
  await s.usualRights(id);
  const { signals, ...rest } = await committed(s, id) as { signals: object[] };
  const [first, ...others] = signals;
  const design = { ...rest, signals: [{ ...first, latencyMs: 2 }, ...others] };
  const send = async (text: string) => {
    const [{ sum }] = await s.server.sql('select icd_governed.checksum($1) as sum', [text]);
    return s.call('ann', 'commit', id, (await s.state(id)).commit_no, JSON.stringify({ id: 'n', rev: 'n', format: FORM, message: 'n', design: sum, changes: [{ path: ['signals'], after: 'x' }] }), text);
  };
  const text = JSON.stringify(design);
  expect(text.split('"latencyMs":2').length).toBeGreaterThan(1);
  expect(await send(text.replace('"latencyMs":2', '"latencyMs":2.0'))).toEqual({ ok: false, why: 'The design holds the number 2.0. ICD Workbench writes it in another way, and would find another checksum.' });
  expect(await send(text)).toMatchObject({ ok: true });
  expect((await s.state(id)).checksum).toBe(checksum(await committed(s, id)));
}), 60_000);
