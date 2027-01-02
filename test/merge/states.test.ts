// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { Project } from '../../src/core/model/types';
import { block } from '../blocks/edits';
import { BLOCK } from '../blocks/fixture';
import { base } from '../blocks/mergeRows';
import { held, scratch } from '../cliFolder';
import { jsonRepository } from '../present';
import { clone, gitIn, inWords, merge, type Clone, type Edit } from './clone';

/** Issue #464. Whatever Git is in the middle of, the merge is finished right, or a sentence says what is not done. Then nothing is written. */

vi.setConfig({ testTimeout: 120_000 });
afterEach(() => { vi.unstubAllEnvs(); });

const signal = (text: string): Edit => (p) => ({ ...p, signals: p.signals.map((s, i) => (i === 1 ? { ...s, description: text } : s)) });
/** Two fields of one signal, which stand next to each other in the file. */
const words = signal('Ann wrote this');
const named = (name: string): Edit => (p) => ({ ...p, signals: p.signals.map((s, i) => (i === 1 ? { ...s, name } : s)) });
const told: Edit = block(BLOCK.monitor, (b) => { b.ports[0].description = 'Ann says so.'; });
const renamed: Edit = block(BLOCK.monitor, (b) => { b.ports[0].name = 'watch'; });
const load = async (folder: string): Promise<Project> => (await jsonRepository(folder).load())!.project;
const monitor = (p: Project) => { const { name, description } = p.blocks!.find((x) => x.id === BLOCK.monitor)!.ports[0]; return [name, description]; };
const BOTH = ['watch', 'Ann says so.'];

/** All that is in the clone, with what Git keeps for itself. */
const all = (c: { top: string }) => held(c.top);
/** It says this, and nothing is another than it was. */
async function refuses(c: { top: string }, folder: string, words: RegExp, ...args: string[]) {
  const before = all(c);
  const r = await inWords(folder, ...args);
  expect(r.stderr + r.stdout).toMatch(words);
  expect(r.code).toBe(30);
  expect(all(c)).toEqual(before);
}
const tried = (f: () => unknown) => { try { f(); } catch { /* Git stops with an error. */ } };
/** A file of Git's own for the test, run by a program that leaves a trace. */
const trace = (top: string, name: string) => { const at = `${top}-${name}`; onTestFinished(() => rmSync(at, { force: true })); return at; };

