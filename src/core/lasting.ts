import type { Disposition, Project } from './model/types';
import { editRecords } from './editRecords';
import { allRevisions, type AnyRevision } from './instances/edit';
import { same } from './diff';
import { withMarks } from './people';
import { canonical } from './sha256';

/* A commit and a release, of the project or of revisions, are stored at once, with the edits that are there, and are no edit themselves: Undo and Discard changes do not reach them. */

/** What is stored at once, and is no edit. */
export type Act = 'commit' | 'release' | 'revision';
/** "Nothing was committed." */
export const NOT_DONE: Record<Act, string> = { commit: 'Nothing was committed.', release: 'Nothing was released.', revision: 'Nothing was released.' };
export const UNSURE: Record<Act, string> = { commit: 'It is not known whether the commit was stored.', release: 'It is not known whether the release was stored.', revision: 'It is not known whether the release was stored.' };
/** Where to look for one that may have been stored. */
export const LOOK_IN: Record<Act, string> = { commit: 'history', release: 'list of baselines', revision: 'list of revisions' };

/** Whether the message being written went with a commit that is stored since. One typed after it is for the next. */
const isUsed = (stored: Project, edited: Project) => stored.history.length > edited.history.length && edited.commitDraft.trim() === stored.history[0].message;
/** Edits without such a message. It would be taken for an edit, or for a conflict with one's own commit. */
export const withoutUsed = (stored: Project, edited: Project): Project => (isUsed(stored, edited) ? { ...edited, commitDraft: stored.commitDraft } : edited);

/**
 * The edited project with every revision that is released in `stored` as it is there. A release is not taken back, and
 * what it holds is not changed: the store refuses such an edit while the release is being stored, see `releasingChange`.
 */
function withReleases(stored: Project, edited: Project): Project {
  if (!stored.records || !edited.records) return edited;
  const final = new Map<string, AnyRevision>(allRevisions(stored.records).filter((r) => r.state === 'released').map((r) => [r.id, r]));
  const behind = (r: AnyRevision) => final.has(r.id) && canonical(final.get(r.id)) !== canonical(r);
  if (!allRevisions(edited.records).some(behind)) return edited;
  const as = <T extends { revisions: AnyRevision[] }>(owners: T[]) => owners.map((x) => ({ ...x, revisions: x.revisions.map((r) => (behind(r) ? final.get(r.id)! : r)) }));
  return editRecords(edited, (d) => ({ design: { ...d, definitions: as(d.definitions) as typeof d.definitions, interfaces: as(d.interfaces) as typeof d.interfaces }, problems: [], notes: [] })).project;
}

/** An edited project that was made without knowing of a commit or a release, with what is stored now under it. The edits stay edits. */
export function onTopOf(stored: Project, edited: Project): Project {
  const { committed, history, baselines, baseline, baselineLabel, nextRelease } = stored;
  return withMarks({ ...withReleases(stored, withoutUsed(stored, edited)), committed, history, baselines, baseline, baselineLabel, nextRelease }, stored.lastChanged);
}

/**
 * Parts in which only the server writes down what people of a governed project approved, released and set as rules. A save
 * never changes them there, and nobody who edits the design has to look at them first.
 */
const WRITTEN_DOWN = ['approvals', 'approvalRecords', 'missingApprovals', 'releasePolicy', 'selfApproval', 'baselines', 'baseline', 'baselineLabel', 'nextRelease'] as const;

/** Whether somebody else only approved or released, or changed the rules: `now` is `was` in all that people edit and commit, accepted warnings included. */
export function onlyWrittenDown(was: Project, now: Project): boolean {
  const others = [...new Set([...Object.keys(was), ...Object.keys(now)])].filter((k) => !(WRITTEN_DOWN as readonly string[]).includes(k)) as (keyof Project)[];
  return others.every((k) => was[k] === now[k] || alike(was[k], now[k]));
}

/** Parts in which a person says something about exactly the project that they see: a commit, a release, an approval, an accepted warning. */
const DECIDED = ['history', 'baselines', 'baseline', 'baselineLabel', 'approvalRecords', 'dispositions'] as const;

/** Whether these edits hold a decision. It counts for the project that was on screen, so it is not put on top of somebody else's work without a look. */
export const holdsDecision = (was: Project, edited: Project): boolean => DECIDED.some((k) => !same(was[k], edited[k]));

/** An edited project that rests on `was`, with what was written down since. Everything else stays the same object. */
export function withWrittenDown(stored: Project, was: Project, edited: Project): Project {
  const next = { ...edited };
  for (const k of WRITTEN_DOWN) if (alike(was[k], edited[k])) Object.assign(next, { [k]: stored[k] });
  return next;
}

const alike = (a: unknown, b: unknown) => canonical(a ?? null) === canonical(b ?? null);
/** Parts of which the server of a governed project writes one, and which can hold an edit in any other project. */
const EITHER = ['approvals', 'approvalRecords', 'missingApprovals', 'releasePolicy', 'selfApproval', 'nextRelease'] as const;

/**
 * An edited project that rests on `was`, with `stored` under it, which is `was` with what the server of a governed project
 * made of it: another name and time for a commit, an approval, a release. Nobody else changed anything, so there is nothing
 * to ask and nothing to say, and the edits stay edits.
 */
export function overServer(stored: Project, was: Project, edited: Project): Project {
  const { committed, history, baselines, baseline, baselineLabel } = stored;
  const next: Project = { ...edited, committed, history, baselines, baseline, baselineLabel };
  for (const k of EITHER) if (alike(was[k], edited[k])) Object.assign(next, { [k]: stored[k] });
  const by = (p: Project) => new Map((p.dispositions ?? []).map((d) => [d.finding, d]));
  const [before, mine, now] = [by(was), by(edited), by(stored)];
  const untouched = (finding: string) => alike(before.get(finding), mine.get(finding));
  const decisions = [...new Set([...now.keys(), ...mine.keys()])].map((f) => (untouched(f) ? now : mine).get(f)).filter((d): d is Disposition => !!d);
  if (!alike(decisions, edited.dispositions ?? [])) next.dispositions = decisions;
  return withMarks(next, stored.lastChanged);
}
