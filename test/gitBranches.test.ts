// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SessionHost } from '../src/extension/session';
import type { ToWebview } from '../src/storage/messages';
import { designOf } from '../src/storage/migrate';
import { named, stored } from '../src/storage/names';
import { JsonRepository } from '../src/storage/jsonRepository';
import { commitChanges, designAt, pendingChanges } from '../src/webview/lib/changes';
import { runChecks } from '../src/webview/lib/checks';
import { historyProblems, identityOf } from '../src/webview/lib/commits';
import { changeId } from '../src/webview/lib/diff';
import { keepRemoved } from '../src/webview/lib/usedIds';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';
import { readFolder } from './folder';

/** What two people who work in Git clones get: real branches, saved through the extension host, and merged by Git with no settings of its own. */

let dir: string;
const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' } });
const repo = () => new JsonRepository(dir, { settleMs: 5 });
const clean = (): Project => { const p = sampleProject(); return { ...p, committed: designOf(stored(p)), commitDraft: '' }; };
type Edit = (p: Project) => Project;

/** Opens the folder as someone, and gives what they are told. */
async function open(who = 'me') {
  const posts: ToWebview[] = [];
  const said: string[] = [];
  const asked: string[] = [];
  const h = new SessionHost(repo, { post: (m) => posts.push(m), ask: async (m, _d, ...c) => { asked.push(m); return c[0]; }, error: (m) => said.push(m), show: () => {}, reopen: () => {} }, { known: who, need: async () => who });
  await h.start({ kind: 'folder', path: dir });
  const shown = posts.find((m) => m.type === 'project');
  const failed = posts.find((m) => m.type === 'error');
  return { h, posts, said, asked, project: shown?.type === 'project' ? named(shown.project!) : undefined, failed: failed?.type === 'error' ? failed.message : undefined, at: shown?.type === 'project' ? shown : undefined };
}
async function work(who: string, edit: Edit) {
  const { h, posts, project, at, failed } = await open(who);
  if (!project || !at) throw new Error(failed);
  await h.receive({ type: 'save', session: at.session, version: 1, base: at.revision, project: edit(project) });
  expect(posts.at(-1)).toMatchObject({ type: 'saved' });
  git('add', '-A');
  git('commit', '-qm', who);
}
const commit = (who: string, date: string, edit: Edit): Edit => (p) => {
  const next = edit(p);
  return commitChanges(next, pendingChanges(next).map(changeId), { author: who, message: `${who} did it`, date });
};
const EARLY = '2026-02-01T08:00:00.000Z';
const LATE = '2026-02-02T08:00:00.000Z';
const words = (i: number, description: string): Edit => (p) => ({ ...p, signals: p.signals.map((s, k) => (k === i ? { ...s, description } : s)) });

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'icd-branches-'));
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'test');
  git('config', 'user.email', 'test@example.invalid');
  await repo().save(clean(), 'empty');
  git('add', '-A');
  git('commit', '-qm', 'base');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** Both edits from the same start, each on a branch, and then merged. Gives the files Git stopped at. */
async function branches(a: Edit, b: Edit): Promise<string[]> {
  git('checkout', '-qb', 'a');
  await work('Ann', a);
  git('checkout', '-q', 'main');
  await work('Ben', b);
  try { git('merge', '-q', '--no-edit', 'a'); } catch { /* It says which below. */ }
  return git('diff', '--name-only', '--diff-filter=U').split('\n').filter(Boolean);
}

