import type { BlockKind, Project, SoftwareBlock } from '../model/types';
import { blockById, blocksOf, blockPath, childrenOf, rootOf } from '../blocks/find';
import { rateOf } from '../blocks/order';
import { addressOf, blockChain, blockItem } from '../targets';
import type { finding } from './rule';
import type { FindingTarget } from './types';

/** The blocks of one kind. Of two with one ID, which only damaged data has, the first counts. */
export const ofKind = (p: Project, kind: BlockKind): SoftwareBlock[] => blocksOf(p).filter((b) => b.kind === kind && blockById(p, b.id) === b);

/** What a fault of a chart and one of a logic diagram have in common. */
interface Fault { kind: string; about: string[]; text: string }

/**
 * Whether another rule says why a block has no rate: `block-rate`, when the rate that counts is no number above 0, or when a
 * block around it has no rate but another block inside that one has. `block-parent`, when the block is in no program.
 */
export const rateIsSaid = (p: Project, block: SoftwareBlock): boolean => !rootOf(p, block.id) || blockChain(p, block.id).some((b) => b.rateHz !== undefined || (b !== block && childrenOf(p, b.id).some((x) => rateOf(p, x.id) !== undefined)));

/** Whether `block-name` says it: a port that is there twice has its name twice. */
export const twinIsSaid = ({ ports }: SoftwareBlock, id: string): boolean => { const same = ports.filter((x) => x.id === id); return same.length > 1 && same.some((x, i) => same.findIndex((y) => y.name === x.name) !== i); };

/** What `finding` takes after its kind. */
type Said = [about: string, says: Parameters<typeof finding>[2]];

/**
 * The faults of what is inside one block, ready for `finding`: one for each kind and place. `accepts` gives the evidence of a fault that
 * a person can accept, which is then a warning. All others are errors.
 */
export function blockFindings<F extends Fault>(p: Project, block: SoftwareBlock, faults: readonly F[], accepts: (f: F) => string | undefined = () => undefined): Said[] {
  const item = blockPath(p, block.id).join('/') || block.name;
  const place = (id: string): FindingTarget => {
    const found = blockItem(p, id);
    const name = found?.kind === 'line' || found?.kind === 'port' ? found.port?.name : found?.kind === 'block' ? undefined : found?.name;
    return { label: name ? `${item}, ${name}` : item, action: 'Open', screen: 'blocks', ...addressOf(p, 'blocks', found ? id : block.id) };
  };
  const placed = new Map<string, F[]>();
  for (const f of faults) { const key = [block.id, f.kind, ...f.about].join('/'); placed.set(key, [...(placed.get(key) ?? []), f]); }
  return [...placed].map(([about, same]) => {
    const evidence = accepts(same[0]);
    return [about, {
      item, level: evidence === undefined ? 'Error' : 'Warning', text: same.map((f) => f.text).join(' '), ...(evidence !== undefined && { evidence }),
      where: 'blocks', devices: [], targets: (same[0].about.length ? same[0].about : [block.id]).map(place),
    }];
  });
}