describe('a merge that stopped', () => {
  it('for two fields of one port is finished without a question, and Git\'s own files stay as they are', async () => {
    const c = await clone(base);
    expect(await c.branches(told, renamed)).toBe(true);
    const git = Object.fromEntries(Object.entries(all(c)).filter(([n]) => n.startsWith('.git/')));
    const r = await merge(c.icd);
    expect(r).toMatchObject({ code: 0, outcome: 'ok', formatVersion: 1, command: 'merge', questions: [], written: true });
    expect(r.files).toContain('blocks/ICD-BLK-100003.json');
    expect(monitor(await load(c.icd))).toEqual(BOTH);
    expect(Object.fromEntries(Object.entries(all(c)).filter(([n]) => n.startsWith('.git/')))).toEqual(git);
    // Once more: it is done already.
    expect(await merge(c.icd)).toMatchObject({ code: 0, written: false });
    c.git('add', '-A'); c.git('commit', '-qm', 'merged');
    expect(await merge(c.icd, '--check')).toMatchObject({ code: 0, compared: true, differs: [], neither: [] });
    await refuses(c, c.icd, /No Git merge has stopped here/);
  });

  it('for two ports side by side is finished without a question', async () => {
    const c = await clone(base);
    const port = (n: string, name: string): Edit => block(BLOCK.filter, (b) => { b.ports.push({ id: `${BLOCK.filter}-P${n}`, name, place: 9, direction: 'in', type: { base: 'double', unit: 'm' } }); });
    expect(await c.branches(port('700001', 'from_ann'), port('700002', 'from_ben'))).toBe(true);
    expect(await merge(c.icd)).toMatchObject({ code: 0, questions: [] });
    expect((await load(c.icd)).blocks!.find((b) => b.id === BLOCK.filter)!.ports.map((p) => p.name)).toEqual(expect.arrayContaining(['from_ann', 'from_ben']));
  });

  it('for two lines to one in port asks by block, port and both signals, and takes the answer', async () => {
    const c = await clone(base);
    const line = (from: string): Edit => block(BLOCK.monitor, (b) => { b.ports[0].from = from; });
    const [nav, pitch] = [`${BLOCK.filter}-P100003`, `${BLOCK.exec}-P100001`];
    await c.branches(line(nav), line(pitch));
    const before = all(c);
    const r = await inWords(c.icd);
    expect(r.code).toBe(20);
    for (const x of ['1. Block › monitor › ports › value › from', 'nav_filter.', 'exec.', '--choose 1=mine']) expect(r.stdout).toContain(x);
    expect(all(c)).toEqual(before);
    for (const wrong of ['2=mine', '1=ours', 'x', '0=mine']) { expect((await inWords(c.icd, '--choose', wrong)).code).toBe(2); expect(all(c)).toEqual(before); }
    expect((await inWords(c.icd, '--choose', '1=mine', '--choose', '1=theirs')).code).toBe(2);
    expect(await merge(c.icd, '--choose', '1=theirs')).toMatchObject({ code: 0, questions: [{ number: 1, chosen: 'theirs' }] });
    expect((await load(c.icd)).blocks!.find((b) => b.id === BLOCK.monitor)!.ports[0].from).toBe(nav);
  });

  it('in the other data of a project is finished as well', async () => {
    const c = await clone(base);
    expect(await c.branches(words, named('Edited name'))).toBe(true);
    expect(await merge(c.icd)).toMatchObject({ code: 0, questions: [] });
    expect((await load(c.icd)).signals[1]).toMatchObject({ name: 'Edited name', description: 'Ann wrote this' });
  });

  it.each([['', 'the top of the clone'], ['-dash', 'a dash'], ['a b/ü ñ', 'a space and letters'], ...(process.platform === 'win32' ? [] : [['line\nbreak', 'a line break'], ['*[x]?', 'signs of a pattern']])])('works in a folder named %j: %s', async (below) => {
    const c = await clone(base, below);
    await c.branches(told, renamed);
    expect(await merge(c.icd)).toMatchObject({ code: 0 });
    expect(monitor(await load(c.icd))).toEqual(BOTH);
  });

  it.each([['merge.conflictStyle', 'diff3'], ['merge.conflictStyle', 'zdiff3'], ['core.autocrlf', 'true'], ['core.quotePath', 'true'], ['merge.renames', 'false'], ['diff.algorithm', 'histogram']])('with %s=%s', async (key, value) => {
    const c = await clone(base);
    c.git('config', key, value);
    // So that the files come with the line ends of this setting.
    if (key === 'core.autocrlf') { rmSync(c.icd, { recursive: true }); c.git('checkout', '--', '.'); expect(readFileSync(join(c.icd, 'project.json'), 'utf8')).toContain('\r\n'); }
    await c.branches(told, renamed);
    expect(await merge(c.icd)).toMatchObject({ code: 0 });
    expect(monitor(await load(c.icd))).toEqual(BOTH);
  });

  it('in a linked worktree and in a submodule', async () => {
    const c = await clone(base);
    await c.branches(told, renamed);
    c.git('merge', '--abort');
    const other = trace(c.top, 'tree');
    onTestFinished(() => rmSync(other, { recursive: true, force: true }));
    c.git('worktree', 'add', '-q', '--detach', other, 'main');
    tried(() => gitIn(other)('merge', '-q', 'ann'));
    // The merge is that of the worktree, and the first folder has none.
    await refuses(c, c.icd, /No Git merge has stopped here/);
    expect(await merge(join(other, 'my icd'))).toMatchObject({ code: 0 });
    expect(monitor(await load(join(other, 'my icd')))).toEqual(BOTH);

    const outer = trace(c.top, 'outer');
    mkdirSync(outer);
    onTestFinished(() => rmSync(outer, { recursive: true, force: true }));
    const git = gitIn(outer);
    git('init', '-q');
    git('-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', '-b', 'main', c.top, 'sub');
    const sub = gitIn(join(outer, 'sub'));
    for (const [k, v] of [['user.name', 'test'], ['user.email', 'test@example.invalid']]) sub('config', k, v);
    tried(() => sub('merge', '-q', 'origin/ann'));
    expect(await merge(join(outer, 'sub', 'my icd'))).toMatchObject({ code: 0 });
    expect(monitor(await load(join(outer, 'sub', 'my icd')))).toEqual(BOTH);
  });

  it('after two branches were merged into each other, so that there are two common versions', async () => {
    const c = await clone(base);
    await c.branches(words, renamed, 'merge', '-q', '--no-edit', 'ann~1');
    const [ann, main] = [c.git('rev-parse', 'ann').trim(), c.git('rev-parse', 'main').trim()];
    c.git('merge', '-q', '--no-edit', ann);
    c.git('checkout', '-q', 'ann'); c.git('merge', '-q', '--no-edit', main);
    await c.edit('Ann', told);
    c.git('checkout', '-q', 'main');
    await c.edit('Ben', block(BLOCK.monitor, (b) => { b.ports[0].name = 'guarded'; }));
    expect(c.git('merge-base', '--all', 'main', 'ann').trim().split('\n')).toHaveLength(2);
    tried(() => c.git('merge', '-q', 'ann'));
    expect(await merge(c.icd)).toMatchObject({ code: 0 });
    const p = await load(c.icd);
    expect([...monitor(p), p.signals[1].description]).toEqual(['guarded', 'Ann says so.', 'Ann wrote this']);
  });
});

