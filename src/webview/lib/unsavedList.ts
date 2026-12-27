import { designOfStored, keptToShow } from '../../core/stored/records';
import type { Project } from '../../core/model/types';
import { clashWords, linesOf, namesFrom } from '../../core/changeLines';
import { compareDesigns, kindLabel, showValue } from '../../core/changes';
import { diff } from '../../core/diff';

/** Parts of a project that are not its design, and so not part of a comparison of designs. */
const BESIDE = ['approvals', 'approvalRecords', 'baseline', 'baselineLabel', 'commitDraft', 'dispositions', 'library', 'missingApprovals', 'nextRelease', 'releasePolicy'];

/** What was edited since the last save, as text to keep or to type in again. */
export function unsavedList(saved: Project, working: Project): string {
  const [before, after] = [keptToShow(saved), keptToShow(working)];
  const [was, is] = [designOfStored(before), designOfStored(after)];
  const nameOf = namesFrom(was, is);
  const value = (v: string | undefined) => v ?? '(none)';
  const design = compareDesigns(was, is).flatMap((item) => item.rows.flatMap((row) => linesOf(row, nameOf)
    .map((l) => `${[kindLabel(item.collection), item.name, l.label].filter(Boolean).join(' › ')}: ${value(l.before)} -> ${value(l.after)}`)));
  const beside = BESIDE.flatMap((key) => diff((before as unknown as Record<string, unknown>)[key], (after as unknown as Record<string, unknown>)[key], [key])
    .map((c) => { const { label, text } = clashWords(c.path, nameOf); return `${label}: ${value(c.before === undefined ? undefined : text(c.before))} -> ${value(c.after === undefined ? undefined : showValue(c.after))}`; }));
  return ['Unsaved edits: each line is what was saved -> what it was changed to.', '', ...design, ...beside, ''].join('\n');
}
