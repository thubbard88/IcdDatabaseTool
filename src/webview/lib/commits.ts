import { withFreeCodes } from '../../storage/requirementCodes';
import { designOf } from '../../storage/migrate';
import { FORM, stored as inStoredForm } from '../../storage/names';
import { fromOldForm, toOldForm, type OldForm } from '../../storage/oldNames';
import type { Design, Project, Revision } from '../model/types';
import { conflictId, diff, merge, revertChanges, same, valueAt, type Conflict } from './diff';
import { withFreeIds } from './newIds';
import { checksum } from './sha256';

/**
 * The commit records of a project: what tells them apart, how two people's
 * records are combined, and whether they still explain the committed design.
 *
 * `rev` (r120) is a label for people. Two people can both make an r120, so
 * records are told apart by `id`, and a record from before IDs by its content.
 * Nothing here ever removes a record that someone made.
 */

const identities = new WeakMap<Revision, string>();

/** Same record, same identity, in any copy of the project. Records from before IDs are not rewritten to get one. */
export function identityOf(r: Revision): string {
  const known = r.id ?? identities.get(r);
  if (known) return known;
  const id = checksum(r).slice(0, 24);
  identities.set(r, id);
  return id;
}

/** An ID nobody else can make by accident: it covers the author, the time, the content and what the commit was made on. */
export const newIdentity = (r: Omit<Revision, 'id' | 'rev' | 'design'>): string => checksum(r).slice(0, 24);

export const designSum = (d: Design): string => checksum(designOf(d as Project));

const numberOf = (rev: string) => Number(/^r(\d+)$/.exec(rev)?.[1] ?? 0);

/** Next revision label after the highest rNNN in history. */
export const nextRevision = (history: Revision[]): string => 'r' + (history.reduce((top, h) => Math.max(top, numberOf(h.rev)), 0) + 1);

/** What to call a record on screen: its label, and part of its ID when another record has the same label. */
export function labelOf(history: Revision[], r: Revision): string {
  return history.some((h) => h.rev === r.rev && identityOf(h) !== identityOf(r)) ? `${r.rev} (${identityOf(r).slice(0, 6)})` : r.rev;
}

/** Position of the record with this ID, or with this label when only one has it; -1 otherwise. */
export function findRevision(history: Revision[], ref: string): number {
  const at = history.findIndex((h) => identityOf(h) === ref);
  if (at >= 0) return at;
  const named = history.flatMap((h, i) => (h.rev === ref ? [i] : []));
  return named.length === 1 ? named[0] : -1;
}

/**
 * The records no other one was made on: one in a history made in a single
 * line, several after two lines were put together. A record that does not say
 * what it was made on was made on everything below it.
 */
export function heads(history: Revision[]): string[] {
  const covered = new Set<string>();
  const out: string[] = [];
  for (const [i, r] of history.entries()) {
    const id = identityOf(r);
    if (!covered.has(id)) out.push(id);
    covered.add(id);
    if (r.parents) r.parents.forEach((p) => covered.add(p));
    else {
      history.slice(i + 1).forEach((x) => covered.add(identityOf(x)));
      break;
    }
  }
  return out;
}

/** The first value a record says it left behind that the design does not hold. */
const mismatch = (d: Design, r: Revision) => r.changes?.find((c) => !same(valueAt(d, c.path), c.after));

/**
 * The committed design on its way back through the history. A commit from
 * before devices had permanent IDs names them, and nobody rewrites it: the
 * design is put in the form it had then, and is undone and compared in that.
 */
export class Rewind {
  private old: OldForm | undefined;
  constructor(private now: Design, private readonly names: Project['oldNames']) {}
  private form(r: Revision): Design {
    if (r.format) {
      if (this.old) { this.now = fromOldForm(this.old, this.names); this.old = undefined; }
      return this.now;
    }
    return (this.old ??= toOldForm(this.now, this.names)).design;
  }
  /** In the form that the record is in. */
  /** Whether this is the design that the record left. A version up to 0.0.21 does not know `requirementIds`, and works out the sum without it. */
  left(r: Revision): boolean {
    const d = this.form(r);
    if (designSum(d) === r.design) return true;
    const { requirementIds, ...rest } = d;
    return requirementIds !== undefined && designSum(rest) === r.design;
  }
  mismatch(r: Revision) { return mismatch(this.form(r), r); }
  undo(r: Revision): void {
    const d = revertChanges(this.form(r), r.changes ?? []);
    if (this.old) this.old = { ...this.old, design: d };
    else this.now = d;
  }
  /** The design at this point, in stored form. */
  get design(): Design { return this.old ? fromOldForm(this.old, this.names) : this.now; }
}

