import { conflictId } from '../core/diff';
import { heldAgainst, inGit, keyFor, questionOf, type Choice, type Question } from '../core/mergedInGit';
import { plural } from '../core/routing';
import { GitError } from '../storage/git';
import { changedSince, conversionFor, filesFor, filesIn, ontoFolder, othersStopped, placeOf, stopped, versionsOf, type Versions } from '../storage/gitMerge';
import { JsonRepository } from '../storage/jsonRepository';
import { readFiles, sameFiles } from '../storage/jsonFiles';
import { readProject } from '../storage/checked';
import { opened } from '../core/stored/records';
import { EXIT, Refusal, section, type Classes, type Result } from './result';

/**
 * `merge`: finishes a Git merge that has stopped in a data folder, by the rules of a save. It writes the files and nothing of
 * Git's own. With `--check` it only reads, and holds a merge that is done against the same rules.
 */

export const MERGE_CLASSES: Classes = { differs: 'failing', neither: 'failing', unfit: 'failing', unjudged: 'unassessed' };

/** What storage and Git say in a sentence is no fault of the tool. */
async function said<T>(folder: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    const broken = [TypeError, RangeError, ReferenceError, SyntaxError].some((x) => e instanceof x);
    if (e instanceof Error && !broken && !(e instanceof Refusal) && !('code' in e)) throw new Refusal(EXIT.invalid, e.message.startsWith(folder) ? e.message : `${folder}: ${e.message}`);
    throw e;
  }
}

const SIDES: Record<string, Choice> = { mine: 'local', theirs: 'disk' };
/** What --choose says, by the number of the question. */
function choices(given: string[]): Map<number, Choice> {
  const out = new Map<number, Choice>();
  for (const x of given) {
    const [, number, side] = /^([1-9]\d*)=(mine|theirs)$/.exec(x) ?? [];
    if (!number) throw new Refusal(EXIT.usage, `--choose takes the number of a question and mine or theirs, such as 1=mine, and not "${x}".`);
    if (out.has(Number(number)) && out.get(Number(number)) !== SIDES[side]) throw new Refusal(EXIT.usage, `--choose answers question ${number} in two ways.`);
    out.set(Number(number), SIDES[side]);
  }
  return out;
}

const lines = (q: Question, n: string, chosen?: string) => [`${n} ${q.where}`, `     before: ${q.base}`, `     mine:   ${q.mine}${chosen === 'mine' ? '   (chosen)' : ''}`, `     theirs: ${q.theirs}${chosen === 'theirs' ? '   (chosen)' : ''}`];
const notesOf = (v: Versions) => [...new Set([v.base, v.ours, v.theirs].flatMap((x) => x.notes))];
const WHICH = 'mine is the version that is checked out (HEAD), theirs the branch that is merged into it.';

/** A folder as it is typed in a command, so that nothing in its name is taken for a command. */
const typed = (folder: string): string => (/^[\w./:\\][\w./:\\-]*$/.test(folder) && !(process.platform !== 'win32' && folder.includes('\\')) ? folder : process.platform === 'win32' ? `"${folder}"` : `'${folder.replaceAll("'", "'\\''")}'`);
const some = (names: string[]) => `${names.slice(0, 6).map((x) => x.replace(/\p{Cc}/gu, '?')).join(', ')}${names.length > 6 ? ` and ${names.length - 6} more` : ''}`;