describe('two branches that each hold a commit', () => {
  it('on different records merge with nothing to settle, and open without a question', async () => {
    const before = readFolder(dir);
    expect(await branches(commit('Ann', EARLY, words(1, 'by Ann')), commit('Ben', LATE, (p) => ({ ...p, devices: p.devices.map((d, i) => (i ? d : { ...d, title: 'by Ben' })) })))).toEqual([]);
    const { project: p, said, asked } = await open();
    expect([said, asked]).toEqual([[], []]);
    expect(p!.history.slice(0, 3).map((h) => [h.rev, h.author])).toEqual([['r119', 'Ben'], ['r119', 'Ann'], ['r118', undefined]]);
    expect(historyProblems(p!)).toEqual([]);
    expect(pendingChanges(p!)).toEqual([]);
    const [ben, ann, old] = p!.history.slice(0, 3).map((h) => designAt(p!, identityOf(h))!);
    const what = (d: typeof ben) => [d.signals[1].description === 'by Ann', d.devices[0].title === 'by Ben'];
    expect([ben, ann, old].map(what)).toEqual([[false, true], [true, false], [false, false]]);
    expect(what(p!.committed)).toEqual([true, true]);
    expect(p!.lastChanged).toMatchObject({ [`signals/${p!.signals[1].id}`]: { by: 'Ann' } });
    // Nothing that was there of commits and releases has changed.
    const after = readFolder(dir);
    for (const name of Object.keys(before).filter((n) => /^(history|baselines)\//.test(n))) expect(after[name]).toBe(before[name]);
    // The next commit stands on both, and opens well too.
    await work('Cat', commit('Cat', '2026-02-03T08:00:00.000Z', words(3, 'by Cat')));
    const next = (await open()).project!;
    expect(next.history[0]).toMatchObject({ rev: 'r120', parents: [identityOf(p!.history[0]), identityOf(p!.history[1])] });
    expect(historyProblems(next)).toEqual([]);
    expect(what(designAt(next, 'r120')!)).toEqual([true, true]);
  });

  it('on records next to each other merge too, and several commits on each side keep their order', async () => {
    expect(await branches(
      (p) => commit('Ann', LATE, words(3, 'two'))(commit('Ann', EARLY, words(1, 'one'))(p)),
      (p) => commit('Ben', '2026-02-03T08:00:00.000Z', words(6, 'four'))(commit('Ben', '2026-02-01T09:00:00.000Z', words(5, 'three'))(p)),
    )).toEqual([]);
    const { project: p, said } = await open();
    expect(said).toEqual([]);
    expect(p!.history.slice(0, 4).map((h) => h.author)).toEqual(['Ben', 'Ann', 'Ben', 'Ann']);
    expect(historyProblems(p!)).toEqual([]);
    const at = p!.history.slice(0, 4).map((h) => { const d = designAt(p!, identityOf(h))!; return [1, 3, 5, 6].map((i) => d.signals[i].description ?? '').filter((x) => /^(one|two|three|four)$/.test(x)); });
    expect(at).toEqual([['three', 'four'], ['one', 'two'], ['three'], ['one']]);
  });

  it('on the same field stop only in the files of that record, which are named on opening', async () => {
    const files = await branches(commit('Ann', EARLY, words(1, 'by Ann')), commit('Ben', LATE, words(1, 'by Ben')));
    expect(files).toEqual(['committed/signals.json', 'people.json', 'signals.json']);
    const { failed, project } = await open();
    expect(project).toBeUndefined();
    expect(failed).toMatch(/signals\.json, committed\/signals\.json hold a Git merge that is not finished/);
    // Settled the same way in both, as the message says.
    const settle = (which: string) => { for (const n of files) writeFileSync(join(dir, n), readFileSync(join(dir, n), 'utf8').replace(/^<{7}[^\n]*\n([\s\S]*?)^={7}\n([\s\S]*?)^>{7}[^\n]*\n/gm, which)); };
    settle('$2');
    const { project: p, said } = await open();
    expect(said).toEqual([]);
    expect(p!.history.slice(0, 2).map((h) => designAt(p!, identityOf(h))!.signals[1].description)).toEqual(['by Ben', 'by Ann']);
    expect(p!.committed.signals[1].description).toBe('by Ann');
  });

  it('a value that is neither of the two, put in while settling, is said to have no commit', async () => {
    const files = await branches(commit('Ann', EARLY, words(1, 'by Ann')), commit('Ben', LATE, words(1, 'by Ben')));
    for (const n of files) writeFileSync(join(dir, n), readFileSync(join(dir, n), 'utf8').replace(/^<{7}[^\n]*\n([\s\S]*?)^={7}\n([\s\S]*?)^>{7}[^\n]*\n/gm, '$1').replace('by Ben', 'by nobody'));
    expect((await open()).said.join()).toMatch(/both changed signals › \S+ › description on two Git branches, and the committed design holds neither/);
  });

  it('a lost commit file is noticed', async () => {
    await branches(commit('Ann', EARLY, words(1, 'by Ann')), commit('Ben', LATE, words(3, 'by Ben')));
    const ann = (await open()).project!.history[1];
    rmSync(join(dir, 'history', `${ann.id}.json`));
    expect((await open()).said.join()).toMatch(/history and the committed design do not agree/);
  });
});

describe('two branches that change what all records share', () => {
  it('stop where both add at the end of a list, commits or not', async () => {
    const add = (id: string, name: string): Edit => (p) => ({ ...p, signals: [...p.signals, { ...p.signals[1], id, name }] });
    expect(await branches(commit('Ann', EARLY, add('ICD-SIG-482137', 'One')), commit('Ben', LATE, add('ICD-SIG-731906', 'Two')))).toEqual(['committed/signals.json', 'people.json', 'signals.json'].filter((n) => n !== 'people.json' || git('ls-files', '-u', 'people.json')));
    expect((await open()).failed).toMatch(/signals\.json/);
  });

  it('open with an error when both gave out one ID, in Checks and by name', async () => {
    const add = (name: string, at: number): Edit => (p) => ({ ...p, signals: [...p.signals.slice(0, at), { ...p.signals[1], id: 'ICD-SIG-0900', name }, ...p.signals.slice(at)] });
    expect((await branches(commit('Ann', EARLY, add('One', 2)), commit('Ben', LATE, add('Two', 30)))).filter((n) => n !== 'people.json')).toEqual([]);
    const { project: p } = await open();
    const text = runChecks(p!).findings.filter((f) => f.level === 'Error').map((f) => `${f.item} ${f.text}`).join('\n');
    expect(text).toMatch(/ICD-SIG-0900.*More than one/i);
    expect(p!.signals.filter((s) => s.id === 'ICD-SIG-0900')).toHaveLength(2);
  });

  it('open with an error when one removed what the other uses', async () => {
    const gone = clean().signals.at(-1)!.id;
    expect(await branches(
      commit('Ann', EARLY, (p) => keepRemoved(p, { ...p, signals: p.signals.filter((s) => s.id !== gone), messages: p.messages.map((m) => ({ ...m, signalIds: m.signalIds.filter((x) => x !== gone) })), mappings: p.mappings.filter((m) => m.signalId !== gone), realizations: p.realizations.map((r) => ({ ...r, frames: r.frames.map((f) => (f.signalIds ? { ...f, signalIds: f.signalIds.filter((x) => x !== gone) } : f)) })) })),
      commit('Ben', LATE, (p) => ({ ...p, messages: p.messages.map((m, i) => (i ? m : { ...m, signalIds: [gone, ...m.signalIds] })) })),
    )).toEqual([]);
    const { project: p } = await open();
    expect(runChecks(p!).findings.filter((f) => f.level === 'Error').map((f) => f.text).join('\n')).toContain(`signal ${gone}, which does not exist`);
  });

  it('release two labels that differ only in case into two files, and stop at which one is current', async () => {
    const make = (label: string): Edit => (p) => {
      const named = { ...p, baselineLabel: label };
      return { ...named, baselines: [{ ...named.baselines[0], id: `B-${label}`, label, state: 'Released', date: '2026-02-01' }, ...named.baselines.map((b) => ({ ...b, state: 'Superseded' as const }))] } as Project;
    };
    const store = async (edit: Edit) => { const st = (await repo().load())!; await repo().save(edit(named(st.project)), st.revision); git('add', '-A'); git('commit', '-qm', 'released'); };
    git('checkout', '-qb', 'a'); await store(make('Rev A'));
    git('checkout', '-q', 'main'); await store(make('rev a'));
    try { git('merge', '-q', '--no-edit', 'a'); } catch { /* It says which below. */ }
    const files = git('diff', '--name-only', '--diff-filter=U').split('\n').filter(Boolean);
    // The list in project.json is where the two meet: which one is current is for people to say.
    expect(files).toEqual(['project.json']);
    expect(git('ls-files', 'baselines').split('\n').filter((n) => /rev-a-/.test(n))).toHaveLength(2);
  });
});

it('a clone with Windows line ends opens the same, writes nothing of its own, and breaks no checksum', async () => {
  await work('Ann', commit('Ann', EARLY, words(1, 'by Ann')));
  const before = (await repo().load())!;
  git('config', 'core.autocrlf', 'true');
  git('rm', '-rq', '--cached', '.');
  git('reset', '-q', '--hard');
  const texts = readFolder(dir);
  expect(Object.values(texts).every((t) => t.includes('\r\n'))).toBe(true);
  const { said, project: p } = await open();
  expect(said).toEqual([]);
  const r = repo();
  const now = (await r.load())!;
  expect(now).toEqual(before);
  await r.save(now.project, now.revision);
  expect(readFolder(dir)).toEqual(texts);
  await work('Ben', commit('Ben', LATE, words(3, 'by Ben')));
  expect(git('show', '--stat', '--format=', 'HEAD')).not.toMatch(/buses|devices|earlier/);
  expect(p).toBeDefined();
});

describe('a branch from before the change of format', () => {
  it('merged into a converted one is refused with what to do, and nothing is lost', async () => {
    const { format2, writeFolder } = await import('./folder');
    writeFolder(dir, format2(clean())); git('add', '-A'); git('commit', '-qm', 'format 2');
    git('checkout', '-qb', 'old');
    writeFolder(dir, format2(commit('Ann', EARLY, words(1, 'by Ann'))(clean()))); git('add', '-A'); git('commit', '-qm', 'old way');
    git('checkout', '-q', 'main');
    await work('Ben', commit('Ben', LATE, words(3, 'by Ben')));
    expect(() => git('merge', '-q', '--no-edit', 'old')).toThrow();
    const { failed } = await open();
    expect(failed).toMatch(/changes\.json|not finished/);
    // Git keeps the deleted file when the other side changed it. With the rest settled it still opens nothing.
    git('checkout', '--ours', '--', 'project.json'); git('checkout', '--theirs', '--', 'changes.json');
    expect((await open()).failed).toMatch(/^.*changes\.json is from before each commit had a file of its own.*git merge --abort.*open the older branch with this version and save it, then merge again/);
    // As the message says.
    git('merge', '--abort'); git('checkout', '-q', 'old');
    await work('Ann', words(1, 'by Ann'));
    git('checkout', '-q', 'main');
    let stopped = '';
    try { git('merge', '-q', '--no-edit', 'old'); } catch { stopped = git('diff', '--name-only', '--diff-filter=U'); }
    // There was no such file where the branches parted, so Git cannot tell who changed it. The working file it merged, and all of it is committed.
    expect(stopped.split('\n').filter(Boolean)).toEqual(['committed/signals.json', 'people.json']);
    expect((await open()).failed).toMatch(/settle it the same way as the file of that name beside the folder/);
    writeFileSync(join(dir, 'committed/signals.json'), readFileSync(join(dir, 'signals.json')));
    const { project: p, said } = await open();
    expect(said).toEqual([]);
    expect(p!.history.slice(0, 2).map((h) => h.author)).toEqual(['Ben', 'Ann']);
    expect(historyProblems(p!)).toEqual([]);
  });
});
