import { stored as inStoredForm } from '../../core/stored/names';
import { keptDesign } from '../../core/stored/records';
import type { Baseline, Project } from '../../core/model/types';
import { approvalStates } from '../../core/approvals';
import { baselineDesign, candidateOf, labelProblem, release, type Blocker, type Candidate } from '../../core/baselines';
import { compareDesigns, discardChanges, pendingChanges, type ChangedItem } from '../../core/changes';
import type { StructMode } from '../../core/codegen';
import { changeId, diff } from '../../core/diff';
import { isAboutCoverage, sortFindings } from '../../core/dispositions';
import { missingRequired, releaseFiles, withRequired, type AlsoMake, type ReleaseFile } from '../../core/releaseFiles';
import { DEFAULT_CODEC } from '../../core/codec/cCodec';
import type { FileKind } from '../../core/releasePolicy';
import { applyReviewed, statesOf, type Applied, type Confirmed as ConfirmedSteps, type Problem, type Step, type StepState, type Verdict } from './guided/steps';
import { workingRevisionsInUse } from '../../core/instances/decisions';
import { reachOf } from '../../core/instances/preview';
import { usesInstances } from '../../core/instances/shown';
import { definitionRevision, interfaceRevision } from '../../core/instances/values';
import { nameProblem } from '../../core/people';
import { plural } from '../../core/routing';
import { checkStanding } from '../../core/governed';
import type { Governed } from '../../core/model/governed';
import type { Reason } from '../../core/model/evaluation';
import { once } from '../../core/once';
import { releaseNow, type ReleaseNow } from '../../core/releaseNow';
import { checksum } from '../../core/sha256';
import { checksOf } from '../../core/shared';

/**
 * The guided release. It decides nothing about releases itself: what blocks one, which approvals count and what is frozen
 * all come from baselines.ts, approvals.ts and the checks. What it adds is that one exact content is reviewed from the first
 * step to the last. When the committed design becomes another one, the review stops; it never goes on with that one unasked.
 */

export type StepId = 1 | 2 | 3 | 4;
export const STEPS: Step<StepId>[] = [{ id: 1, label: 'Candidate' }, { id: 2, label: 'Assessment' }, { id: 3, label: 'Approvals' }, { id: 4, label: 'Review and release' }];

export interface ReleaseDraft extends AlsoMake {
  /** What is being reviewed. Only `takeCandidate` changes it. */
  candidate: Candidate;
  /** Label of the baseline to compare with, or '' for none. */
  against: string;
  label: string;
  /** Who releases it, as typed. Not used once the editor knows the name. */
  by: string;
  /** Keys of the files that are not wanted. See releaseFiles.ts. */
  off: string[];
  /** What the structs in the headers hold. */
  mode: StructMode;
  /** No wire codecs, although the release policy asks for some. `simulink` and `simulation` say that with `false`. */
  noCodecs?: true;
  /** The first step was finished, so there is something to come back to. */
  begun?: boolean;
}
export type Confirmed = ConfirmedSteps<StepId>;

export const newRelease = (p: Project): ReleaseDraft => ({
  candidate: candidateOf(p), against: p.baseline && baselineDesign(p, p.baseline) ? p.baseline : '', label: p.nextRelease, by: '', off: [], mode: 'values',
});

export const sameCandidate = (a: Candidate, b: Candidate) => a.revision === b.revision && a.checksum === b.checksum;
/** The project without what is not committed. Only that can be released, so only that is shown and compared in a review. */
export const committedView = once((p: Project): Project => { const open = pendingChanges(p); return open.length ? discardChanges(p, open.map(changeId)) : p; });

/** Goes on with the design that is committed now. What was entered stays. */
export const takeCandidate = (p: Project, d: ReleaseDraft): ReleaseDraft => ({ ...d, candidate: candidateOf(p) });

export const movedText = (p: Project, d: ReleaseDraft): string | undefined => {
  const now = candidateOf(p);
  if (sameCandidate(now, d.candidate)) return undefined;
  const what = now.revision === d.candidate.revision ? `${now.revision} has other content now` : `the committed design is now ${now.revision}`;
  return `This review is of ${d.candidate.revision}, and ${what}.`;
};

