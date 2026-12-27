import type { Project } from '../../../core/model/types';

/** What every guided workflow has in common: steps that are finished one after the other, and one edit at the end. */

/** A reason a step is not finished. `field` is the control that mends it. */
export interface Problem {
  field?: string;
  text: string;
}

export interface Step<S extends number> {
  id: S;
  label: string;
}

/** What each finished step was decided on: a name for the reader, and the value at that moment. */
export type Confirmed<S extends number> = Partial<Record<S, Record<string, string>>>;

export interface StepState {
  /** Finished, and nothing it rests on has changed since. */
  done: boolean;
  /** Every step before it is finished. */
  open: boolean;
  /** What changed since the step was finished. */
  changed: string[];
  /** What in it still holds the whole thing up, said in the place of "Done". The steps after it can be looked at all the same. */
  holds?: string;
}

/** The last step is the review, which is never finished: it ends the draft. */
export const lastStep = <S extends number>(steps: Step<S>[]): S => steps[steps.length - 1].id;

export function statesOf<S extends number>(steps: Step<S>[], so: Confirmed<S>, inputs: (step: S) => Record<string, string>, problems: Partial<Record<S, Problem[]>>): Record<S, StepState> {
  const out = {} as Record<S, StepState>;
  let open = true;
  for (const { id } of steps) {
    const was = so[id];
    const now = was && inputs(id);
    const changed = was ? Object.keys(now!).filter((k) => now![k] !== was[k]) : [];
    const done: boolean = id !== lastStep(steps) && open && !!was && !changed.length && !problems[id]?.length;
    out[id] = { done, open, changed };
    open = open && done;
  }
  return out;
}

export type Refusal = 'changed' | 'blocked' | 'unaccepted';
export type Applied = { ok: true; project: Project } | { ok: false; why: Refusal; text: string };

/** What a review has to say for the draft to be applied or held back. */
export interface Verdict<S extends number> {
  /** The project as it would be. */
  candidate: Project;
  /** The draft cannot be applied while there are any. */
  blocking: { step: S; problem: Problem }[];
  /** Set when errors are left that someone has to accept knowingly. */
  evidence?: string;
}

/**
 * The changed project, worked out again from the project as it is at this moment; or why the draft cannot be applied to
 * it. `same` is whether that is still the project the draft was checked against. Never edits anything.
 */
export function applyReviewed<S extends number>(same: boolean, review: () => Verdict<S>, accepted?: string): Applied {
  if (!same) return { ok: false, why: 'changed', text: 'The project changed after this draft was checked. Nothing was applied. Check the draft against the project as it is now.' };
  const r = review();
  if (r.blocking.length) return { ok: false, why: 'blocked', text: `Nothing was applied. ${r.blocking[0].problem.text}` };
  if (r.evidence && r.evidence !== accepted) return { ok: false, why: 'unaccepted', text: 'Nothing was applied. Confirm the open errors first.' };
  return { ok: true, project: r.candidate };
}