describe('what it does not do is said, and nothing is written', () => {
  it('outside a clone, without the folder, and without Git', async () => {
    const dir = scratch();
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    await jsonRepository(dir).save(base, 'empty');
    await refuses({ top: dir }, dir, /is not in a Git clone/);
    await refuses({ top: dir }, join(dir, 'none'), /There is no folder/);
    vi.stubEnv('PATH', join(dir, 'nowhere'));
    await refuses({ top: dir }, dir, /Git was not found/);
  });

  it.each<[string, RegExp, (c: Clone) => void]>([
    ['rebase', /in the middle of a git rebase/, (c) => tried(() => c.git('rebase', '-q', 'ann'))],
    ['rebase with the old way', /in the middle of a git rebase/, (c) => tried(() => c.git('rebase', '-q', '--apply', 'ann'))],
    ['am', /in the middle of a git am.*"git am --abort"/, (c) => { const mail = c.git('format-patch', '-1', '--stdout', 'ann'); const at = trace(c.top, 'mail'); writeFileSync(at, mail); tried(() => c.git('am', '-q', '-3', at)); }],
    ['cherry-pick', /in the middle of a git cherry-pick/, (c) => tried(() => c.git('cherry-pick', 'ann'))],
    ['revert', /in the middle of a git revert/, (c) => { c.git('checkout', '-q', 'ann'); c.git('commit', '-qm', 'x', '--allow-empty'); tried(() => c.git('revert', '--no-edit', 'main')); }],
    ['stash pop', /but not in a git merge/, (c) => { c.git('checkout', '-q', 'ann'); c.git('reset', '-q', 'HEAD~1'); c.git('add', '-A'); c.git('stash', '-q'); c.git('checkout', '-q', 'main'); tried(() => c.git('stash', 'pop')); }],
    ['merge --squash', /but not in a git merge/, (c) => tried(() => c.git('merge', '--squash', 'ann'))],
    ['a merge with another strategy', /did not note what it left/, (c) => tried(() => c.git('merge', '-q', '-s', 'resolve', 'ann'))],
  ])('%s', async (_what, says, go) => {
    const c = await clone(base);
    await c.branches(told, renamed);
    c.git('merge', '--abort');
    go(c);
    await refuses(c, c.icd, says);
  });

  it('a merge of three branches, no common commit, and a clone without its history', async () => {
    const c = await clone(base);
    await c.branches(told, renamed);
    c.git('merge', '--abort');
    const own = join(c.top, '.git', 'MERGE_HEAD');
    const ann = c.git('rev-parse', 'ann').trim();
    // Git goes back by itself from most merges of three that stop. This is how one looks that did not.
    writeFileSync(own, `${ann}\n${c.git('rev-parse', 'ann~1').trim()}\n`);
    await refuses(c, c.icd, /of 3 branches at once/);
    rmSync(own);

    const short = trace(c.top, 'short');
    onTestFinished(() => rmSync(short, { recursive: true, force: true }));
    c.git('clone', '-q', '--depth', '2', '--no-single-branch', pathToFileURL(c.top).href, short);
    const git = gitIn(short);
    for (const [k, v] of [['user.name', 'test'], ['user.email', 'test@example.invalid']]) git('config', k, v);
    c.git('commit', '-q', '--allow-empty', '-m', 'x');
    git('fetch', '-q', '--depth', '1', 'origin', 'ann');
    tried(() => git('merge', '-q', '--allow-unrelated-histories', 'origin/ann'));
    await refuses({ top: short }, join(short, 'my icd'), /does not have the whole history/);
    await refuses({ top: short }, join(short, 'my icd'), /does not have the whole history/, '--check');

    c.git('checkout', '-q', '--orphan', 'alone');
    await c.edit('Cid', words);
    tried(() => c.git('merge', '-q', '--allow-unrelated-histories', 'ann'));
    await refuses(c, c.icd, /no common commit/);
  });

  it('a folder that one branch renamed or removed', async () => {
    const c = await clone(base);
    c.git('checkout', '-qb', 'ann');
    renameSync(c.icd, join(c.top, 'moved'));
    c.git('add', '-A'); c.git('commit', '-qm', 'moved');
    c.git('checkout', '-q', 'main');
    await c.edit('Ben', renamed);
    await c.edit('Ben', signal('x'));
    tried(() => c.git('merge', '-q', '--no-commit', '--no-ff', 'ann'));
    for (const at of ['my icd', 'moved']) if (existsSync(join(c.top, at))) await refuses(c, join(c.top, at), /has no project in this folder/);
    await refuses(c, join(c.top, 'none'), /There is no folder/);
  });

  it('edits that are in neither version, in one of the files or beside them', async () => {
    const c = await clone(base);
    await c.branches(told, renamed);
    const [file, other] = [join(c.icd, 'blocks', 'ICD-BLK-100003.json'), join(c.icd, 'signals.json')];
    const left = readFileSync(file, 'utf8');
    writeFileSync(file, left.replace('watch', 'watched'));
    await refuses(c, c.icd, /blocks\/ICD-BLK-100003\.json is not as Git left it/);
    writeFileSync(file, left);
    const signals = readFileSync(other, 'utf8');
    writeFileSync(other, signals.replace('"description": "', '"description": "Edited '));
    await refuses(c, c.icd, /signals\.json is not as Git left it/);
    rmSync(other);
    await refuses(c, c.icd, /signals\.json is not as Git left it/);
    writeFileSync(other, signals);
    // Git can write the lines between its markers again, and names the sides in another way.
    c.git('checkout', '-q', '--merge', '--conflict=diff3', '--', file);
    expect(readFileSync(file, 'utf8')).not.toBe(left);
    expect(await merge(c.icd)).toMatchObject({ code: 0 });
  });

  it('a version of a newer workbench, and one that is damaged', async () => {
    for (const [change, says] of [
      [(x: string) => x.replace(/"formatVersion": \d+/, '"formatVersion": 999'), /Their version .*cannot be used.*newer/is],
      [(x: string) => x.slice(0, x.length / 2), /Their version .*cannot be used/],
    ] as const) {
      const c = await clone(base);
      c.git('checkout', '-qb', 'ann');
      writeFileSync(join(c.icd, 'project.json'), change(readFileSync(join(c.icd, 'project.json'), 'utf8')));
      c.git('commit', '-qam', 'ann');
      c.git('checkout', '-q', 'main');
      await c.edit('Ben', renamed);
      tried(() => c.git('merge', '-q', '--no-commit', '--no-ff', 'ann'));
      await refuses(c, c.icd, says);
    }
  });
});

