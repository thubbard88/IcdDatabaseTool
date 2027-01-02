import { readCondition, parts, readValue } from '../../../core/blocks/chart/condition';
import { actionUnitProblems, unitProblems, valueProblems } from '../../../core/blocks/chart/conditionTypes';
import { parseCondition } from '../../../core/blocks/chart/parse';
import type { Chart, ChartPort } from '../../../core/blocks/chart/types';

/** What the screen says of a condition and of an action, while they are typed. All of it comes from core/blocks/chart. */

export interface Checked {
  /** Why it cannot run as it is, in whole sentences with line and column. */
  problems: string[];
  /** Numbers that were written for another unit than their port has now. */
  old: string[];
  /** The unit of each number, where its port has one. */
  notes: string[];
}

export function checkCondition(text: string, units: Record<string, string> | undefined, ports: readonly ChartPort[]): Checked {
  const parsed = parseCondition(text, ports);
  if ('problems' in parsed) return { problems: parsed.problems, old: [], notes: [] };
  const old = unitProblems(parsed.value, units, ports);
  const notes = old.length ? [] : [...new Set(parts(parsed.value).flatMap((c) => {
    if (c.kind !== 'compare') return [];
    return [[c.left, c.right], [c.right, c.left]].flatMap(([number, name]) => {
      const port = name.kind === 'name' ? ports.find((p) => p.name === name.name) : undefined;
      return number.kind === 'number' && port?.unit ? [`${number.text} is in ${port.unit}, the unit of ${port.name}.`] : [];
    });
  }))];
  return { problems: [], old, notes };
}

/** The same for the value that an action gives to an out port. */
export function checkValue(value: string, unit: string | undefined, out: ChartPort | undefined, ports: readonly ChartPort[]): Checked {
  if (!out || out.direction !== 'out') return { problems: ['It sets no out port of this block. Choose one, or remove the action.'], old: [], notes: [] };
  const read = readValue(value);
  if ('problem' in read) return { problems: [read.problem.text], old: [], notes: [] };
  const problems = valueProblems(read.value, out, ports);
  const old = problems.length ? [] : actionUnitProblems(read.value, unit, out);
  const notes = !problems.length && !old.length && read.value.kind === 'number' && out.unit ? [`${read.value.text} is in ${out.unit}, the unit of ${out.name}.`] : [];
  return { problems, old, notes };
}

export const canRead = (text: string) => !('problem' in readCondition(text));

/** The words that a condition can be completed with: in ports, the two times, and the values of the enumerations of in ports. */
export function completions(chart: Pick<Chart, 'ports'>): string[] {
  const inPorts = chart.ports.filter((p) => p.direction === 'in');
  const values = inPorts.flatMap((p) => (p.enumeration ? p.enumeration.values.map((v) => `${p.enumeration!.name}::${v.name}`) : []));
  return [...new Set([...inPorts.map((p) => p.name).sort(), 'duration(', 'after(', ...values.sort()])];
}

/** The word that ends at the caret, which a completion takes the place of. */
export const wordBefore = (text: string, caret: number) => /(?:[A-Za-z_]\w*)(?:::\w*)?$/.exec(text.slice(0, caret))?.[0] ?? '';
