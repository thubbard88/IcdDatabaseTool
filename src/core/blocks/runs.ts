import type { Design, Project } from '../model/types';
import { baselineDesign } from '../released';
import { executionChanges, type ExecutionChange } from './merged';

/** How the program of the software blocks runs, compared with the last baseline. */
export interface RunsSince {
  /** The label of the last baseline. Null when there is none. */
  base: string | null;
  /** False where there is no baseline, or it did not keep its content. */
  compared: boolean;
  changes: ExecutionChange[];
}

/**
 * What a release does to how the program runs. After a Git merge of two branches nothing is pending and nobody was asked, so this
 * goes by the last baseline and not by the last commit. Undefined in a project without blocks.
 */
export function runsSince(p: Project, released: Design = p.committed): RunsSince | undefined {
  const last = p.baselines[0];
  const before = last && baselineDesign(p, last.label);
  if (!released.blocks?.length && !before?.blocks?.length) return undefined;
  return { base: last?.label ?? null, compared: !!before, changes: before ? executionChanges(before, released) : [] };
}

/** What is said where there is no change to list. */
export const nothingListed = ({ base, compared }: RunsSince): string => (base === null ? 'There is no baseline yet, so there is nothing to compare with.'
  : compared ? `As in baseline ${base}.` : `Baseline ${base} did not keep its content, so there is nothing to compare with.`);
