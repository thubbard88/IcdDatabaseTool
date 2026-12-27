// @vitest-environment node
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Project } from '../../src/core/model/types';
import { commitChanges, pendingChanges } from '../../src/core/changes';
import { changeId } from '../../src/core/diff';
import { addTarget, setSymbolList } from '../../src/core/bindings/edit';
import { named, stored } from '../../src/core/stored/names';
import type { Connection } from '../../src/storage/connection';
import { SCHEMA, TABLES } from '../../src/storage/postgresTables';
import type { Stored } from '../../src/storage/repository';
import { made, seeded } from '../integrationFixture';
import { hasReal } from '../postgresServer';
import { checked, postgresRepository } from '../present';
import { releasable } from '../releaseFixture';
import { setting, type Setting, type Who } from './setting';

/**
 * `change` in a governed project (#388): the server is sent the rows that the account changed and no other, so it notes the
 * right people as authors, and every rule holds as for a full save. Two sessions at one moment need a real server.
 */

const NOW = '2026-01-02T03:04:05.000Z';
const described = (text: string, i = 0) => (p: Project): Project => ({ ...p, signals: p.signals.map((s, k) => (k === i ? { ...s, description: text } : s)) });
const commit = (p: Project): Project => stored(commitChanges(named(p), pendingChanges(named(p)).map(changeId), { message: 'why', author: 'Typed Name', date: NOW }));
const failure = (work: Promise<unknown>): Promise<Error> => work.then(() => expect.fail('It was not refused.'), (e: Error) => e);

describe.each([['the embedded engine', true], ...(hasReal ? [['a real server', false] as [string, boolean]] : [])] as [string, boolean][])('a change in a governed project, on %s', (_name, embedded) => {
  let s: Setting;
  let id: number;
  let name: string;
  let sent: string[];
  const logged = (c: Connection): Connection => ({ close: () => {}, lost: false, query: (sql, values) => { sent.push(sql); return c.query(sql, values); } });
  const open = (who: Who) => checked(postgresRepository(name, { connect: async () => logged(s.at[who]), user: s.as(who), pollMs: 10 }));
  const change = (r: ReturnType<typeof open>, at: Stored, edit: (p: Project) => Project) => r.change!((now) => edit(now.project), { base: at.revision, known: at.project });
  const authors = async () => (await s.server.sql('select login::text as n from icd_governed.contributors where project_id = $1 order by 1', [id])).map((r) => r.n);
  const writers = async () => {
    const out: Record<string, string> = {};
    for (const [t, key] of [...Object.values(TABLES).map((x) => [x.table, 'record']), ['project_parts', 'name'], ['integration_records', 'id']]) for (const r of await s.server.sql(`select ${key} as k, xmin::text as x from ${SCHEMA}.${t} where project_id = $1`, [id])) out[`${t} ${r.k as string}`] = r.x as string;
    return out;
  };
  const saved = async (who: Who, edit: (p: Project) => Project) => { const r = open(who); return change(r, (await r.load())!, edit); };

  beforeAll(async () => { s = await setting({ embedded }); }, 60_000);
  beforeEach(async () => { sent = []; ({ id, name } = await s.governed(releasable())); await s.usualRights(id); });
  afterAll(() => s?.stop());

  it('sends the row that the account changed and no other, and notes that account alone', async () => {
    const [ann, bob] = [open('ann'), open('bob')];
    const [a, b] = [(await ann.load())!, (await bob.load())!];
    const first = await writers();
    await change(ann, a, described('by ann'));
    expect(await authors()).toEqual([s.as('ann')]);
    const before = await writers();
    expect(Object.keys(before).filter((k) => before[k] !== first[k])).toEqual([`signals ${a.project.signals[0].id}`]);
    // Bob has not seen it. His save writes his row, and not hers again.
    const done = await change(bob, b, described('by bob', 1));
    expect([done.over, done.made]).toEqual([true, false]);
    const after = await writers();
    expect(Object.keys(after).filter((k) => after[k] !== before[k])).toEqual([`signals ${a.project.signals[1].id}`]);
    expect(await authors()).toEqual([s.as('ann'), s.as('bob')].sort());
    const now = (await open('eve').load())!;
    expect([now.revision, ...now.project.signals.slice(0, 2).map((x) => x.description)]).toEqual([done.stored.revision, 'by ann', 'by bob']);
    expect(sent.filter((q) => /^begin/.test(q)).every((q) => q.includes('repeatable read'))).toBe(true);
    expect(await s.rows('eve', 'select icd_governed.verify($1)', [id])).toEqual([]);
  });

  it('does not make an author of who saves what is there already', async () => {
    const r = open('bob');
    const at = (await r.load())!;
    await change(r, at, (p) => structuredClone(p));
    expect(await authors()).toEqual([]);
    expect(sent.some((q) => /^(insert|update|delete)/.test(q))).toBe(false);
  });

  it('commits through the function of the server, with its account and time, and goes on from there', async () => {
    const r = open('ann');
    const done = await change(r, (await r.load())!, (p) => commit(described('by ann')(p)));
    expect(done.made).toBe(true);
    expect(done.stored.project.history[0]).toMatchObject({ message: 'why', author: s.as('ann') });
    expect((await open('eve').load())!.revision).toBe(done.stored.revision);
    expect(await s.events(id, 'commit')).toHaveLength(1);
    expect((await change(r, done.stored, described('more'))).over).toBe(false);
    expect(await s.events(id, 'commit')).toHaveLength(1);
  });

  it('writes nothing of what the server or a rule refuses', async () => {
    const before = await writers();
    for (const who of ['eve', 'rita', 'max'] as Who[]) expect((await failure(saved(who, described('no right')))).message).toMatch(/^Nothing was written\. This project is governed, and the account/);
    expect((await failure(saved('ann', (p) => ({ ...p, history: p.history.slice(1) })))).message).toMatch(/^Nothing was written\. A commit that is recorded/);
    expect((await failure(saved('ann', (p) => ({ ...p, approvals: ['Nobody'] })))).message).toMatch(/^Nothing was written\. Which approvals are needed/);
    // An approval that the account may not give, with an edit in the same save.
    const e = await failure(saved('ann', (p) => ({ ...described('kept back')(p), approvalRecords: [{ role: 'Systems', name: 'x', date: NOW, revision: p.history[0].rev, checksum: 'x' }] })));
    expect(e.message).toMatch(/Your edits are still in the workbench, and not stored\.$/);
    expect(await writers()).toEqual(before);
    expect(await authors()).toEqual([]);
  });

  it('writes nothing more once the right to edit is taken away', async () => {
    const r = open('ann');
    const at = (await r.load())!;
    await change(r, at, described('one'));
    await s.right(id, 'ann', 'read');
    await s.right(id, 'ann', 'edit', '', false);
    expect((await failure(change(r, at, described('two')))).message).toMatch(/^Nothing was written\. This project is governed, and the account/);
    expect((await open('eve').load())!.project.signals[0].description).toBe('one');
  });

  it('writes the first list of names and takes the last away, though the server looks at their format after each statement', async () => {
    const r = open('ann');
    const n = seeded();
    const hil = made(addTarget(named((await r.load())!.project), { key: 'hil', name: 'Bench', kind: 'software', names: 'target' }, n));
    const targets = stored(hil.project).targets;
    const one = await change(r, (await r.load())!, (p) => ({ ...p, targets }));
    const lists = stored(made(setSymbolList(named(one.stored.project), { id: hil.id, file: 'a.csv', read: NOW, symbols: [{ name: 'a.b' }] })).project);
    const two = await change(r, one.stored, () => lists);
    expect(two.stored.project.symbolLists).toHaveLength(1);
    const format = async () => (await s.server.sql(`select data ->> 'format' as f from ${SCHEMA}.integration_records where project_id = $1 and kind = 'format'`, [id]))[0].f;
    expect(await format()).toBe('3');
    await change(r, two.stored, ({ symbolLists: _gone, ...p }) => ({ ...p, targets }) as Project);
    expect(await format()).not.toBe('3');
    expect(await authors()).toEqual([]);
  });
});

