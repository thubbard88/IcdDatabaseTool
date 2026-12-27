import type { Project, Signal } from '../../core/model/types';
import { availability, type Reason } from './eligibility';
import { choicesOf, missingOf, valueRowsOf, verdictOf, analogSlow, type Choice, type Missing } from './endToEndPath';
import type { ValueRow } from './delivered';
import type { Verdict } from './verdict';

/**
 * The paths by which one signal reaches, or should reach, one receiver (issue 327). Each row is a choice of the End to
 * end screen with what that screen shows of it: nothing is worked out here, ranked or chosen.
 */

export type Evidence = 'Calculated' | 'Estimated' | 'Missing';

export interface Compared {
  choice: Choice;
  values: ValueRow[];
  verdict: Verdict;
  evidence: Evidence;
  /** Why nothing brings it, as Receives says it, with the repair. */
  reasons: Reason[];
  /** What else is missing, where `reasons` does not say it. */
  missing: Missing[];
}

/** Whether the delay of a path is calculated, rests on an estimate, or lacks an input. */
export function evidenceOf(c: Choice): Evidence {
  const r = c.route?.result;
  return !r || r.status === 'incomplete' ? 'Missing' : r.byEstimate ? 'Estimated' : 'Calculated';
}

/** Empty where there is nothing to compare: a signal from one source has one column, which is the page itself. A lost path is always shown beside the one that works. */
export function comparedOf(p: Project, receiver: string, signal: Signal): Compared[] {
  const choices = choicesOf(p, receiver, signal.id).filter((c) => c.receiver === receiver);
  if (new Set(choices.map((c) => c.sender ?? c.message.id)).size < 2 && !choices.some((c) => c.lost)) return [];
  return choices.map((choice) => {
    const values = valueRowsOf(p, choice);
    const evidence = evidenceOf(choice);
    const reasons = choice.route ? [] : choice.lost ? choice.lost.reasons : availability(p, receiver, choice.message.id).reasons;
    return {
      choice, values, evidence, reasons, verdict: verdictOf(choice, values, analogSlow(p, choice)),
      missing: evidence === 'Missing' && !reasons.length ? missingOf(p, choice) : [],
    };
  });
}
