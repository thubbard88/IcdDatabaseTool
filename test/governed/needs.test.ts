// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { editRecords } from '../../src/core/editRecords';
import type { Project } from '../../src/core/model/types';
import { designOfStored, kept } from '../../src/core/stored/records';
import { KNOWN_NEEDS, needsOf } from '../../src/storage/newerForms';
import { NEEDS_TAKEN } from '../../src/storage/protection/needs';
import { PROTECTION_FORMAT, protectionForms } from '../../src/storage/postgresProtection';
import { checked, postgresRepository } from '../present';
import { hasReal } from '../postgresServer';
import { sampleProject } from '../../src/webview/model/sample';
import { withBlocks } from '../blocks/fixture';
import { threeAdcs } from '../instances/fixtures';
import { sharedHardware } from '../instances/hardwareFixture';
import { fuel } from '../supplierFixture';
import { setting, type Setting, type Who } from './setting';

/** What a project says that it needs, in a governed project (#403, #406, #407): a save brings a name with what it stands for, and the server holds both to each other. */
const sheet = { port: 'CAN1', document: 'ICD-FQ7', revision: 'D', file: 'a.csv', sheet: 'a', sum: '0', date: '2026-12-27', rows: ['F/S\t4\tFQ-1'], left: [{ row: 9, name: 'Spare', says: '', reason: 'Not fitted' }] };
const withSheet = (p: Project): Project => editRecords(p, (d) => { const design = structuredClone(d); design.interfaces[0].revisions[0].supplierSheets = [sheet]; return { design, problems: [], notes: [] }; }).project;
const withSources = (p: Project): Project => editRecords(p, (d) => ({ design: { ...structuredClone(d), sourceNeeds: [{ id: 'ICD-SRC-0001', signalId: d.signals[0].id, receiver: d.devices[0].id, nominal: 2, minimum: 1 }] }, problems: [], notes: [] })).project;
const withHardware = (p: Project): Project => editRecords(p, (d) => { const design = structuredClone(d); design.interfaces[0].revisions[0].hardware = { connectors: [] }; return { design, problems: [], notes: [] }; }).project;
const CASES: [name: string, add: (p: Project) => Project, words: RegExp][] = [['supplier-source', withSheet, /which row of a supplier’s workbook/], ['sources', withSources, /how many independent sources an LRU needs/], ['shared-hardware', withHardware, /hardware that a description says for several LRUs/]];
const ENGINES = [['the embedded engine', true], ...(hasReal ? [['a real server', false] as const] : [])] as const;

const openIn = (s: Setting, name: string, who: Who) => checked(postgresRepository(name, { connect: async () => ({ ...s.at[who], close: () => {}, lost: false, query: (sql, values) => s.at[who].query(sql, values) }), user: s.as(who), pollMs: 10 }));
const stored = async (s: Setting, id: number) => (await s.server.sql(`select p.format, (select n.value from icd_workbench.project_parts n where n.project_id = p.id and n.name = 'needs') as needs from icd_workbench.projects p where p.id = $1`, [id]))[0];

/** Names that no form of the protection takes yet. Blocks come with form 5. */
const LATER = ['software-blocks'];
it('has a form of the protection for each name that the workbench knows', () => {
  expect(Object.keys(NEEDS_TAKEN).sort()).toEqual([...KNOWN_NEEDS].sort());
  for (const [name, n] of Object.entries(NEEDS_TAKEN)) expect([name, n <= PROTECTION_FORMAT]).toEqual([name, !LATER.includes(name)]);
});

