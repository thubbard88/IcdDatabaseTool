import type { ChartFault } from '../blocks/chart/faults';
import { faultsInChart, isChartWarning, ofKind } from '../blocks/inside';
import { blockFindings } from './ofBlock';
import { finding, rule } from './rule';

/** Charts: the faults of src/core/blocks/chart/faults.ts. docs/design/software-blocks-charts.md, section 8, lists them. */

const chart = rule({
  id: 'chart',
  applies: ({ p }) => ofKind(p, 'chart').length > 0,
  check: ({ p }) => ({ findings: ofKind(p, 'chart').flatMap((b) => {
    /** The condition, where there is one. So another name of a state does not open an accepted warning again. */
    const conditions = (f: ChartFault) => f.about.flatMap((id) => b.chart?.transitions.find((t) => t.id === id)?.condition ?? []).join(' | ');
    return blockFindings(p, b, faultsInChart(p, b), (f) => (isChartWarning(f) ? conditions(f) : undefined)).map((x) => finding('chart', ...x));
  }) }),
});

export const chartRules = [chart];
