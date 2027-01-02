import type { Project } from './model/types';
import { loadAssumption } from './busLoad';
import { analog, analogChain } from './checks/analog';
import { analyse, type Analysis } from './checks/analysis';
import { blockCallRules } from './checks/blockCalls';
import { blockRules } from './checks/blocks';
import { blockSignalRules } from './checks/blockSignals';
import { blockRequirementRules } from './checks/blockRequirements';
import { chartRules } from './checks/charts';
import { discreteLevels } from './checks/discretes';
import { address, encoding, overlap, payload, priority, unassignedLayout } from './checks/encoding';
import { history } from './checks/history';
import { instances, invalidInput, range, reference, retiredSignal, uniqueSignal } from './checks/references';
import { logicRules } from './checks/logic';
import { loneDevice, onePublisher, pathLost, pinReused, portsUnpinned, routing, subscriptionUnavailable, transmitters, wiredPorts } from './checks/routing';
import type { Rule } from './checks/rule';
import { codeName, header, namesUnassigned, unmapped } from './checks/software';
import { sources } from './checks/sources';
import { carried, delayInputs, inTime, inputTimeout, latency, load, rate, rateFaster, specifiedDelay } from './checks/timing';
import type { CheckReport } from './checks/types';
import type { Deliveries } from './deliveries';
import { delayRule, valueOf, withBusTypes } from './protocols';
import { list } from './routing';

export { checkedHistory, historySum, historyWaits, stepHistory } from './checks/history';
export type { CheckReport, Finding, FindingTarget, Unassessed } from './checks/types';

/** The checks of a whole project: the page, the command line tool and the release all ask here. docs/design/checks.md */

/** Every rule, in the order of the report. Within one level the findings stay in this order. */
export const RULES: readonly Rule[] = [
  reference, invalidInput, uniqueSignal, range, retiredSignal,
  routing, subscriptionUnavailable, wiredPorts, transmitters, onePublisher,
  overlap, payload, encoding, unassignedLayout, codeName, priority, address,
  inputTimeout, carried, rate, specifiedDelay, rateFaster, latency, delayInputs,
  analog, analogChain, discreteLevels, inTime,
  load, loneDevice, pinReused, portsUnpinned,
  unmapped, namesUnassigned, instances, header, pathLost, sources, history,
  ...blockRules,
  ...blockSignalRules,
  ...blockRequirementRules,
  ...chartRules,
  ...logicRules,
  ...blockCallRules,
];

/** Every kind of finding that a rule gives, Finding.rule: the names that `--fail-on rule:<name>` of the command line tool takes. */
export const FINDING_RULES: readonly string[] = [...new Set(RULES.flatMap((r) => r.gives ?? [r.id]))].sort();

const ORDER = { Error: 0, Warning: 1, Info: 2 };

/** What some rules say of a project, errors first. */
export function judge(a: Analysis, rules: readonly Rule[] = RULES): CheckReport {
  const report: CheckReport = { findings: [], passing: [], unassessed: [] };
  withBusTypes(a.p.busTypes, () => {
    for (const r of rules) {
      if (r.applies && !r.applies(a)) continue;
      const { findings = [], unassessed = [], holds = !findings.length, passing = holds && r.says ? [r.says] : [] } = r.check(a);
      for (const x of findings) report.findings.push(x);
      for (const x of unassessed) report.unassessed.push(x);
      report.passing.push(...passing);
    }
  });
  report.findings.sort((x, y) => ORDER[x.level] - ORDER[y.level]);
  return report;
}

/** The whole report. The deliveries are given by a caller that has them for this project already. */
export const runChecks = (p: Project, required?: Deliveries): CheckReport => judge(analyse(p, required));

/** What the load and timing figures take for granted on the project's buses. */
export function assumptions(p: Project): string[] {
  const groups = new Map<string, { protocol: string; text: string; buses: string[] }>();
  for (const b of p.buses.filter((x) => x.bitRate)) {
    const text = loadAssumption(b);
    if (!text) continue;
    const key = `${b.protocol}: ${text}`;
    groups.set(key, { protocol: b.protocol, text, buses: [...(groups.get(key)?.buses ?? []), b.name] });
  }
  // Buses of one protocol can differ, so each line then names the ones it is about. Where IDs are priorities, their length is set for each bus.
  const all = [...groups.values()];
  return all.map((g) => `${g.protocol}${valueOf(delayRule(g.protocol))?.kind === 'priority' || all.filter((x) => x.protocol === g.protocol).length > 1 ? ` on ${list(g.buses)}` : ''}: ${g.text}`);
}

type Findings = Pick<CheckReport, 'findings'>;
export const errorCount = (r: Findings) => r.findings.filter((f) => f.level === 'Error').length;
export const warningCount = (r: Findings) => r.findings.filter((f) => f.level === 'Warning').length;
