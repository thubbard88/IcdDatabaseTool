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

// ---- Charts that go from state to state, and values at every limit ----

/**
 * The charts above have many conditions that are nearly always true, so most of them turn round in one or two states. In
 * these a condition is seldom true, each state is reached, and each action sets a number that no other one sets. So an action
 * that is missing, too much, or at the wrong place shows.
 */
export function movingChart(seed: number): Chart {
  const r = random(seed);
  const { below, of } = r;
  const states: ChartState[] = [];
  let number = 0;
  const actions = (): ChartAction[] | undefined => (below(3) ? [...new Set([of(MARKS), of(MARKS)])].map((port) => ({ id: `a${++number}`, port, value: String(number) })) : undefined);
  const count = 7 + below(6), deep = 2 + below(4);
  // First one chain of states, each inside the one before it, and then states anywhere.
  for (let i = 0; i < count; i++) states.push({ id: `s${i}`, name: `S${i}`, outer: i === 0 ? undefined : i < deep ? `s${i - 1}` : below(4) ? of(states).id : undefined, entry: actions(), during: actions(), exit: actions() });
  for (const s of states) { const inside = states.filter((x) => x.outer === s.id); if (inside.length) s.start = of(inside).id; }
  const pathOf = (id: string): string[] => { const { outer } = states.find((s) => s.id === id)!; return outer ? [...pathOf(outer), id] : [id]; };

  const time = () => of([['0.3', 'sec'], ['300', 'msec'], ['0.21', 'sec'], ['0.5', 'sec'], ['700000', 'usec']]);
  const often = () => of(['n_1 > 2', 'n_2 <= 6', 'go_1', '!go_2', 'n_1 != n_2']);
  const held = (ops: string[]) => { const [t, unit] = time(); return `duration(${below(3) ? often() : `${often()} ${of(['&&', '||'])} ${often()}`}, ${unit}) ${of(ops)} ${t}`; };
  const since = () => { const [t, unit] = time(); return `after(${t}, ${unit})`; };
  const seldom = () => `${of(['n_1', 'n_2'])} == ${below(10)}`;
  /** Joined in every way, up to three levels of parentheses. */
  const joined = (depth: number): string => {
    if (!depth) return of([often, often, seldom, since, () => held(['<', '<=', '>', '>='])])();
    const [a, b] = [joined(depth - 1), joined(depth - 1)];
    return of([`(${a}) && (${b})`, `(${a}) || (${b})`, `!(${a}) && (${b})`, `!((${a}) || (${b}))`, `!((${a}) && (${b}))`, `(${a}) && go_1 || (${b})`]);
  };
  const condition = () => of([
    seldom, seldom, () => held(['>', '>=']), () => `${held(['>', '>='])} && ${held(['<', '<=', '>', '>='])}`, () => `${held(['<', '<='])} && ${seldom()}`,
    () => `${since()} && ${seldom()}`, () => `${since()} && ${since()} && ${seldom()}`, () => `!(${since()}) && ${seldom()}`, () => `(${joined(1 + below(3))}) && ${seldom()}`,
  ])();
  const used = new Map<string, number>();
  const transitions = states.flatMap((s) => Array.from({ length: 2 + below(3) }, (_, n): [string, string] => [s.id, n && !below(5) ? s.id : of(states).id])).map(([from, to], i): ChartTransition => {
    const sort = `${from} ${from !== to && pathOf(to).includes(from)}`;
    used.set(sort, (used.get(sort) ?? 0) + 1);
    return { id: `t${i}`, from, to, condition: condition(), order: used.get(sort)! };
  });
  const port = (name: string, direction: 'in' | 'out', type: string): ChartPort => ({ id: `P-${name}`, name, direction, type });
  return {
    ports: [port('go_1', 'in', 'boolean'), port('go_2', 'in', 'boolean'), port('n_1', 'in', 'uint8'), port('n_2', 'in', 'uint8'), ...MARKS.map((m) => port(m, 'out', 'uint16'))],
    states, transitions, start: of(states.filter((s) => !s.outer)).id,
  };
}
const MARKS = ['m_1', 'm_2', 'm_3', 'm_4', 'm_5', 'm_6'];

export function movingInputs(r: Random, chart: Chart, before: Record<string, PortValue>): Record<string, PortValue> {
  return Object.fromEntries(chart.ports.filter((p) => p.direction === 'in').map((p) => [p.name, Object.hasOwn(before, p.name) && r.below(3) ? before[p.name] : p.type === 'boolean' ? r.below(3) > 0 : r.below(10)]));
}

/** An enumeration over each whole number type, with its limits as values, and numbers that no value has. */
const LIMITS = KINDS.filter((k) => !k.enumeration && !k.type.startsWith('float')).map((k, i): Kind => {
  const all = k.values.map(BigInt);
  const [least, most] = [all.reduce((a, b) => (b < a ? b : a)), all.reduce((a, b) => (b > a ? b : a))];
  const e = { id: `EL${i}`, name: `Of_${k.type}`, values: [...new Set([least, 0n, most])].map((n, v) => ({ id: `EL${i}V${v}`, name: `V${v}`, number: String(n) })) };
  return { type: k.type, enumeration: e, texts: e.values.map((v) => `${e.name}::${v.name}`), values: k.values };
});
const ALL = [BOOLEAN, ...KINDS, ...LIMITS];

/** A chart with the in ports of every step. */
export interface Walk { chart: Chart; rows: Record<string, PortValue>[] }

/**
 * For each type a chart that works out every comparison with every number that can be typed, for every value of the in port.
 * From state i the chart goes to y<i + 1> when condition i is true, and else to n<i + 1>. So its state says each answer.
 */
