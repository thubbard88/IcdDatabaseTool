import type { Project, SoftwareBlock } from '../model/types';
import { blockPath } from '../blocks/find';
import { addressOf, blockItem } from '../targets';
import type { finding } from './rule';
import type { FindingTarget } from './types';

/** What a fault of a chart and one of a logic diagram have in common. */
interface Fault { kind: string; about: string[]; text: string }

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
