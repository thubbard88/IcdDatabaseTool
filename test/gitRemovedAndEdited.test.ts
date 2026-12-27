// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { commitChanges, pendingChanges } from '../src/core/changes';
import { runChecks } from '../src/core/checks';
import { historyProblems } from '../src/core/commits';
import { stopTransmitting } from '../src/core/designEdits';
import { changeId } from '../src/core/diff';
import { deleteMessage } from '../src/core/editMessage';
import { editRecords } from '../src/core/editRecords';
import { asksAbout, newlyDangling } from '../src/core/instances/references';
import type { InstanceDesign } from '../src/core/instances/types';
import { designOfStored, kept } from '../src/core/stored/records';
import type { Project } from '../src/core/model/types';
import { designOf } from '../src/core/stored/migrate';
import { named, stored } from '../src/core/stored/names';
import { sampleProject } from '../src/webview/model/sample';
import { readFolder } from './folder';
import { dice, giver } from './instances/fixtures';
import { step } from './instances/randomEdits';
import { jsonRepository } from './present';

/** One branch removes a message and the other edits it. Git stops at one file and settles the others, so these are the steps of docs/git.md, with real branches. */

type Edit = (p: Project) => Project;
const MESSAGE = 'ICD-MSG-0142';
const without: Edit = (p) => { const off = stopTransmitting(p, (r) => r.messageId === MESSAGE); return deleteMessage({ ...off, roles: { ...off.roles, [MESSAGE]: {} } }, MESSAGE); };
const on = (change: (d: InstanceDesign) => Partial<InstanceDesign>): Edit => (p) => editRecords(p, (d) => ({ design: { ...d, ...change(d) }, problems: [], notes: [] })).project;
const words = on((d) => ({ definitions: d.definitions.map((x) => (x.id === 'ICD-DEF-0142' ? { ...x, revisions: x.revisions.map((r) => ({ ...r, description: 'Edited meanwhile' })) } : x)) }));
const code = on((d) => ({ messages: d.messages.map((m) => (m.id === MESSAGE ? { ...m, code: 'EDITED' } : m)) }));
const commit = (who: string, edit: Edit): Edit => (p) => { const next = edit(p); return commitChanges(next, pendingChanges(next).map(changeId), { author: who, message: `${who} did it`, date: '2026-02-01T08:00:00.000Z' }); };

let dir: string;
const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' } });
const repo = () => jsonRepository(dir, { settleMs: 5 });
const open = async () => { const at = (await repo().load())!; return { p: named(at.project), said: at.warning ?? '' }; };
const save = async (edit: Edit) => { const { project, revision } = (await repo().load())!; await repo().save(stored(edit(named(project))), revision); git('add', '-A'); git('commit', '-qm', 'work'); };
const clean = (): Project => { const p = sampleProject(); return { ...p, committed: designOf(stored(p)), commitDraft: '' }; };
const parts = (p: Project) => ({
  says: p.messages.find((m) => m.id === MESSAGE)?.description, roles: Object.keys(p.roles[MESSAGE] ?? {}).sort(), sent: p.realizations.filter((r) => r.messageId === MESSAGE).map((r) => [r.id, r.frames.length]),
  errors: runChecks(p).findings.filter((f) => f.level === 'Error').map((f) => f.id).sort(),
});

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'icd-removed-'));
  git('init', '-q', '-b', 'main'); git('config', 'user.name', 'test'); git('config', 'user.email', 'test@example.invalid');
  await repo().save(clean(), 'empty');
  git('add', '-A'); git('commit', '-qm', 'base');
}, 30_000);
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));

/** Merges the branch "other" into main, and gives the files Git stopped at. */
async function merge(main: Edit, other: Edit): Promise<string[]> {
  git('checkout', '-qb', 'other'); await save(other);
  git('checkout', '-q', 'main'); await save(main);
  expect(() => git('merge', '-q', '--no-edit', 'other')).toThrow();
  return git('diff', '--name-only', '--diff-filter=U').split('\n').filter(Boolean);
}

