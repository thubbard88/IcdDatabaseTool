// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Project } from '../src/core/model/types';
import { kept } from '../src/core/stored/records';
import { stored } from '../src/core/stored/names';
import type { StoredProject } from '../src/core/stored/storedProject';
import { presetPolicy } from '../src/core/releasePolicy';
import { together } from '../src/core/together';
import { PostgresRepository, setUpTables, type Connection } from '../src/storage/postgresRepository';
import { SCHEMA, TABLES } from '../src/storage/postgresTables';
import { ConflictError, EMPTY, UnreachableError, whyUnsure, type Stored } from '../src/storage/repository';
import { sampleProject } from '../src/webview/model/sample';
import { dice, type Dice } from './instances/fixtures';
import { withIntegration } from './integrationFixture';
import { hasReal, real, servers, type Server } from './postgresServer';
import { checked, postgresRepository } from './present';

/**
 * `change` on PostgreSQL: only the rows that say something else are written, in one transaction, and nothing that others wrote
 * is lost, however they wrote it. Package 5 of docs/design/change-sets.md. Two connections at the very same moment need a
 * real server; on the embedded engine one transaction waits for the other.
 */

type Obj = Record<string, unknown>;
const TABLE_NAMES = Object.values(TABLES).map((t) => t.table);
/** With integration data, an unknown part, and a record in every table that a project of today has. */
const start = (): StoredProject => {
  const p = kept(withIntegration(stored(sampleProject()))) as unknown as Obj;
  const some: Obj = { busTypes: [{ name: 'T1', base: 'CAN' }], samplingMethods: [{ id: 'S1', label: 'S' }], dispositions: [{ finding: 'f', item: 'i' }], approvalRecords: [{ role: 'R', checksum: 'c' }], lastChanged: { 'signals/x': { by: 'A', at: 't' }, targets: { by: 'B', at: 't' } }, unknownThing: { deep: [1] }, unknownList: [{ id: 'u' }] };
  for (const [k, x] of Object.entries(some)) if (!Array.isArray(p[k]) || !(p[k] as unknown[]).length) p[k] = x;
  for (const [k, { form }] of Object.entries(TABLES)) if (form === 'list' && !(p[k] as unknown[] | undefined)?.length) p[k] = [{ id: `${k}-1`, name: 'made' }];
  return p as unknown as StoredProject;
};

/** Any edit of any part: it need not make sense, as storage does not know what does. What is not touched stays the same object. */
function anyEdit(p: StoredProject, r: Dice, n: number, touched?: Set<string>): StoredProject {
  const next = { ...p } as unknown as Obj;
  for (let i = 0; i <= r.below(5); i++) {
    const k = r.pick(Object.keys(next).filter((x) => x !== 'integrationNewer'));
    touched?.add(k);
    const x = next[k];
    const word = `ü "${n}.${i}"`;
    if (Array.isArray(x)) {
      const at = r.below(x.length || 1);
      const own = x[at] as Obj | undefined;
      const integration = ['targets', 'signalBindings', 'configurations', 'symbolLists'].includes(k);
      const how = r.below(integration ? 3 : 6);
      if (!own || how === 0) next[k] = [...x.slice(0, at), k === 'definitions' || k === 'interfaces' ? { id: `${k}${n}.${i}`, revisions: [{ id: `R${n}.${i}`, name: word }] } : { ...own, id: `NEW${n}.${i}`, name: word, label: word }, ...x.slice(at)];
      else if (how === 1) next[k] = x.filter((_, j) => j !== at);
      else if (how === 2 || how === 3) next[k] = x.map((y: Obj, j) => (j !== at ? y : Array.isArray(y.revisions) ? { ...y, revisions: [...y.revisions.slice(0, -1), { ...(y.revisions.at(-1) as Obj), note: word }] } : { ...y, note: word }));
      else if (how === 4) next[k] = [...x.slice(at), ...x.slice(0, at)];
      // The same record twice, which is a row with another number, or keys in another order.
      else next[k] = r.chance(0.5) && !Array.isArray(own.revisions) ? [...x, own] : x.map((y: Obj, j) => (j === at && !Array.isArray(y.revisions) ? Object.fromEntries(Object.entries(y).reverse()) : y));
    } else if (typeof x === 'object' && x !== null && k !== 'committed') next[k] = r.chance(0.3) ? Object.fromEntries(Object.entries(x).slice(1)) : { ...x, [`k${r.below(4)}`]: { by: word, at: 't' } };
    else if (k === 'committed') next[k] = { ...(x as Obj), signals: ((x as Obj).signals as Obj[]).map((y, j) => (j ? y : { ...y, note: word })) };
    else next[k] = typeof x === 'string' ? word : x;
  }
  // A list in the place of a value and the other way round, as from another version.
  if (r.chance(0.08)) { const k = r.pick(['busTypes', 'discreteLinks']); next[k] = Array.isArray(next[k]) ? { odd: n } : [{ name: `L${n}` }]; }
  return next as unknown as StoredProject;
}

