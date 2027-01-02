// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { changeId } from '../../src/core/diff';
import { commitChanges, pendingChanges } from '../../src/core/changes';
import type { Project } from '../../src/core/model/types';
import { stored } from '../../src/core/stored/names';
import { designOf } from '../../src/core/stored/migrate';
import { keepRemoved } from '../../src/core/usedIds';
import { jsonRepository } from '../present';
import { block, ONE, type, type Edit } from './edits';
import { BLOCK, PORT, TYPE, withBlocks } from './fixture';

/** Two people who work in Git, each on a branch of their own, with no settings for the merge. What is one value may never come out as half of each. */

let dir: string;
const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' } });
const repo = () => jsonRepository(dir);
const clean = (p: Project): Project => ({ ...p, committed: designOf(stored(p)), commitDraft: '' });
const base = clean(withBlocks());

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'icd-blocks-git-'));
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'test');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'gc.auto', '0');
  await repo().save(base, 'empty');
  git('add', '-A');
  git('commit', '-qm', 'base');
}, 30_000);
afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));

/** Who last changed a record is written too, as the workbench does. */
const marked = (p: Project, by: string, ...keys: string[]): Project => ({ ...p, lastChanged: { ...p.lastChanged, ...Object.fromEntries(keys.map((k) => [k, { by, at: '2026-05-06T07:08:09.000Z' }])) } });
/** Both edits from the same start, merged. Gives the files that Git stopped at, people.json left out: that is read with the lines of Git in it. */
async function merged(a: Edit, b: Edit, from = 'main'): Promise<string[]> {
  git('reset', '-q', '--hard');
  git('checkout', '-q', from);
  for (const x of ['a', 'b']) try { git('branch', '-qD', x); } catch { /* The first time there is none. */ }
  for (const [who, edit] of [['a', a], ['b', b]] as const) {
    git('checkout', '-qb', who, from);
    const r = repo();
    const got = (await r.load())!;
    await r.save(edit(got.project), got.revision);
    git('add', '-A');
    git('commit', '-qm', who);
  }
  git('checkout', '-q', 'a');
  try { git('merge', '-q', '-m', 'merged', 'b'); return []; } catch { return git('diff', '--name-only', '--diff-filter=U').split('\n').filter((f) => f && !f.endsWith('people.json')); }
}
const load = async () => (await repo().load())!.project;
const pick = (p: Project) => ({ blocks: p.blocks, blockTypes: p.blockTypes });

describe('Git stops at each thing that is one value', () => {
  it.each(ONE)('%s', async (_what, a, b) => {
    const stopped = await merged(a, b);
    expect(stopped).toHaveLength(1);
    expect(stopped[0]).toMatch(/^(blocks|block-types)\/ICD-/);
    await expect(repo().load()).rejects.toThrow(stopped[0]);
    // Either side is a whole that can be read.
    for (const [side, edit] of [['--ours', a], ['--theirs', b]] as const) {
      git('checkout', side, stopped[0]);
      expect(pick(await load())).toEqual(pick(edit(base)));
      git('checkout', '-m', stopped[0]);
    }
  });
});

