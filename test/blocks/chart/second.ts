import type { Condition } from '../../../src/core/blocks/chart/condition';
import { parseCondition } from '../../../src/core/blocks/chart/condition';
import type { PortValues } from '../../../src/core/blocks/chart/step';
import type { Chart } from '../../../src/core/blocks/chart/types';

/**
 * A second interpreter, written by the reviewer from the rules of the design page and not from step.ts. It is slow on purpose:
 * it keeps no counters, but looks back at all in ports since a state was entered. It takes only the parser from the program.
 * Times are given as [n, d], which is n / d steps, so that nothing is rounded.
 */
export function secondRun(chart: Chart, rows: PortValues[], stepsOf: (seconds: number) => [number, number]) {
  const state = (id: string) => chart.states.find((s) => s.id === id)!;
  const up = (id: string): string[] => { const { parent } = state(id); return parent === undefined ? [id] : [id, ...up(parent)]; };
  const port = (name: string) => chart.ports.find((p) => p.name === name)!;
  const entered = new Map<string, number>();
  const outputs: PortValues = {};
  for (const p of chart.ports) if (p.direction === 'out') outputs[p.name] = p.type === 'boolean' ? false : 0;

  const number = (c: Condition, row: PortValues) => Math.fround(c.kind === 'port' ? row[c.name] as number : (c as { value: number }).value);
  /** Whether a condition is true at step k, for a state that was entered at step `from`. */
  const holds = (c: Condition, k: number, from: number): boolean => {
    if (c.kind === 'port') return rows[k][c.name] as boolean;
    if (c.kind === 'boolean') return c.value;
    if (c.kind === 'not') return !holds(c.of, k, from);
    if (c.kind === 'and' || c.kind === 'or') {
      const sides = [c.left, c.right].map((x) => holds(x, k, from));
      return sides.filter(Boolean).length >= (c.kind === 'and' ? 2 : 1);
    }
    if (c.kind === 'compare') {
      const [a, b] = [number(c.left, rows[k]), number(c.right, rows[k])];
      const less = a < b, same = a === b, more = a > b;
      return { '<': less, '<=': less || same, '==': same, '!=': !same, '>=': more || same, '>': more }[c.op];
    }
    if (c.kind === 'number') throw new Error('not a condition');
    const time = c as Extract<Condition, { kind: 'duration' | 'after' }>;
    const [n, d] = stepsOf(time.seconds);
    if (time.kind === 'after') return (k - from) * d >= n;
    const { of, op } = time;
    let first = k + 1;
    while (first > from && holds(of, first - 1, from)) first--;
    const passed = Math.max(0, k - first) * d;
    return { '<': passed < n, '<=': passed <= n, '>=': passed >= n, '>': passed > n }[op];
  };

  let leaf = '';
  return rows.map((row, k) => {
    const act = (id: string, when: 'entry' | 'during' | 'exit') => {
      for (const { port: to, value } of state(id)[when] ?? []) {
        const raw = value === 'true' ? true : value === 'false' ? false : value in row ? row[value] : Number(value);
        outputs[to] = port(to).type === 'float32' ? Math.fround(raw as number) : raw;
      }
    };
    /** Enters what is missing above `id`, then `id`, then goes down the default transitions. */
    const goIn = (id: string) => {
      for (const s of up(id).reverse()) if (!entered.has(s)) { entered.set(s, k); act(s, 'entry'); }
      const { start } = state(id);
      if (start === undefined) leaf = id; else goIn(start);
    };
    if (k === 0) goIn(chart.start!);
    else {
      for (const id of up(leaf).reverse()) {
        const out = chart.transitions.filter((t) => t.from === id).sort((a, b) => a.priority - b.priority);
        const taken = out.find((t) => { const r = parseCondition(t.condition); return 'value' in r && holds(r.value, k, entered.get(id)!); });
        if (!taken) { act(id, 'during'); continue; }
        // What holds both ends stays. Of a state and one inside it, the outer one stays. To itself, it is left.
        const stays = taken.to === id ? up(id).slice(1) : up(id).filter((s) => up(taken.to).includes(s));
        for (const s of up(leaf)) if (!stays.includes(s)) { act(s, 'exit'); entered.delete(s); }
        goIn(taken.to);
        break;
      }
    }
    return { active: up(leaf).reverse(), outputs: { ...outputs } };
  });
}
