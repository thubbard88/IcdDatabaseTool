import type { RequirementList } from '../requirementsList/list';
import { patternParts } from '../requirementsList/pattern';
import type { Level, ListedRequirement } from '../requirementsList/types';
import type { BlockRequirement, BlockSettings, Project, SoftwareBlock } from '../model/types';
import { once } from '../once';
import { oneLine, webAddress } from '../requirementLinks';
import { alike } from '../stored/names';
import type { Result } from './edit';
import { blockById, blockPath, blocksOf } from './find';

/**
 * Requirements of blocks (#443, sections 3 and 8 of docs/design/software-blocks.md). They are not the requirements of
 * signals and messages: those are in core/requirements.ts and core/requirementLinks.ts.
 *
 * A block OWNS low-level requirements (`lowLevel`) and has high-level requirements ALLOCATED to it (`highLevel`). Each
 * low-level requirement has one owner. A high-level one can be allocated to any number of blocks. One ID can be both.
 * An ID is the same only when it is written the same, upper and lower case included, as in the requirement files.
 *
 * The list of requirements from files (#444) is read again each time and never stored. So it is a parameter here, and
 * what needs it says "not assessed" without it.
 */

const LIST = { low: 'lowLevel', high: 'highLevel' } as const satisfies Record<Level, keyof SoftwareBlock>;

/** By character code, as every list is sorted. */
const byCode = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const named = (p: Project, b: SoftwareBlock): string => blockPath(p, b.id).join('.') || b.name;
const entries = (b: SoftwareBlock, level: Level): BlockRequirement[] => b[LIST[level]] ?? [];
const has = (b: SoftwareBlock, level: Level, id: string): boolean => entries(b, level).some((r) => r.id === id);

/** Made once for all requirements, as there can be thousands of blocks. */
const ownersById = once((blocks: SoftwareBlock[]): Map<string, SoftwareBlock[]> => {
  const out = new Map<string, SoftwareBlock[]>();
  for (const b of [...blocks].sort((x, y) => byCode(x.id, y.id))) {
    for (const id of new Set(entries(b, 'low').map((r) => r.id))) {
      const held = out.get(id);
      if (held) held.push(b); else out.set(id, [b]);
    }
  }
  return out;
});

/** The blocks that own a low-level requirement, by ID of the block. More than one only after a Git merge. */
export const ownersOf = (p: Project, id: string): SoftwareBlock[] => ownersById(blocksOf(p)).get(id) ?? [];

/* ---------- Edits ---------- */

const refuse = (refused: string): Result => ({ refused });
const NO_BLOCK = 'That block is not there any more.';

/** The entry as it is stored, or a sentence that says why it cannot be. */
function stored({ id, title, url }: BlockRequirement): BlockRequirement | string {
  const key = oneLine(id);
  if (!key) return 'Enter the requirement ID.';
  // Exports write the IDs of requirements as one list.
  if (key.includes(';')) return 'Leave out the semicolon. Exports use it to separate IDs.';
  const address = url?.trim() ? webAddress(url) : undefined;
  if (url?.trim() && !address) return 'Enter a full web address that starts with https:// or http://.';
  const text = oneLine(title ?? '');
  return { id: key, ...(text && { title: text }), ...(address && { url: address }) };
}

/** The block with this list. Without an entry it has no list. The same block when nothing differs. */
function withList(b: SoftwareBlock, level: Level, list: BlockRequirement[]): SoftwareBlock {
  const next = [...list].sort((x, y) => byCode(x.id, y.id));
  if (alike(next, entries(b, level))) return b;
  const { [LIST[level]]: _old, ...rest } = b;
  return next.length ? { ...b, [LIST[level]]: next } : (rest as SoftwareBlock);
}

/** The project with these blocks in the place of those with the same object. The same project when none differs. */
function replaced(p: Project, to: ReadonlyMap<SoftwareBlock, SoftwareBlock>): Project {
  if ([...to].every(([was, is]) => was === is)) return p;
  return { ...p, blocks: blocksOf(p).map((b) => to.get(b) ?? b) as Project['blocks'] };
}

/**
 * Sets the lists of a block. A list that is not handed over stays, and one that is `undefined` or empty is taken away.
 * An entry that the block has already is taken as it is, also when it would be refused today.
 */
