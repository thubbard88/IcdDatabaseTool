import type { PortValue } from '../../../src/core/blocks/chart/step';
import type { Chart, ChartAction, ChartPort, ChartState, ChartTransition } from '../../../src/core/blocks/chart/types';
import { MODE, random } from '../chart/charts';

/** Random charts for the test of the generated C++ (#446): every type, the limits, and names that C++ would trip over. */

type Random = ReturnType<typeof random>;

/** An enumeration of 64 bits, so that its values do not fit a number of JavaScript. */
const WIDE = { id: 'E3', name: 'Wide', values: [{ id: 'V6', name: 'Low', number: '-9223372036854775808' }, { id: 'V7', name: 'Zero', number: '0' }, { id: 'V8', name: 'High', number: '9223372036854775807' }] };

interface Kind { type: string; enumeration?: ChartPort['enumeration']; /** What can be written in a condition or an action. */ texts: string[]; /** What can be at an in port. */ values: PortValue[] }

const whole = (bits: number, signed: boolean): Kind => {
  const least = signed ? -(2n ** BigInt(bits - 1)) : 0n, most = 2n ** BigInt(signed ? bits - 1 : bits) - 1n;
  const all = [least, least + 1n, ...(signed ? [-1n] : []), 0n, 1n, 100n, most - 1n, most];
  if (bits === 64) all.push(9007199254740993n, 9007199254740992n);
  return { type: `${signed ? '' : 'u'}int${bits}`, texts: all.map(String), values: bits === 64 ? all : all.map(Number) };
};

const FLOAT32 = [0, -0, 0.1, 1, -2.5, 16777216, 3.4028234663852886e38, 1e-45].map(Math.fround);
const FLOAT64 = [0, -0, 0.1, 0.30000000000000004, 1, -2.5, 1e21, 1.7976931348623157e308, 5e-324];
const enumeration = (e: NonNullable<ChartPort['enumeration']>, type: string, others: PortValue[]): Kind =>
  ({ type, enumeration: e, texts: e.values.map((v) => `${e.name}::${v.name}`), values: [...e.values.map((v) => (type.endsWith('64') ? BigInt(v.number) : Number(v.number))), ...others] });

const KINDS: Kind[] = [
  whole(8, true), whole(8, false), whole(16, true), whole(16, false), whole(32, true), whole(32, false), whole(64, true), whole(64, false),
  // 1.0000000596046448 is held as the float32 beside the nearest one (R23). -0 is a number of its own for a float.
  { type: 'float32', texts: ['0', '-0', '0.1', '1', '-2.5', '16777217', '1.0000000596046448', '3.4028234663852886e38', '1e-45'], values: [...FLOAT32, Math.fround(1.0000000596046448), 1.0000001192092896, NaN, Infinity, -Infinity] },
  { type: 'float64', texts: ['0', '-0', '0.1', '0.30000000000000004', '1', '-2.5', '1e21', '1.7976931348623157e308', '5e-324'], values: [...FLOAT64, NaN, Infinity, -Infinity] },
  enumeration(MODE, 'uint8', [0, 7, 255]),
  enumeration(WIDE, 'int64', [5n, -1n]),
];
const BOOLEAN: Kind = { type: 'boolean', texts: ['true', 'false'], values: [true, false] };

const inName = (k: Kind, n: number) => `${k.enumeration?.name.toLowerCase() ?? k.type}_${n}`;
const outName = (k: Kind) => `to_${k.enumeration?.name.toLowerCase() ?? k.type}`;

function ports(): ChartPort[] {
  const port = (name: string, direction: 'in' | 'out', k: Kind, initial?: string): ChartPort =>
    ({ id: `P-${name}`, name, direction, type: k.type, ...(k.enumeration && { enumeration: k.enumeration }), ...(initial !== undefined && { initial }) });
  return [BOOLEAN, ...KINDS].flatMap((k, i) => [
    port(inName(k, 1), 'in', k), port(inName(k, 2), 'in', k),
    port(outName(k), 'out', k, k.enumeration ? k.enumeration.values[i % 2].id : i % 2 ? k.texts[1] : undefined),
  ]);
}

const timeOf = (r: Random) => r.of([['0.1', 'sec'], ['0.3', 'sec'], ['0.6', 'sec'], ['210', 'msec'], ['0.21', 'sec'], ['300', 'msec'], ['1', 'usec']]);

/** A time of one in port that stays for a while, so that the end of the time is seen to the step. */
function plainTime(r: Random): string {
  const [time, unit] = timeOf(r);
  return r.below(3) ? `duration(${inName(BOOLEAN, 1)}, ${unit}) ${r.of(['<', '<=', '>', '>='])} ${time}` : `after(${time}, ${unit})`;
}