describe.skipIf(!hasReal)('four editors of a governed project at one moment, on a real server', () => {
  let s: Setting;
  beforeAll(async () => { s = await setting(); }, 60_000);
  afterAll(() => s?.stop());

  it('all get their edits through, and each is an author', async () => {
    const { id, name } = await s.governed(releasable());
    await s.usualRights(id);
    for (const who of ['rolf', 'max'] as Who[]) await s.right(id, who, 'edit');
    const who: Who[] = ['ann', 'bob', 'rolf', 'max'];
    await Promise.all(who.map(async (w, k) => {
      const r = checked(postgresRepository(name, { connect: () => s.session(w), user: s.as(w) }));
      let at = (await r.load())!;
      for (let i = 0; i < 5; i++) at = (await r.change!((now) => described(`${i ? `${now.project.signals[k].description} ` : ''}${w}.${i}`, k)(now.project), { base: at.revision, known: at.project })).stored;
    }));
    const end = (await checked(postgresRepository(name, { connect: () => s.session('eve'), user: s.as('eve') })).load())!.project;
    expect(who.map((_, k) => end.signals[k].description)).toEqual(who.map((w) => [0, 1, 2, 3, 4].map((i) => `${w}.${i}`).join(' ')));
    expect((await s.server.sql('select login::text as n from icd_governed.contributors where project_id = $1 order by 1', [id])).map((r) => r.n)).toEqual(who.map(s.as).sort());
    expect(await s.rows('eve', 'select icd_governed.verify($1)', [id])).toEqual([]);
  }, 60_000);
});
