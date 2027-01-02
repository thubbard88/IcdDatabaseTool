import { blockRules } from '../../../core/checks/blocks';
import { chartRules } from '../../../core/checks/charts';
import { logicRules } from '../../../core/checks/logic';
import type { Project } from '../../../core/model/types';

/** What the checks say of blocks, charts and logic diagrams, as sentences. */
const said = (p: Project): string[] => [...blockRules, ...chartRules, ...logicRules]
  .flatMap((rule) => (rule.applies?.({ p }) === false ? [] : rule.check({ p } as Parameters<typeof rule.check>[0]).findings ?? []))
  .map((f) => f.text);

/** What is wrong after a change and was not before it. */
export function newlyWrong(before: Project, after: Project): string[] {
  const had = new Set(said(before));
  return [...new Set(said(after).filter((text) => !had.has(text)))];
}
