import { againstList, requirementRows, type AgainstList, type RequirementRow } from '../../core/blocks/requirements';
import { blockPath, blocksOf } from '../../core/blocks/find';
import type { Project } from '../../core/model/types';
import type { RequirementRead } from '../../core/requirementsList/report';
import type { Level } from '../../core/requirementsList/types';

/** What the screen Requirements lists of the requirements of blocks, and in which words. No React. */

/** Why nothing is held against the files, as far as the page knows it. */
function notRead(p: Project, read: RequirementRead | undefined): string {
  if (read?.missing) return read.missing;
  if (read) return 'No requirement file was read. The problems at the requirement files say why.';
  return p.blockSettings?.requirementFiles?.length
    ? 'The requirement files were not read. The editor reads them, for a project that is in a folder.'
    : 'The project names no requirement files.';
}

export interface Assessment {
  rows: RequirementRow[];
  /** `missing` says why nothing was assessed. */
  against: AgainstList;
}

export function assess(p: Project, read: RequirementRead | undefined): Assessment {
  const list = read?.list;
  const against = againstList(p, list);
  // A list without one requirement would make each ID "not in the files".
  const rows = requirementRows(p, list && (list.requirements.length || list.retired) ? list : undefined);
  return { rows, against: !list && !against.assessed && blocksOf(p).length ? { assessed: false, missing: notRead(p, read) } : against };
}

/** The levels of a row: as the files say, and else as the blocks have it. */
export const levelsOf = (r: RequirementRow): Level[] =>
  r.levels.length ? r.levels : [...(r.allocated.length ? ['high' as const] : []), ...(r.owners.length ? ['low' as const] : [])];

export function levelWords(r: RequirementRow): string {
  const levels = levelsOf(r);
  if (!levels.length) return 'not known';
  return `${levels.join(' and ')}${r.levels.length ? '' : ', as the blocks have it'}`;
}

const NEEDS = { owner: 'an owner', allocation: 'a block it is allocated to', block: 'a block' } as const;

export function missingWords(r: RequirementRow): string {
  if (r.listed === undefined) return 'not assessed';
  if (!r.listed) return 'it is not in the files';
  return r.missing!.length ? r.missing!.map((x) => NEEDS[x]).join(' and ') : 'nothing';
}

export type LevelFilter = 'all' | Level | 'unknown';
export type MissingFilter = 'all' | 'any' | 'owner' | 'allocation' | 'unlisted';
export interface Filter { level: LevelFilter; missing: MissingFilter; search: string }

export const EVERY: Filter = { level: 'all', missing: 'all', search: '' };

const fitsMissing = (r: RequirementRow, want: MissingFilter): boolean => {
  if (want === 'all') return true;
  if (want === 'unlisted') return r.listed === false;
  if (want === 'any') return r.listed === false || !!r.missing?.length;
  return !!r.missing?.includes(want);
};

/** Names of blocks by ID, for the search and the lists to choose from. */
export function blockNames(p: Project): Map<string, string> {
  return new Map(blocksOf(p).map((b) => [b.id, blockPath(p, b.id).join('.') || b.name]));
}

export function filtered(rows: RequirementRow[], { level, missing, search }: Filter, names: ReadonlyMap<string, string>): RequirementRow[] {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((r) => {
    if (level !== 'all' && (level === 'unknown' ? levelsOf(r).length : !levelsOf(r).includes(level))) return false;
    if (!fitsMissing(r, missing)) return false;
    if (!words.length) return true;
    const text = [r.id, r.title, ...[...r.owners, ...r.allocated].map((id) => names.get(id) ?? '')].join(' ').toLowerCase();
    return words.every((w) => text.includes(w));
  });
}