describe.each(ENGINES)('what a governed project needs, on %s', (_engine, inside) => {
  let s: Setting;
  beforeAll(async () => { s = await setting({ embedded: inside }); }, 60_000);
  afterAll(() => s?.stop());
  const make = async () => { const made = await s.governed(fuel(2).p); await s.usualRights(made.id); return made; };

  it.each(CASES)('takes %s with what it stands for, asks first, and keeps the name when that is gone', async (need, add) => {
    const { id, name } = await make();
    const r = openIn(s, name, 'ann');
    const got = (await r.load())!;
    expect(await stored(s, id)).toMatchObject({ needs: null });
    const next = add(got.project);
    expect(await r.conversion!(next)).toMatch(/they no longer open this project/);
    await r.save(next, got.revision);
    expect(await stored(s, id)).toEqual({ format: 1007, needs: [need] });
    const back = (await openIn(s, name, 'eve').load())!;
    expect(designOfStored(kept(back.project))).toEqual(designOfStored(kept(next)));
    // Asked once.
    expect(await r.conversion!(back.project)).toBeUndefined();
    const again = (await r.load())!;
    await r.save({ ...got.project }, again.revision);
    expect(await stored(s, id)).toEqual({ format: 1007, needs: [need] });
    expect(await s.rows('eve', 'select icd_governed.verify($1)', [id])).toEqual([]);
  });

  it('takes no blocks yet, says so, and writes nothing', async () => {
    const { id, name } = await make();
    const r = openIn(s, name, 'ann');
    const got = (await r.load())!;
    await expect(r.save(withBlocks(got.project), got.revision)).rejects.toThrow(/^Nothing was written\. .*does not take software as blocks/);
    expect(await stored(s, id)).toMatchObject({ needs: null });
    expect(await s.server.sql(`select name from icd_workbench.project_parts where project_id = $1 and name like 'block%'`, [id])).toEqual([]);
    expect((await openIn(s, name, 'eve').load())!.project.blocks).toBeUndefined();
  });

  it('takes no save with one from somebody who may not edit', async () => {
    const { id, name } = await make();
    const r = openIn(s, name, 'eve');
    const got = (await r.load())!;
    await expect(r.save(withSources(got.project), got.revision)).rejects.toThrow(/Nothing was written/);
    expect(await stored(s, id)).toMatchObject({ needs: null });
  });

  describe('with SQL of an editor', () => {
    const NEEDS = `insert into icd_workbench.project_parts (project_id, name, kind, value) values ($P, 'needs', 'value', '$V')`;
    const SOURCES = `insert into icd_workbench.project_parts (project_id, name, kind, value) select $P, 'sourceNeeds', 'value', json_build_array(json_build_object('id', 'ICD-SRC-0001', 'signalId', 'x', 'receiver', 'y', 'nominal', 2, 'minimum', 1))`;
    const SHEET = `update icd_workbench.interface_revisions set data = jsonb_set(data::jsonb, '{revision,supplierSheets}', '[]')::json where project_id = $P`;
    const FORM = 'update icd_workbench.projects set format = 1007 where id = $P';
    /** All in one transaction, and why it failed. */
    const run = async (id: number, ...steps: string[]) => {
      await s.at.ann.query('begin');
      try { for (const x of steps) await s.at.ann.query(x.replaceAll('$P', String(id))); await s.at.ann.query('commit'); return 'done'; }
      catch (e) { await s.at.ann.query('rollback'); return (e as Error).message; }
    };
    const needs = (...names: string[]) => NEEDS.replace('$V', JSON.stringify(names));
    const NOTHING = (n: string) => `The project says that it needs "${n}", and holds nothing of that.`;
    const UNSAID = (n: string) => `The project holds something that earlier versions of ICD Workbench do not know, and does not say so. It needs the name "${n}".`;

    it('refuses a name without what it stands for, and that without its name, in any order', async () => {
      const { id } = await make();
      const before = await stored(s, id);
      for (const [said, ...steps] of [
        [NOTHING('sources'), FORM.replace('$P', '$P and false'), needs('sources'), FORM], [NOTHING('supplier-source'), needs('supplier-source'), FORM], [NOTHING('release-policy'), needs('release-policy'), FORM],
        [NOTHING('supplier-source'), needs('sources', 'supplier-source'), SOURCES, FORM],
        [UNSAID('sources'), SOURCES], [UNSAID('supplier-source'), SHEET], [UNSAID('supplier-source'), needs('sources'), SOURCES, SHEET, FORM],
        // What is gone again when the transaction ends does not count, nor what comes under another name first.
        [NOTHING('sources'), needs('sources'), SOURCES, `delete from icd_workbench.project_parts where project_id = $P and name = 'sourceNeeds'`, FORM],
        [NOTHING('sources'), needs('sources').replace(`'needs'`, `'other'`), `update icd_workbench.project_parts set name = 'needs' where project_id = $P and name = 'other'`, FORM],
        ['A project that says what it needs has the form 7.', needs('sources'), SOURCES],
      ]) expect([steps, await run(id, ...steps)]).toEqual([steps, said]);
      expect(await stored(s, id)).toEqual(before);
      expect(await run(id, needs('sources', 'supplier-source'), SOURCES, SHEET, FORM)).toBe('done');
    });

    it('finds hardware that several LRUs share in each table that can say it, and in a commit', async () => {
      const { id } = await s.governed(sampleProject());
      await s.usualRights(id);
      const one = (table: string, more = '') => `(select min(k) from (select ctid as k from icd_workbench.${table} where project_id = $P${more}) x)`;
      const use = `'{"of":"ICD-IFC-1-H1"}'`;
      const steps = {
        connectors: `update icd_workbench.connectors set data = jsonb_set(data::jsonb, '{use}', ${use})::json where ctid = ${one('connectors')}`,
        'the end of a link': `update icd_workbench.discrete_links set data = jsonb_set(data::jsonb, '{receiverUse}', ${use})::json where ctid = ${one('discrete_links')}`,
        'a wire': `update icd_workbench.discrete_links set data = jsonb_set(data::jsonb, '{discretes,0,toWire}', '"ICD-IFC-1-H1-W1"')::json where ctid = ${one('discrete_links')}`,
        'a source': `update icd_workbench.realizations set data = jsonb_set(data::jsonb, '{channels,0,source,use}', ${use})::json where ctid = ${one('realizations', ` and data -> 'channels' -> 0 is not null`)}`,
        'a receiver': `update icd_workbench.realizations set data = jsonb_set(data::jsonb, '{channels,0,receivers,0,use}', ${use})::json where ctid = ${one('realizations', ` and data -> 'channels' -> 0 is not null`)}`,
      };
      for (const [what, step] of Object.entries(steps)) expect([what, await run(id, step)]).toEqual([what, UNSAID('shared-hardware')]);
      expect(await run(id, needs('shared-hardware'), FORM)).toBe(NOTHING('shared-hardware'));
      const asks = async (design: object | null, changes: unknown[] | null) => (await s.server.sql('select icd_governed.asks($1::jsonb, $2::jsonb) as a', [design && JSON.stringify(design), changes && JSON.stringify(changes)]))[0].a;
      const { d } = sharedHardware();
      // The server finds it where the program does.
      const plain = { ...threeAdcs().d, committed: {}, history: [], baselines: [] };
      for (const k of ['interfaces', 'realizations', 'discreteLinks', 'connectors'] as const) expect([k, await asks({ [k]: d[k] }, null)]).toEqual([k, ['shared-hardware']]);
      expect(await asks(threeAdcs().d, [])).toEqual([]);
      for (const c of [
        { path: ['connectors', 'x', 'use', 'mode'], after: 'a' }, { path: ['connectors', 'x', 'pins', 'use'], after: ['a'] }, { path: ['connectors', 'x'], after: d.connectors[0] }, { path: ['connectors'], after: d.connectors },
        { path: ['realizations', 'x', 'channels', 'a', 'source', 'use', 'mode'], before: 'a' }, { path: ['realizations', 'x'], before: d.realizations.at(-1) }, { path: ['realizations', 'x', 'title'], after: 'use' },
        { path: ['discreteLinks', 'x', 'discretes', 'y', 'fromWire'], after: 'a' }, { path: ['discreteLinks', 'x'], after: d.discreteLinks[0] }, { path: ['interfaces', 'x', 'revisions', 'y', 'hardware'], after: {} },
        { path: ['interfaces', 'x'], after: d.interfaces[0] }, { path: ['interfaces', 'x', 'revisions', 'y', 'name'], after: 'a' }, { path: ['signals', 'x', 'use'], after: 'a' },
      ]) expect([c.path, await asks(null, [c])]).toEqual([c.path, [...needsOf({ ...plain, history: [{ changes: [c] }] })]]);
      expect(await run(id, needs('shared-hardware'), ...Object.values(steps), FORM)).toBe('done');
    });

    it('has a project say what it holds from the moment it is governed, and refuses one with hardware that cannot be read', async () => {
      const { id, name } = await s.project(fuel(2).p);
      const hardware = (v: unknown) => s.server.sql(`update icd_workbench.interface_revisions set data = jsonb_set(data::jsonb, '{revision,hardware}', $2::jsonb)::json where ctid = (select min(ctid) from icd_workbench.interface_revisions where project_id = $1)`, [id, JSON.stringify(v)]);
      const govern = () => s.server.sql(`select icd_governed.govern($1, $2, array['Systems', 'Safety'], false, 'test')`, [id, s.as('manager')]).then(() => 'done', (e) => (e as Error).message);
      await hardware({ connectors: [{ id: 5 }] });
      expect(await govern()).toMatch(/^ICD Workbench could not read the row "[^"]+" of the table interface_revisions\. Mend or remove it first\. Nothing was changed\.$/);
      await hardware({ connectors: [] });
      expect(await govern()).toBe('done');
      expect(await stored(s, id)).toEqual({ format: 1007, needs: ['shared-hardware'] });
      await s.usualRights(id);
      expect((await openIn(s, name, 'ann').load())!.project.signals.length).toBeGreaterThan(0);
      expect(await s.rows('eve', 'select icd_governed.problems($1)', [id])).toEqual([]);
      const before = await stored(s, id);
      expect(await run(id, `update icd_workbench.interface_revisions set data = jsonb_set(data::jsonb, '{revision,hardware}', '{"discretes":[]}')::json where project_id = $P`)).toBe('done');
      expect(await stored(s, id)).toEqual(before);
      // The names that a project has stay, and nothing is added to one that holds nothing of them.
      const has = await s.project({ ...withSources(fuel(2).p) });
      await s.server.sql(`delete from icd_workbench.project_parts where project_id = $1 and name = 'sourceNeeds'`, [has.id]);
      await s.server.sql(`select icd_governed.govern($1, $2, array['Systems'], false, 'test')`, [has.id, s.as('manager')]);
      expect(await stored(s, has.id)).toEqual({ format: 1007, needs: ['sources'] });
      expect(await stored(s, (await make()).id)).toMatchObject({ needs: null });
    });

    it('refuses to take a name away, and one that is not known', async () => {
      const { id } = await make();
      const newer = (n: string) => `The project would hold "${n}", made by a newer version of ICD Workbench. The protection of this database does not know what that is, so it does not take it.`;
      expect(await run(id, needs('later'))).toBe(newer('later'));
      expect(await run(id, needs('sources'), SOURCES, FORM)).toBe('done');
      const set = (v: string) => `update icd_workbench.project_parts set value = '${v}' where project_id = $P and name = 'needs'`;
      expect(await run(id, set('["sources", "later"]'))).toBe(newer('later'));
      expect(await run(id, set('["supplier-source"]'))).toBe('The project keeps the name "sources" in what it needs, as what that stands for may still be asked for.');
      for (const x of [set('[]'), set('{}'), `delete from icd_workbench.project_parts where project_id = $P and name = 'needs'`, `update icd_workbench.project_parts set name = 'other' where project_id = $P and name = 'needs'`]) expect([x, await run(id, x)]).not.toEqual([x, 'done']);
      expect(await stored(s, id)).toEqual({ format: 1007, needs: ['sources'] });
    });

    it('refuses a commit that holds something whose name is not there', async () => {
      const { id } = await make();
      const at = (await s.server.sql(`select value from icd_workbench.project_parts where project_id = $1 and name = 'committed'`, [id]))[0].value as object;
      const { checksum } = await import('../../src/core/sha256');
      const { FORM: form } = await import('../../src/core/stored/names');
      const commit = async (design: object, changes: unknown[]) => s.call('ann', 'commit', id, (await s.state(id)).commit_no, JSON.stringify({ id: 'n', rev: 'n', format: form, message: 'n', design: checksum(design), changes }), JSON.stringify(design));
      const why = 'The commit holds something that earlier versions of ICD Workbench do not know, and the project does not say so in what it needs.';
      const sources = [{ id: 'ICD-SRC-0001', signalId: 'x', receiver: 'y', nominal: 2, minimum: 1 }];
      expect(await commit({ ...at, sourceNeeds: sources }, [{ path: ['signals'], before: 1, after: 2 }])).toMatchObject({ ok: false, why });
      expect(await commit(at, [{ path: ['sourceNeeds'], after: sources }])).toMatchObject({ ok: false, why });
      expect(await commit(at, [{ path: ['interfaces', 'a', 'revisions', 'b'], after: { supplierSheets: [] } }])).toMatchObject({ ok: false, why });
      expect(await commit(at, [{ path: ['signals', 'a', 'description'], before: 'a', after: 'b' }])).toMatchObject({ ok: true });
    });
  });
});

