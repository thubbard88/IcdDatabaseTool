import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { onTestFinished } from 'vitest';
import { run } from '../../src/cli/run';
import type { Project } from '../../src/core/model/types';
import { prepareSave } from '../../src/extension/prepareSave';
import { readFolder, writeFolder } from '../folder';
import { jsonRepository } from '../present';

/** Real Git clones in folders of their own, for the tests of `icd-workbench merge`. */

export type Edit = (p: Project) => Project;
const NO_SETTINGS = { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' };
export const gitIn = (cwd: string) => (...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...NO_SETTINGS } });

export interface Clone { top: string; icd: string; git: ReturnType<typeof gitIn>; edit(who: string, e: Edit, at?: string): Promise<void>; branches(a: Edit, b: Edit, ...merge: string[]): Promise<boolean>; files(): Record<string, string> }

/** A clone with a project in `below`, committed on main. */
export async function clone(base: Project, below = 'my icd'): Promise<Clone> {
  const top = realpathSync.native(mkdtempSync(join(tmpdir(), 'icd merge-')));
  onTestFinished(() => rmSync(top, { recursive: true, force: true, maxRetries: 5 }));
  const git = gitIn(top);
  const icd = below ? join(top, below) : top;
  mkdirSync(dirname(icd), { recursive: true });
  git('init', '-q', '-b', 'main');
  for (const [k, v] of [['user.name', 'test'], ['user.email', 'test@example.invalid'], ['gc.auto', '0']]) git('config', k, v);
  await jsonRepository(icd).save(base, 'empty');
  git('add', '-A');
  git('commit', '-qm', 'base');
  /** A save by this person, with their marks, and a commit in Git. */
  const edit = async (who: string, e: Edit, at = '2026-04-01T08:00:00.000Z') => {
    const got = (await jsonRepository(icd).load())!;
    const ready = prepareSave(got.project, e(got.project), who, at);
    if ('refused' in ready) throw new Error(ready.refused);
    await jsonRepository(icd).save(ready.project, got.revision);
    git('add', '-A');
    git('commit', '-qm', who, '--allow-empty');
  };
  return {
    top, icd, git, edit, files: () => Object.fromEntries(Object.entries(readFolder(icd)).filter(([n]) => !/(^|\/)\./.test(n))),
    /** Ben works on main and is at it, and Ann on a branch that is merged into it. Gives whether Git stopped. */
    async branches(a, b, ...merge) {
      git('checkout', '-qb', 'ann');
      await edit('Ann', a, '2026-04-02T08:00:00.000Z');
      git('checkout', '-q', 'main');
      await edit('Ben', b, '2026-04-03T08:00:00.000Z');
      try { git(...(merge.length ? merge : ['merge', '-q', '--no-edit', 'ann'])); return false; } catch { return true; }
    },
  };
}

export const merge = async (folder: string, ...args: string[]) => { const r = await run(['merge', folder, '--json', ...args]); return { code: r.code, ...JSON.parse(r.stdout) }; };
export const inWords = (folder: string, ...args: string[]) => run(['merge', folder, ...args]);

/** What a save of ours on top of theirs leaves in a folder, without the marks of who and when. */
export async function saved(theirs: Record<string, string>, save: (folder: string) => Promise<void>): Promise<Record<string, string>> {
  const dir = mkdtempSync(join(tmpdir(), 'icd-saved-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  writeFolder(dir, theirs);
  await save(dir);
  return Object.fromEntries(Object.entries(readFolder(dir)).filter(([n]) => !/(^|\/)\./.test(n)));
}
/** The files without who changed what, and when. A file of removed/ is named by what is in it, so these are taken together. */
export function unmarked(files: Record<string, string>): Record<string, string> {
  const ids: Record<string, string> = {};
  const out: Record<string, string> = {};
  for (const [name, text] of Object.entries(files)) {
    if (name === 'people.json') continue;
    if (name.startsWith('removed/')) Object.assign(ids, JSON.parse(text).ids);
    else out[name] = text.replace(/,?\n *"changed": \{[^}]*\}/g, '');
  }
  return { ...out, removed: JSON.stringify(Object.entries(ids).sort(([a], [b]) => (a < b ? -1 : 1))) };
}