describe.each([['main removed it', true], ['main edited it', false]])('a message that one branch removed and the other edited, %s', (_name, removedHere) => {
  const editor = removedHere ? 'other' : 'main';
  it.each([false, true])('is told with what is still removed, comes back with all of it, or goes with all of it (committed: %s)', async (committed) => {
    const as = (who: string, e: Edit) => (committed ? commit(who, e) : e);
    const [gone, changed] = [as('Ann', without), as('Ben', words)];
    const files = await merge(...(removedHere ? [gone, changed] as const : [changed, gone] as const));
    const own = 'definitions/ICD-DEF-0142/R1.json';
    expect(files).toEqual(committed ? [`committed/${own}`, own] : [own]);

    // Settled with "git add" alone, the message is not back, and that is said.
    git('add', '-A');
    const bare = await open();
    expect(parts(bare.p).sent).toEqual([]);
    expect(bare.said).toMatch(/ICD-DEF-0142 was removed, and is in the project all the same\..* Still removed, though they belong to it: ICD-MSG-0142, .* and \d more\. The page “A project in Git” says how to bring them back\./);

    // The removal is kept: what Git stopped at goes.
    git('rm', '-qf', ...files);
    const none = await open();
    expect(none.said).toBe('');
    expect(parts(none.p)).toEqual(parts(without(clean())));
    expect(Object.keys(readFolder(dir)).filter((n) => /ICD-DEF-0142|MSG-0142|SUB-0142/.test(n)).filter((n) => committed || !n.startsWith('committed/'))).toEqual([]);

    // The edit is kept: the files of the message come from the branch that edited it.
    git('checkout', editor, '--', 'definitions/ICD-DEF-0142', 'messages/ICD-MSG-0142.json', 'subscriptions/ICD-SUB-0142-*');
    const all = await open();
    expect(all.said).not.toMatch(/Still removed/);
    expect(parts(all.p)).toEqual(parts(words(clean())));
    expect(historyProblems(all.p)).toEqual([]);
    // The next save ends the notice.
    await save((p) => p);
    expect((await open()).said).toBe('');
  }, 60_000);

  it('is told as well when it was the message itself that was edited, and its definition is gone', async () => {
    const files = await merge(...(removedHere ? [without, code] as const : [code, without] as const));
    expect(files).toEqual(['messages/ICD-MSG-0142.json']);
    git('add', '-A');
    expect((await open()).said).toMatch(/ICD-MSG-0142 was removed, and is in the project.*Still removed, though they belong to it: ICD-DEF-0142, /);
    git('checkout', editor, '--', 'definitions/ICD-DEF-0142', 'messages/ICD-MSG-0142.json', 'subscriptions/ICD-SUB-0142-*');
    expect(parts((await open()).p)).toEqual(parts(code(clean())));
  }, 60_000);
});

/** A small part of a run with many more: random edits on two branches, where Git settles all by itself. */
describe('random edits on two branches that Git merges without a word', () => {
  it.each([1, 3, 7])('open, and what leads nowhere is an error in Checks (seed %i)', async (seed) => {
    const r = dice(seed * 104729);
    const some = (own: number): Edit => (p) => { let q = p; for (let i = 1; i <= 8; i++) q = editRecords(q, (d, newId) => step(d, r, (kind, within) => (within === undefined && kind !== 'deviceType' ? giver(own + i * 100) : newId)(kind, within), i).result).project; return q; };
    git('checkout', '-qb', 'other'); await save(some(200000));
    git('checkout', '-q', 'main'); await save(some(300000));
    const sides = [await open(), await (async () => { git('checkout', '-q', 'other'); const at = await open(); git('checkout', '-q', 'main'); return at; })()].map((x) => designOfStored(kept(x.p)));
    try { git('merge', '-q', '--no-edit', 'other'); } catch { git('add', '-A'); }
    const { p, said } = await open();
    const loose = newlyDangling(designOfStored(kept(p)), ...sides).filter(asksAbout);
    const errors = runChecks(p).findings.filter((f) => f.level === 'Error').map((f) => JSON.stringify(f));
    const nameOf = (id: string) => sides.flatMap((d) => d.devices).find((x) => x.id === id)?.name ?? id;
    for (const x of loose) expect(errors.some((e) => [x.record[1], x.item, x.id, nameOf(x.id)].some((y) => e.includes(y))) || said.includes(x.record[1]), x.key).toBe(true);
    const now = (await repo().load())!;
    await repo().save(now.project, now.revision);
    expect((await open()).said).not.toMatch(/in the project all the same/);
  }, 60_000);
});
