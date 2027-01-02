import type { BlockSettings } from '../model/types';
import { plural } from '../routing';
import { idleEntries, type RequirementList, type Rules } from './list';
import type { Problem } from './types';

/**
 * What came of reading the requirement files that a project names (#444). The files are read by the host and by the command
 * line (storage/requirementFiles.ts). Here is what both say about them.
 */
export interface RequirementRead {
  /** Absent: no file was read, so nothing is assessed against the files. */
  list?: RequirementList;
  /** The files that were read, relative to the project folder, with /. */
  files: string[];
  /** When they were read, as an ISO time. Absent: they cannot be read at all. */
  at?: string;
  /** Why there is nothing to read from. */
  missing?: string;
  /** Everything that was not read or is doubtful. `list.problems` is the same. An empty `file` means the setting. */
  problems: Problem[];
  /** Something that the setting names was not read: the list can lack requirements. */
  incomplete: boolean;
}

export const rulesOf = (s: BlockSettings): Rules => ({
  level: s.requirementLevels ?? { by: 'id', high: [], low: [] }, retired: s.retiredStatuses ?? [], requirementBlocks: s.requirementBlocks ?? [],
});

const NAMED = 5;

/** What the level rule leaves open: entries that fit nothing, and requirements without a level. */
export function levelProblems(list: RequirementList, rules: Rules): Problem[] {
  if (!list.requirements.length) return [];
  const say = (text: string): Problem => ({ file: '', line: 0, text });
  const idle = idleEntries(rules.level, list.requirements).map((e) => say(
    `The level rule has the entry "${e}", and it fits no requirement in the list.${rules.level.by === 'id' && e.includes('*') ? ' An entry is the start of an ID: * has no meaning in it.' : ''}`,
  ));
  const without = list.requirements.filter((r) => !r.levels.length);
  if (!without.length) return idle;
  const first = without.slice(0, NAMED).map((r) => r.id).join(', ');
  return [...idle, say(`${plural(without.length, 'requirement')} ${without.length === 1 ? 'has' : 'have'} no level, as neither the file nor the level rule says it: ${first}${without.length > NAMED ? ` and ${without.length - NAMED} more` : ''}.`)];
}