/** With a line for each field, what one changed in an entry that the other replaced went to the new one without a word. */
describe('Git never gives one entry what was changed in another', () => {
  const again = <T extends { id: string }>(xs: T[], at: number, id: string, change: Partial<T> = {}): void => { const was = xs[at]; xs[at] = { ...(JSON.parse(JSON.stringify(was).split(was.id).join(id)) as T), ...change }; };
  it.each<[string, Edit, Edit]>([
    ['a port', block(BLOCK.monitor, (b) => again(b.ports, 0, `${BLOCK.monitor}-P100000`, { name: 'other' })), block(BLOCK.monitor, (b) => { delete b.ports[0].from; })],
    ['a port with the same name', block(BLOCK.filter, (b) => again(b.ports, 5, `${BLOCK.filter}-P999999`)), block(BLOCK.filter, (b) => { b.ports[5].direction = 'in'; })],
    ['a port that is called', block(BLOCK.filter, (b) => again(b.ports, 3, `${PORT.clock.slice(0, -6)}100003`)), block(BLOCK.filter, (b) => { b.ports[3].call!.returns = { base: 'int8' }; })],
    ['an element', block(BLOCK.monitor, (b) => again(b.logic!.elements, 1, `${BLOCK.monitor}-E999999`)), block(BLOCK.monitor, (b) => { b.logic!.elements[1].from = { 1: PORT.value }; })],
    ['the description of a port', block(BLOCK.filter, (b) => again(b.ports, 5, `${BLOCK.filter}-P999999`)), block(BLOCK.filter, (b) => { b.ports[5].description = 'Why.'; })],
    ['the description of an element', block(BLOCK.monitor, (b) => again(b.logic!.elements, 1, `${BLOCK.monitor}-E999999`)), block(BLOCK.monitor, (b) => { b.logic!.elements[1].description = 'Why.'; })],
    ['a transition', block(BLOCK.modes, (b) => again(b.chart!.transitions, 1, `${BLOCK.modes}-T999999`)), block(BLOCK.modes, (b) => { b.chart!.transitions[1].order = 7; })],
    ['a state', block(BLOCK.modes, (b) => again(b.chart!.states, 1, `${BLOCK.modes}-S999999`, { name: 'Other' })), block(BLOCK.modes, (b) => { b.chart!.states[1].during![0].value = 'Mode::Standby'; })],
    ['a member', type(TYPE.navState, (t) => again(t.members!, 1, `${TYPE.navState}-M999999`, { name: 'other' })), type(TYPE.navState, (t) => { t.members![1].type = { base: 'float' }; })],
    ['a value', type(TYPE.mode, (t) => again(t.values!, 1, `${TYPE.mode}-V999999`, { name: 'Other' })), type(TYPE.mode, (t) => { t.values![1].description = 'In the air'; })],
  ])('%s that one replaced and the other changed', async (_what, a, b) => {
    expect(await merged(a, b)).toHaveLength(1);
    expect(await merged(b, a)).toHaveLength(1);
  });
});

it('Git stops where two added ports next to each other, and both can be kept', async () => {
  const port = (n: string, name: string): Edit => block(BLOCK.filter, (b) => { b.ports.push({ id: `${BLOCK.filter}-P${n}`, name, place: 9, direction: 'in' }); });
  const [file] = await merged(port('999997', 'one'), port('999998', 'two'));
  expect(file).toBe(`blocks/${BLOCK.filter}.json`);
  await expect(repo().load()).rejects.toThrow(file);
  // Lines that both ports have alike are outside of Git's question, so the whole ports are taken from the two branches.
  const [ours, theirs] = ['2', '3'].map((n) => JSON.parse(git('show', `:${n}:${file}`)) as { block: { ports: unknown[] } });
  writeFileSync(join(dir, file), JSON.stringify({ block: { ...ours.block, ports: [...ours.block.ports, theirs.block.ports.at(-1)] } }));
  expect((await load()).blocks!.find((b) => b.id === BLOCK.filter)!.ports.slice(-2).map((x) => x.name)).toEqual(['one', 'two']);
});

it('Git never brings back an entry that one removed, where the other replaced its neighbour, which has a description', async () => {
  const [first, second] = [`${BLOCK.exec}-P500000`, `${BLOCK.exec}-P600000`];
  const own = (ids: string[]): Edit => block(BLOCK.exec, (b) => { b.ports = ids.map((id) => ({ id, name: id === first ? 'first' : 'second', place: 1, direction: 'in', ...(id === first ? {} : { description: 'Why.' }) })); });
  git('reset', '-q', '--hard');
  git('checkout', '-qB', 'start', 'main');
  const r = repo();
  const got = (await r.load())!;
  await r.save(own([first, second])(got.project), got.revision);
  git('commit', '-qam', 'start');
  const stopped = await merged(own([second]), own([`${BLOCK.exec}-P400000`, first]), 'start');
  expect(stopped).toEqual([`blocks/${BLOCK.exec}.json`]);
});

