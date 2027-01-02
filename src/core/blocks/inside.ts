import type { BlockKind, BlockType, Project, SoftwareBlock } from '../model/types';
import { blockChain } from '../targets';
import { CHART_WARNINGS, chartFaults, type ChartFault, type ChartFaultKind } from './chart/faults';
import { chartOf } from './chart/record';
import { blockById, blocksOf, childrenOf, portById, rootOf } from './find';
import { logicOf } from './logic/record';
import { logicFaults, type LogicFault } from './logic/rules';
import { rateOf, stepTimeOf } from './order';
import { isWrongEnumeration, typeById } from './types';

/**
 * The faults inside chart and logic blocks that are not said already for every kind of block, by blocks/faults.ts: one cause gives
 * one fault. Checks makes findings of them, and a merge asks about those that it made.
 */

/** The blocks of one kind. Of two with one ID, which only damaged data has, the first counts. */
export const ofKind = (p: Project, kind: BlockKind): SoftwareBlock[] => blocksOf(p).filter((b) => b.kind === kind && blockById(p, b.id) === b);

/**
 * Whether another rule says why a block has no rate: `block-rate`, when the rate that counts is no number above 0, or when a
 * block around it has no rate but another block inside that one has. `block-parent`, when the block is in no program.
 */
const rateIsSaid = (p: Project, block: SoftwareBlock): boolean => !rootOf(p, block.id) || blockChain(p, block.id).some((b) => b.rateHz !== undefined || (b !== block && childrenOf(p, b.id).some((x) => rateOf(p, x.id) !== undefined)));

/** Whether `block-name` says it: a port that is there twice has its name twice. */
const twinIsSaid = ({ ports }: SoftwareBlock, id: string): boolean => { const same = ports.filter((x) => x.id === id); return same.length > 1 && same.some((x, i) => same.findIndex((y) => y.name === x.name) !== i); };

/** Said for every kind of block: block-empty, block-name, and block-type. */
const ELSEWHERE: readonly ChartFaultKind[] = ['no-state', 'port-name', 'port-type', 'first-value'];
/** The chart runs with these, and a person can want it so. */
export const isChartWarning = (f: ChartFault): boolean => CHART_WARNINGS.includes(f.kind);

export const faultsInChart = (p: Project, b: SoftwareBlock): ChartFault[] => chartFaults(chartOf(p, b.id), stepTimeOf(p, b.id))
  .filter((f) => !(ELSEWHERE.includes(f.kind) || (f.kind === 'same-id' && twinIsSaid(b, f.about[0])) || (f.kind === 'no-rate' && rateIsSaid(p, b))));

const ofNumbers = ({ kind }: BlockType) => kind === 'enum';

function saidElsewhere(p: Project, b: SoftwareBlock, { kind, about: [id] }: LogicFault): boolean {
  if (kind === 'no-rate') return rateIsSaid(p, b);
  // Nothing is drawn yet: block-empty.
  if (kind === 'no-line') return !b.logic?.elements.length && b.ports.every((x) => x.direction === 'in' || x.from === undefined);
  if (kind === 'same-id') return twinIsSaid(b, id);
  if (kind === 'element-type') {
    const type = b.logic?.elements.find((e) => e.id === id)?.type;
    return !!type && isWrongEnumeration(p, type);
  }
  if (kind !== 'port-type') return false;
  // No type, one that is gone, a wrong enumeration or a wrong length: block-type. A struct is right, and only not for a logic block.
  const own = typeById(p, portById(p, id)?.type?.base ?? '');
  return !own || ofNumbers(own);
}
export const faultsInLogic = (p: Project, b: SoftwareBlock): LogicFault[] => logicFaults(logicOf(p, b.id), stepTimeOf(p, b.id)).filter((f) => !saidElsewhere(p, b, f));
