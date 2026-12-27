// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SessionHost } from '../src/extension/session';
import type { ToWebview } from '../src/storage/messages';
import { designOf } from '../src/storage/migrate';
import { named, stored } from '../src/storage/names';
import { received } from '../src/storage/records';
import { MANY_REMOVED } from '../src/storage/removedFiles';
import { commitChanges, designAt, discardChanges, pendingChanges } from '../src/webview/lib/changes';
import { runChecks } from '../src/webview/lib/checks';
import { historyProblems, identityOf } from '../src/webview/lib/commits';
import { addDevice, removeDevice } from '../src/webview/lib/deviceEdit';
import { changeId } from '../src/webview/lib/diff';
import { nextId, keepRemoved, usedIds } from '../src/webview/lib/usedIds';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';
import { readFolder } from './folder';
import { byHand, fromFiles, jsonRepository, readFiles, toFiles } from './present';
import * as whole from '../src/storage/jsonFiles';

/** What is removed on two Git branches: real ones, saved through the extension host with its marks, and merged by Git with no settings of its own. */

let dir: string;
const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' } });
const repo = () => jsonRepository(dir, { settleMs: 5 });
type Edit = (p: Project) => Project;
const NAMES = ['GONE-1', 'GONE-2', 'GONE-3', 'GONE-4'];
/** The sample, with some devices to remove, which nothing uses. */
const start = (): Project => { const p = NAMES.reduce((q, n, i) => addDevice(q, n, `Spare ${i}`, undefined, { uid: `ICD-DEV-70000${i}` }), sampleProject()); return { ...p, committed: designOf(stored(p)), commitDraft: '' }; };

async function open(who = 'me') {
  const posts: ToWebview[] = [];
  const said: string[] = [];
  const h = new SessionHost(repo, { post: (m) => posts.push(m), ask: async (_m, _d, ...c) => c[0], error: (m) => said.push(m), show: () => {}, reopen: () => {} }, { known: who, need: async () => who });
  await h.start({ kind: 'folder', path: dir });
  const shown = posts.find((m) => m.type === 'project');
  const failed = posts.find((m) => m.type === 'error');
  return { h, posts, said, project: shown?.type === 'project' ? named(received(shown.project!)) : undefined, failed: failed?.type === 'error' ? failed.message : undefined, at: shown?.type === 'project' ? shown : undefined };
}
async function work(who: string, ...edits: Edit[]) {
  for (const edit of edits) {
    const { h, posts, project, at, failed } = await open(who);
    if (!project || !at) throw new Error(failed);
    await h.receive({ type: 'save', session: at.session, version: 1, base: at.revision, project: edit(project) });
    expect(posts.at(-1)).toMatchObject({ type: 'saved' });
  }
  git('add', '-A');
  git('commit', '-qm', who);
}
const commit = (who: string, edit: Edit): Edit => (p) => { const next = edit(p); return commitChanges(next, pendingChanges(next).map(changeId), { author: who, message: `${who} did it`, date: `2026-02-0${who.length}T08:00:00.000Z` }); };
const drop = (name: string): Edit => (p) => removeDevice(p, name);
const retitle = (name: string, title: string): Edit => (p) => ({ ...p, devices: p.devices.map((d) => (d.id === name ? { ...d, title } : d)) });
const removedFiles = () => Object.keys(readFolder(dir)).filter((n) => n.startsWith('removed/'));

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'icd-removed-'));
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'test');
  git('config', 'user.email', 'test@example.invalid');
  await repo().save(start(), 'empty');
  git('add', '-A');
  git('commit', '-qm', 'base');
}, 120_000); // Several runs of Git, which take long on a busy Windows computer.
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));

/** Gives the files Git stopped at. */
async function branches(a: Edit[], b: Edit[]): Promise<string[]> {
  git('checkout', '-qb', 'a');
  await work('Ann', ...a);
  git('checkout', '-q', 'main');
  await work('Benno', ...b);
  try { git('merge', '-q', '--no-edit', 'a'); } catch { /* It says which below. */ }
  return git('diff', '--name-only', '--diff-filter=U').split('\n').filter(Boolean);
}