export const finishMerge = (folder: string, choose: string[], accept: string[]): Promise<Result> => said(folder, async () => {
  const given = choices(choose);
  const at = await placeOf(folder);
  const { ours, theirs, left } = await stopped(at);
  const v = await versionsOf(at, ours, theirs);
  const asked = inGit(v.base.project, v.ours.project, v.theirs.project).conflicts;
  const beyond = [...given.keys()].find((n) => n > asked.length);
  if (beyond) throw new Refusal(EXIT.usage, `There is no question ${beyond}. ${asked.length ? `There ${asked.length === 1 ? 'is one' : `are ${asked.length}`}.` : 'Nothing is asked here.'}`);
  const answers = Object.fromEntries(asked.flatMap((c, i) => (given.has(i + 1) ? [[conflictId(c), given.get(i + 1)!]] : [])));
  const made = inGit(v.base.project, v.ours.project, v.theirs.project, answers);

  const questions = asked.map((c, i) => { const side = given.get(i + 1); return { number: i + 1, ...questionOf(c, v.base.project, v.ours.project, v.theirs.project), chosen: side ? (side === 'local' ? 'mine' : 'theirs') : null }; });
  const unanswered = questions.filter((q) => !q.chosen);
  const form = unanswered.length ? undefined : conversionFor(v, made);
  const toRead = unanswered.length ? [] : [...made.unfit, ...(form ? [{ key: keyFor(form), text: form }] : [])].map(({ key, text }) => ({ key, text, accepted: accept.includes(key) }));
  const odd = unanswered.length ? undefined : accept.find((k) => !toRead.some((u) => u.key === k));
  if (odd !== undefined) throw new Refusal(EXIT.usage, `--accept does not know "${odd}" here. What there is to accept can change with an answer, so read it again.${toRead.length ? ` There is ${toRead.map((u) => u.key).join(', ')}.` : ''}`);
  const unread = toRead.filter((u) => !u.accepted);
  const open = unanswered.length + unread.length;

  const list = [
    ...section('Questions', questions.flatMap((q) => lines(q, `${q.number}.`, q.chosen ?? undefined))),
    ...section('Does not fit, or has to be known', toRead.map((u) => `${u.key}${u.accepted ? ' (accepted)' : ''}  ${u.text}`)),
    ...section('Notes', open ? [] : made.notes),
  ];
  const data = { ours, theirs, questions, unfit: toRead, remarks: open ? [] : made.notes };
  const counts = { differs: 0, neither: 0, unfit: 0, unjudged: 0 };
  const done = (written: string[], text: string[]): Result => ({ data: { ...data, written: written.length > 0, files: written }, text: [...list, '', ...text], counts, notes: notesOf(v) });

  // Before anything is asked of a person: whether it could be written at all.
  const before = await filesIn(at, left);
  const repository = new JsonRepository(folder);
  const disk = await repository.files();
  const { changed, ignored } = await changedSince(at, disk, before ?? {});
  const target = open ? undefined : ontoFolder(filesFor(v, made), disk, ignored);
  const add = `git -C ${typed(folder)} add -A .`;
  const others = target ? await othersStopped(at) : [];
  const next = (what: string) => [what, ...(others.length ? [`Git has also stopped at ${some(others)}. Settle that first.`] : []), `Look at it, and take it into the merge with: ${add}`, 'Then commit with git. This command does neither.'];
  if (target && sameFiles(disk, target)) return done([], next('The folder holds the result already, so nothing was written.'));
  if (changed.length) {
    const [is, it] = changed.length === 1 ? ['is', 'it'] : ['are', 'them'];
    throw new GitError(`${some(changed)} ${is} not as Git left ${it}, so there are edits that are in neither version. Nothing was written. If this merge is settled already, by hand or by this command, take it into the merge with: ${add}\nIf not, begin again. First put what you need of this folder somewhere else, new files too, as ending the merge takes them away. Then run "${add}" and "git merge --abort", and merge again. Without the first of the two, Git can refuse to end the merge.`);
  }
  if (!target) {
    return {
      ...done([], [`${[...(unanswered.length ? [plural(unanswered.length, 'open question')] : []), ...(unread.length ? [`${unread.length} to read and accept`] : [])].join(', ')}. Nothing was written. ${WHICH}`,
        unanswered.length ? `Run it again with an answer to each, such as --choose ${unanswered[0].number}=mine.` : `Run it again with --accept ${unread.map((u) => u.key).join(',')} to store it as it is, and mend it in the workbench. Or end the merge with "git merge --abort", and mend one of the branches first.`,
        ...(given.size || accept.length ? ['Give all earlier answers again.'] : [])]),
      incomplete: true,
    };
  }
  await repository.settle(disk, target);
  const written = [...new Set([...Object.keys(disk), ...Object.keys(target)])].filter((name) => disk[name] !== target[name]).sort();
  return done(written, next(`The two versions are put together: ${plural(written.length, 'file')} written.`));
});

