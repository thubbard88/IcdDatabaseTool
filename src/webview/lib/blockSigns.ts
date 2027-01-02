import type { BlocksCompared } from '../../core/blocks/compared';
import type { Difference } from '../../core/blocks/generate/files';
import { SUPPORT_PATH } from '../../core/blocks/generate/harness';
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
/** The test of the block is not what would be written now: its ports or its requirements were changed. */
export const STALE_TEST = 'stale test';
export const MISSING_CASES = 'missing cases';
/** Files of cases that no test uses any more. */
export const OLD_CASES = 'old cases';
export const BY_HAND = 'changed by hand';
export const OLD_FILES = 'old files on disk';
export const NOT_GENERATED = 'not generated';
export const OLDER = 'source older than header';
export const OLDER_HINT = 'The hand-written file was changed before the header last changed. This is a hint from file times, not a proof.';

const usesTypes = (b: SoftwareBlock): boolean => b.ports.some((x) => [x.type, x.call?.returns, ...(x.call?.parameters.map((y) => y.type) ?? [])].some((t) => t?.base.startsWith('ICD-BTY-')));

/** The words for the generated files of each block that has something to say, by ID. */
const generated = once((compared: BlocksCompared) => once((blocks: SoftwareBlock[]): ReadonlyMap<string, string> => {
  const byPath = new Map(blocks.map((b) => [blockPath({ blocks }, b.id).join('/'), b.id]));
  const code = new Map<string, string>();
  const tests = new Map<string, string>();
  const old = new Set<string>();
  const hand = new Set<string>();
  for (const { path, state, byHand, block } of compared.differences) {
    // The folder, the block, and what follows its name in the files of each folder.
    const [, folder, own] = /^(icd_blocks|icd_blocks_test|icd_blocks_cases)\/(.+)$/.exec(path) ?? [];
    const id = block ?? (folder === 'icd_blocks' ? byPath.get(own.replace(/(\/calls)?\.(hpp|cpp)$/, ''))
      : folder === 'icd_blocks_test' ? byPath.get(own.replace(/_test\.(hpp|cpp)$/, ''))
        : folder === 'icd_blocks_cases' ? byPath.get(own.slice(0, Math.max(0, own.lastIndexOf('/')))) : undefined);
    if (id === undefined) continue;
    if (byHand) hand.add(id);
    if (state === 'no longer used') old.add(id);
    else if (folder === 'icd_blocks') { if (code.get(id) !== STALE_HEADER) code.set(id, path.endsWith('.cpp') ? STALE_CODE : STALE_HEADER); }
    else if (folder === 'icd_blocks_test') tests.set(id, STALE_TEST);
    else if (!tests.has(id)) tests.set(id, MISSING_CASES);
  }
  const differs = (path: string) => compared.differences.some((d) => d.path === path);
  // A type that was changed changes no header of a block. Only the file that they all include.
  if (differs('icd_blocks/types.hpp')) for (const b of blocks) if (!code.has(b.id) && usesTypes(b)) code.set(b.id, STALE_TYPES);
  const leftOut = new Set(compared.leftOut.map((x) => x.block));
  // What all tests share.
  if (differs(SUPPORT_PATH)) for (const b of blocks) if (!leftOut.has(b.id)) tests.set(b.id, STALE_TEST);
  const words = new Map<string, string>();
  for (const { id } of blocks) {
    const [own, test] = [code.get(id), tests.get(id)];
    const all = leftOut.has(id)
      ? [NOT_GENERATED, (own !== undefined && own !== STALE_TYPES) || test === STALE_TEST ? OLD_FILES : undefined]
      // One run writes the header and its test, so the test is named only where the header is right.
      : [own ?? test, hand.has(id) ? BY_HAND : undefined];
    const said = [...all, old.has(id) ? OLD_CASES : undefined].filter(Boolean);
    if (said.length) words.set(id, said.join(', '));
  }
  return words;
}));

/** The files of the team for this block that no test uses any more. A run leaves them, so each says what to do with it. */
export const unusedCases = (compared: BlocksCompared, blockId: string): Difference[] => compared.differences.filter((d) => d.state === 'no longer used' && d.block === blockId);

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
