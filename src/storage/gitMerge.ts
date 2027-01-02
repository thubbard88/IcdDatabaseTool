import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { Project } from '../core/model/types';
import { inGit, type InGit } from '../core/mergedInGit';
import { alongPolicy } from '../core/releasePolicy';
import { withoutRules } from '../core/releaseRule';
import { blocksInOrder } from '../core/stored/blocksInOrder';
import { same } from '../core/diff';
import { kept, opened } from '../core/stored/records';
import { ProjectFileError, readProject } from './checked';
import { Git, GitError } from './git';
import { conversionOf, extrasOf, fixedLost, isOwn, ontoStored, readFiles, toFiles, withFixed, type Extras, type FileSet } from './jsonFiles';
import { unmerged } from './jsonText';
import { LAYOUT, PROJECT_FILE } from './layout';
import { plainText } from './recordFiles';
import { backAgain } from './removedFiles';

/**
 * The versions that a Git merge is about, read from the clone of a data folder, and the files that come of them. Nothing is
 * written here. Whatever Git can be in the middle of, this either knows both versions and the common one for sure, or says
 * in a sentence what it does not do.
 */

/** One version of the project, as a commit has it. */
export interface Version { name: string; files: FileSet; project: Project; notes: string[] }
export interface Versions { base: Version; ours: Version; theirs: Version }

/** The clone that a folder is in, and the way to the folder in it. */
export interface Place { git: Git; /** From the top of the clone, with "/" between and none at the end. Empty for the top. */ prefix: string; shown: string }

const BY_HAND = 'The page “A project in Git” says how to settle it by hand.';

export async function placeOf(folder: string): Promise<Place> {
  let real: string;
  try {
    real = await fs.realpath(folder);
    if (!(await fs.stat(real)).isDirectory()) throw new GitError(`${folder} is not a folder.`);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') throw new GitError(`There is no folder ${folder}. If one of the two versions removed or renamed it, this command cannot put them together. ${BY_HAND}`);
    throw e;
  }
  const git = await Git.in(real);
  const { code, out, err } = await git.ask(['rev-parse', '--is-inside-work-tree']);
  if (code !== 0) throw new GitError(/not a git repository/i.test(err) ? `${folder} is not in a Git clone.` : `Git does not open the clone of ${folder}: ${err}`);
  if (out.toString().trim() !== 'true') throw new GitError(`${folder} is inside what Git keeps for itself, or the clone has no files checked out. Name the data folder.`);
  return { git, prefix: (await git.say('rev-parse', '--show-prefix')).replace(/\/$/, ''), shown: folder };
}

/** A clone that lacks old commits can name a wrong common one, or none. */
async function assertWhole({ git }: Place): Promise<void> {
  if (await git.say('rev-parse', '--is-shallow-repository') === 'true') throw new GitError('This clone does not have the whole history, so the common version cannot be told for sure. Run "git fetch --unshallow" first. On a build server, have the whole history checked out.');
}

const STEPS: [file: string, what: string][] = [
  ['rebase-merge', 'git rebase'], ['rebase-apply/applying', 'git am'], ['rebase-apply', 'git rebase'],
];
const HEADS: [name: string, what: string][] = [['CHERRY_PICK_HEAD', 'git cherry-pick'], ['REVERT_HEAD', 'git revert']];
const NOT_A_MERGE = (what: string) => `Git is in the middle of a ${what}, and not of a merge. There the two sides are not the versions of two people, so this command does not finish it. Settle it by hand, or end it with "${what} --abort" and use git merge.`;

/** What Git is stopped at: the two commits, and the tree that Git made of them, lines between markers included. Git gives that tree the name AUTO_MERGE. */
export async function stopped(at: Place): Promise<{ ours: string; theirs: string; left: string }> {
  const { git } = at;
  const own = await git.say('rev-parse', '--absolute-git-dir');
  for (const [file, what] of STEPS) if (await fs.stat(path.join(own, file)).then(() => true, () => false)) throw new GitError(NOT_A_MERGE(what));
  for (const [name, what] of HEADS) if (await git.id(name)) throw new GitError(NOT_A_MERGE(what));
  const heads = await fs.readFile(path.join(own, 'MERGE_HEAD'), 'utf8').then((x) => x.split('\n').filter(Boolean), (e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return []; throw e; });
  if (!heads.length) {
    const open = (await git.ask(['ls-files', '-u', '-z', '--full-name'])).out.length > 0;
    throw new GitError(open
      ? 'Git has stopped here, but not in a git merge. It can be a git stash pop, a git merge --squash or a git apply. Git does not say then which two versions these are, so this command does not finish it. Settle it by hand.'
      : 'No Git merge has stopped here, so there is nothing to finish. To look at a merge that is done, add --check.');
  }
  if (heads.length > 1) throw new GitError(`This merge is of ${heads.length + 1} branches at once. This command puts two versions together. End it with "git merge --abort", and merge one branch after the other.`);
  const [ours, left] = [await git.id('HEAD^{commit}'), await git.id('AUTO_MERGE^{tree}')];
  if (!ours) throw new GitError('There is no commit here yet, so there are no two versions.');
  if (!left) throw new GitError('Git did not note what it left in the files, so it cannot be told whether somebody edited them since. That needs Git 2.34 or newer, and a merge without another strategy (-s). End this one with "git merge --abort", and merge again.');
  return { ours, theirs: heads[0], left };
}