describe.each([1, 2, 3])('a database with form %i of the protection', (form) => {
  it('takes none of them, says so before anything is written, and names the administrator', async () => {
    const s = await setting({ embedded: true, change: (sql) => sql.replace(protectionForms(), () => protectionForms(form)) });
    try {
      const { id, name } = await s.governed(fuel(2).p);
      await s.usualRights(id);
      const r = openIn(s, name, 'ann');
      const got = (await r.load())!;
      const before = await stored(s, id);
      for (const [, add, words] of CASES) {
        expect(await r.conversion!(add(got.project))).toBeUndefined();
        const said = await r.save(add(got.project), got.revision).then(() => 'done', (e: Error) => e.message);
        expect(said).toMatch(words);
        expect(said).toMatch(/^Nothing was written\. .*Ask the administrator of the database to bring it up to date/);
        expect([await stored(s, id), (await openIn(s, name, 'ann').load())!.revision]).toEqual([before, got.revision]);
      }
      // Everything else goes on.
      await r.save({ ...got.project, signals: got.project.signals.map((x, i) => (i ? x : { ...x, description: 'other' })) }, got.revision);
      expect((await openIn(s, name, 'ann').load())!.project.signals[0].description).toBe('other');
    } finally { await s.stop(); }
  }, 60_000);
});
