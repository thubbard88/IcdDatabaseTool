import { againstList, requirementRows, type AgainstList, type RequirementRow } from '../../core/blocks/requirements';
import { blockPath, blocksOf } from '../../core/blocks/find';
import type { Project } from '../../core/model/types';
import type { Target } from '../../core/places';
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
  if (!r.listed) return 'not in the files that were read';
  if (r.missing!.length) return r.missing!.map((x) => NEEDS[x]).join(' and ');
  // A block has it, and nobody can say whether as what it is.
  return r.levels.length ? 'nothing' : 'not known, as the files do not say its level';
}

const LEVELS = ['all', 'high', 'low', 'unknown'] as const satisfies ('all' | Level | 'unknown')[];
const MISSING = ['all', 'any', 'owner', 'allocation', 'unlisted'] as const;
export type LevelFilter = (typeof LEVELS)[number];
export type MissingFilter = (typeof MISSING)[number];
export interface Filter { level: LevelFilter; missing: MissingFilter; search: string }
/** The filters, and the page, counted from 0. */
export type View = Filter & { page: number };

/** The view that an address names. What it says wrongly counts as not said. */
export function viewIn(t: Target | undefined): View {
  const page = /^\d{1,6}$/.test(t?.page ?? '') ? Number(t!.page) : 1;
  return { level: LEVELS.find((x) => x === t?.level) ?? 'all', missing: MISSING.find((x) => x === t?.missing) ?? 'all', search: t?.search ?? '', page: Math.max(0, page - 1) };
}

/** The address of a view. What is as at the start is left out. */
export const targetOf = ({ level, missing, search, page }: View): Target => ({
  tab: 'blocks', ...(level !== 'all' && { level }), ...(missing !== 'all' && { missing }), ...(search && { search }), ...(page > 0 && { page: String(page + 1) }),
});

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