it.skipIf(process.platform === 'win32')('starts no program that the clone names: no hook, filter, watcher, pager or helper', async () => {
  const c = await clone(base);
  await c.branches(told, renamed);
  const mark = trace(c.top, 'ran');
  const program = trace(c.top, 'program');
  writeFileSync(program, `#!/bin/sh\necho "$0 $@" >> '${mark}'\ncat\n`);
  chmodSync(program, 0o755);
  const hooks = trace(c.top, 'hooks');
  mkdirSync(hooks);
  onTestFinished(() => rmSync(hooks, { recursive: true, force: true }));
  for (const h of ['pre-commit', 'post-checkout', 'post-index-change', 'reference-transaction', 'post-merge', 'fsmonitor-watchman']) { writeFileSync(join(hooks, h), readFileSync(program)); chmodSync(join(hooks, h), 0o755); }
  for (const [k, v] of [['core.hooksPath', hooks], ['core.fsmonitor', program], ['core.pager', program], ['filter.x.clean', program], ['filter.x.smudge', program], ['filter.x.process', program], ['diff.x.textconv', program], ['diff.external', program], ['merge.x.driver', program], ['core.sshCommand', program], ['credential.helper', program], ['alias.rev-parse', `!${program}`]]) c.git('config', k, v);
  writeFileSync(join(c.top, '.git', 'info', 'attributes'), '* filter=x diff=x merge=x\n');
  rmSync(mark, { force: true });
  expect(await merge(c.icd)).toMatchObject({ code: 0 });
  expect(await merge(c.icd, '--check')).toMatchObject({ code: 0 });
  expect(existsSync(mark)).toBe(false);
  // The trace is one that is left: Git itself runs them.
  tried(() => c.git('status'));
  expect(existsSync(mark)).toBe(true);
});

