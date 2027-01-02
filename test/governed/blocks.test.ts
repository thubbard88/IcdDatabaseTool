// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { approve } from '../../src/core/approvals';
import { candidateOf, release } from '../../src/core/baselines';
import { commitChanges, pendingChanges } from '../../src/core/changes';
import { changeId } from '../../src/core/diff';
import type { Project } from '../../src/core/model/types';
import { checksum } from '../../src/core/sha256';
import { FORM, named, stored } from '../../src/core/stored/names';
import { instanceShapeProblems } from '../../src/core/stored/validate';
import { together } from '../../src/core/together';
import { needsOf } from '../../src/storage/newerForms';
import { protectionUpdateScript } from '../../src/storage/postgresMoveOver';
import { protectionForms, PROTECTION_FORMAT } from '../../src/storage/postgresProtection';
import { blocksInOrder } from '../../src/core/stored/blocksInOrder';
import { block, type Edit } from '../blocks/edits';
import { BLOCK, blockPlaces, blocks, blockSettings, blockTypes, PORT, TYPE } from '../blocks/fixture';
import { randomSoftware } from '../blocks/random';
import { releasableBlocks } from '../blocks/ratesMarked';
import { hasReal } from '../postgresServer';
import { checked, fromFiles, postgresRepository, toFiles } from '../present';
import { releasable } from '../releaseFixture';
import { setting, type Setting, type Who } from './setting';

/** Software as blocks in a governed project (#428), from form 5 of the protection on. Blocks and types are of the design. Where they are drawn, and where their files are, is beside it. */

// Each makes projects in a database, which takes its time on a busy computer.
vi.setConfig({ testTimeout: 60_000 });
const ENGINES = [['the embedded engine', true], ...(hasReal ? [['a real server', false] as const] : [])] as const;
const PARTS = ['blocks', 'blockTypes', 'blockPlaces', 'blockSettings'] as const;
const clean = fromFiles(toFiles(stored(releasable())));
const full = fromFiles(toFiles(releasableBlocks(clean)));
const NOW = '2026-05-06T07:08:09.000Z';
const commit: Edit = (p) => commitChanges(p, pendingChanges(p).map(changeId), { author: 'Typed Name', message: 'why', date: NOW });
const described = (id: string, text: string): Edit => block(id, (b) => { b.description = text; });
const moved = (x: number): Edit => (p) => ({ ...p, blockPlaces: p.blockPlaces!.map((at, i) => (i ? at : { ...at, at: { ...at.at, [BLOCK.filter]: { x, y: 0 } } })) });
const withSoftware: Edit = (p) => ({ ...p, blocks: full.blocks, blockTypes: full.blockTypes, blockPlaces: full.blockPlaces, blockSettings: full.blockSettings });

const openIn = (s: Setting, name: string, who: Who) => checked(postgresRepository(name, { connect: async () => ({ ...s.at[who], close: () => {}, lost: false, query: (sql, values) => s.at[who].query(sql, values) }), user: s.as(who), pollMs: 10 }));
const loadIn = async (s: Setting, name: string, who: Who = 'eve') => (await openIn(s, name, who).load())!;
const saveIn = async (s: Setting, name: string, who: Who, edit: Edit) => { const at = await loadIn(s, name, who); await openIn(s, name, who).save(edit(at.project), at.revision); };
const partsIn = async (s: Setting, id: number, names: readonly string[] = PARTS) => Object.fromEntries((await s.server.sql('select name, value::text as value from icd_workbench.project_parts where project_id = $1 and name = any ($2::text[]) order by name', [id, names])).map((x) => [x.name, x.value]));
const contributors = async (s: Setting, id: number) => (await s.server.sql('select login from icd_governed.contributors where project_id = $1 order by 1', [id])).map((x) => x.login);
const lines = async (s: Setting, f: 'problems' | 'verify', id: number) => (await s.rows('eve', `select icd_governed.${f}($1) as x`, [id])).map((r) => r.x as string);
const outcome = (work: Promise<unknown>) => work.then(() => 'done', (e) => (e as Error).message);
const OWN = { ok: false, why: 'Nobody approves their own work in this project.' };