export const comparisons = (): Walk[] => [...KINDS, ...LIMITS].map((k): Walk => {
  const ops = k.enumeration ? ['==', '!='] : ['==', '!=', '<', '<=', '>', '>='];
  const conditions = ops.flatMap((op) => [...k.texts.map((t) => `a ${op} ${t}`), ...k.texts.slice(0, 2).map((t) => `${t} ${op} a`), `a ${op} b`, `a ${op} a`]);
  const states = conditions.flatMap((_, i) => [{ id: `n${i}`, name: `n${i}` }, { id: `y${i}`, name: `y${i}` }]);
  const transitions = conditions.flatMap((condition, i) => ['n', 'y'].flatMap((lane): ChartTransition[] => {
    const next = (i + 1) % conditions.length;
    return [{ id: `${lane}${i}-1`, from: `${lane}${i}`, to: `y${next}`, condition, order: 1 }, { id: `${lane}${i}-2`, from: `${lane}${i}`, to: `n${next}`, order: 2 }];
  }));
  const port = (name: string): ChartPort => ({ id: `P-${name}`, name, direction: 'in', type: k.type, ...(k.enumeration && { enumeration: k.enumeration }) });
  // The same values once more, moved by one place, so that two ports meet with another value and with the same one.
  const rows = [0, 1].flatMap((by) => k.values.flatMap((a, i) => conditions.map(() => ({ a, b: k.values[(i + by) % k.values.length] }))));
  return { chart: { ports: [port('a'), port('b')], states, transitions, start: 'n0' }, rows };
});

/** Every value that can be typed as a first value and in an action, and every value of an in port handed on. */
export function everyValue(): Walk {
  const port = (name: string, direction: 'in' | 'out', k: Kind, initial?: string): ChartPort => ({ id: `P-${name}`, name, direction, type: k.type, ...(k.enumeration && { enumeration: k.enumeration }), ...(initial !== undefined && { initial }) });
  const most = Math.max(...ALL.map((k) => k.texts.length));
  const ports = ALL.flatMap((k, i) => [
    port(`in_${i}`, 'in', k), port(`set_${i}`, 'out', k, k.enumeration?.values[0].id), port(`copy_${i}`, 'out', k, k.enumeration?.values[0].id),
    ...k.texts.map((t, v) => port(`first_${i}_${v}`, 'out', k, k.enumeration ? k.enumeration.values[v].id : t)),
  ]);
  const states = Array.from({ length: most }, (_, n): ChartState => ({
    id: `s${n}`, name: `s${n}`,
    entry: ALL.flatMap((k, i) => [{ id: `s${n}-e${i}`, port: `set_${i}`, value: k.texts[n % k.texts.length] }, ...(n % 2 ? [{ id: `s${n}-c${i}`, port: `copy_${i}`, value: `in_${i}` }] : [])]),
    exit: n % 2 ? undefined : ALL.map((_, i) => ({ id: `s${n}-x${i}`, port: `copy_${i}`, value: `in_${i}` })),
  }));
  const transitions = states.map((s, n) => ({ id: `t${n}`, from: s.id, to: `s${(n + 1) % most}`, order: 1 }));
  const rows = Array.from({ length: 60 }, (_, n) => Object.fromEntries(ALL.map((k, i) => [`in_${i}`, k.values[n % k.values.length]])));
  return { chart: { ports, states, transitions, start: 's0' }, rows };
}

/** Names that a person can give to a state, and that end a comment, are words of C++ or of the class, or become one name. */
export const WILD_NAMES = [
  'On.High', 'On_High', 'On High', 'high', 'a/*b', 'a*/b', 'x*\\', '/\\*', 'end\\', 'end??/', 'end ?\\?/', 'two\nlines', 'one\r\nmore', '\u2028', '\u202eturned', '//', '{{ x }}', '{% if %}', '"', '', '_', '1',
  '日本', 'été', 'state_', 'stateFault_', 'state', 'stateFault', 'step', 'init', 'start', 'exitTo', 'State', 'Block', 'In', 'Out', 'in', 'out', 'std', 'types', 'class', 'NULL', 'EOF', 'NotStarted', 'To',
];
/** Each of them as a state with times, and inside it a state with the next name. Ports have names of the class as well. */
export function wildChart(): Chart {
  const port = (name: string, direction: 'in' | 'out', type: string): ChartPort => ({ id: `P-${name}`, name, direction, type });
  const states = WILD_NAMES.flatMap((name, i): ChartState[] => [
    { id: `s${i}`, name, start: `i${i}`, exit: [{ id: `x${i}`, port: 'out_a', value: String(i) }] },
    { id: `i${i}`, name: WILD_NAMES[(i + 1) % WILD_NAMES.length], outer: `s${i}`, entry: [{ id: `e${i}`, port: 'out', value: String(i) }] },
  ]);
  const transitions = WILD_NAMES.flatMap((_, i): ChartTransition[] => [
    { id: `t${i}`, from: `s${i}`, to: `s${(i + 1) % WILD_NAMES.length}`, condition: 'after(0.2, sec)\n  && \r\n !(in &&\u2028 step)', order: 1 },
    { id: `u${i}`, from: `i${i}`, to: `i${i}`, condition: 'duration(state_, sec) >= 0.1', order: 1 },
  ]);
  return {
    ports: [...['in', 'step', 'state_', 'stateFault_', 'init', 'start', 'exitTo', 'State', 'types'].map((n) => port(n, 'in', 'boolean')), ...['out', 'out_', 'out_a', 'a', 'a_', 'init_', 'held_1'].map((n) => port(n, 'out', 'uint8'))],
    states, transitions, start: 's0',
  };
}
