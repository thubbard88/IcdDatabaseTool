import type { Project, SoftwareBlock } from '../../model/types';
import { CHART_WARNINGS, chartFaults } from '../chart/faults';
import { chartOf } from '../chart/record';
import { blockFaults } from '../faults';
import { logicOf } from '../logic/record';
import { logicFaults } from '../logic/rules';
import { stepTimeOf } from '../order';

/**
 * The first error of a block: of the rules for all blocks, and of the chart or the diagram inside it. The second are asked
 * too, as a chart without states is only a warning among the first.
 */
export function errorOf(p: Project, block: SoftwareBlock): string | undefined {
  const [fault] = blockFaults(p, block.id);
  if (fault) return fault;
  if (block.kind === 'chart') return chartFaults(chartOf(p, block.id), stepTimeOf(p, block.id)).find((f) => !CHART_WARNINGS.includes(f.kind))?.text;
  if (block.kind === 'logic') return logicFaults(logicOf(p, block.id), stepTimeOf(p, block.id))[0]?.text;
  return undefined;
}