/** A checksum of the whole design takes time, so only the newest records are checked by it. */
const SUMS_CHECKED = 20;

export interface HistoryProblem {
  /** What is wrong and with which record, whatever the wording. */
  about: string;
  text: string;
}

/**
 * Where the history does not explain the committed design, as after a Git
 * merge that was settled by hand and lost a record. In words for the user.
 */
export function historyProblems(p: Project): HistoryProblem[] {
  const { history, committed, oldNames } = inStoredForm(p);
  const out: HistoryProblem[] = [];
  const say = (kind: string, r: Revision, text: string) => out.push({ about: `${kind}/${identityOf(r)}`, text });
  const name = (r: Revision) => labelOf(history, r);
  const ids = new Set(history.map(identityOf));
  const seen = new Set<string>();
  for (const r of history) {
    if (seen.has(identityOf(r))) say('twice', r, `${name(r)} is in the history more than once.`);
    seen.add(identityOf(r));
  }
  for (const r of history) if (r.parents?.some((x) => !ids.has(x))) say('parent', r, `${name(r)} was made on a commit that is no longer in the history.`);

  const d = new Rewind(committed, oldNames);
  let sums = SUMS_CHECKED;
  for (const [i, r] of history.entries()) {
    if (!r.changes) break;
    // Only a record made on everything below it can say what the whole design was.
    if (sums > 0 && r.design && heads(history.slice(i)).length === 1) {
      sums -= 1;
      if (!d.left(r)) {
        say('design', r, `The committed design is not what ${name(r)} left. A change came in without a commit record, or its record was lost.`);
        sums = 0;
      }
    }
    const wrong = d.mismatch(r);
    if (wrong) {
      say('value', r, `${name(r)} does not agree with the committed design at ${wrong.path.join(' › ')}. Versions before it cannot be relied on.`);
      break;
    }
    d.undo(r);
  }
  return out;
}

export interface ProjectMerge {
  merged: Project;
  conflicts: Conflict[];
  /** What happened to commit records that the user should know. */
  notes: string[];
}

/** Marks of who changed what are made on saving, so there is never one of our own to combine: the stored ones hold. */
const withoutCommits = ({ history: _history, committed: _committed, lastChanged: _marks, ...rest }: Project) => rest;

/** The committed design before, between and after the given newest records, oldest first. Undefined when they do not lead there. */
function statesOf(p: Project, newest: Revision[]): Design[] | undefined {
  const out = [p.committed];
  const d = new Rewind(p.committed, p.oldNames);
  for (const [i, r] of newest.entries()) {
    if (p.history[i] !== r || !r.changes || d.mismatch(r)) return undefined;
    d.undo(r);
    out.unshift(d.design);
  }
  return out;
}

/** `to` was made from `from`; gives the same step made on `at`. What the step changed wins over what `at` holds. */
function rebase(from: Design, to: Design, at: Design): Design {
  if (same(from, at)) return to;
  const { conflicts } = merge(from, to, at);
  return merge(from, to, at, Object.fromEntries(conflicts.map((c) => [conflictId(c), 'local' as const]))).merged;
}

/** Labels for records about to go on top of a stored history. Stored labels stay as they are, and so does one that a baseline names. */
function relabel(mine: Revision[], stored: Revision[], cited: Set<string>): string[] {
  const all = [...stored];
  return [...mine].reverse().map((r) => {
    const rev = cited.has(r.rev) || numberOf(r.rev) >= numberOf(nextRevision(all)) ? r.rev : nextRevision(all);
    all.push({ ...r, rev });
    return rev;
  }).reverse();
}

