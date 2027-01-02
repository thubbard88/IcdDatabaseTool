// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { candidateOf, release } from '../src/core/baselines';
import { commitChanges, designAt, pendingChanges } from '../src/core/changes';
import { changeId } from '../src/core/diff';
import type { Project } from '../src/core/model/types';
import { markChanges } from '../src/core/people';
import { named, stored } from '../src/core/stored/names';
import { together } from '../src/core/together';
import { setUpTables, type Connection } from '../src/storage/postgresRepository';
import { SCHEMA, TABLES } from '../src/storage/postgresTables';
import { EMPTY } from '../src/storage/repository';
import { block, type Edit } from './blocks/edits';
import { BLOCK, PORT, TYPE } from './blocks/fixture';
import { randomSoftware } from './blocks/random';
import { releasableBlocks } from './blocks/ratesMarked';
import { readFolder } from './folder';
import { hasReal, servers, type Server } from './postgresServer';
import { checked, fromFiles, jsonRepository, postgresRepository, toFiles } from './present';
import { releasable } from './releaseFixture';

/** Software as blocks in PostgreSQL (#428): four values in `project_parts`, and no table of their own. Of a governed project see test/governed/blocks.test.ts. */

// Each makes projects in a database, which takes its time on a busy computer.
vi.setConfig({ testTimeout: 60_000 });
const PARTS = ['blockPlaces', 'blockSettings', 'blockTypes', 'blocks'];
const clean = fromFiles(toFiles(stored(releasable())));
const full = fromFiles(toFiles(releasableBlocks(clean)));
const NOW = '2026-05-06T07:08:09.000Z';
const commit = (p: Project, message: string) => commitChanges(p, pendingChanges(p).map(changeId), { author: 'Ann', message, date: NOW });
const described = (id: string, text: string): Edit => block(id, (b) => { b.description = text; });
const moved = (id: string, x: number): Edit => (p) => ({ ...p, blockPlaces: p.blockPlaces!.map((at) => (at.at[id] ? { ...at, at: { ...at.at, [id]: { x, y: 0 } } } : at)) });
const without = (p: Project): Project => { const next: Partial<Project> = { ...p }; for (const k of PARTS) delete next[k as keyof Project]; return next as Project; };