export function setRequirements(p: Project, blockId: string, change: { lowLevel?: BlockRequirement[]; highLevel?: BlockRequirement[] }): Result {
  const block = blockById(p, blockId);
  if (!block) return refuse(NO_BLOCK);
  let next = block;
  for (const level of ['low', 'high'] as const) {
    if (!(LIST[level] in change)) continue;
    const list: BlockRequirement[] = [];
    const seen = new Set<string>();
    for (const given of change[LIST[level]] ?? []) {
      const old = entries(block, level).find((r) => alike(r, given));
      const entry = old ?? stored(given);
      if (typeof entry === 'string') return refuse(entry);
      if (seen.has(entry.id)) return refuse(`${entry.id} is in the list twice.`);
      seen.add(entry.id);
      if (level === 'low' && !has(block, 'low', entry.id)) {
        const owner = ownersOf(p, entry.id).find((b) => b !== block);
        if (owner) return refuse(`Block ${named(p, owner)} owns ${entry.id} already. Each low-level requirement has one owner. Take it away there, or hand it over.`);
      }
      list.push(entry);
    }
    next = withList(next, level, list);
  }
  return { project: replaced(p, new Map([[block, next]])) };
}

/** Adds one entry, or changes the title and address of the one with this ID. A field that is not handed over stays. */
function add(p: Project, blockId: string, level: Level, requirement: BlockRequirement): Result {
  const block = blockById(p, blockId);
  if (!block) return refuse(NO_BLOCK);
  const id = oneLine(requirement.id);
  const old = entries(block, level).find((r) => r.id === id);
  // By ID, as a Git merge can leave one twice.
  const others = entries(block, level).filter((r) => r.id !== id);
  return setRequirements(p, blockId, { [LIST[level]]: [...others, { ...old, ...requirement, id }] });
}

/** Makes the block the owner of a low-level requirement. Refused when another block owns it. */
export const ownRequirement = (p: Project, blockId: string, requirement: BlockRequirement): Result => add(p, blockId, 'low', requirement);

/** Allocates a high-level requirement to the block. Other blocks can have it too. */
export const allocateRequirement = (p: Project, blockId: string, requirement: BlockRequirement): Result => add(p, blockId, 'high', requirement);

/** Takes a requirement away from a block: `low` what it owns, `high` what is allocated to it. */
export function removeRequirement(p: Project, blockId: string, level: Level, id: string): Result {
  const block = blockById(p, blockId);
  if (!block) return refuse(NO_BLOCK);
  return { project: replaced(p, new Map([[block, withList(block, level, entries(block, level).filter((r) => r.id !== id))]])) };
}

/** The settings of a project that say which requirement files are read, and how. */
export type RequirementSettings = Pick<BlockSettings, 'requirementFiles' | 'requirementLevels' | 'requirementBlocks' | 'retiredStatuses'>;

const entriesOf = (list: readonly string[] | undefined): string[] => [...new Set((list ?? []).map((x) => x.trim()).filter(Boolean))];

/**
 * Sets which requirement files are read, and how. Empty entries and entries that are there twice are left out, and a
 * list without an entry is taken away. The other settings of the software stay. The same project when nothing differs.
 * A new pattern that leads out of the project folder is refused. One that is stored already stays: nothing is read for it.
 */
export function setRequirementSettings(p: Project, change: RequirementSettings): Result {
  const { requirementFiles, requirementLevels, requirementBlocks, retiredStatuses, ...rest } = p.blockSettings ?? {};
  const files = entriesOf(change.requirementFiles);
  for (const file of files) {
    const parts = requirementFiles?.includes(file) ? [] : patternParts(file);
    if (typeof parts === 'string') return refuse(parts);
  }
  // The reader wants the names without the brackets that StrictDoc writes round them.
  const named = entriesOf(change.requirementBlocks?.map((x) => x.trim().replace(/^\[|\]$/g, '')));
  // Upper and lower case do not matter to the reader, so one status is there once.
  const retired = entriesOf(change.retiredStatuses).filter((x, i, all) => all.findIndex((y) => y.toLowerCase() === x.toLowerCase()) === i);
  const level = change.requirementLevels;
  const [high, low] = [entriesOf(level?.high), entriesOf(level?.low)];
  const next: BlockSettings = {
    ...rest,
    ...(files.length && { requirementFiles: files }),
    ...(named.length && { requirementBlocks: named }),
    // "By ID" with no entry is what is meant without the setting.
    ...(level && (high.length || low.length || level.by === 'file') && { requirementLevels: { by: level.by, high, low } }),
    ...(retired.length && { retiredStatuses: retired }),
  };
  if (alike(next, p.blockSettings ?? {})) return { project: p };
  if (Object.keys(next).length) return { project: { ...p, blockSettings: next } };
  const { blockSettings: _gone, ...project } = p;
  return { project: project as Project };
}

/**
 * Hands the ownership of a low-level requirement to another block, with its title and address. It is taken from every
 * block that owned it, so this also mends two owners after a Git merge.
 */