/** The workbench's own files of a commit or tree in this folder. Undefined where it has no project there. */
export async function filesIn({ git, prefix }: Place, tree: string): Promise<FileSet | undefined> {
  const id = await git.id(prefix ? `${tree}:${prefix}` : `${tree}^{tree}`);
  if (!id || await git.say('cat-file', '-t', id) !== 'tree') return undefined;
  const own = (await git.files(id)).filter((f) => isOwn(f.name));
  const odd = own.find((f) => !f.mode.startsWith('100'));
  if (odd) throw new GitError(`${odd.name} is a link in Git, and no file. This command does not follow links.`);
  const texts = await git.texts(own.map((f) => f.id));
  const files = Object.fromEntries(own.map((f) => [f.name, texts.get(f.id)!]));
  const stored = Object.entries(files).find(([, text]) => text.startsWith('version https://git-lfs.github.com/'));
  if (stored) throw new GitError(`${stored[0]} is kept by Git LFS, outside of the clone. This command reads only what is in the clone.`);
  return files[PROJECT_FILE] === undefined ? undefined : files;
}

/** What else Git has stopped at, beside the workbench's own files of this folder. */
export async function othersStopped({ git, prefix }: Place): Promise<string[]> {
  const within = prefix ? `${prefix}/` : '';
  return (await git.unsettled()).filter((name) => !(name.startsWith(within) && isOwn(name.slice(within.length))));
}

/** Reads one version as any folder is read, whatever its format. */
function version(name: string, files: FileSet): Version {
  try {
    const { project, warnings } = readFiles(files);
    const read = readProject(project);
    if (read.integrationNewer !== undefined) throw new ProjectFileError('The integration data was written by a newer version of ICD Workbench. Update the tool.');
    if (formatIn(files) < 4) assertNumbered(files);
    return { name, files, project: opened(read), notes: warnings.map((w) => `In ${name}: ${w}`) };
  } catch (e) {
    if (e instanceof Error && (e instanceof ProjectFileError || e.constructor === Error)) throw new GitError(`${name[0].toUpperCase()}${name.slice(1)} cannot be used: ${e.message}`);
    throw e;
  }
}
const formatIn = (files: FileSet): number => { const x = JSON.parse(files[PROJECT_FILE].replace(/^\uFEFF/, '')) as { formatVersion?: number }; return x.formatVersion ?? 1; };
/** Without permanent IDs they are given by the place in the list, so an LRU that one version added would take the ID of another. */
function assertNumbered(files: FileSet): void {
  const devices = JSON.parse((files['devices.json'] ?? '[]').replace(/^\uFEFF/, '')) as { uid?: string }[];
  if (formatIn(files) < 2 || devices.some((d) => d.uid === undefined && !/^ICD-DEV-/.test((d as { id?: string }).id ?? ''))) throw new ProjectFileError('It is from before LRUs had permanent IDs, so it cannot be told which LRUs are the same. Undo the merge, open each branch in the workbench and save it, and merge again.');
}

/** So many common versions are put together, one on the other. */
const COMMON = 8;
/**
 * The version that both began from. Two branches that were merged into each other before can have several, of which none has
 * all: these are put together first, by the same rules, as Git does.
 */
async function commonOf(at: Place, a: string, b: string, depth = 0): Promise<Version> {
  const ids = await at.git.common(a, b);
  if (!ids.length) throw new GitError('The two branches have no common commit, so it cannot be told what each of them changed. This command does not put them together.');
  if (ids.length > COMMON || depth > COMMON) throw new GitError(`The two branches have been merged into each other so often that there is no single common version. ${BY_HAND}`);
  const read = async (id: string) => {
    const files = await filesIn(at, id);
    if (!files) throw new GitError(`The common commit ${id.slice(0, 10)} has no project in this folder. Both branches added it, or one of them moved it, so it cannot be told what each of them changed. ${BY_HAND}`);
    return version(`the common version (${id.slice(0, 10)})`, files);
  };
  let [on, from] = [await read(ids[0]), ids[0]];
  for (const next of ids.slice(1)) {
    const other = await read(next);
    const made = inGit((await commonOf(at, from, next, depth + 1)).project, other.project, on.project);
    if (made.conflicts.length || made.unfit.length) throw new GitError(`The two branches were merged into each other before, and differ in what was chosen then. So there is no common version that could be told for sure. ${BY_HAND}`);
    [on, from] = [{ ...on, name: 'the common version', project: made.project, notes: [...on.notes, ...other.notes] }, next];
  }
  return on;
}