describe.each(ENGINES)('blocks in a governed project, on %s', (_engine, inside) => {
  let s: Setting;
  beforeAll(async () => { s = await setting({ embedded: inside }); }, 60_000);
  afterAll(() => s?.stop());
  const make = async (p: Project = clean) => { const made = await s.governed(p); await s.usualRights(made.id); return made; };
  /** With the blocks in a commit by ann, who is the only author. */
  const holding = async () => { const made = await make(); await saveIn(s, made.name, 'ann', (p) => commit(withSoftware(p))); return made; };
  const put = (who: Who, id: number, name: string, value: unknown) => s.at[who].query(`update icd_workbench.project_parts set value = $3 where project_id = $1 and name = $2`, [id, name, JSON.stringify(value)]);

  it('go through a commit, approvals and a release, and come back as a folder has them', async () => {
    const { id, name } = await make();
    const first = await loadIn(s, name, 'ann');
    expect(await openIn(s, name, 'ann').conversion!(withSoftware(first.project))).toMatch(/software as blocks/);
    await saveIn(s, name, 'ann', withSoftware);
    expect(await contributors(s, id)).toEqual([s.as('ann')]);
    await saveIn(s, name, 'bob', commit);
    for (const [who, role] of [['rita', 'Systems'], ['rolf', 'Safety']] as const) await saveIn(s, name, who, (p) => { const q = named(p); const made = approve(q, candidateOf(q), role, 'x', NOW); expect(made.error).toBeUndefined(); return stored(made.project); });
    await saveIn(s, name, 'max', (p) => { const q = named(p); const made = release(q, candidateOf(q), '9.1', 'x', NOW); expect(made.error).toBeUndefined(); return stored(made.project); });
    const got = (await loadIn(s, name)).project;
    expect([got.blocks, got.blockTypes, got.blockPlaces, got.blockSettings]).toEqual([full.blocks, full.blockTypes, full.blockPlaces, full.blockSettings]);
    expect(got.baselines[0].snapshot).toMatchObject({ blocks: full.blocks, blockTypes: full.blockTypes });
    expect(JSON.stringify(got.baselines[0].snapshot)).not.toMatch(/blockPlaces|blockSettings/);
    const files = [toFiles(got), toFiles(commit(withSoftware(clean)))];
    const software = (x: Record<string, string>) => Object.fromEntries(Object.entries(x).filter(([k]) => /block/.test(k)));
    expect(Object.keys(software(files[0])).length).toBe(15);
    expect(software(files[0])).toEqual(software(files[1]));
    expect([await lines(s, 'problems', id), await lines(s, 'verify', id)]).toEqual([[], []]);
    expect((await s.state(id)).checksum).toBe(checksum((await s.server.sql(`select value from icd_workbench.project_parts where project_id = $1 and name = 'committed'`, [id]))[0].value));
  });

  it('of two people who change different blocks are both stored, and one value asks', async () => {
    const { name } = await holding();
    const at = await loadIn(s, name, 'ann');
    const change = async (who: Who, edit: Edit) => {
      const mine = edit(at.project);
      await openIn(s, name, who).change!((now, seen) => {
        if (seen) return mine;
        const how = together(at.project, mine, now.project);
        if ('asks' in how) throw new Error(`It asks: ${how.asks.map((x) => changeId(x)).join()}`);
        return how.project;
      }, { base: at.revision, known: at.project });
    };
    await change('ann', described(BLOCK.monitor, 'Ann'));
    await change('bob', described(BLOCK.filter, 'Bob'));
    expect(await outcome(change('bob', described(BLOCK.monitor, 'Bob')))).toBe(`It asks: blocks/${BLOCK.monitor}/description`);
    expect((await loadIn(s, name)).project.blocks!.map((b) => b.description)).toEqual([undefined, 'Bob', 'Ann', undefined]);
  });

  it('are an edit of the design: whoever makes one is an author, and a commit of it ends the approvals', async () => {
    const { id, name } = await holding();
    await s.right(id, 'bob', 'review', 'Systems');
    expect(await s.approve(id, 'ann', 'Systems')).toMatchObject({ ok: false });
    expect(await s.approve(id, 'bob', 'Systems')).toMatchObject({ ok: true });
    await put('bob', id, 'blockTypes', full.blockTypes!.slice(1));
    expect(await contributors(s, id)).toEqual([s.as('bob')]);
    await saveIn(s, name, 'ann', commit);
    expect(await s.rows('eve', 'select number from icd_governed.counting($1)', [id])).toEqual([]);
    expect(await s.approve(id, 'bob', 'Systems')).toEqual(OWN);
  });

  it('can be moved on a diagram without an end to the approvals, and that makes nobody an author', async () => {
    const { id, name } = await holding();
    await s.right(id, 'bob', 'review', 'Safety');
    expect(await s.approve(id, 'rita', 'Systems')).toMatchObject({ ok: true });
    await saveIn(s, name, 'bob', moved(700));
    await saveIn(s, name, 'bob', (p) => ({ ...p, blockSettings: { sourceRoot: '../other' } }));
    expect((await loadIn(s, name)).project.blockPlaces![0].at[BLOCK.filter]).toEqual({ x: 700, y: 0 });
    expect(await contributors(s, id)).toEqual([]);
    await s.at.bob.query(`delete from icd_workbench.project_parts where project_id = $1 and name = 'blockPlaces'`, [id]);
    expect(await contributors(s, id)).toEqual([]);
    expect(await s.approve(id, 'bob', 'Safety')).toMatchObject({ ok: true });
    expect(await s.release(id, 'max', '9.1')).toMatchObject({ ok: true });
    expect(await lines(s, 'verify', id)).toEqual([]);
  });

  it('are noted for their author under whatever name they come or go, and with whatever they come', async () => {
    const ways: [string, string][] = [
      ['places that become blocks', `update icd_workbench.project_parts set name = 'blocks', value = '[]' where project_id = $1 and name = 'blockPlaces'`],
      ['types that become places', `update icd_workbench.project_parts set name = 'blockPlaces', value = '[]' where project_id = $1 and name = 'blockTypes'`],
      ['both in one statement', `update icd_workbench.project_parts set value = value where project_id = $1 and name in ('blocks', 'blockPlaces')`],
      ['types that go with the places', `delete from icd_workbench.project_parts where project_id = $1 and name in ('blockTypes', 'blockPlaces')`],
      ['a part of the design beside them', `update icd_workbench.project_parts set value = value where project_id = $1 and name in ('commitDraft', 'blockPlaces')`],
    ];
    for (const [what, sql] of ways) {
      const { id } = await holding();
      // The name that it gets has to be free. An administrator clears it, who is noted for nothing here.
      if (what.includes('become')) {
        await s.server.sql('alter table icd_workbench.project_parts disable trigger user');
        try { await s.server.sql('delete from icd_workbench.project_parts where project_id = $1 and name = $2', [id, what.startsWith('places') ? 'blocks' : 'blockPlaces']); } finally { await s.server.sql('alter table icd_workbench.project_parts enable trigger user'); }
      }
      expect([what, await contributors(s, id)]).toEqual([what, []]);
      await s.at.bob.query(sql, [id]);
      expect([what, await contributors(s, id)]).toEqual([what, [s.as('bob')]]);
    }
  });

  it('are changed by nobody who may not edit, whichever part and by whatever statement', async () => {
    const { id, name } = await holding();
    const before = await partsIn(s, id, [...PARTS, 'needs', 'committed']);
    for (const who of ['rita', 'rolf', 'max', 'eve', 'manager'] as Who[]) {
      for (const part of PARTS) {
        expect([who, part, await s.attempt(who, `update icd_workbench.project_parts set value = '[]' where project_id = $1 and name = $2`, [id, part])]).toEqual([who, part, 0]);
        expect([who, part, await s.attempt(who, `delete from icd_workbench.project_parts where project_id = $1 and name = $2`, [id, part])]).toEqual([who, part, 0]);
        expect([who, part, await s.attempt(who, `insert into icd_workbench.project_parts (project_id, name, kind, value) values ($1, $2, 'value', '[]') on conflict (project_id, name) do update set value = excluded.value`, [id, part])]).toEqual([who, part, 'denied']);
      }
      expect(await outcome(saveIn(s, name, who, described(BLOCK.exec, who)))).toMatch(/^Nothing was written\./);
      expect(await outcome(saveIn(s, name, who, moved(1)))).toMatch(/^Nothing was written\./);
    }
    const design = JSON.parse(before.committed);
    const now = await s.state(id);
    for (const who of ['rita', 'max', 'eve'] as Who[]) {
      const next = { ...design, blocks: [] };
      expect(await s.call(who, 'commit', id, now.commit_no, JSON.stringify({ id: who, rev: who, format: FORM, message: 'x', design: checksum(next), changes: [{ path: ['blocks'], before: 1 }] }), JSON.stringify(next))).toMatchObject({ ok: false, why: 'This account may not edit.' });
    }
    expect(await partsIn(s, id, [...PARTS, 'needs', 'committed'])).toEqual(before);
  });

  it('that were changed while the protection did not run hold up commits and approvals until somebody is named, and moved ones do not', async () => {
    const { id, name } = await holding();
    const past = async (part: string, value: unknown) => {
      await s.server.sql('alter table icd_workbench.project_parts disable trigger user');
      try { await s.server.sql('update icd_workbench.project_parts set value = $3 where project_id = $1 and name = $2', [id, part, JSON.stringify(value)]); } finally { await s.server.sql('alter table icd_workbench.project_parts enable trigger user'); }
      await s.server.sql('discard plans');
    };
    await past('blockPlaces', []);
    await past('blockSettings', {});
    expect(await lines(s, 'problems', id)).toEqual([]);
    await past('blocks', described(BLOCK.exec, 'who was it')(full).blocks);
    expect((await lines(s, 'problems', id)).join()).toContain('edits that nobody is noted for');
    expect(await outcome(saveIn(s, name, 'ann', commit))).toContain('edits that nobody is noted for');
    expect(await s.approve(id, 'rita', 'Systems')).toMatchObject({ ok: false });
    await s.settle(id, ['rita']);
    await saveIn(s, name, 'ann', commit);
    expect(await s.approve(id, 'rita', 'Systems')).toEqual(OWN);
  });

  it('that could not be opened again are refused, in the working copy and in a commit', async () => {
    const { id, name } = await holding();
    const before = await partsIn(s, id);
    const bad: [string, unknown][] = [
      ['blocks', 'x'], ['blocks', [{ ...blocks()[0], kind: 'model' }]], ['blocks', block(BLOCK.monitor, (b) => { b.ports[1].id = 'ICD-BLK-100009-P100002'; })(full).blocks], ['blocks', block(BLOCK.modes, (b) => { b.chart!.states[0].entry![0].port = PORT.alarm; })(full).blocks],
      ['blockTypes', [{ ...blockTypes()[1], values: [{ id: `${TYPE.queue}-V100001`, name: 'a', place: 1, number: '0' }] }]], ['blockPlaces', [{ id: BLOCK.exec, at: { a: { x: 1 } } }]], ['blockPlaces', {}], ['blockSettings', { bazel: 'no' }],
    ];
    for (const [part, value] of bad) expect([part, await outcome(put('ann', id, part, value))]).toEqual([part, `ICD Workbench could not read ${part} in project_parts as it is written here.`]);
    expect(await outcome(s.at.ann.query(`update icd_workbench.project_parts set kind = 'list', value = null where project_id = $1 and name = 'blocks'`, [id]))).toMatch(/could not read blocks/);
    const design = JSON.parse((await partsIn(s, id, ['committed'])).committed);
    for (const [part, value] of bad.filter(([k]) => k === 'blocks' || k === 'blockTypes')) {
      const next = { ...design, [part]: value };
      expect(await s.call('ann', 'commit', id, (await s.state(id)).commit_no, JSON.stringify({ id: 'n', rev: 'n', format: FORM, message: 'n', design: checksum(next), changes: [{ path: [part], after: 1 }] }), JSON.stringify(next))).toEqual({ ok: false, why: 'There is no design to commit.' });
    }
    expect(await partsIn(s, id)).toEqual(before);
    expect((await loadIn(s, name)).project.blocks).toEqual(full.blocks);
  });

  it('come with the name of what the project needs, each of the four parts, and in a commit', async () => {
    const { id } = await make();
    const given = { blocks: blocks(), blockTypes: blockTypes(), blockPlaces: blockPlaces(), blockSettings: blockSettings() };
    const insert = (name: string, value: unknown) => s.at.ann.query(`insert into icd_workbench.project_parts (project_id, name, kind, value) values ($1, $2, 'value', $3)`, [id, name, JSON.stringify(value)]);
    const run = async (...steps: (() => Promise<unknown>)[]) => { await s.at.ann.query('begin'); try { for (const x of steps) await x(); await s.at.ann.query('commit'); return 'done'; } catch (e) { await s.at.ann.query('rollback'); return (e as Error).message; } };
    const needs = () => insert('needs', ['software-blocks']);
    const form = () => s.at.ann.query('update icd_workbench.projects set format = 1007 where id = $1', [id]);
    for (const k of PARTS) expect([k, await run(() => insert(k, given[k]))]).toEqual([k, 'The project holds something that earlier versions of ICD Workbench do not know, and does not say so. It needs the name "software-blocks".']);
    expect(await run(needs, form)).toBe('The project says that it needs "software-blocks", and holds nothing of that.');
    const asks = async (design: object | null, changes: unknown[] | null) => (await s.server.sql('select icd_governed.asks($1::jsonb, $2::jsonb) as a', [design && JSON.stringify(design), changes && JSON.stringify(changes)]))[0].a;
    for (const k of PARTS) expect([k, await asks({ [k]: given[k] }, null)]).toEqual([k, ['software-blocks']]);
    // The server finds it in a commit where the program does.
    for (const c of [{ path: ['blocks', BLOCK.exec, 'name'], before: 'a', after: 'b' }, { path: ['blocks'], after: [] }, { path: ['blockTypes', TYPE.mode], before: {} }, { path: ['blockPlaces'], after: 1 }, { path: ['signals', 'blocks', 'name'], after: 'blocks' }]) {
      expect([c.path, await asks(null, [c])]).toEqual([c.path, [...needsOf({ committed: {}, history: [{ changes: [c] }] })]]);
    }
    const design = { ...JSON.parse((await partsIn(s, id, ['committed'])).committed), blocks: blocks() };
    expect(await s.call('ann', 'commit', id, (await s.state(id)).commit_no, JSON.stringify({ id: 'n', rev: 'n', format: FORM, message: 'n', design: checksum(design), changes: [{ path: ['blocks'], after: 1 }] }), JSON.stringify(design))).toMatchObject({ ok: false, why: expect.stringContaining('does not say so in what it needs') });
    expect(await run(needs, form, ...PARTS.map((k) => () => insert(k, given[k])))).toBe('done');
  });

  it('that say nothing need no name, as the workbench does not store them', async () => {
    const { id, name } = await make();
    for (const [k, v] of [['blocks', []], ['blockTypes', []], ['blockPlaces', []], ['blockPlaces', [{ id: BLOCK.exec, at: {} }]], ['blockSettings', {}]] as [string, unknown][]) {
      expect([k, [...needsOf({ [k]: v })], (await s.server.sql('select icd_governed.asks($1::jsonb, null) as a', [JSON.stringify({ [k]: v })]))[0].a]).toEqual([k, [], []]);
      const done = await outcome(s.at.ann.query(`insert into icd_workbench.project_parts (project_id, name, kind, value) values ($1, $2, 'value', $3)`, [id, k, JSON.stringify(v)]).then(() => {}));
      expect([k, done]).toEqual([k, 'done']);
      expect((await loadIn(s, name)).project).not.toHaveProperty(k);
      await s.at.ann.query('delete from icd_workbench.project_parts where project_id = $1 and name = $2', [id, k]);
    }
  });

  const byHand = async (id: number, change: (design: any) => object) => {
    const next = change(JSON.parse((await partsIn(s, id, ['committed'])).committed));
    return s.call('ann', 'commit', id, (await s.state(id)).commit_no, JSON.stringify({ id: 'n', rev: 'n', format: FORM, message: 'n', design: checksum(next), changes: [{ path: ['blocks'], after: 1 }] }), JSON.stringify(next));
  };
  const LATER_ORDER = 'The design holds software as blocks in another order than ICD Workbench writes, or an empty list of it. ICD Workbench would find another checksum.';
  it('are committed only in the order that the workbench reads them in, and everybody goes on saving', async () => {
    const { id, name } = await holding();
    for (const change of [(d: any) => ({ ...d, blocks: [...d.blocks].reverse() }), (d: any) => ({ ...d, blocks: d.blocks.map((b: any) => ({ ...b, ports: [...b.ports].reverse() })) }), (d: any) => ({ ...d, blocks: [] }), (d: any) => ({ ...d, blockTypes: [] })]) {
      expect(await byHand(id, change)).toEqual({ ok: false, why: LATER_ORDER });
    }
    expect(await byHand(id, (d) => d)).toMatchObject({ ok: true });
    await saveIn(s, name, 'bob', (p) => commit(described(BLOCK.exec, 'after')(p)));
    expect(await s.approve(id, 'rita', 'Systems')).toMatchObject({ ok: true });
  });

  it('are in order for the server where they are for the workbench, whichever list is turned round', async () => {
    const counts = { turned: 0, kept: 0 };
    const all: { design: object; sorted: boolean }[] = [];
    const add = (design: object) => all.push({ design, sorted: blocksInOrder(structuredClone(design) as Project) && JSON.stringify(blocksInOrder(structuredClone(design) as Project)) === JSON.stringify(design) });
    const turn = (whole: object) => {
      const walk = (x: any, path: (string | number)[]) => {
        if (typeof x !== 'object' || x === null) return;
        if (Array.isArray(x) && x.length > 1) { const next = structuredClone(whole) as any; const end = path.slice(0, -1).reduce((y, k) => y[k], next); end[path.at(-1)!] = [...x].reverse(); add(next); }
        for (const k of Object.keys(x)) walk(x[k], [...path, k]);
      };
      add(whole);
      walk(whole, []);
    };
    const two = <T extends { id: string }>(x: T) => [x, { ...x, id: `${x.id.slice(0, -1)}9` }];
    const rich = block(BLOCK.exec, (b) => { b.lrus = ['ICD-DEV-0001', 'ICD-DEV-0002']; b.lowLevel = [{ id: 'A' }, { id: 'B' }]; b.highLevel = [{ id: 'C' }, { id: 'D' }]; b.ports[0].icd = two({ id: `${b.ports[0].id}-B100001` }); b.ports[0].call = { parameters: two({ id: `${b.ports[0].id}-A100001`, name: 'x', place: 1, type: { base: 'bool' }, direction: 'in' as const }) }; })(
      block(BLOCK.modes, (b) => { for (const k of ['entry', 'during', 'exit'] as const) b.chart!.states[0][k] = two({ id: `${b.chart!.states[0].id}-A100001`, port: PORT.alarm, value: '1' }); })(full));
    turn({ blocks: rich.blocks, blockTypes: rich.blockTypes });
    for (let seed = 1; seed <= 10; seed++) { const { blocks: b, blockTypes: t } = randomSoftware(seed); turn(blocksInOrder({ blocks: b, blockTypes: t } as Project)); }
    add({}); add({ blocks: [] }); add({ blockTypes: [] });
    const got = (await s.server.sql('select icd_governed.unordered(v.value::jsonb) as x from json_array_elements($1::json) with ordinality v order by v.ordinality', [JSON.stringify(all.map((x) => x.design))])).map((r) => r.x as boolean);
    all.forEach((x, i) => { if (got[i] === x.sorted) expect({ server: got[i] ? 'not in order' : 'in order', design: JSON.stringify(x.design).slice(0, 1500) }).toEqual('the same'); counts[x.sorted ? 'kept' : 'turned'] += 1; });
    expect(counts.turned).toBeGreaterThan(40);
    expect(counts.kept).toBeGreaterThan(10);
  });

  it('that were committed in another order before do not keep anybody from saving, and the next commit puts them in order', async () => {
    const { id, name } = await s.project(full);
    const turned = JSON.parse((await partsIn(s, id, ['committed'])).committed);
    turned.blocks = [...full.blocks!].reverse();
    await s.server.sql(`update icd_workbench.project_parts set value = $2 where project_id = $1 and name = 'committed'`, [id, JSON.stringify(turned)]);
    await s.server.sql(`select icd_governed.govern($1, $2, array['Systems', 'Safety'], false, 'test')`, [id, s.as('manager')]);
    await s.usualRights(id);
    await saveIn(s, name, 'bob', described(BLOCK.exec, 'goes on'));
    await saveIn(s, name, 'bob', commit);
    expect((await loadIn(s, name)).project.committed.blocks![0].description).toBe('goes on');
    expect((await lines(s, 'problems', id))).toEqual([]);
    expect(await s.approve(id, 'rita', 'Systems')).toMatchObject({ ok: true });
  });

  it('take the name of an element of logic that comes later, with an element of that kind and not without', async () => {
    const { id } = await holding();
    const later = block(BLOCK.monitor, (b) => { b.logic!.elements[0].kind = 'later'; })(full).blocks!;
    const say = (...names: string[]) => s.at.ann.query(`update icd_workbench.project_parts set value = $2 where project_id = $1 and name = 'needs'`, [id, JSON.stringify(['software-blocks', ...names])]);
    const run = async (...steps: (() => Promise<unknown>)[]) => { await s.at.ann.query('begin'); try { for (const x of steps) await x(); await s.at.ann.query('commit'); return 'done'; } catch (e) { await s.at.ann.query('rollback'); return (e as Error).message; } };
    const nothing = (n: string) => `The project says that it needs "${n}", and holds nothing of that.`;
    const newer = (n: string) => `The project would hold "${n}", made by a newer version of ICD Workbench. The protection of this database does not know what that is, so it does not take it.`;
    const has = async (kind: string) => (await s.server.sql('select icd_governed.has_need($1, $2) as x', [id, `logic-element-${kind}`]))[0].x;
    expect(await run(() => say('logic-element-later'))).toBe(nothing('logic-element-later'));
    for (const n of ['logic-element-', 'logic-elements', 'other']) expect(await run(() => say(n), () => put('ann', id, 'blocks', later))).toBe(newer(n));
    // The kind of a block or of a type is none of an element.
    expect([await has('later'), await has('logic'), await has('enum')]).toEqual([false, false, false]);
    expect(await run(() => say('logic-element-later'), () => put('ann', id, 'blocks', later))).toBe('done');
    expect(await run(() => say())).toContain('keeps the name "logic-element-later"');
    expect(await run(() => put('ann', id, 'blocks', full.blocks))).toBe('done');
    // What only a commit, a release or the committed design holds counts too, however deep the change is.
    expect(await has('later')).toBe(false);
    const element = { id: `${BLOCK.monitor}-E100001`, kind: 'later' };
    for (const c of [
      { path: ['blocks'], before: [{ logic: { elements: [element] } }] }, { path: ['blocks', BLOCK.monitor], after: { logic: { elements: [element] } } }, { path: ['blocks', BLOCK.monitor, 'logic'], after: { elements: [element] } },
      { path: ['blocks', BLOCK.monitor, 'logic', 'elements'], before: [element] }, { path: ['blocks', BLOCK.monitor, 'logic', 'elements', element.id], after: element }, { path: ['blocks', BLOCK.monitor, 'logic', 'elements', element.id, 'kind'], before: 'later', after: 'and' },
    ]) {
      const t = await s.server.connect();
      try {
        await t.query('begin');
        await t.query('alter table icd_workbench.history disable trigger user');
        await t.query(`insert into icd_workbench.history (project_id, record, position, data) values ($1, 'x', -99, $2)`, [id, JSON.stringify({ changes: [c] })]);
        expect([c.path, (await t.query('select icd_governed.has_need($1, $2) as x', [id, 'logic-element-later'])).rows[0].x]).toEqual([c.path, true]);
      } finally { await t.query('rollback'); t.close(); }
    }
  });

  it('are taken with a project that is made governed, which says so from then on', async () => {
    const { id, name } = await s.project(full);
    await s.server.sql(`update icd_workbench.project_parts set value = '[]' where project_id = $1 and name = 'needs'`, [id]);
    const govern = () => outcome(s.server.sql(`select icd_governed.govern($1, $2, array['Systems', 'Safety'], false, 'test')`, [id, s.as('manager')]));
    await s.server.sql(`update icd_workbench.project_parts set value = '[{"id":"ICD-BLK-1"}]' where project_id = $1 and name = 'blocks'`, [id]);
    expect(await govern()).toBe('ICD Workbench could not read the part "blocks" of the project. Mend or remove it first. Nothing was changed.');
    await s.server.sql(`update icd_workbench.project_parts set value = $2 where project_id = $1 and name = 'blocks'`, [id, JSON.stringify(full.blocks)]);
    expect(await govern()).toBe('done');
    expect(await partsIn(s, id, ['needs'])).toEqual({ needs: '["software-blocks"]' });
    await s.usualRights(id);
    expect((await loadIn(s, name)).project.blocks).toEqual(full.blocks);
    expect(await lines(s, 'problems', id)).toEqual([]);
  });

  /** Each place in a value with something odd there, or nothing. */
  const ODD: unknown[] = [undefined, null, '', 'odd', 7, true, false, 'true', [], {}, [null], ['a'], { id: 'x' }, BLOCK.exec, `${BLOCK.exec}-P100001`, `${BLOCK.filter}-P100001`, `${BLOCK.modes}-S100001`, `${PORT.clock}-A100001`, `${TYPE.mode}-V100001`, `${TYPE.navState}-M1000011`, `${BLOCK.exec}-P10000`];
  function* oddOnes(v: any): Generator<unknown> {
    const paths: (string | number)[][] = [];
    const walk = (x: any, path: (string | number)[]) => { if (path.length) paths.push(path); if (typeof x === 'object' && x !== null) for (const k of Object.keys(x)) walk(x[k], [...path, Array.isArray(x) ? Number(k) : k]); };
    walk(v, []);
    for (const path of paths) for (const odd of ODD) {
      const next = structuredClone(v);
      const end = path.slice(0, -1).reduce((x, k) => x[k], next);
      if (odd === undefined) { if (Array.isArray(end)) end.splice(Number(path.at(-1)), 1); else delete end[path.at(-1)!]; } else end[path.at(-1)!] = odd;
      yield next;
    }
  }
  it('are taken where the workbench opens them, and refused where it does not, whatever single value is odd', async () => {
    const counts = { taken: 0, refused: 0 };
    const compare = async (key: string, values: unknown[]) => {
      const got = (await s.server.sql(`select icd_governed.readable(v.value, icd_governed.shapes() -> 'parts' -> $2) as x from json_array_elements($1::json) with ordinality v order by v.ordinality`, [JSON.stringify(values), key])).map((r) => r.x as boolean);
      values.forEach((x, i) => {
        const problems = instanceShapeProblems(key, JSON.parse(JSON.stringify(x)));
        if (got[i] !== (problems.length === 0)) expect({ key, x: JSON.stringify(x).slice(0, 2000), server: got[i], problems }).toEqual('the same');
        counts[got[i] ? 'taken' : 'refused'] += 1;
      });
    };
    // One record at a time, as each is looked at by itself.
    for (const [key, values] of [['blocks', full.blocks!.map((b) => [b])], ['blockTypes', full.blockTypes!.map((t) => [t])], ['blockPlaces', [full.blockPlaces]], ['blockSettings', [full.blockSettings, { bazel: false, bazelVisibility: ['//a:__pkg__', ':b'], tests: false, requirementBlocks: ['LOW_LEVEL'], retiredStatuses: ['Deleted'] }]]] as [string, unknown[]][]) for (const v of values) await compare(key, [v, ...oddOnes(v)]);
    for (let seed = 1; seed <= 60; seed++) for (const [key, v] of Object.entries(randomSoftware(seed))) await compare(key, [v]);
    expect(counts.taken).toBeGreaterThan(500);
    expect(counts.refused).toBeGreaterThan(3000);
  }, 120_000);
});