/** The problems of the first step that the notice above every step says, so that they are not said twice. */
export const NOTICED = ['candidate', 'pending'];

/** What stands in the way of releasing what is under review. What is not committed is one thing in the way, and changes none of the others. */
export function reviewedNow(p: Project, saved: Project, governed?: Governed): ReleaseNow {
  const now = releaseNow(p, saved, governed);
  const view = committedView(p);
  // By a release policy only the committed design is judged anyway. Without one the errors are those of the working copy.
  if (now.evaluation || view === p) return now;
  return { blockers: [...releaseNow(view, saved, governed).blockers.filter((b) => b.kind === 'errors'), ...now.blockers.filter((b) => b.kind !== 'errors')] };
}

/** What is kept besides the project and concerns a release. */
export interface Around {
  saved: Project;
  /** Values that someone else saved differently, not settled yet. */
  conflicts: number;
  /** The name the editor knows. In a governed project the account. */
  user?: string;
  /** The server says which approvals are missing and how the second check stands, not the records in the file. */
  governed?: Governed;
}
export const releasedBy = (d: ReleaseDraft, at: Pick<Around, 'user'>) => at.user ?? d.by;

export function problemsByStep(p: Project, d: ReleaseDraft, at: Around): Partial<Record<StepId, Problem[]>> {
  const one: Problem[] = [];
  const moved = movedText(p, d);
  if (moved) one.push({ field: 'candidate', text: `${moved} Review the design as it is now.` });
  if (at.conflicts) one.push({ text: `Someone else saved other values for ${plural(at.conflicts, 'edit')} of yours. Settle that in the bar at the top first.` });
  for (const b of releaseNow(p, at.saved, at.governed).blockers) {
    if (b.kind === 'pending') one.push({ field: 'pending', text: `There ${b.text.startsWith('1 ') ? 'is' : 'are'} ${b.text}. Commit or discard first, so that what is reviewed is what is released.` });
    if (b.kind === 'empty') one.push({ text: 'Nothing has been committed yet, so there is nothing to release.' });
    if (b.kind === 'same') one.push({ text: `N${b.text.slice(1)}, so there is nothing to release.` });
  }
  const label = labelProblem(p, d.label);
  if (label) one.push({ field: 'label', text: label });
  const by = releasedBy(d, at);
  const name = by.trim() ? nameProblem(by) : 'Say who is releasing it.';
  if (name) one.push({ field: 'by', text: name });
  return { 1: one };
}

/** What a step was decided on. The content comes with each of them: a result for other content is no result. */
function inputs(live: Project, d: ReleaseDraft, step: StepId): Record<string, string> {
  const p = committedView(live);
  const now = candidateOf(p);
  const design = { 'the committed design': `${now.revision} ${now.checksum}` };
  switch (step) {
    case 1: return { ...design, 'the baseline to compare with': d.against };
    case 2: {
      const report = checksOf(p);
      const { open, accepted } = sortFindings(report, p.dispositions);
      return {
        ...design, 'the open findings': checksum(open.map((f) => [f.id, f.evidence])), 'the accepted warnings': checksum(accepted.map((a) => [a.finding.id, a.decision.evidence, a.decision.reason])),
        'what is not assessed': checksum(report.unassessed.map((u) => [u.item, u.text])),
        // What was lost follows from the design and the baseline, so only the decisions are looked at besides.
        'the baseline to compare with': d.against, 'what was decided about lost coverage': checksum((p.dispositions ?? []).filter((x) => isAboutCoverage(x.finding)).map((x) => [x.finding, x.evidence, x.reason])),
      };
    }
    case 3: return { ...design, 'the approvals': checksum(approvalStates(p).filter((s) => s.asked).map((s) => [s.role, s.current?.name, s.current?.date])), 'the rule on missing approvals': p.missingApprovals ?? 'warn' };
    case 4: return {};
  }
}
export const confirmRelease = (p: Project, d: ReleaseDraft, step: StepId, so: Confirmed): Confirmed => ({ ...so, [step]: inputs(p, d, step) });
/** `blockers`: a step in which one of them is settled says so, whether it was finished or not. */
export function releaseStates(p: Project, d: ReleaseDraft, so: Confirmed, problems: Partial<Record<StepId, Problem[]>>, blockers: Blocker[] = []): Record<StepId, StepState> {
  const states = statesOf(STEPS, so, (step) => inputs(p, d, step), problems);
  for (const b of blockers) states[STEP_OF[b.kind]].holds = 'Blocks the release';
  return states;
}