/** Both versions and the common one. */
export async function versionsOf(at: Place, ours: string, theirs: string): Promise<Versions> {
  await assertWhole(at);
  const side = async (name: string, id: string) => {
    const files = await filesIn(at, id);
    if (!files) throw new GitError(`${name[0].toUpperCase()}${name.slice(1)} has no project in this folder. That branch removed, renamed or moved the folder, or never had it. This command does not follow a folder that moved. ${BY_HAND}`);
    return version(name, files);
  };
  const [o, t] = [await side(`your version (${ours.slice(0, 10)})`, ours), await side(`their version (${theirs.slice(0, 10)})`, theirs)];
  return { base: await commonOf(at, ours, theirs), ours: o, theirs: t };
}

/** What a file with Git's markers in it says for one of the two sides. */
function sideOf(text: string, side: 0 | 1): string {
  let part: 0 | 1 | 2 | undefined;
  return text.split('\n').filter((line) => {
    if (/^<{7}( |$)/.test(line)) { part = 0; return false; }
    if (part !== undefined && /^\|{7}( |$)/.test(line)) { part = 2; return false; }
    if (part !== undefined && /^={7}$/.test(line)) { part = 1; return false; }
    if (part !== undefined && /^>{7}( |$)/.test(line)) { part = undefined; return false; }
    return part === undefined || part === side;
  }).join('\n');
}
/** Whether a file is as Git left it. Git can change line ends, name the two sides in other words, and show the common lines or not (merge.conflictStyle). */
const asLeft = (now: string | undefined, left: string | undefined): boolean => {
  if (now === undefined || left === undefined) return now === left;
  const [a, b] = [now, left].map(plainText);
  return a === b || (unmerged(a) && unmerged(b) && ([0, 1] as const).every((side) => sideOf(a, side) === sideOf(b, side)));
};

/** The files that somebody changed since Git stopped. Those that Git is told to ignore are in no version, and are left alone. */
export async function changedSince({ git }: Place, disk: FileSet, left: FileSet): Promise<{ changed: string[]; ignored: Set<string> }> {
  const changed = [...new Set([...Object.keys(disk), ...Object.keys(left)])].filter((name) => !asLeft(disk[name], left[name]));
  const ignored = await git.ignored(changed.filter((name) => left[name] === undefined));
  return { changed: changed.filter((name) => !ignored.has(name)).sort(), ignored };
}

/** Values of a newer workbench are kept as they are in the files, and nobody here knows how to put two together. Those of their version stay. */
function assertKnown({ base, ours, theirs }: Versions, target: FileSet): void {
  const [was, own, other] = [base, ours, theirs].map((v): Extras => extrasOf(v.files));
  for (const name of Object.keys(target)) {
    const [b, o, t] = [was, own, other].map((x) => x[name] ?? {});
    if (same(o, t) || (same(o, b) && theirs.files[name] !== undefined)) continue;
    throw new GitError(`${name} of your version holds ${Object.keys({ ...o, ...b }).join(', ')}, which this version of ICD Workbench does not know. Update the tool, so that nothing of it is lost.`);
  }
}

/** The files that a save of the result on top of their version would write. */
export function filesFor(v: Versions, { project }: InGit): FileSet {
  const next = blocksInOrder(alongPolicy(withoutRules(kept(project))));
  const { files } = v.theirs;
  // A commit or a release that only ours has keeps its text as well.
  const target = withFixed(ontoStored(toFiles(next, LAYOUT, files), files), v.ours.files);
  assertKnown(v, target);
  for (const side of [v.ours, v.theirs]) {
    const lost = fixedLost(side.files, target);
    if (lost) throw new GitError(`${lost.name} of ${side.name} would be lost or changed, and ${lost.what} never is. This is so when both branches made a release with one label, released one revision, or one of them lost a commit. ${BY_HAND}`);
  }
  // What was written is read again, before it takes the place of anything.
  const again = readProject(readFiles(target).project);
  const { lastChanged: _a, ...a } = again;
  const { lastChanged: _b, ...b } = next;
  // A save leaves out the note of a removal where the record is there.
  const back = new Set(backAgain(b as unknown as Record<string, unknown>));
  const noted = b.removedIds && { removedIds: Object.fromEntries(Object.entries(b.removedIds).filter(([id]) => !back.has(id))) };
  if (!same(a, { ...b, ...noted })) throw new Error('The result does not read as what was put together. Nothing was written.');
  return target;
}

/** In the files of the folder as they are now: what says the same but for line ends, or is never changed, keeps its text. */
export function ontoFolder(target: FileSet, disk: FileSet, ignored: ReadonlySet<string>): FileSet {
  const out = withFixed(target, disk);
  for (const [name, text] of Object.entries(disk)) if (ignored.has(name) || (out[name] !== undefined && plainText(out[name]) === plainText(text))) out[name] = text;
  return out;
}

/** What a person has to know where the result is in a newer form than either version. */
export function conversionFor({ ours, theirs }: Versions, { project }: InGit): string | undefined {
  const all = [ours, theirs].map((v) => conversionOf(v.files[PROJECT_FILE], LAYOUT, kept(project)));
  return all.every((x) => x !== undefined) ? all[1]!.replace(/\bthis save\b/g, 'this merge').replace(/\bThis save\b/g, 'This merge').replace(/\s*\n\s*/g, ' ') : undefined;
}
