import { chartFaults, type ChartFault, type ChartFaultKind } from '../blocks/chart/faults';
import { chartOf } from '../blocks/chart/record';
import { stepTimeOf } from '../blocks/order';
import { blockFindings, ofKind, rateIsSaid, twinIsSaid } from './ofBlock';
import { finding, rule } from './rule';

/** Charts: the faults of src/core/blocks/chart/faults.ts. docs/design/software-blocks-charts.md, section 8, lists them. */

/** One cause gives one finding, and these are said by checks/blocks.ts for every kind of block: block-empty, block-name, and block-type. */
const ELSEWHERE: readonly ChartFaultKind[] = ['no-state', 'port-name', 'port-type', 'first-value'];

/** The chart runs with these, and a person can want it so. */
const WARNINGS: readonly ChartFaultKind[] = ['unreachable', 'enters-again', 'never-taken', 'never-assigned'];

const chart = rule({
  id: 'chart',
  applies: ({ p }) => ofKind(p, 'chart').length > 0,
  check: ({ p }) => ({ findings: ofKind(p, 'chart').flatMap((b) => {
    const said = (f: ChartFault) => ELSEWHERE.includes(f.kind) || (f.kind === 'same-id' && twinIsSaid(b, f.about[0])) || (f.kind === 'no-rate' && rateIsSaid(p, b));
    /** The condition, where there is one. So another name of a state does not open an accepted warning again. */
    const conditions = (f: ChartFault) => f.about.flatMap((id) => b.chart?.transitions.find((t) => t.id === id)?.condition ?? []).join(' | ');
    return blockFindings(p, b, chartFaults(chartOf(p, b.id), stepTimeOf(p, b.id)).filter((f) => !said(f)), (f) => (WARNINGS.includes(f.kind) ? conditions(f) : undefined)).map((x) => finding('chart', ...x));
  }) }),
});

export const chartRules = [chart];