describe.each(servers)('software as blocks, on %s', (engine, start) => {
  let server: Server;
  const tidy: (() => void)[] = [];
  beforeAll(async () => { server = await start(); const c = await server.connect(); await setUpTables(c); c.close(); }, 60_000);
  afterAll(() => server?.stop());
  afterEach(() => { for (const f of tidy.splice(0)) f(); });
  let n = 0;
  const fresh = () => `p${++n}`;
  const open = (name: string, connect: () => Promise<Connection> = () => server.connect()) => checked(postgresRepository(name, { connect, user: 'me' }));
  const load = async (name: string) => (await open(name).load())!;
  const parts = (name: string) => server.sql(`select x.name, x.kind, x.value::text as value, x.xmin::text as by from ${SCHEMA}.project_parts x join ${SCHEMA}.projects p on p.id = x.project_id where p.name = $1 order by x.name collate "C"`, [name]);
  const all = async (name: string) => {
    const held: Record<string, unknown> = { projects: await server.sql(`select name, format from ${SCHEMA}.projects where name = $1`, [name]), parts: (await parts(name)).map(({ by: _by, ...x }) => x) };
    for (const { table } of Object.values(TABLES)) held[table] = await server.sql(`select record, copy, position, data::text as data from ${SCHEMA}.${table} where project_id = (select id from ${SCHEMA}.projects where name = $1) order by record, copy`, [name]);
    return held;
  };
  /** As an open project saves: what others stored since goes together with it, or it asks. */
  const change = async (name: string, at: Awaited<ReturnType<typeof load>>, edit: Edit, by?: string) => {
    const mine = edit(at.project);
    // The marks are made over what is stored, as the extension does.
    const marked = (now: Project, next: Project) => (by ? markChanges(now, next, by, NOW) : next);
    return (await open(name).change!((now, seen) => {
      if (seen) return marked(now.project, mine);
      const how = together(at.project, mine, now.project);
      if ('asks' in how) throw new Error(`It asks: ${how.asks.map((x) => changeId(x)).join()} ${how.why.join()}`);
      return marked(now.project, how.project);
    }, { base: at.revision, known: at.project })).stored;
  };

  it('are four values, and a project without them is stored as it always was', async () => {
    const [plain, other] = [fresh(), fresh()];
    await open(plain).save(clean, EMPTY);
    await open(other).save(full, EMPTY);
    const [a, b] = [await all(plain), await all(other)];
    expect(JSON.stringify(a)).not.toMatch(/"block|ICD-B(LK|TY)|software-blocks/);
    expect(a.projects).toEqual([{ name: plain, format: 4 }]);
    expect(b.projects).toEqual([{ name: other, format: 7 }]);
    const names = (x: unknown) => (x as { name: string }[]).map((p) => p.name);
    expect(names(b.parts).filter((k) => !names(a.parts).includes(k))).toEqual([...PARTS, 'needs']);
    // All else is the same rows.
    const rest = (x: Record<string, unknown>) => ({ ...x, projects: 0, parts: (x.parts as { name: string }[]).filter((p) => ![...PARTS, 'needs'].includes(p.name)) });
    expect(rest(b)).toEqual(rest(a));
  });

  it('come back as a folder gives them, to the byte of every file, with commits and a release', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'icd-blocks-'));
    tidy.push(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
    const [name, back] = [fresh(), fresh()];
    const [folder, files] = [() => checked(jsonRepository(join(dir, 'a'))), () => checked(jsonRepository(join(dir, 'b')))];
    const first = commit(full, 'First');
    const second = commit(block(BLOCK.monitor, (b) => { b.rateHz = 50; })(first), 'Second');
    const { project: made, error } = release(named(second), candidateOf(named(second)), '9.1', 'Ann', NOW);
    expect(error).toBeUndefined();
    const p = stored(made);
    await folder().save(p, EMPTY);
    await open(name).save(p, EMPTY);
    await files().save((await load(name)).project, EMPTY);
    expect(readFolder(join(dir, 'b'))).toEqual(readFolder(join(dir, 'a')));
    await open(back).save((await files().load())!.project, EMPTY);
    const got = (await load(back)).project;
    expect(got).toEqual((await load(name)).project);
    expect(got.baselines[0].snapshot).toMatchObject({ blocks: second.blocks, blockTypes: full.blockTypes });
    expect(designAt(got, got.history[1].rev)!.blocks).toEqual(full.blocks);
  });

  it('come back to the byte, whatever software it is', async () => {
    const name = fresh();
    await open(name).save(clean, EMPTY);
    for (let seed = 1; seed <= 25; seed++) {
      const p = { ...clean, ...randomSoftware(seed) } as Project;
      await open(name).save(p, (await load(name)).revision);
      expect(toFiles((await load(name)).project), `seed ${seed}`).toEqual(toFiles(p));
    }
  });

  it('of two people who change different blocks are both stored, and one value asks', async () => {
    const name = fresh();
    await open(name).save(full, EMPTY);
    const at = await load(name);
    await change(name, at, described(BLOCK.monitor, 'Ann'));
    await change(name, at, described(BLOCK.filter, 'Ben'));
    await change(name, at, block(BLOCK.monitor, (b) => { b.order = 3; }));
    const got = (await load(name)).project;
    expect(got.blocks!.map((b) => [b.description, b.order])).toEqual([[undefined, undefined], ['Ben', 1], ['Ann', 3], [undefined, undefined]]);
    const before = await parts(name);
    await expect(change(name, at, described(BLOCK.monitor, 'Cat'))).rejects.toThrow(`It asks: blocks/${BLOCK.monitor}/description`);
    // Half of a line from each is a line that nobody drew.
    await change(name, at, block(BLOCK.monitor, (b) => { b.ports[0].from = PORT.navState; }));
    await expect(change(name, at, block(BLOCK.monitor, (b) => { delete b.ports[0].delayed; }))).rejects.toThrow(/It asks: blocks\/ICD-BLK-100003\/ports/);
    const after = await parts(name);
    expect(after.filter((x, i) => x.by !== before[i].by).map((x) => x.name)).toEqual(['blocks']);
  });

  /** Each in a database and in a folder, where the one saves first and the other knows nothing of it. */
  const removed = (id: string): Edit => (p) => ({ ...p, blocks: p.blocks!.filter((b) => b.id !== id) });
  const noType = (id: string): Edit => (p) => ({ ...p, blockTypes: p.blockTypes!.filter((t) => t.id !== id) });
  const line: Edit = block(BLOCK.monitor, (b) => { b.ports[0].from = PORT.navState; });
  it.each<[string, Edit, Edit]>([
    ['one removes a block, one changes it', removed(BLOCK.monitor), described(BLOCK.monitor, 'mine')],
    ['one changes a block, one removes it', described(BLOCK.monitor, 'theirs'), removed(BLOCK.monitor)],
    ['one removes a block, one draws a line from it', removed(BLOCK.filter), line],
    ['both remove one', removed(BLOCK.monitor), removed(BLOCK.monitor)],
    ['one removes a block, one changes another', removed(BLOCK.modes), described(BLOCK.exec, 'mine')],
    ['one removes a type, one changes it', noType(TYPE.mode), (p) => ({ ...p, blockTypes: p.blockTypes!.map((t) => (t.id === TYPE.mode ? { ...t, description: 'mine' } : t)) })],
    ['one removes a block, one moves it', removed(BLOCK.filter), moved(BLOCK.filter, 900)],
    ['both change one value', described(BLOCK.exec, 'theirs'), described(BLOCK.exec, 'mine')],
    ['one takes all out, one changes one', without, described(BLOCK.exec, 'mine')],
  ])('give the same answer in a database as in a folder: %s', async (_what, first, second) => {
    const dir = mkdtempSync(join(tmpdir(), 'icd-blocks-'));
    tidy.push(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
    const name = fresh();
    const answers = [];
    for (const r of [() => open(name), () => checked(jsonRepository(dir))]) {
      await r().save(full, EMPTY);
      const at = (await r().load())!;
      const answer = [];
      for (const edit of [first, second]) {
        const mine = edit(at.project);
        answer.push(await r().change!((now) => {
          const how = together(at.project, mine, now.project);
          if ('asks' in how) throw new Error(`It asks: ${how.asks.map((x) => changeId(x)).join()} ${how.why.join()}`);
          return how.project;
        }, { base: at.revision, known: at.project }).then(() => 'stored', (e: Error) => e.message));
      }
      answers.push([...answer, toFiles((await r().load())!.project)]);
    }
    expect(answers[0]).toEqual(answers[1]);
    expect(answers[0][0]).toBe('stored');
  });

  it('have who last changed each in a row of its own, and a block that is only moved has nobody', async () => {
    const name = fresh();
    await open(name).save(full, EMPTY);
    const at = await load(name);
    await change(name, at, described(BLOCK.monitor, 'Ann'), 'Ann');
    await change(name, at, (p) => ({ ...p, blockTypes: p.blockTypes!.map((t) => (t.id === TYPE.mode ? { ...t, description: 'Ben' } : t)) }), 'Ben');
    await change(name, at, moved(BLOCK.filter, 900), 'Cat');
    const marks = () => server.sql(`select record, data ->> 'by' as by from ${SCHEMA}.last_changed where project_id = (select id from ${SCHEMA}.projects where name = $1) and record like 'block%' order by record collate "C"`, [name]);
    const held = [{ record: `blockTypes/${TYPE.mode}`, by: 'Ben' }, { record: `blocks/${BLOCK.monitor}`, by: 'Ann' }];
    expect(await marks()).toEqual(held);
    const now = await load(name);
    await change(name, now, (p) => ({ ...p, blockSettings: { ...p.blockSettings, sourceRoot: '../other' } }), 'Dee');
    expect(await marks()).toEqual([{ record: 'blockSettings/sourceRoot', by: 'Dee' }, ...held]);
  });

  it('that are only moved write the places alone, and two who move the same one are not asked', async () => {
    const name = fresh();
    await open(name).save(full, EMPTY);
    const [at, before] = [await load(name), await parts(name)];
    await change(name, at, moved(BLOCK.filter, 500));
    await change(name, at, moved(BLOCK.monitor, 600));
    await change(name, at, moved(BLOCK.filter, 700));
    const after = await parts(name);
    expect(after.filter((x, i) => x.by !== before[i].by).map((x) => x.name)).toEqual(['blockPlaces']);
    // The stored one wins.
    expect((await load(name)).project.blockPlaces![0].at).toEqual({ [BLOCK.filter]: { x: 500, y: 0 }, [BLOCK.monitor]: { x: 600, y: 0 } });
  });

  it('go with the last one, and the project keeps the name of what it needed', async () => {
    const name = fresh();
    await open(name).save(full, EMPTY);
    const at = await load(name);
    await open(name).save(without(at.project), at.revision);
    expect((await parts(name)).filter((x) => [...PARTS, 'needs'].includes(x.name as string)).map((x) => [x.name, x.value])).toEqual([['needs', '["software-blocks"]']]);
    expect((await load(name)).project).toEqual(without(at.project));
  });

  it.each<[string, string, (v: any) => unknown, string]>([
    ['a field of another type', 'blocks', (v) => { v[2].rateHz = '25'; return v; }, 'blocks at [2].rateHz: expected a number, found string "25".'],
    ['a port of another block', 'blocks', (v) => { v[2].ports[1].id = 'ICD-BLK-100009-P100002'; return v; }, 'blocks at [2].ports[1].id: expected an ID that begins with that of what it is in, such as ICD-BLK-100003-P123456'],
    ['no list', 'blocks', () => 7, 'blocks: expected a list, found number 7.'],
    ['a type without a kind', 'blockTypes', (v) => { delete v[0].kind; return v; }, 'blockTypes at [0].kind: expected one of "struct", "enum", "opaque", found nothing.'],
    ['a place that is none', 'blockPlaces', (v) => { v[0].at[BLOCK.filter] = { x: 1 }; return v; }, `blockPlaces at [0].at.${BLOCK.filter}.y: expected a number, found nothing.`],
    ['a setting of another type', 'blockSettings', (v) => { v.sourceRoot = 5; return v; }, 'blockSettings at sourceRoot: expected text, found number 5.'],
  ])('with %s are refused with a sentence, and nothing is written over them', async (_what, part, by, says) => {
    const name = fresh();
    await open(name).save(full, EMPTY);
    const was = await load(name);
    const value = JSON.parse((await parts(name)).find((x) => x.name === part)!.value as string);
    await server.sql(`update ${SCHEMA}.project_parts set value = $2 where name = $3 and project_id = (select id from ${SCHEMA}.projects where name = $1)`, [name, JSON.stringify(by(value)), part]);
    const before = await all(name);
    await expect(load(name)).rejects.toThrow(says);
    await expect(change(name, was, described(BLOCK.exec, 'mine'))).rejects.toThrow(says);
    await expect(open(name).save(clean, was.revision)).rejects.toThrow();
    expect(await all(name)).toEqual(before);
  });

  // On the embedded engine one transaction waits for the other, so the very same moment needs a real server.
  it.skipIf(!hasReal || engine.includes('embedded'))('of people who save at the same moment are all stored', async () => {
    const name = fresh();
    await open(name).save(full, EMPTY);
    const ids = Object.values(BLOCK);
    await Promise.all(ids.map(async (id) => { for (let round = 1; round <= 5; round++) await change(name, await load(name), described(id, `round ${round}`)); }));
    expect((await load(name)).project.blocks!.map((b) => b.description)).toEqual(ids.map(() => 'round 5'));
  });

  it('are stored whole or not at all', async () => {
    const name = fresh();
    await open(name).save(clean, EMPTY);
    const [had, before] = [await load(name), await all(name)];
    let failed = 0;
    for (let at = 1; at <= 30; at++) {
      let k = 0;
      const cut = async (): Promise<Connection> => { const c = await server.connect(); return { close: () => c.close(), get lost() { return c.lost; }, query: async (sql, values) => { if (/^(insert|update|delete)/.test(sql) && ++k === at) throw new Error('cut off'); return c.query(sql, values); } }; };
      const said = await open(name, cut).save(full, had.revision).then(() => 'done', (e: Error) => e.message);
      if (said === 'done') break;
      failed += 1;
      expect([said, await all(name)]).toEqual(['cut off', before]);
    }
    expect(failed).toBeGreaterThan(1);
    expect((await load(name)).project).toEqual(full);
  });
});