const from = async (form: number, work: (s: Setting) => Promise<void>) => {
  const s = await setting({ embedded: true, change: (sql) => sql.replace(protectionForms(), () => protectionForms(form)) });
  try { await work(s); } finally { await s.stop(); }
};
const update = async (s: Setting) => { const c = await s.server.connect(); try { await c.query(s.own(protectionUpdateScript())); return 'done'; } catch (e) { await c.query('rollback'); return (e as Error).message; } finally { c.close(); } };
const everything = async (s: Setting, id: number) => JSON.stringify([await s.server.sql('select format, saved_by, saved_at from icd_workbench.projects where id = $1', [id]), await s.server.sql('select name, kind, value::text from icd_workbench.project_parts where project_id = $1 order by 1', [id]),
  await s.server.sql('select record, data::text from icd_workbench.history where project_id = $1 order by position', [id]), await s.server.sql('select commit_no, checksum, policy_no, decisions_no from icd_governed.projects where project_id = $1', [id])]);

describe.each(Array.from({ length: PROTECTION_FORMAT - 1 }, (_, i) => i + 1).filter((n) => n < 5))('a database with form %i of the protection', (form) => {
  it('takes no blocks and says who brings it up to date, goes on with everything else, and takes them after that', () => from(form, async (s) => {
    const { id, name } = await s.governed(clean);
    await s.usualRights(id);
    const before = await everything(s, id);
    const at = await loadIn(s, name, 'ann');
    expect(await openIn(s, name, 'ann').conversion!(withSoftware(at.project))).toBeUndefined();
    for (const part of PARTS) expect([part, await outcome(saveIn(s, name, 'ann', (p) => ({ ...p, [part]: full[part] })))]).toEqual([part, expect.stringMatching(/^Nothing was written\. .*which does not take software as blocks\. Ask the administrator of the database to bring it up to date, with the script of "icd-workbench govern update"/)]);
    expect(await everything(s, id)).toBe(before);
    await saveIn(s, name, 'bob', (p) => ({ ...p, signals: p.signals.map((x, i) => (i ? x : { ...x, description: 'other' })) }));
    await saveIn(s, name, 'bob', commit);
    const now = await everything(s, id);
    expect(await s.approve(id, 'rita', 'Systems')).toMatchObject({ ok: true });
    expect(await update(s)).toBe('done');
    // Nothing of the project is another one, and the approval counts.
    expect(await everything(s, id)).toBe(now);
    expect([(await s.rows('eve', 'select number from icd_governed.counting($1)', [id])).length, await lines(s, 'problems', id), await lines(s, 'verify', id)]).toEqual([1, [], []]);
    await saveIn(s, name, 'ann', (p) => commit(withSoftware(p)));
    expect((await loadIn(s, name)).project.committed.blocks).toEqual(full.blocks);
  }));

  it('can hold blocks that SQL put there: after the update the project says so, and waits until somebody is named', () => from(form, async (s) => {
    const { id, name } = await s.governed(clean);
    const other = await s.governed(clean);
    for (const x of [id, other.id]) await s.usualRights(x);
    await s.at.ann.query(`insert into icd_workbench.project_parts (project_id, name, kind, value) values ($1, 'blocks', 'value', $2)`, [id, JSON.stringify(full.blocks)]);
    await s.at.ann.query(`insert into icd_workbench.project_parts (project_id, name, kind, value) values ($1, 'blockPlaces', 'value', '7')`, [other.id]);
    const before = await everything(s, id);
    expect(await update(s)).toContain(`"${other.name}": the part "blockPlaces" of the project`);
    expect(await everything(s, id)).toBe(before);
    await s.at.ann.query(`delete from icd_workbench.project_parts where project_id = $1 and name = 'blockPlaces'`, [other.id]);
    expect(await update(s)).toBe('done');
    expect([await partsIn(s, id, ['needs']), await partsIn(s, other.id, ['needs'])]).toEqual([{ needs: '["software-blocks"]' }, {}]);
    expect((await lines(s, 'problems', id)).join()).toContain('edits that nobody is noted for');
    expect(await lines(s, 'problems', other.id)).toEqual([]);
    await s.settle(id, ['ann']);
    expect((await loadIn(s, name)).project.blocks).toEqual(full.blocks);
    await saveIn(s, name, 'bob', commit);
    expect((await s.events(id, 'commit')).at(-1)!.authors.map((x: { login: string }) => x.login).sort()).toEqual([s.as('ann'), s.as('bob')].sort());
  }));
});