describe('Git goes through', () => {
  const both: [string, Edit, Edit, (p: Project) => void][] = [
    ['two people change different blocks', block(BLOCK.filter, (b) => { b.name = 'kalman'; }), block(BLOCK.monitor, (b) => { b.rateHz = 50; }), (p) => expect([p.blocks![1].name, p.blocks![2].rateHz]).toEqual(['kalman', 50])],
    ['they change different ports of one block', block(BLOCK.filter, (b) => { b.ports[0].name = 'theta'; }), block(BLOCK.filter, (b) => { b.ports[2].name = 'state'; }), (p) => expect([p.blocks![1].ports[0].name, p.blocks![1].ports[2].name]).toEqual(['theta', 'state'])],
    ['they change different members of one type', type(TYPE.navState, (t) => { t.members![0].name = 'height'; }), type(TYPE.navState, (t) => { t.members![1].name = 'bits'; }), (p) => expect(p.blockTypes![0].members!.map((m) => m.name)).toEqual(['height', 'bits'])],
    ['they add two blocks and two types', add('200000', 'one'), add('300000', 'two'), (p) => expect([p.blocks!.length, p.blockTypes!.length]).toEqual([6, 5])],
  ];
  it.each(both)('where %s', async (_what, a, b, holds) => {
    const by = (who: string, e: Edit): Edit => (p) => marked(e(p), who, ...[...new Set([...pendingChanges(e(p)).map((c) => c.path.slice(0, 2).join('/'))])]);
    expect(await merged(by('Ann', a), by('Ben', b))).toEqual([]);
    const p = await load();
    holds(p);
    // What a save then writes is the same again.
    const r = repo();
    const got = (await r.load())!;
    await r.save(got.project, got.revision);
    expect(pick(await load())).toEqual(pick(p));
  });

  it('where both moved blocks, and the later entry of a place counts as a whole', async () => {
    const move = (box: string, x: number, y: number): Edit => (p) => ({ ...p, blockPlaces: p.blockPlaces!.map((b) => (b.id === BLOCK.exec ? { ...b, at: { ...b.at, [box]: { x, y } } } : b)) });
    expect(await merged(move(BLOCK.filter, 1, 2), move(BLOCK.monitor, 3, 4))).toEqual([]);
    expect((await load()).blockPlaces![0].at).toEqual({ [BLOCK.filter]: { x: 1, y: 2 }, [BLOCK.monitor]: { x: 3, y: 4 } });
    expect(await merged(move(BLOCK.filter, 1, 2), move(BLOCK.filter, 1, 9))).toEqual(['block-places.json']);
    expect(readFileSync(join(dir, 'block-places.json'), 'utf8')).toMatch(/^<{7}/m);
    expect((await load()).blockPlaces![0].at[BLOCK.filter]).toEqual({ x: 1, y: 9 });
  });

  it('where one removed a block and the other committed a change of another, and the history holds', async () => {
    const commit = (who: string, e: Edit): Edit => (p) => { const q = e(p); return commitChanges(q, pendingChanges(q).map(changeId), { author: who, message: who, date: '2026-05-06T07:08:09.000Z' }); };
    const gone: Edit = (p) => keepRemoved(p, { ...p, blocks: p.blocks!.filter((b) => b.id !== BLOCK.modes) as Project['blocks'] });
    expect(await merged(commit('Ann', gone), commit('Ben', block(BLOCK.filter, (b) => { b.name = 'kalman'; })))).toEqual([]);
    const p = await load();
    expect(p.blocks!.map((b) => b.name)).toEqual(['exec', 'kalman', 'monitor']);
    expect(p.committed.blocks!.map((b) => b.name)).toEqual(['exec', 'kalman', 'monitor']);
    expect(p.removedIds).toHaveProperty(BLOCK.modes);
    expect(readdirSync(join(dir, 'blocks'))).toHaveLength(3);
  });
});

it('a block file with a value that is none names the file and is not overwritten', async () => {
  git('reset', '-q', '--hard');
  git('checkout', '-q', 'main');
  const file = join(dir, 'blocks', `${BLOCK.filter}.json`);
  const text = readFileSync(file, 'utf8').replace('"direction": "in"', '"direction": "sideways"');
  writeFileSync(file, text);
  await expect(repo().load()).rejects.toThrow(new RegExp(`${BLOCK.filter}\\.json at block\\.ports\\[0\\]\\.direction`));
  expect(readFileSync(file, 'utf8')).toBe(text);
  git('reset', '-q', '--hard');
});

function add(n: string, name: string): Edit {
  return (p) => ({ ...p, blocks: [...p.blocks!, { id: `ICD-BLK-${n}`, name, kind: 'parent', ports: [] }] as unknown as Project['blocks'], blockTypes: [...p.blockTypes!, { id: `ICD-BTY-${n}`, name, kind: 'struct' }] as unknown as Project['blockTypes'] });
}