describe.each(servers)('a change on %s', (engine, begin) => {
  let server: Server;
  let n = 0;
  beforeAll(async () => { server = await begin(); const c = await server.connect(); await setUpTables(c); c.close(); }, 60_000);
  afterAll(() => server?.stop());
  const fresh = () => `c${++n}`;
  const raw = (name: string, wrap: (c: Connection) => Connection = (c) => c) => new PostgresRepository(name, { connect: async () => wrap(await server.connect()), user: 'me', pollMs: 10 });
  const idOf = `(select id from ${SCHEMA}.projects where name = $1)`;
  /** Every row, to the letter, without who wrote it and when. */
  const rows = async (name: string) => {
    const all: Obj = { format: (await server.sql(`select format from ${SCHEMA}.projects where name = $1`, [name]))[0]?.format };
    for (const t of TABLE_NAMES) all[t] = await server.sql(`select record, copy, position, data::text from ${SCHEMA}.${t} where project_id = ${idOf} order by record, copy`, [name]);
    all.parts = await server.sql(`select name, kind, value::text from ${SCHEMA}.project_parts where project_id = ${idOf} order by name`, [name]);
    all.integration = await server.sql(`select kind, id, data::text from ${SCHEMA}.integration_records where project_id = ${idOf} order by kind, id`, [name]);
    return all;
  };
  const writers = async (name: string) => {
    const out: Record<string, string> = {};
    for (const [t, key] of [...TABLE_NAMES.map((x) => [x, `record || '#' || copy`]), ['project_parts', 'name'], ['integration_records', `kind || '#' || id`]]) {
      for (const r of await server.sql(`select ${key} as k, xmin::text as x from ${SCHEMA}.${t} where project_id = ${idOf}`, [name])) out[`${t} ${r.k as string}`] = r.x as string;
    }
    return out;
  };
  const same = async (a: string, b: string, why: string) => { const [x, y] = [await rows(a), await rows(b)]; for (const t of Object.keys(x)) expect(x[t], `${why}, ${t}`).toEqual(y[t]); };
  const signalSaid = (name: string, i: number, text: string) => server.sql(`update ${SCHEMA}.signals set data = (data::jsonb || jsonb_build_object('description', $3::text))::json where project_id = ${idOf} and record = $2`, [name, start().signals[i].id, text]);
  const said = (p: StoredProject, i: number, text: string): StoredProject => ({ ...p, signals: p.signals.map((s, k) => (k === i ? { ...s, description: text } : s)) });

  it('takes no old answer for what the project needs, after it waited for the lock', async () => {
    const name = fresh();
    const base = { ...start(), releasePolicy: presetPolicy('integration', 1) };
    const revision = await raw(name).save(base, EMPTY);
    // As a server answers when another save brought the project to format 7 meanwhile: the locked row as it is now, and the other table as it was.
    let asked = 0;
    const r = raw(name, (c) => ({ close: c.close, get lost() { return c.lost; }, query: async (sql, values) => {
      const answer = await c.query(sql, values);
      return sql.includes('for update of p') && ++asked ? { ...answer, rows: answer.rows.map((x) => ({ ...x, needs: null })) } : answer;
    } }));
    await r.change(({ project }) => said(project, 0, 'changed'), { base: revision, known: base });
    const after = (await raw(name).load())!;
    await r.save(said(after.project, 1, 'saved'), after.revision);
    expect(asked).toBeGreaterThan(1);
    const now = (await raw(name).load())!.project;
    expect([now.signals[0].description, now.signals[1].description, now.releasePolicy]).toEqual(['changed', 'saved', presetPolicy('integration', 1)]);
  });

  it('leaves the rows of a full save, for random edits of all kinds of records', async () => {
    const touched = new Set<string>();
    for (let seed = 1; seed <= (Number(process.env.ICD_COURSES) || 12); seed++) {
      const r = dice(seed * 7919);
      const [a, b] = [fresh(), fresh()];
      const [mine, other, whole] = [raw(a), raw(a), raw(b)];
      let revision = await mine.save(start(), EMPTY);
      let full = await whole.save(start(), EMPTY);
      let p = start();
      for (let i = 1; i <= 12; i++) {
        const next = anyEdit(p, r, i, touched);
        // Now and then by somebody else, by a save of an older program or with another opening, which has nothing in memory.
        const how = r.below(6);
        const by = how === 0 ? raw(a) : how === 1 ? other : mine;
        if (how === 2) revision = await other.save(next, revision);
        else {
          const done = await by.change((now, seen) => { expect(seen).toBe(true); return r.chance(0.5) ? next : { ...now.project, ...next }; }, { base: revision, known: p });
          expect([done.over, done.made]).toEqual([false, false]);
          revision = done.stored.revision;
        }
        full = await whole.save(next, full);
        expect(revision, `seed ${seed}, ${i}`).toBe(full);
        await same(a, b, `seed ${seed}, ${i}`);
        p = next;
      }
      expect((await raw(a).load())!.revision).toBe(revision);
    }
    const wanted = Object.entries(TABLES).filter(([k]) => k !== 'roles').map(([k]) => k);
    expect(wanted.filter((k) => !touched.has(k))).toEqual([]);
  }, 300_000);

  it('writes the one row that says something else, and the project', async () => {
    const name = fresh();
    const r = raw(name);
    const base = await r.save(start(), EMPTY);
    const before = await writers(name);
    // A copy of everything, so that no object is the same, and only one word is new.
    await r.change((now) => said(structuredClone(now.project), 2, 'new'), { base, known: start() });
    const after = await writers(name);
    expect(Object.keys(after).filter((k) => after[k] !== before[k])).toEqual([`signals ${start().signals[2].id}#0`]);
  });

  it('takes a field without a value as JSON does, and stores the rows of a full save', async () => {
    const [a, b] = [fresh(), fresh()];
    const [part, whole] = [raw(a), raw(b)];
    const p = start();
    const next = { ...said(p, 0, 'mine'), definitions: p.definitions.map((d, i) => (i ? d : { ...d, gone: undefined })), lastChanged: { ...p.lastChanged, 'signals/gone': undefined } } as unknown as StoredProject;
    const [x, y] = [await part.save(p, EMPTY), await whole.save(p, EMPTY)];
    const done = await part.change(() => next, { base: x, known: p });
    expect(done.stored.revision).toBe(await whole.save(next, y));
    await same(a, b, 'the same rows');
  });

  it('writes nothing when nothing differs, not even who saved', async () => {
    const name = fresh();
    const r = raw(name);
    const base = await r.save(start(), EMPTY);
    const project = () => server.sql(`select xmin::text, saved_at from ${SCHEMA}.projects where name = $1`, [name]);
    const before = await project();
    expect((await r.change((now) => structuredClone(now.project), { base, known: start() })).stored.revision).toBe(base);
    expect(await project()).toEqual(before);
  });

  it('is given what SQL by hand and an older program wrote, also what they took away and put back, and writes over none of it', async () => {
    const name = fresh();
    const r = raw(name);
    let base = await r.save(start(), EMPTY);
    ({ stored: { revision: base } } = await r.change(({ project }) => said(project, 0, 'mine 0'), { base, known: start() }));
    const ids = start().signals.map((s) => s.id);
    const steps: [string, () => Promise<unknown>, (s: Stored<StoredProject>) => void][] = [
      ['a row changed', () => signalSaid(name, 3, 'by hand'), (s) => expect(s.project.signals[3].description).toBe('by hand')],
      ['a row removed', () => server.sql(`delete from ${SCHEMA}.signals where project_id = ${idOf} and record = $2`, [name, ids[5]]), (s) => expect(s.project.signals.some((x) => x.id === ids[5])).toBe(false)],
      ['a row added', () => server.sql(`insert into ${SCHEMA}.signals (project_id, record, position, data) select id, 'HAND', 1e6, '{"id":"HAND","name":"[Hand]"}' from ${SCHEMA}.projects where name = $1`, [name]), (s) => expect(s.project.signals.at(-1)!.id).toBe('HAND')],
      ['a part', () => server.sql(`update ${SCHEMA}.project_parts set value = '"by hand"' where project_id = ${idOf} and name = 'baselineLabel'`, [name]), (s) => expect(s.project.baselineLabel).toBe('by hand')],
      ['an endpoint', () => server.sql(`update ${SCHEMA}.integration_records set data = (data::jsonb || '{"description":"by hand"}')::json where project_id = ${idOf} and kind = 'target' and id = (select min(id) from ${SCHEMA}.integration_records where kind = 'target')`, [name]), (s) => expect(s.project.targets![0].description).toBe('by hand')],
      ['a full save', async () => { const o = raw(name); const now = (await o.load())!; await o.save({ ...now.project, nextRelease: 'by a full save' }, now.revision); }, (s) => expect(s.project.nextRelease).toBe('by a full save')],
      ['all rows written anew', () => server.sql(`update ${SCHEMA}.signals set data = data where project_id = ${idOf}`, [name]), () => {}],
    ];
    for (const [i, [what, act, look]] of steps.entries()) {
      await act();
      const given: boolean[] = [];
      const done = await r.change((now, seen) => { given.push(seen); look(now); return said(now.project, 1, `mine ${what}`); }, { base, known: start() });
      // To write the same again changes no content, so it is still what was seen.
      expect([what, given, done.over]).toEqual([what, [i === steps.length - 1], i < steps.length - 1]);
      const back = (await raw(name).load())!;
      expect(back.revision).toBe(done.stored.revision);
      look(back);
      expect(back.project.signals[1].description).toBe(`mine ${what}`);
      base = back.revision;
    }
    expect((await raw(name).load())!.project.signals[0].description).toBe('mine 0');
  });

  it('is not misled by a project that was removed and made again under its name', async () => {
    const name = fresh();
    const r = raw(name);
    const base = await r.save(start(), EMPTY);
    await r.change(({ project }) => said(project, 0, 'mine'), { base, known: start() });
    await server.sql(`delete from ${SCHEMA}.projects where name = $1`, [name]);
    const e = await r.change((s) => s.project, { base, known: start() }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ConflictError);
    expect((e as ConflictError).stored).toBeUndefined();
    await raw(name).save(said(start(), 4, 'anew'), EMPTY);
    const { stored: now } = await r.change((s) => said(s.project, 0, 'on it'), { base, known: start() });
    expect(now.project.signals.map((s) => s.description).filter((d) => ['mine', 'anew', 'on it'].includes(d!))).toEqual(['on it', 'anew']);
  });

  it('reads all again on another server, where the numbers of transactions mean something else', async () => {
    // Two servers with one past, as after a restore: what one of them did after it, the other did not.
    const two = [await begin(), await begin()];
    try {
      for (const x of two) { const c = await x.connect(); await setUpTables(c); c.close(); }
      let on = 0;
      const open = (server: number) => new PostgresRepository('p', { connect: () => two[server].connect(), user: 'me' });
      const bases = [await open(0).save(start(), EMPTY), await open(1).save(start(), EMPTY)];
      expect(bases[1]).toBe(bases[0]);
      const r = new PostgresRepository('p', { connect: () => two[on].connect(), user: 'me' });
      await r.load();
      const mine = await r.change(({ project }) => said(project, 0, 'lost with the first server'), { base: bases[0], known: start() });
      // The same row, by the same number on the embedded engine.
      await open(1).change(({ project }) => said(project, 0, 'by someone else'), { base: bases[1], known: start() });
      on = 1;
      const given: [boolean, string | undefined][] = [];
      const done = await r.change(({ project }, seen) => { given.push([seen, project.signals[0].description]); return said(project, 1, 'mine'); }, { base: mine.stored.revision, known: mine.stored.project });
      expect(given).toEqual([[false, 'by someone else']]);
      expect((await open(1).load())!.revision).toBe(done.stored.revision);
    } finally { for (const x of two) await x.stop(); }
  }, 60_000);

  // The row is written on the connection of the save itself, so this shows that it is noticed, on every engine. What another connection does is below.
  it.each([
    ['a row that the save writes too, after it was read', /^update icd_workbench\.signals/, 0, false],
    ['another row, before the stamps are compared', /^with p as/, 1, true],
  ])('starts over when somebody writes past the lock: %s', async (_what, before, row, second) => {
    const name = fresh();
    const base = await raw(name).save(start(), EMPTY);
    let hits = 0;
    const r = raw(name, (c) => ({ close: c.close, get lost() { return c.lost; }, query: async (sql, values) => {
      if (before.test(sql) && ++hits === (second ? 2 : 1)) await c.query(`update ${SCHEMA}.signals set data = data where record = $1 and project_id = ${idOf.replace('$1', '$2')}`, [start().signals[row].id, name]);
      return c.query(sql, values);
    } }));
    await r.load();
    let asked = 0;
    const done = await r.change(({ project }) => { asked += 1; return said(project, 0, 'mine'); }, { base, known: start() });
    expect(asked).toBe(2);
    const back = (await raw(name).load())!;
    expect([back.revision, back.project.signals[0].description]).toEqual([done.stored.revision, 'mine']);
  });

  it('gives up with a conflict when somebody is quicker every time, and has written nothing', async () => {
    const name = fresh();
    const base = await raw(name).save(start(), EMPTY);
    const r = raw(name, (c) => ({ close: c.close, get lost() { return c.lost; }, query: async (sql, values) => { const x = await c.query(sql, values); return /^update icd_workbench\.signals/.test(sql) ? { rows: [] } : x; } }));
    const e = await r.change(({ project }) => said(project, 0, 'mine'), { base, known: start() }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ConflictError);
    expect((e as ConflictError).stored!.revision).toBe(base);
    expect((await raw(name).load())!.revision).toBe(base);
  });

  it('is all there or not at all when the connection breaks, at each statement and after the commit, and saved again it is there once', async () => {
    const edit = (p: StoredProject): StoredProject => ({ ...said(p, 0, 'mine'), baselineLabel: 'mine', buses: p.buses.slice(1), signals: [...said(p, 0, 'mine').signals, { ...p.signals[1], id: 'ICD-SIG-900001', name: '[Fresh]' }] });
    let statements = Infinity;
    const seenAt: string[] = [];
    for (let stop = 1; stop <= statements; stop++) for (const answered of [false, true]) {
      const name = fresh();
      const base = await raw(name).save(start(), EMPTY);
      let [count, cut, wrapped] = [0, false, true];
      const r = raw(name, (c) => (!wrapped ? c : {
        close: () => c.close(), get lost() { return cut; },
        query: async (sql, values) => {
          if (cut) throw new UnreachableError('gone');
          count += 1;
          if (count !== stop) return c.query(sql, values);
          if (answered) await c.query(sql, values);
          cut = true;
          // The server undoes what was not committed. After a commit there is nothing left to undo.
          await c.query('rollback').catch(() => {});
          seenAt.push(sql.slice(0, 6));
          throw new UnreachableError('cut');
        },
      }));
      const e = await r.change(({ project }) => edit(project), { base, known: start() }).catch((x: unknown) => x);
      if (!cut) { statements = stop; expect(e).not.toBeInstanceOf(Error); break; }
      expect(e).toBeInstanceOf(UnreachableError);
      const now = (await raw(name).load())!;
      const committed = seenAt.at(-1) === 'commit';
      expect(now.revision === base).toBe(!(committed && answered));
      expect(whyUnsure(e) !== undefined).toBe(committed);
      // The same person presses Save again, with what was seen before.
      wrapped = false;
      const done = await r.change((s, seen) => (seen ? edit(s.project) : s.project), { base, known: start() });
      const back = (await raw(name).load())!;
      expect(back.revision).toBe(done.stored.revision);
      expect(back.project.signals.filter((s) => s.id === 'ICD-SIG-900001')).toHaveLength(1);
      expect([back.project.signals[0].description, back.project.baselineLabel, back.project.buses.length]).toEqual(['mine', 'mine', start().buses.length - 1]);
    }
    expect(seenAt).toContain('commit');
    expect(seenAt).toContain('insert');
  }, 120_000);

  it('goes to the server and back only a few times while the project is locked, as each takes long over a slow network', async () => {
    const name = fresh();
    const asked: string[] = [];
    const base = await raw(name).save(start(), EMPTY);
    const r = raw(name, (c) => ({ close: c.close, get lost() { return c.lost; }, query: (sql, values) => { asked.push(sql); return c.query(sql, values); } }));
    await r.load();
    const locked = async (text: string, from: string) => {
      asked.length = 0;
      const { stored: now } = await r.change(({ project }) => said(project, 0, text), { base: from, known: start() });
      return { revision: now.revision, sql: asked.slice(asked.findIndex((x) => x.includes('for update'))).map((x) => /^(with p|select '|update \S+|\w+)/.exec(x)![0]) };
    };
    const write = [`update ${SCHEMA}.signals`, `update ${SCHEMA}.projects`, 'with p', 'commit'];
    const alone = await locked('one', base);
    expect(alone.sql).toEqual(['select', 'with p', ...write]);
    await raw(name).change(({ project }) => said(project, 1, 'theirs'), { base: alone.revision, known: start() });
    expect((await locked('two', alone.revision)).sql).toEqual(['select', 'with p', "select '", ...write]);
  }, 60_000);

  it('makes the table of endpoints with the first of them, in the same transaction', async () => {
    const own = await begin();
    try {
      const c = await own.connect();
      await setUpTables(c);
      await c.query(`drop table ${SCHEMA}.integration_records; update ${SCHEMA}.meta set format = 3`);
      c.close();
      const r = new PostgresRepository('p', { connect: () => own.connect(), user: 'me' });
      const { targets, signalBindings, configurations, ...plain } = start();
      const base = await r.save(plain as StoredProject, EMPTY);
      const refused = new Error('no');
      await expect(r.change(() => { throw refused; }, { base, known: start() })).rejects.toBe(refused);
      expect((await own.sql(`select format from ${SCHEMA}.meta`))[0].format).toBe(3);
      await r.change(({ project }) => ({ ...project, targets, signalBindings, configurations }), { base, known: start() });
      expect((await own.sql(`select format from ${SCHEMA}.meta`))[0].format).toBe(4);
      expect((await r.load())!.project.targets).toEqual(targets);
    } finally { await own.stop(); }
  }, 60_000);

  it('leaves integration data in a newer form as it is, with its marks', async () => {
    const name = fresh();
    await raw(name).save(start(), EMPTY);
    await server.sql(`update ${SCHEMA}.integration_records set data = '{"format":99}' where kind = 'format' and project_id = ${idOf}`, [name]);
    const kept = async () => { const x = await rows(name); return [x.integration, (x.last_changed as { record: string }[]).filter((m) => m.record === 'targets')]; };
    const before = await kept();
    const r = raw(name);
    const now = (await r.load())!;
    await r.change(({ project }) => said({ ...project, lastChanged: { 'signals/y': { by: 'C', at: 't' } } }, 0, 'mine'), { base: now.revision, known: now.project });
    expect(await kept()).toEqual(before);
    expect((await raw(name).load())!.project.signals[0].description).toBe('mine');
  });

  it('refuses text that a database cannot hold, naming the record, and writes nothing', async () => {
    const name = fresh();
    const r = raw(name);
    const base = await r.save(start(), EMPTY);
    await expect(r.change(({ project }) => said(project, 0, 'a\u0000b'), { base, known: start() })).rejects.toThrow(`Nothing was written. signals ${start().signals[0].id} holds a character`);
    expect((await raw(name).load())!.revision).toBe(base);
  });

  it('tells the watch nothing of its own, and what others wrote', async () => {
    const name = fresh();
    const r = raw(name);
    await r.save(start(), EMPTY);
    const now = (await r.load())!;
    const heard: string[] = [];
    const watching = r.watch((s) => heard.push(s.project.signals[1].description!), () => {});
    try {
      await r.change(({ project }) => said(project, 0, 'mine'), { base: now.revision, known: now.project });
      await new Promise((d) => { setTimeout(d, 100); });
      expect(heard).toEqual([]);
      await signalSaid(name, 1, 'by hand');
      await expect.poll(() => heard).toEqual(['by hand']);
    } finally { watching.dispose(); }
  });

  /** As the host saves: on top of what others stored, by the rules of the core. */
  const puts = async (r: ReturnType<typeof postgresRepository>, at: Stored, edit: (p: Project) => Project): Promise<Stored> => {
    const mine = edit(at.project);
    return (await checked(r).change!((now, seen) => {
      if (seen) return mine;
      const how = together(at.project, mine, now.project);
      if ('asks' in how) throw new Error(`It asks: ${how.why.join()}`);
      return how.project;
    }, { base: at.revision, known: at.project })).stored;
  };
  const present = (name: string) => postgresRepository(name, { connect: () => server.connect(), user: 'me' });

  it.each([2, 4])('keeps every edit of %i who save without a pause, while SQL by hand changes other rows', async (people) => {
    const name = fresh();
    await present(name).save(stored(sampleProject()), EMPTY);
    const [rounds, ids] = [6, stored(sampleProject()).signals.map((s) => s.id)];
    let done = false;
    const last: Record<number, string> = {};
    const hand = async () => { for (let i = 0; !done; i++) { const at = 10 + (i % 3); await server.sql(`update ${SCHEMA}.signals set data = (data::jsonb || jsonb_build_object('description', $3::text))::json where project_id = ${idOf} and record = $2`, [name, ids[at], `hand ${i}`]); last[at] = `hand ${i}`; await new Promise((d) => { setTimeout(d, 40); }); } };
    // The embedded engine mixes up the messages of several who are not in a transaction.
    const byHand = engine === 'a real server' ? hand() : undefined;
    await Promise.all(Array.from({ length: people }, async (_, who) => {
      const r = present(name);
      let at = (await r.load())!;
      for (let i = 0; i < rounds; i++) at = await puts(r, at, (p) => ({ ...p, signals: p.signals.map((s, k) => (k === who ? { ...s, description: `${s.description} [${who}.${i}]` } : s)) }));
    })).finally(() => { done = true; });
    await byHand;
    const end = (await present(name).load())!.project.signals;
    for (let who = 0; who < people; who++) for (let i = 0; i < rounds; i++) expect(end[who].description).toContain(`[${who}.${i}]`);
    for (const [at, text] of Object.entries(last)) expect(end[Number(at)].description).toBe(text);
  }, 120_000);
});

describe.skipIf(!hasReal)('two connections at one moment, on a real server', () => {
  let server: Server;
  beforeAll(async () => { server = await real(); const c = await server.connect(); await setUpTables(c); c.close(); }, 60_000);
  afterAll(() => server?.stop());
  const base = start();
  const said = (p: StoredProject, i: number, text: string): StoredProject => ({ ...p, signals: p.signals.map((s, k) => (k === i ? { ...s, description: text } : s)) });
  const byHand = `update ${SCHEMA}.signals set data = (data::jsonb || '{"description":"by hand"}')::json where record = $2 and project_id = (select id from ${SCHEMA}.projects where name = $1)`;
  const open = (name: string, wrap: (c: Connection) => Connection = (c) => c) => new PostgresRepository(name, { connect: async () => wrap(await server.connect()), user: 'me' });
  const STATEMENTS = ['begin', 'select p.id, p.format', 'with p as', `update ${SCHEMA}.signals`, `update ${SCHEMA}.projects`, 'commit'];

  it.each(STATEMENTS.flatMap((s) => [[s, 0], [s, 1]] as [string, number][]))('SQL by hand before "%s", in row %i, is not lost, and neither is the save', async (before, row) => {
    const name = `h ${before} ${row}`;
    const revision = await open(name).save(base, EMPTY);
    let [hit, armed] = [false, false];
    const waiting: Promise<unknown>[] = [];
    const r = open(name, (c) => ({ close: c.close, get lost() { return c.lost; }, query: async (sql, values) => {
      if (armed && !hit && sql.startsWith(before)) {
        hit = true;
        const hand = server.sql(byHand, [name, base.signals[row].id]);
        waiting.push(hand);
        // Once the save has written this row, the other one waits for its end.
        await Promise.race([hand, new Promise((d) => { setTimeout(d, 300); })]);
      }
      return c.query(sql, values);
    } }));
    await r.load();
    armed = true;
    // The save adds to what is there, so that both are to be seen in one row.
    await r.change(({ project }) => said(project, 0, `${project.signals[0].description} and mine`), { base: revision, known: base });
    await Promise.all(waiting);
    expect(hit).toBe(true);
    const now = (await open(name).load())!.project.signals;
    if (row === 1) expect([now[0].description, now[1].description]).toEqual([`${base.signals[0].description} and mine`, 'by hand']);
    // Whoever is later has the last word, and the save has read what it wrote over.
    else expect(['by hand and mine', 'by hand']).toContain(now[0].description);
    // The next change is given it, whether it came before or after.
    const next = await r.change((s) => s.project, { base: revision, known: base });
    expect(next.stored.project.signals[row].description).toBe(now[row].description);
  });

  it('a save that waits while another one brings the project to format 7 goes on', async () => {
    const revision = await open('raised').save(base, EMPTY);
    const holder = await server.connect();
    const r = open('raised');
    await r.load();
    await holder.query('begin');
    await holder.query(`select 1 from ${SCHEMA}.projects where name = 'raised' for update`);
    const mine = r.change(({ project }) => said(project, 0, 'mine'), { base: revision, known: base });
    await new Promise((d) => { setTimeout(d, 300); });
    await holder.query(`insert into ${SCHEMA}.project_parts (project_id, name, kind, value) select id, x.name, 'value', x.value::json from ${SCHEMA}.projects, (values ('needs', '["release-policy"]'), ('releasePolicy', $2::text)) as x (name, value) where projects.name = $1`, ['raised', JSON.stringify(presetPolicy('integration', 1))]);
    await holder.query(`update ${SCHEMA}.projects set format = 7 where name = 'raised'`);
    await holder.query('commit');
    holder.close();
    await mine;
    const now = (await open('raised').load())!.project;
    expect([now.signals[0].description, now.releasePolicy]).toEqual(['mine', presetPolicy('integration', 1)]);
  });

  it('a transaction that began first and ends last is seen, though the number of its rows is lower', async () => {
    const revision = await open('order').save(base, EMPTY);
    const r = open('order');
    await r.load();
    const c = await server.connect();
    await c.query('begin');
    await c.query('select pg_current_xact_id()');
    const one = await r.change(({ project }) => said(said(project, 1, 'mine 1'), 2, 'mine 2'), { base: revision, known: base });
    await c.query(byHand, ['order', base.signals[1].id]);
    await c.query('commit');
    c.close();
    // One more by one: the plain sum over both rows could be as it was.
    await server.sql(byHand, ['order', base.signals[2].id]);
    const { stored: now, over } = await r.change((s) => s.project, { base: one.stored.revision, known: one.stored.project });
    expect([over, now.project.signals[1].description, now.project.signals[2].description]).toEqual([true, 'by hand', 'by hand']);
  });

  it('whoever waited for the lock goes on with what is there then, without starting over', async () => {
    const revision = await open('wait').save(base, EMPTY);
    const [a, b] = [open('wait'), open('wait')];
    await a.load();
    await b.load();
    const asked: number[] = [0, 0];
    await Promise.all([a, b].map((r, i) => r.change(({ project }) => { asked[i] += 1; return said(project, i, `by ${i}`); }, { base: revision, known: base })));
    expect(asked).toEqual([1, 1]);
    expect((await open('wait').load())!.project.signals.slice(0, 2).map((s) => s.description)).toEqual(['by 0', 'by 1']);
  });
});
