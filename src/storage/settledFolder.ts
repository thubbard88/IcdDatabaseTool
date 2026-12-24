import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { conversionOf } from './jsonFiles';
import { JOURNAL } from './jsonRepository';
import { PROJECT_FILE } from './layout';

/** What Git keeps beside its data for as long as a merge or the like is not finished. */
const UNDER_WAY = ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply'];
const there = (file: string) => fs.stat(file).then(() => true, () => false);

/** The folder of Git for a path, also in a second worktree, where `.git` is a file that names it. */
async function gitOf(folder: string): Promise<string | undefined> {
  for (let at = folder; ; at = path.dirname(at)) {
    const git = path.join(at, '.git');
    const s = await fs.stat(git).catch(() => undefined);
    if (s?.isDirectory()) return git;
    if (s) return path.resolve(at, (await fs.readFile(git, 'utf8')).replace(/^gitdir:\s*/, '').trim());
    if (path.dirname(at) === at) return undefined;
  }
}

/**
 * Names a folder that holds a project in the form of today, with nothing half done in it: no save that was interrupted, and
 * no merge. Undefined for any other. The name tells another folder at the same path from it.
 */
export async function settledFolder(folder: string): Promise<string | undefined> {
  try {
    const real = await fs.realpath(folder);
    if (conversionOf(await fs.readFile(path.join(real, PROJECT_FILE), 'utf8')) !== undefined || await there(path.join(real, JOURNAL))) return undefined;
    const git = await gitOf(real);
    if (git && (await Promise.all(UNDER_WAY.map((x) => there(path.join(git, x))))).some(Boolean)) return undefined;
    const { dev, ino } = await fs.stat(real, { bigint: true });
    return `${real} ${dev} ${ino}`;
  } catch {
    return undefined;
  }
}