/** Nothing to compare, and nothing wrong. */
const IN_ORDER = (why: string): Result => ({ data: { compared: false, why, differs: [], neither: [], answered: [], unfit: [], summary: { differs: 0, neither: 0, unfit: 0, answered: 0 } }, text: ['', why], counts: { differs: 0, neither: 0, unfit: 0, unjudged: 0 } });

export const checkMerge = (folder: string, commit = 'HEAD'): Promise<Result> => said(folder, async () => {
  const at = await placeOf(folder);
  const id = await at.git.id(`${commit}^{commit}`);
  if (!id) throw new Refusal(EXIT.usage, `There is no commit "${commit}" in this clone.`);
  if (await at.git.say('rev-parse', '--is-shallow-repository') === 'true') throw new GitError('This clone does not have the whole history, so it cannot be told what a merge was made of. Run "git fetch --unshallow" first. On a build server, have the whole history checked out.');
  const parents = (await at.git.say('rev-list', '--parents', '--max-count=1', id)).split(' ').slice(1);
  if (parents.length < 2) return IN_ORDER(`${id.slice(0, 10)} is not a merge, so there is nothing to compare.`);
  const unjudged = (why: string): Result => ({ ...IN_ORDER(`Not assessed: ${why}`), unjudged: ['unjudged'] });
  if (parents.length > 2) return unjudged(`${id.slice(0, 10)} is a merge of ${parents.length} branches at once, and the rules are for two.`);
  const [now, ours, theirs] = [await filesIn(at, id), ...await Promise.all(parents.map((p) => filesIn(at, p)))];
  if (!now) return unjudged('the merge has no project in this folder.');
  const bases = await at.git.common(parents[0], parents[1]);
  if (bases.length === 1) {
    // Where only one of the two touched the folder, the merge has to be what that one left.
    const was = await filesIn(at, bases[0]) ?? {};
    for (const [one, other] of [[ours, theirs], [theirs, ours]]) if (sameFiles(one ?? {}, was) && other && sameFiles(other, now)) return IN_ORDER('Only one of the two branches changed this folder, and the merge has what it left.');
  }
  let v: Versions;
  try { v = await versionsOf(at, parents[0], parents[1]); } catch (e) { if (e instanceof GitError) return unjudged(e.message); throw e; }
  const merged = readFiles(now);
  const held = heldAgainst(v.base.project, v.ours.project, v.theirs.project, opened(readProject(merged.project)));
  const counts = { differs: held.differs.length, neither: held.neither.length, unfit: held.unfit.length, unjudged: 0 };
  return {
    data: { compared: true, merge: id, ours: parents[0], theirs: parents[1], ...held, summary: { differs: counts.differs, neither: counts.neither, unfit: counts.unfit, answered: held.answered.length } },
    text: [
      ...section('The merge is not what the rules give', held.differs.map((d) => `${d.text} (${d.key})`)),
      ...section('Both changed it, and the merge has neither version', held.neither.flatMap((q) => lines(q, '-'))),
      ...section('Does not fit together', held.unfit.map((u) => `${u.key}  ${u.text}`)),
      ...section('Both changed it, and one was chosen', held.answered.flatMap((q) => lines(q, '-', q.has))),
      '', `${plural(counts.differs, 'difference')}, ${counts.neither} with neither version, ${counts.unfit} that do not fit, ${held.answered.length} chosen.`,
      `mine is ${parents[0].slice(0, 10)}, the branch that was merged into, and theirs ${parents[1].slice(0, 10)}. Where blocks are drawn and who changed what are not compared.`,
      ...(counts.differs + counts.neither ? ['A person who settled the merge by hand can have meant it. Git can also have put a change into the wrong file without a word: look at each.'] : []),
    ],
    counts, notes: [...notesOf(v), ...merged.warnings.map((w) => `In the merge: ${w}`)],
  };
});
