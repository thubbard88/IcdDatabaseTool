import type { BlocksCompared } from '../../core/blocks/compared';
import { blockPath, blocksOf } from '../../core/blocks/find';
import type { Project, SoftwareBlock } from '../../core/model/types';
import { once } from '../../core/once';

/**
 * What is said of a block about its files (#436): how its generated files stand against those on disk, and the hint about
 * its hand-written source. Only what was compared is said, and nothing is called up to date without that.
 */

export const NOT_COMPARED = 'not compared';
export const STALE_HEADER = 'stale header';
export const STALE_CODE = 'stale code';
/** The block's own files are right, but types.hpp, which has the types of its ports, is not. */
export const STALE_TYPES = 'stale types';
export const BY_HAND = 'changed by hand';
export const OLD_FILES = 'old files on disk';
export const NOT_GENERATED = 'not generated';
export const OLDER = 'source older than header';
export const OLDER_HINT = 'The hand-written file was changed before the header last changed. This is a hint from file times, not a proof.';

const usesTypes = (b: SoftwareBlock): boolean => b.ports.some((x) => [x.type, x.call?.returns, ...(x.call?.parameters.map((y) => y.type) ?? [])].some((t) => t?.base.startsWith('ICD-BTY-')));

/** The words for the generated files of each block that has something to say, by ID. */
const generated = once((compared: BlocksCompared) => once((blocks: SoftwareBlock[]): ReadonlyMap<string, string> => {
  const byPath = new Map(blocks.map((b) => [['icd_blocks', ...blockPath({ blocks }, b.id)].join('/'), b.id]));
  const words = new Map<string, string>();
  const hand = new Set<string>();
  for (const { path, byHand } of compared.differences) {
    const cpp = path.endsWith('.cpp');
    const id = byPath.get(path.replace(/(\/calls)?\.(hpp|cpp)$/, ''));
    if (id !== undefined && byHand) hand.add(id);
    if (id !== undefined && words.get(id) !== STALE_HEADER) words.set(id, cpp ? STALE_CODE : STALE_HEADER);
  }
  // A type that was changed changes no header of a block. Only the file that they all include.
  if (compared.differences.some((d) => d.path === 'icd_blocks/types.hpp')) for (const b of blocks) if (!words.has(b.id) && usesTypes(b)) words.set(b.id, STALE_TYPES);
  for (const id of hand) words.set(id, `${words.get(id)}, ${BY_HAND}`);
  for (const x of compared.leftOut) words.set(x.block, words.has(x.block) && words.get(x.block) !== STALE_TYPES ? `${NOT_GENERATED}, ${OLD_FILES}` : NOT_GENERATED);
  return words;
}));

/** Why nothing is known of the generated files, or undefined when they were compared. */
export function notCompared(compared: BlocksCompared | undefined): string | undefined {
  if (!compared) return 'Nothing was compared yet.';
  return compared.folder === undefined ? compared.why : undefined;
}

export const generatedWords = (p: Project, compared: BlocksCompared, blockId: string): string | undefined => generated(compared)(blocksOf(p)).get(blockId);

/**
 * What the box of a block says of its files. Nothing where all is as generated, where the project names no folder, and
 * without a host, as nothing can be compared there.
 */
export function filesSign(p: Project, { session, compared }: { session?: number; compared?: BlocksCompared }, blockId: string): string | undefined {
  if (session === undefined) return undefined;
  if (notCompared(compared) !== undefined) return p.blockSettings?.generatedFolder ? NOT_COMPARED : undefined;
  const words = [generatedWords(p, compared!, blockId), compared!.older.includes(blockId) ? OLDER : undefined].filter(Boolean);
  return words.length ? words.join(', ') : undefined;
}