describe('two branches that each remove something', () => {
  it.each([false, true])('merge with nothing to settle, committed in the workbench: %s', async (committed) => {
    const as = (who: string, e: Edit) => (committed ? commit(who, e) : e);
    expect(await branches([as('Ann', drop('GONE-1'))], [as('Benno', drop('GONE-2'))])).toEqual([]);
    const { project: p, said } = await open();
    expect(said).toEqual([]);
    expect(p!.devices.filter((d) => NAMES.includes(d.id)).map((d) => d.id)).toEqual(['GONE-3', 'GONE-4']);
    expect(p!.removedIds).toMatchObject({ 'ICD-DEV-700000': 'GONE-1', 'ICD-DEV-700001': 'GONE-2' });
    expect(p!.lastChanged).toMatchObject({ 'devices/ICD-DEV-700000': { by: 'Ann' }, 'devices/ICD-DEV-700001': { by: 'Benno' } });
    expect([...usedIds(p!)]).toEqual(expect.arrayContaining(['ICD-DEV-700000', 'ICD-DEV-700001']));
    expect(historyProblems(p!)).toEqual([]);
    // Read and saved again, no file changes.
    const st = (await repo().load())!;
    await repo().save(st.project, st.revision);
    expect(git('status', '--short')).toBe('');
  });

  it('the same thing, and more on one side, merge as well', async () => {
    expect(await branches([drop('GONE-1'), drop('GONE-3')], [drop('GONE-1')])).toEqual([]);
    const { project: p, said } = await open();
    expect(said).toEqual([]);
    expect(Object.keys(p!.removedIds!).filter((k) => k.startsWith('ICD-DEV-')).sort()).toEqual(['ICD-DEV-700000', 'ICD-DEV-700002']);
  });

  it('many times merge, and never leave many files', async () => {
    // As many as there can be before they are put together, so that both sides do that with the same files.
    const ids = (who: string, n: number): Edit => (p) => ({ ...p, removedIds: { ...p.removedIds, [`ICD-SIG-${who}${String(n).padStart(3, '0')}`]: `Signal ${n} of ${who}` } });
    const store = async (n: number, who: string) => { for (let i = 0; i < n; i++) { const st = (await repo().load())!; await repo().save(ids(who, i)(st.project), st.revision); } git('add', '-A'); git('commit', '-qm', who); };
    await store(MANY_REMOVED, '300');
    expect(removedFiles()).toHaveLength(MANY_REMOVED);
    git('checkout', '-qb', 'a'); await store(5, '400');
    expect(removedFiles().length).toBeLessThan(10);
    git('checkout', '-q', 'main'); await store(3, '500');
    git('merge', '-q', '--no-edit', 'a');
    expect(removedFiles().length).toBeLessThan(15);
    expect(Object.keys((await repo().load())!.project.removedIds!)).toHaveLength(MANY_REMOVED + 8);
  }, 60_000);
});

describe('neighbours in a list, removed on two branches in two commits each', () => {
  const both = (...names: string[]): Edit => (p) => names.reduce((q, n) => removeDevice(q, n), p);
  it.each([
    [['GONE-1'], ['GONE-2', 'GONE-3']], [['GONE-2', 'GONE-3'], ['GONE-1']], [['GONE-1', 'GONE-3'], ['GONE-2', 'GONE-4']], [['GONE-2'], ['GONE-3', 'GONE-1']], [['GONE-1', 'GONE-2'], ['GONE-2', 'GONE-4']],
  ])('%s and %s: every version is found again', async (ann, benno) => {
    const first = commit('Zo', retitle('GONE-4', 'Before'));
    await work('Zo', first);
    const before = (await open()).project!;
    const each = (who: string, names: string[]): Edit[] => names.map((n) => commit(who, both(n)));
    const stopped = await branches(each('Ann', ann), each('Benno', benno));
    expect(stopped).toEqual([]);
    const { project: p, said } = await open();
    expect(said).toEqual([]);
    expect(historyProblems(p!)).toEqual([]);
    const at = p!.history.findIndex((h) => h.author === 'Zo');
    expect(designAt(p!, identityOf(p!.history[at]))!.devices.map((d) => d.id)).toEqual(before.committed.devices.map((d) => d.id));
  }, 30_000);
});