it('does not follow the surroundings of a hook to another clone', async () => {
  const [c, other] = [await clone(base), await clone(base)];
  await c.branches(told, renamed);
  vi.stubEnv('GIT_DIR', join(other.top, '.git'));
  vi.stubEnv('GIT_INDEX_FILE', join(other.top, '.git', 'index'));
  expect(await merge(c.icd)).toMatchObject({ code: 0 });
});

it('says how to take the result into the merge, or to end it, for this folder alone', async () => {
  const c = await clone(base, "Ann's icd; $(touch ran)");
  const code = join(c.top, 'code.c');
  writeFileSync(code, 'one\n'); c.git('add', '-A'); c.git('commit', '-qm', 'code');
  c.git('checkout', '-qb', 'ann');
  writeFileSync(code, 'ann\n');
  await c.edit('Ann', (p) => words(told(p)));
  c.git('checkout', '-q', 'main');
  writeFileSync(code, 'ben\n');
  await c.edit('Ben', renamed);
  tried(() => c.git('merge', '-q', 'ann'));
  expect(c.git('status', '--short', '--', 'code.c')).toMatch(/^UU/);
  const r = await inWords(c.icd);
  expect(r.code, r.stdout + r.stderr).toBe(0);
  expect(r.stdout).toContain('Git has also stopped at code.c. Settle that first.');
  const line = /take it into the merge with: (.*)/.exec(r.stdout)![1];
  if (process.platform !== 'win32') {
    execFileSync('/bin/sh', ['-c', line], { cwd: c.top });
    expect(existsSync(join(c.top, 'ran'))).toBe(false);
    expect(c.git('status', '--short', '--', 'code.c')).toMatch(/^UU/);
    expect(c.git('ls-files', '-u', '--', c.icd)).toBe('');
  }
  // A file that Git had settled, and that says something else now: then Git does not end the merge.
  writeFileSync(join(c.icd, 'signals.json'), readFileSync(join(c.icd, 'signals.json'), 'utf8').replace('"description": "', '"description": "Edited '));
  expect((await inWords(c.icd)).stderr).toMatch(/signals\.json.*not as Git left.*take it into the merge with: git -C .* add -A \.\nIf not, begin again\..*new files too/s);
  expect(() => c.git('merge', '--abort')).toThrow();
  c.git('-C', c.icd, 'add', '-A', '.'); c.git('merge', '--abort');
  expect(c.git('status', '--short')).toBe('');
});
