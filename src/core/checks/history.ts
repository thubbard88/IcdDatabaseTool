import type { Project } from '../model/types';
import { historySteps, longHistory, type HistoryProblem } from '../commits';
import { sumLater, type Bytes } from '../sha256';
import { finding, rule } from './rule';

/** How far the check of a history has come. */
interface Course {
  /** None once it is done: they hold on to texts of the whole design. */
  steps?: ReturnType<typeof historySteps>;
  /** The text it stopped at, and its checksum once somebody has worked that out. */
  asked?: { pieces: string[]; sum?: string };
  bytes?: Bytes;
  problems?: HistoryProblem[];
}

/** The checks run on every edit, but the history only changes with a commit. */
/** By both, so that two who ask in turn about different histories of one committed design do not start each other over. */
const histories = new WeakMap<Project['committed'], WeakMap<Project['history'], Course>>();

/** Does the next part of checking the history. True once all of it is done. Whoever asks next goes on from there. */
export function stepHistory(p: Project): boolean {
  let of = histories.get(p.committed);
  if (!of) histories.set(p.committed, of = new WeakMap());
  let at = of.get(p.history);
  if (!at) of.set(p.history, at = { steps: historySteps(p) });
  if (at.problems) return true;
  try {
    const { done, value } = at.steps!.next(at.asked?.sum);
    at.asked = undefined;
    if (done) { at.problems = value; at.steps = undefined; at.bytes = undefined; }
    else if (value !== undefined) at.asked = { pieces: value };
  } catch (e) {
    // What is left of it would say that nothing is wrong.
    of.delete(p.history);
    throw e;
  }
  return !!at.problems;
}

/**
 * Has the checksum that the next part needs worked out beside everything else, where there is a way to. Ends when the next
 * part can use it, or has to do it by itself. Whoever cannot wait goes on with `stepHistory` meanwhile, and nothing is lost.
 */
export function historySum(p: Project): Promise<void> | undefined {
  const at = histories.get(p.committed)?.get(p.history);
  const asked = at?.asked;
  return asked && sumLater(asked.pieces, (at.bytes ??= new Map()))?.then((sum) => { asked.sum = sum; }, () => {});
}

/** What is wrong with the history, all of it, worked out once for each commit. */
export function checkedHistory(p: Project): HistoryProblem[] {
  while (!stepHistory(p));
  return histories.get(p.committed)!.get(p.history)!.problems!;
}

/** Whether checking the history takes long enough to be felt, and is not done yet. */
export function historyWaits(p: Project): boolean {
  return !histories.get(p.committed)?.get(p.history)?.problems && longHistory(p);
}

export const history = rule({
  id: 'history', says: 'The commit history explains the committed design',
  // Commits made before their changes were recorded have nothing to compare.
  applies: ({ p }) => p.history.some((h) => h.changes),
  check: ({ p }) => ({ findings: checkedHistory(p).map(({ about, text }) => finding('history', about, { item: 'Commit history', level: 'Warning', text, where: 'changes', devices: [] })) }),
});