/** Checked again against another version of the project. The candidate stays what it was, whatever is committed there. */
export function rebaseRelease(p: Project, d: ReleaseDraft): { draft: ReleaseDraft; notes: string[] } {
  const notes: string[] = [];
  const gone = d.against !== '' && !p.baselines.some((b) => b.label === d.against);
  if (gone) notes.push(`Baseline ${d.against} is not in the project any more, so nothing is compared with it.`);
  return { draft: gone ? { ...d, against: '' } : d, notes };
}

/** What is made besides, as was chosen. Without a choice it is what the release policy asks for. */
function asked({ noCodecs, codecs: chosen, simulink, simulation }: ReleaseDraft, required: readonly FileKind[]): AlsoMake {
  const [c, python, wireshark] = (['c-codecs', 'python-codecs', 'wireshark'] as const).map((k) => required.includes(k));
  const codecs = noCodecs ? undefined : c || python || wireshark ? { ...DEFAULT_CODEC, ...(python ? { python } : {}), ...(wireshark ? { wireshark } : {}), ...chosen } : chosen;
  return { codecs, simulink: (simulink ?? required.includes('simulink')) || undefined, simulation: (simulation ?? required.includes('simulation')) || undefined };
}

/**
 * The files of a release as the draft has them. The release policy asks that the release can give its files, which is judged
 * without writing them. So they are chosen to begin with, and can be left out. `options` and `off` are what it is written with.
 */
export function filesOf(b: Baseline, d: ReleaseDraft): { files: ReleaseFile[]; off: string[]; required: readonly FileKind[]; options: ReleaseDraft } {
  const required = b.policy?.effective.files ?? [];
  const options = { ...d, ...asked(d, required) };
  const files = releaseFiles(b, d.mode, options);
  return { files, off: d.off, required, options };
}

/** What the release policy asks for and `written` says is not there, by its title. Files of a kind that was not chosen at all are named too. */
export function notWritten(b: Baseline, d: ReleaseDraft, written: (key: string) => boolean): string[] {
  const required = b.policy?.effective.files ?? [];
  if (!required.length) return [];
  return missingRequired(releaseFiles(b, d.mode, withRequired(filesOf(b, d).options, required)), required, (f) => (written(f.key) ? undefined : 'left out')).map((x) => x.item);
}

export interface WorkingRevision {
  id: string;
  /** "AirData_Status 1.3" */
  name: string;
  kind: 'Description' | 'Message definition';
  installations: number;
  /** Working revisions that this one names, which have to be released before it or with it. */
  needs: string[];
}
/**
 * Revisions that LRUs use and that can still change. They only warn: a baseline holds an exact copy of them. None for a
 * project where every message has a definition of its own and there is no interface, as nobody there works with revisions.
 */
export function workingRevisions(p: Project): WorkingRevision[] {
  const d = keptDesign(p);
  if (!usesInstances(d)) return [];
  const used = workingRevisionsInUse(d).revisions;
  const working = (ids: string[]) => [...new Set(ids)].filter((id) => definitionRevision(d, id)?.state === 'working');
  const all = used.map((id): WorkingRevision => {
    const own = interfaceRevision(d, id);
    const r = own ?? definitionRevision(d, id)!;
    return { id, name: `${r.name} ${r.label}`, kind: own ? 'Description' : 'Message definition', installations: reachOf(d, id).installations.length, needs: own ? working([...own.outputs.map((o) => o.definition), ...own.inputs.flatMap((i) => i.accepts)]) : [] };
  });
  return [...all.filter((x) => x.kind === 'Description'), ...all.filter((x) => x.kind !== 'Description').sort((a, b) => b.installations - a.installations)];
}