describe('one branch that removes what the other changed', () => {
  it.each([[true, 'ours'], [false, 'ours'], [true, 'theirs'], [false, 'theirs']])('stops at that record (committed: %s, removed by %s), and kept without a word it is told on opening', async (committed, by) => {
    const as = (who: string, e: Edit) => (committed ? commit(who, e) : e);
    const [gone, changed] = [drop('GONE-1'), retitle('GONE-1', 'Changed')];
    const [a, b] = by === 'theirs' ? [gone, changed] : [changed, gone];
    const own = 'devices/ICD-DEV-700000.json';
    expect(await branches([as('Ann', a)], [as('Benno', b)])).toEqual(committed ? [`committed/${own}`, own] : [own]);
    // Git leaves the changed file there without a marker in it, so "git add" brings the record back.
    git('add', '-A'); git('commit', '-qm', 'settled');
    const { project: p, said, h, at } = await open();
    expect(said.join('\n')).toMatch(/ICD-DEV-700000 was removed, and is in the project all the same\. This comes from a Git merge/);
    expect(p!.devices.find((d) => d.id === 'GONE-1')!.title).toBe('Changed');
    // It is kept by the next save, which ends the message, or removed again.
    await h.receive({ type: 'save', session: at!.session, version: 1, base: at!.revision, project: retitle('GONE-2', 'x')(p!) });
    expect((await open()).said.join('\n')).not.toMatch(/was removed/);
    await work('Cat', drop('GONE-1'));
    const last = await open();
    expect(last.said.join('\n')).not.toMatch(/was removed/);
    expect(last.project!.removedIds).toHaveProperty('ICD-DEV-700000');
  });

  it('removed for good, it is gone, and its number stays used', async () => {
    await branches([drop('GONE-1')], [retitle('GONE-1', 'Changed')]);
    git('rm', '-q', 'devices/ICD-DEV-700000.json'); git('commit', '-qm', 'settled');
    const { project: p, said } = await open();
    expect(said).toEqual([]);
    expect(p!.devices.some((d) => d.id === 'GONE-1')).toBe(false);
    expect(usedIds(p!)).toContain('ICD-DEV-700000');
  });

  it('stops too when a very similar record took its place, which Git would take for a new name of the file', async () => {
    const another: Edit = (p) => addDevice(removeDevice(p, 'GONE-1'), 'NEW-1', 'Spare 0', undefined, { uid: 'ICD-DEV-800000' });
    const files = await branches([another], [retitle('GONE-1', 'Changed')]);
    expect(files.length).toBeGreaterThan(0);
    expect(files.every((n) => /^devices\/ICD-DEV-[78]00000\.json$/.test(n))).toBe(true);
  });

  it('in a list stops at the list', async () => {
    const id = start().signals.at(-1)!.id;
    const out: Edit = (p) => keepRemoved(p, { ...byHand(p), signals: p.signals.filter((s) => s.id !== id) });
    const edit: Edit = (p) => ({ ...p, signals: p.signals.map((s) => (s.id === id ? { ...s, description: 'Changed' } : s)) });
    expect(await branches([out], [edit])).toContain('signals.json');
    expect((await open()).failed).toMatch(/signals\.json hold.* a Git merge that is not finished/);
  });

  it('that gave it something new to do merges, and is an error in Checks', async () => {
    const id = start().messages[0].id;
    const others = (p: Project) => ({ ...p.roles[id], [NAMES[3]]: 'S' as const });
    const before = runChecks(start()).findings.filter((f) => f.level === 'Error').length;
    expect(await branches([drop('GONE-4')], [(p) => ({ ...byHand(p), roles: { ...p.roles, [id]: others(p) } })])).toEqual([]);
    const { project: p } = await open();
    expect(runChecks(p!).findings.filter((f) => f.level === 'Error').length).toBeGreaterThan(before);
  });
});

describe('the files', () => {
  const files = (p: Project, had: whole.FileSet = {}) => whole.toFiles(whole.fromFiles(toFiles(p)), undefined, had);
  const of = (set: whole.FileSet) => Object.keys(set).filter((n) => n.startsWith('removed/'));

  it('hold what one save removed, and project.json holds none of it', () => {
    const first = toFiles(removeDevice(start(), 'GONE-1'));
    expect(of(first)).toHaveLength(1);
    expect(JSON.parse(first['project.json'])).not.toHaveProperty('removedIds');
    expect(of(toFiles(start()))).toEqual([]);
    const second = files(removeDevice(removeDevice(start(), 'GONE-1'), 'GONE-2'), first);
    expect(of(second)).toHaveLength(2);
    expect(second[of(first)[0]]).toBe(first[of(first)[0]]);
  });

  it('do not name a record that was brought back', () => {
    const p = commit('Ann', (q) => q)(start());
    const gone = removeDevice(p, 'GONE-1');
    const back = discardChanges(gone, pendingChanges(gone).map(changeId));
    expect(back.devices.some((d) => d.id === 'GONE-1')).toBe(true);
    expect(readFiles(toFiles(back)).warnings).toEqual([]);
    expect(of(toFiles(back))).toEqual([]);
  });

  it('that are damaged are named', () => {
    const set = toFiles(removeDevice(start(), 'GONE-1'));
    const [name] = of(set);
    expect(() => fromFiles({ ...set, [name]: '[]' })).toThrow(`${name}: expected an object with "ids" and "changed"`);
    expect(() => fromFiles({ ...set, [name]: '{"ids": {"ICD-DEV-700000": 4}}' })).toThrow(`${name} at ids.ICD-DEV-700000: expected text`);
  });

  it('keep an ID from being given out twice, through a save and without a commit', () => {
    const p = start();
    const id = nextId(p, 'signals');
    const made = { ...p, signals: [...p.signals, { id, name: '[New]', type: 'float' as const }] };
    const gone = fromFiles(toFiles(keepRemoved(made, { ...made, signals: p.signals })));
    expect(nextId(named(gone), 'signals')).not.toBe(id);
  });
});
