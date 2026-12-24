import { execFileSync } from 'node:child_process';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');

/** The commit a build is made from, for the manifest of a release. With changes that are in no commit it says so, and without Git, as in a source archive, it is empty. */
export function sourceCommit(folder = root) {
  const git = (...args) => execFileSync('git', args, { cwd: folder, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  try {
    // An archive unpacked inside another repository is not of that one's commit.
    if (git('rev-parse', '--show-prefix')) return '';
    return git('rev-parse', 'HEAD') + (git('status', '--porcelain', '--untracked-files=no') ? '+changes' : '');
  } catch {
    return '';
  }
}
