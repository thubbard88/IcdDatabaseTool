import { readCondition, type Condition } from './condition';
import { conditionProblems } from './conditionTypes';
import type { ChartPort } from './types';

/** Reads a condition and checks it against the ports of its block. No text is always true (R9). Each problem is a whole sentence. */
export function parseCondition(text: string | undefined, ports: readonly ChartPort[]): { value: Condition } | { problems: string[] } {
  const read = readCondition(text ?? '');
  if ('problem' in read) return { problems: [read.problem.text] };
  const problems = conditionProblems(read.value, ports);
  return problems.length ? { problems } : read;
}