/**
 * Combines unsaved work with a version someone else stored. Commit records are
 * never a matter of choice: all of them are kept, the stored ones first and
 * the unsaved ones on top, as if they had been made there. Each of those then
 * records what it changes in the stored design, so that every past version can
 * still be rebuilt. Where both committed a different value, the later commit
 * holds in the committed design, and `choose` settles the working copy; if the
 * stored value is kept there, going back to it is a pending change. Works on, and
 * gives, projects in stored form, so that a rename meets no edit of the same record.
 */
export function mergeProjects(before: Project, ours: Project, theirs: Project, choose: Record<string, 'local' | 'disk'> = {}): ProjectMerge {
  const { merged, conflicts, notes } = combined(before, ours, theirs, choose);
  const codes = withFreeCodes(inStoredForm(before), inStoredForm(theirs), merged);
  return { merged: codes.project, conflicts, notes: [...notes, ...codes.notes] };
}

function combined(before: Project, ours: Project, theirs: Project, choose: Record<string, 'local' | 'disk'>): ProjectMerge {
  const [base, given, disk] = [before, ours, theirs].map(inStoredForm);
  const { project: local, notes: moved } = withFreeIds(base, given, disk);
  const work = merge(withoutCommits(base), withoutCommits(local), withoutCommits(disk), choose);
  const marks = disk.lastChanged ? { lastChanged: disk.lastChanged } : {};
  const notes = [...moved];
  const stored = new Set(disk.history.map(identityOf));
  const known = new Set(base.history.map(identityOf));
  const gone = missingFrom(base.history, disk.history);
  if (gone.length) notes.push(`The stored history no longer holds ${gone.join(', ')}.`);

  const mine = local.history.filter((r) => !stored.has(identityOf(r)) && !known.has(identityOf(r)));
  if (!mine.length && same(base.committed, local.committed)) {
    return { merged: { ...work.merged, ...marks, history: disk.history, committed: disk.committed }, conflicts: work.conflicts, notes };
  }

  const released = local.baselines.filter((b) => !disk.baselines.some((x) => x.id === b.id && x.label === b.label));
  const labels = relabel(mine, disk.history, new Set(released.flatMap((b) => (b.revision ? [b.revision] : []))));
  mine.forEach((r, i) => {
    if (labels[i] !== r.rev) notes.push(`Your commit ${r.rev} is now ${labels[i]}, because someone else stored theirs first.`);
    else if (disk.history.some((h) => h.rev === r.rev)) notes.push(`Your commit ${r.rev} keeps its label because a baseline names it, though another ${r.rev} is stored.`);
  });

  const states = mine.length ? statesOf(local, mine) : undefined;
  if (!states) {
    // The unsaved records do not explain the unsaved design, so there is nothing to work it out from: ask.
    const { merged, conflicts } = merge({ committed: base.committed }, { committed: local.committed }, { committed: disk.committed }, choose);
    const history = [...mine.map((r, i) => ({ ...r, rev: labels[i] })), ...disk.history];
    return { merged: { ...work.merged, ...marks, committed: merged.committed, history }, conflicts: [...work.conflicts, ...conflicts], notes };
  }

  let committed = disk.committed;
  let history = disk.history;
  for (let i = mine.length - 1; i >= 0; i--) {
    const [from, to] = [states[mine.length - 1 - i], states[mine.length - i]];
    const parents = heads(history);
    const next = rebase(from, to, committed);
    const asMade = local === given && same(from, committed) && same(parents, mine[i].parents) && labels[i] === mine[i].rev;
    history = [asMade ? mine[i] : { ...mine[i], rev: labels[i], format: FORM, parents, changes: diff(committed, next), design: designSum(next) }, ...history];
    committed = next;
  }
  const merged: Project = { ...work.merged, ...marks, history, committed };
  const overruled = work.conflicts.filter((c) => choose[conflictId(c)] === 'disk' && !same(valueAt(committed, c.path), valueAt(disk.committed, c.path)));
  if (overruled.length) notes.push('You kept a stored value over one you had committed. It is now a pending change, to commit with a message.');
  return { merged, conflicts: work.conflicts, notes };
}

/** Records that were in one version of the history and are not in the next, by label. */
export const missingFrom = (before: Revision[], after: Revision[]): string[] => {
  const have = new Set(after.map(identityOf));
  return before.filter((r) => !have.has(identityOf(r))).map((r) => labelOf(before, r));
};