/** Where each kind of blocker is settled. */
export const STEP_OF: Record<Blocker['kind'], StepId> = { errors: 2, pending: 1, empty: 1, same: 1, approvals: 3, policy: 2, recheck: 3 };
/** The same for one reason. A policy or an old release that is not in order is shown with the assessment. */
export const stepOfReason = (r: Pick<Reason, 'key' | 'rule'>): StepId => (r.rule === 'approvals' || r.rule === 'recheck' ? 3 : ['pending', 'empty', 'same'].some((k) => r.key === `standing:${k}`) ? 1 : 2);
const SAY: Record<Blocker['kind'], (text: string) => string> = {
  errors: (t) => `${t} open. An error always blocks a release.`, pending: (t) => `${t}.`, empty: (t) => `There is ${t}.`, same: (t) => `${t}.`,
  approvals: (t) => `${t}. This project blocks a release while one is missing.`, policy: (t) => `Blocked by ${t}.`, recheck: (t) => `Blocked by ${t}.`,
};
const capital = (s: string) => s[0].toUpperCase() + s.slice(1);

export interface ReleaseReview extends Verdict<StepId> {
  /** What would be frozen. Absent while something other than an approval of a governed project blocks it. */
  baseline?: Baseline;
}

/** Freezes the candidate, or says what stands in the way and at which step. */
export function reviewRelease(p: Project, d: ReleaseDraft, at: Around, now: string): ReleaseReview {
  const others = reviewedNow(p, at.saved, at.governed).blockers.filter((b) => STEP_OF[b.kind] !== 1);
  const says = at.governed?.check?.says;
  const blocking: ReleaseReview['blocking'] = [
    ...(problemsByStep(p, d, at)[1] ?? []).map((problem) => ({ step: 1 as const, problem })),
    ...others.map((b) => ({ step: STEP_OF[b.kind], problem: { text: b.kind === 'recheck' && says ? `The second check has not passed. ${says}` : capital(SAY[b.kind](b.text)) } })),
  ];
  // Where only the server waits for approvals, what would be frozen and its files can be looked at already.
  if (blocking.length && !(at.governed && blocking.length === 1 && others[0]?.kind === 'approvals')) return { candidate: p, blocking };
  const made = release(p, d.candidate, d.label, releasedBy(d, at), now, at.saved, { recheck: checkStanding(at.governed) });
  if (blocking.length) return { candidate: p, blocking, ...(made.error ? {} : { baseline: made.project.baselines[0] }) };
  return made.error ? { candidate: p, blocking: [{ step: 1, problem: { text: made.error } }] } : { candidate: made.project, blocking: [], baseline: made.project.baselines[0] };
}

export const applyRelease = (same: boolean, p: Project, d: ReleaseDraft, at: Around, now: string): Applied => applyReviewed(same, () => reviewRelease(p, d, at, now));

/** The release a draft has become, in a version of the project that holds it. */
export const releaseIn = (p: Project, d: ReleaseDraft): Baseline | undefined =>
  p.baselines.find((b) => b.label === d.label.trim() && b.revision === d.candidate.revision && b.checksum === d.candidate.checksum);

const OTHER: Record<string, string> = {
  history: 'commits', baselines: 'releases', approvals: 'the list of approvals asked for', approvalRecords: 'approvals given', dispositions: 'accepted warnings',
  missingApprovals: 'the rule on missing approvals', releasePolicy: 'the release policy', commitDraft: 'the commit message being written', library: 'the name this project exports libraries under',
  targets: 'software endpoints', signalBindings: 'signal bindings', configurations: 'configurations', symbolLists: 'lists of names',
  blockPlaces: 'the places of blocks', blockSettings: 'the settings of the software',
};
/** What a save would store: records of the design, and what else of the project is edited. */
export function unsavedEdits(p: Project, saved: Project): { items: ChangedItem[]; other: string[] } {
  if (p === saved) return { items: [], other: [] };
  const keys = new Set(diff(inStoredForm(saved), inStoredForm(p)).map((c) => c.path[0]));
  return { items: compareDesigns(saved, p), other: Object.entries(OTHER).filter(([k]) => keys.has(k)).map(([, text]) => text) };
}
