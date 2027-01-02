import type { PortValues } from '../../../src/core/blocks/chart/step';
import type { Chart, ChartAction, ChartTransition } from '../../../src/core/blocks/chart/types';

/**
 * A chart a second time, written from the numbered rules in docs/design/software-blocks-charts.md by somebody who had not read
 * step.ts. It shares nothing with src/core/blocks: conditions are built here and not parsed, and times are whole microseconds.
 * So a fault in step.ts, in the parser or in the rounding shows as a difference.
 */
const UNIT = { sec: 1_000_000, msec: 1_000, usec: 1 };
/** A value of an enumeration, with its number. */
interface Named { name: string; number: number }
type Order = '<' | '<=' | '>' | '>=';
interface Time { time: number; unit: keyof typeof UNIT }
export type Term =
  | { is: 'port'; port: string }
  | { is: 'compare'; port: string; sign: Order | '==' | '!='; with: number | string | bigint | Named }
  | { is: 'not'; of: Term }
  | { is: 'and' | 'or'; of: [Term, Term] }
  | { is: 'after' } & Time
  | { is: 'duration'; of: Term; sign: Order } & Time;

/** The term in the language of section 4. */
export function written(t: Term): string {
  switch (t.is) {
    case 'port': return t.port;
    case 'compare': return `${t.port} ${t.sign} ${typeof t.with === 'object' ? t.with.name : t.with}`;
    case 'not': return `!(${written(t.of)})`;
    case 'and': return `(${written(t.of[0])}) && (${written(t.of[1])})`;
    case 'or': return `(${written(t.of[0])}) || (${written(t.of[1])})`;
    case 'after': return `after(${t.time}, ${t.unit})`;
    case 'duration': return `duration(${written(t.of)}, ${t.unit}) ${t.sign} ${t.time}`;
  }
}

const compare = (a: number | bigint, sign: string, b: number | bigint) =>
  sign === '==' ? a === b : sign === '!=' ? a !== b : sign === '<' ? a < b : sign === '<=' ? a <= b : sign === '>' ? a > b : a >= b;

/** The path of the active leaf and the out ports after each step, and the transition that was taken. `terms` has the condition of each transition, by its ID. */
export function runByRules(chart: Chart, terms: Record<string, Term | undefined>, rows: PortValues[], dtMicroseconds: number) {
  const state = (id: string) => chart.states.find((s) => s.id === id)!;
  const path = (id: string): string[] => { const { outer } = state(id); return outer === undefined ? [id] : [...path(outer), id]; };
  const inner = (t: ChartTransition) => t.from !== t.to && path(t.to).includes(t.from);
  const typeOf = (port: string) => chart.ports.find((p) => p.name === port)!.type;
  const asType = (port: string, n: number) => (typeOf(port) === 'float32' ? Math.fround(n) : n);

  const out: PortValues = Object.fromEntries(chart.ports.filter((p) => p.direction === 'out').map((p) => [p.name, p.type === 'boolean' ? false : 0])); // R16
  const active: string[] = [];
  const enteredAt = new Map<string, number>();
  /** For each duration of an active state, the step at which its condition became true (R18, R20). */
  const trueFrom = new Map<Term, number>();

  return rows.map((given, now) => {
    const row: PortValues = Object.fromEntries(Object.entries(given).map(([port, v]) => [port, typeof v === 'number' ? asType(port, v) : v])); // R23
    let taken: string | undefined;
    const holds = (t: Term, source: string): boolean => {
      switch (t.is) {
        case 'port': return row[t.port] as boolean;
        case 'compare': return compare(row[t.port] as number | bigint, t.sign, typeof t.with === 'string' ? row[t.with] as number | bigint : typeof t.with === 'object' ? t.with.number : typeof t.with === 'bigint' ? t.with : asType(t.port, t.with)); // R23, R25, R28, R30
        case 'not': return !holds(t.of, source);
        case 'and': return holds(t.of[0], source) && holds(t.of[1], source);
        case 'or': return holds(t.of[0], source) || holds(t.of[1], source);
        case 'after': return (now - enteredAt.get(source)!) * dtMicroseconds >= t.time * UNIT[t.unit]; // R17
        case 'duration': return compare((now - (trueFrom.get(t) ?? now)) * dtMicroseconds, t.sign, t.time * UNIT[t.unit]); // R18
      }
    };
    const durations = (t: Term | undefined): (Term & { is: 'duration' })[] =>
      !t ? [] : t.is === 'duration' ? [t] : t.is === 'not' ? durations(t.of) : t.is === 'and' || t.is === 'or' ? t.of.flatMap(durations) : [];
    const ofState = (id: string) => chart.transitions.filter((t) => t.from === id).flatMap((t) => durations(terms[t.id]));
    const count = (id: string) => { // R19
      for (const d of ofState(id)) if (!holds(d.of, id)) trueFrom.delete(d); else if (!trueFrom.has(d)) trueFrom.set(d, now);
    };
    const act = (list: ChartAction[] | undefined) => { // R15
      for (const { port, value } of list ?? []) out[port] = value === 'true' ? true : value === 'false' ? false : value in row ? row[value] : asType(port, Number(value));
    };
    const enter = (id: string) => { active.push(id); enteredAt.set(id, now); count(id); act(state(id).entry); };
    const enterDefaults = (first: string | undefined) => { for (let id = first; id !== undefined; id = state(id).start) enter(id); }; // R3
    const leaveTo = (stays: number) => { // R11: from inside out
      while (active.length > stays) { const id = active.pop()!; act(state(id).exit); for (const d of ofState(id)) trueFrom.delete(d); }
    };
    const take = (t: ChartTransition) => {
      taken = t.id;
      const [from, to] = [path(t.from), path(t.to)];
      let stays = 0; // R12: how many states hold both
      while (stays < from.length && from[stays] === to[stays]) stays += 1;
      if (t.from === t.to) stays -= 1; // R13. Between a state and one inside it, the outer one stays (R14).
      leaveTo(stays);
      to.slice(stays).forEach(enter);
      enterDefaults(state(t.to).start);
    };
    const firstTrue = (id: string, sort: boolean) => chart.transitions
      .filter((t) => t.from === id && inner(t) === sort).sort((a, b) => a.order - b.order)
      .find((t) => { const term = terms[t.id]; return !term || holds(term, id); }); // R9

    if (now === 0) enterDefaults(chart.start); // R2
    else {
      active.forEach(count);
      for (const id of [...active]) { // R5
        const leaving = firstTrue(id, false);
        if (leaving) { take(leaving); break; }
        act(state(id).during);
        const inside = firstTrue(id, true);
        if (inside) { take(inside); break; }
      }
    }
    return { active: [...active], outputs: { ...out }, taken };
  });
}