function condition(r: Random, depth: number, timed: boolean): string {
  const { below, of } = r;
  const kind = below(depth ? 10 : 5);
  if (kind === 0) return of([inName(BOOLEAN, 1), inName(BOOLEAN, 2), `!${inName(BOOLEAN, 1)}`, 'true', 'false']);
  if (kind < 5) {
    const k = of(KINDS);
    const op = of(k.enumeration ? ['==', '!='] : ['==', '!=', '<', '<=', '>', '>=']);
    const port = inName(k, below(2) + 1);
    // Also a port with itself.
    const other = below(4) === 0 ? inName(k, below(2) + 1) : of(k.texts);
    return below(5) ? `${port} ${op} ${other}` : `${other} ${op} ${port}`;
  }
  if (kind === 5) return `!(${condition(r, depth - 1, timed)})`;
  if (kind < 8) return `(${condition(r, depth - 1, timed)}) ${of(['&&', '||'])} ${condition(r, depth - 1, timed)}`;
  if (!timed) return inName(BOOLEAN, 2);
  // Several are a whole number of steps at 0.1, 0.03 and 0.07 s, where ">" takes a step more than ">=".
  const [time, unit] = timeOf(r);
  if (kind === 8) return `after(${time}, ${unit})`;
  return `duration(${condition(r, 1, false)}, ${unit}) ${of(['<', '<=', '>', '>='])} ${time}`;
}

/** Names as a person may give them: words of C++ and of the generated code, spaces, and one name at two levels. */
const NAMES = ['Off', 'On', 'class', 'NotStarted', 'Block', 'Fast mode', 'Fast-mode', 'état', '1st', 'double', 'NULL', 'A_B', 'A', 'B', '_x', '__y', 'std', 'In', 'State', 'state_'];

export function randomChart(seed: number): Chart {
  const r = random(seed);
  const { below, of } = r;
  const states: ChartState[] = [];
  let actionId = 0;
  const actions = (): ChartAction[] | undefined => {
    if (below(3) === 0) return undefined;
    const kinds = [BOOLEAN, ...KINDS];
    return [...new Set(Array.from({ length: 1 + below(3) }, () => of(kinds)))].map((k) => (
      { id: `a${actionId++}`, port: outName(k), value: below(3) === 0 ? inName(k, below(2) + 1) : of(k.texts) }));
  };
  const count = 2 + below(9);
  for (let i = 0; i < count; i++) {
    const outer = i === 0 ? undefined : i < 3 && below(3) ? `s${i - 1}` : below(5) < 3 ? of(states).id : undefined;
    const taken = states.filter((s) => s.outer === outer).map((s) => s.name);
    states.push({ id: `s${i}`, name: of(NAMES.filter((n) => !taken.includes(n))), outer, entry: actions(), during: actions(), exit: actions() });
  }
  for (const s of states) { const inside = states.filter((x) => x.outer === s.id); if (inside.length) s.start = of(inside).id; }
  const around = (id: string): string[] => { const { outer } = states.find((s) => s.id === id)!; return outer ? [outer, ...around(outer)] : []; };
  const used = new Map<string, number>();
  const transitions = Array.from({ length: 3 + below(14) }, (_, i): ChartTransition => {
    const one = of(states).id, other = of(around(one).length ? around(one) : [one]);
    const [from, to] = of([[of(states).id, one], [of(states).id, one], [other, one], [one, other], [one, one]].slice(0, below(4) ? 4 : 5));
    const sort = `${from} ${around(to).includes(from)}`;
    used.set(sort, (used.get(sort) ?? 0) + 1);
    return { id: `t${i}`, from, to, condition: below(20) ? (below(4) ? condition(r, 2, true) : plainTime(r)) : undefined, order: used.get(sort)! };
  });
  return { ports: ports(), states, transitions, start: of(states.filter((s) => !s.outer)).id };
}

/** One value for each in port. Values change seldom, so that times can pass and counts can start again. */
export function randomInputs(r: Random, chart: Chart, before: Record<string, PortValue>): Record<string, PortValue> {
  const all = [BOOLEAN, ...KINDS];
  return Object.fromEntries(chart.ports.filter((p) => p.direction === 'in').map((p) => {
    const kind = all.find((k) => k.type === p.type && k.enumeration?.name === p.enumeration?.name)!;
    return [p.name, Object.hasOwn(before, p.name) && r.below(12) ? before[p.name] : r.of(kind.values)];
  }));
}