export function handOverRequirement(p: Project, id: string, toBlockId: string): Result {
  const to = blockById(p, toBlockId);
  if (!to) return refuse(NO_BLOCK);
  const owners = ownersOf(p, id);
  if (!owners.length) return refuse(`No block owns ${id}. There is nothing to hand over.`);
  const entry = entries(owners.includes(to) ? to : owners[0], 'low').find((r) => r.id === id)!;
  const changes = new Map(owners.map((b) => [b, withList(b, 'low', entries(b, 'low').filter((r) => r.id !== id))]));
  changes.set(to, owners.includes(to) ? to : withList(to, 'low', [...entries(to, 'low'), entry]));
  return { project: replaced(p, changes) };
}

/**
 * What loses its last block when `removeBlock` takes these blocks and those inside them: a low-level requirement its
 * owner, a high-level one its last allocation. Changes nothing. For the screen to show before blocks are removed.
 */
export function requirementsLost(p: Project, blockIds: string | readonly string[]): { id: string; level: Level; text: string }[] {
  const inside = new Set((typeof blockIds === 'string' ? [blockIds] : blockIds).filter((id) => blockById(p, id)));
  // A Set gives also what is added while it is gone through, and holds an ID once.
  for (const id of inside) for (const b of blocksOf(p)) if (b.parent === id) inside.add(b.id);
  return (['low', 'high'] as const).flatMap((level) => {
    const kept = new Set(blocksOf(p).filter((b) => !inside.has(b.id)).flatMap((b) => entries(b, level).map((r) => r.id)));
    const lost = new Set(blocksOf(p).filter((b) => inside.has(b.id)).flatMap((b) => entries(b, level).map((r) => r.id)).filter((id) => !kept.has(id)));
    return [...lost].sort(byCode).map((id) => ({ id, level, text: level === 'low' ? `The low-level requirement ${id} loses its owner.` : `The high-level requirement ${id} is allocated to no block any more.` }));
  });
}

/**
 * The requirements that the tests of a block are for: the low-level requirements that it owns, by ID. The harness (#437)
 * has one file of cases for each, and so knows which case belongs to which requirement.
 */
export function requirementsToTest(p: Project, blockId: string): BlockRequirement[] {
  const block = blockById(p, blockId);
  // A Git merge can leave one twice, and two files of cases cannot have one name. The first counts.
  return block ? entries(block, 'low').filter((r, i, all) => all.findIndex((x) => x.id === r.id) === i).sort((a, b) => byCode(a.id, b.id)) : [];
}

/* ---------- The table ---------- */

export interface RequirementRow {
  id: string;
  /** From the files where they give one, else as a block has it. Empty when neither does. */
  title: string;
  /** As a block has it. Open it only through `webAddress`. */
  url?: string;
  /** As the files say. Empty when they do not, or were not read: it is never guessed. */
  levels: Level[];
  /** IDs of the blocks that own it, and of those it is allocated to, by ID. */
  owners: string[];
  allocated: string[];
  /** Whether the files have it. Absent: the files were not read. */
  listed?: boolean;
  /**
   * What it still needs: an owner (low level), a block it is allocated to (high level), or a block of either sort when the
   * files do not say its level. Absent: not assessed, as the files were not read or do not have it.
   */
  missing?: ('owner' | 'allocation' | 'block')[];
}

/** The requirements of the files by ID. One that is there twice has the levels of both. */
function byId(list: RequirementList): Map<string, ListedRequirement> {
  const out = new Map<string, ListedRequirement>();
  for (const r of list.requirements) {
    const old = out.get(r.id);
    out.set(r.id, old ? { ...old, title: old.title || r.title, levels: (['high', 'low'] as const).filter((x) => old.levels.includes(x) || r.levels.includes(x)) } : r);
  }
  return out;
}

/** One row for each requirement that a block has or the files name, by ID. `list` is absent when the files were not read. */
export function requirementRows(p: Project, list?: RequirementList): RequirementRow[] {
  const listed = list && byId(list);
  const used = new Map<string, { owners: Set<string>; allocated: Set<string>; title: string; url?: string }>();
  for (const b of [...blocksOf(p)].sort((a, c) => byCode(a.id, c.id))) {
    for (const level of ['low', 'high'] as const) {
      for (const r of entries(b, level)) {
        const at = used.get(r.id) ?? { owners: new Set<string>(), allocated: new Set<string>(), title: '' };
        used.set(r.id, at);
        (level === 'low' ? at.owners : at.allocated).add(b.id);
        at.title ||= r.title ?? '';
        at.url ??= r.url;
      }
    }
  }
  return [...new Set([...used.keys(), ...(listed?.keys() ?? [])])].sort(byCode).map((id) => {
    const at = used.get(id);
    const file = listed?.get(id);
    const owners = [...(at?.owners ?? [])];
    const allocated = [...(at?.allocated ?? [])];
    const row: RequirementRow = { id, title: file?.title || at?.title || '', ...(at?.url !== undefined && { url: at.url }), levels: file?.levels ?? [], owners, allocated };
    if (!listed) return row;
    if (!file) return { ...row, listed: false };
    const missing: NonNullable<RequirementRow['missing']> = [];
    if (file.levels.includes('low') && !owners.length) missing.push('owner');
    if (file.levels.includes('high') && !allocated.length) missing.push('allocation');
    if (!file.levels.length && !owners.length && !allocated.length) missing.push('block');
    return { ...row, listed: true, missing };
  });
}

/* ---------- Against the files ---------- */

/** One requirement that does not fit the files. `blocks` are the IDs of the blocks that have it. */
export interface ListFinding {
  kind: 'uncovered' | 'unknown' | 'level';
  id: string;
  text: string;
  blocks: string[];
}
export type AgainstList =
  | { assessed: false; missing: string }
  /** `unsure` is there when the files had problems: then no finding does not mean that all fits. */
  | { assessed: true; findings: ListFinding[]; unsure?: string };

/**
 * Holds the blocks against the requirements of the files: what no block has, an ID that the files do not have, and a
 * level that differs. One finding at most for each requirement. It is not one of the checks, as their findings must be
 * the same on every computer, and it never holds back a release.
 */
export function againstList(p: Project, list?: RequirementList): AgainstList {
  if (!blocksOf(p).length) return { assessed: false, missing: 'The project has no blocks.' };
  if (!list) return { assessed: false, missing: 'The requirement files were not read.' };
  if (!list.requirements.length && !list.retired) return { assessed: false, missing: 'The requirement files that were read have no requirement.' };

  const rows = requirementRows(p, list);
  /** By the ID in lower case: what the files have. An ID that differs only in case is most likely a slip. */
  const written = new Map(rows.filter((r) => r.listed).map((r) => [r.id.toLowerCase(), r.id]));
  const slips = new Set(rows.filter((r) => !r.listed).flatMap((r) => written.get(r.id.toLowerCase()) ?? []));
  // One entry can stand for many that are not listed.
  const count = list.problems.reduce((n, x) => n + (x.more ?? 1), 0);
  const findings = rows.flatMap((row): ListFinding[] => {
    const blocks = [...new Set([...row.owners, ...row.allocated])].sort(byCode);
    const names = (ids: string[]) => ids.map((id) => named(p, blockById(p, id)!)).join(', ');
    const found = (kind: ListFinding['kind'], text: string): ListFinding[] => [{ kind, id: row.id, text, blocks }];
    const where = `${blocks.length === 1 ? 'Block' : 'Blocks'} ${names(blocks)}`;
    if (!row.listed) {
      const right = written.get(row.id.toLowerCase());
      if (right !== undefined) return found('unknown', `The requirement files write ${row.id} as ${right}, and upper and lower case count. Correct the ID at ${where[0].toLowerCase()}${where.slice(1)}.`);
      return found('unknown', `${row.id} is not in the requirement files that were read${list.retired ? ', or it is retired there' : ''}. ${where} ${blocks.length === 1 ? 'has' : 'have'} it. ${count ? 'The files have problems, so it may be in a part that was not read. Look at those first.' : 'Correct the ID, or take it away there.'}`);
    }
    const level = row.levels.join(' and ');
    // A block has it in the list of a level that the files do not give it.
    const wrong = row.levels.length === 1 && (row.levels[0] === 'high' ? row.owners.length : row.allocated.length);
    if (wrong) {
      return found('level', row.levels[0] === 'high'
        ? `The files say that ${row.id} is high level. Block ${names(row.owners)} has it as its own low-level requirement. Allocate it in place of that, or correct the level in the files.`
        : `The files say that ${row.id} is low level. It is allocated as high level to block ${names(row.allocated)}.${row.owners.length ? ' Take it away there, or correct the level in the files.' : ' No block owns it. Let a block own it in place of that, or correct the level in the files.'}`);
    }
    // Said at the ID that differs only in case.
    if (!row.missing!.length || (!blocks.length && slips.has(row.id))) return [];
    if (row.missing!.includes('block')) return found('uncovered', `No block has ${row.id}. The files do not say its level. Give it to a block, or say its level in the files.`);
    const what = row.missing!.map((x) => (x === 'owner' ? 'No block owns it. Choose the block that implements it.' : 'It is allocated to no block. Allocate it to each block that serves it.')).join(' ');
    return found('uncovered', `${row.id} is ${level} level. ${what}`);
  });
  return { assessed: true, findings, ...(count && { unsure: `The requirement files have ${count} ${count === 1 ? 'problem' : 'problems'}. Some requirements may be missing or read wrongly.` }) };
}
