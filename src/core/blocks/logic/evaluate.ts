import { CHOICES, type Choices } from './choices';
import { logicProblems, prepare } from './rules';
import { stepsOf } from './steps';
import type { Gate, Logic, LogicElement, NumberType, Scalar, Shape, Source, Value } from './types';
import { arithmetic, compare, GATES, holds, isGate, written } from './values';

/**
 * The reference for the generated C++ (#449): what a logic diagram gives at each step.
 * docs/design/software-blocks-logic.md has the rules by number.
 */

/**
 * What is kept from one step to the next, by the ID of the element: one value for each value of a vector. An edge
 * detect starts with an empty list, because there is no step before the first.
 */
export type Memory = Readonly<Record<string, readonly Scalar[]>>;
export type Values = Readonly<Record<string, Value>>;

/** The memory before the first step. */
export function startMemory(logic: Logic, dt: number): Memory {
  refuse(logic, dt);
  const { shapes } = prepare(logic);
  return Object.fromEntries(logic.elements.flatMap((e): [string, Scalar[]][] => {
    const all = (value: Scalar): [string, Scalar[]][] => [[e.id, Array.from({ length: shapes.get(e.id)!.length ?? 1 }, () => value)]];
    switch (e.kind) {
      case 'latch': return all(e.start ?? false);
      case 'edge': return [[e.id, []]];
      case 'on-delay': return all(0);
      // As if it had been false for long: it gives false until something true has come.
      case 'off-delay': return all(valuesFor(e.time, dt));
      case 'unit-delay': return all(written(e.type, e.start)!);
      default: return [];
    }
  }));
}

/** A diagram with a problem has no meaning, so it is not worked out. */
function refuse(logic: Logic, dt: number): void {
  const [first] = logicProblems(logic, dt);
  if (first) throw new Error(first.text);
}

/** Whether this can be the memory of the element. One of an older diagram would give wrong results without an error. */
function fits(e: LogicElement, kept: readonly Scalar[], { type, length = 1 }: Shape): boolean {
  if (kept.length !== length && !(e.kind === 'edge' && !kept.length)) return false;
  return kept.every((v) => (e.kind === 'on-delay' || e.kind === 'off-delay' ? typeof v === 'number' : holds(type, v)));
}

const listOf = (v: Value): readonly Scalar[] => (Array.isArray(v) ? v : [v as Scalar]);

/**
 * One step. Nothing that is given is changed. The inputs and outputs are by the ID of the port. dt is the time of one
 * step in seconds, and has to be the same at every step, because a time is counted in steps.
 */
export function step(logic: Logic, memory: Memory, inputs: Values, dt: number, choices: Choices = CHOICES): { memory: Memory; outputs: Values } {
  refuse(logic, dt);
  const { elements, feeds, shapes, ends } = prepare(logic);

  const given = new Map(logic.inputs.map((p) => [p.id, take(p.name, p, Object.hasOwn(inputs, p.id) ? inputs[p.id] : undefined)]));
  const results = new Map<string, readonly Scalar[]>();
  const of = (s: Source) => ('port' in s ? given.get(s.port)! : results.get(s.element)!);
  const before = (e: LogicElement) => {
    const kept = Object.hasOwn(memory, e.id) ? memory[e.id] : undefined;
    if (!kept || !fits(e, kept, shapes.get(e.id)!)) throw new Error(`The memory has nothing for "${e.name ?? e.id}" that fits this diagram. Begin with startMemory.`);
    return kept;
  };

  const after: [string, readonly Scalar[]][] = [];
  for (const e of elements) {
    if (e.kind === 'unit-delay') { results.set(e.id, before(e)); continue; }
    if (e.kind === 'constant') { results.set(e.id, listOf(e.value).map((v) => written(e.type, v)!)); continue; }
    const sources = feeds.get(e.id)! as readonly Source[];
    const fed = sources.map(of);
    if (isGate(e)) {
      const gate = GATES[e.kind];
      // One port: all its values together give one. Several ports: value by value.
      results.set(e.id, fed.length === 1 ? [gate(fed[0] as readonly boolean[])] : each(shapes.get(e.id)!, fed, (v) => gate(v as boolean[])));
      continue;
    }
    const first = sources[0];
    const type = ('port' in first ? logic.inputs.find((p) => p.id === first.port)! : shapes.get(first.element)!).type as NumberType;
    const kept: Scalar[] = [];
    const held = e.kind === 'latch' || e.kind === 'edge' || e.kind === 'on-delay' || e.kind === 'off-delay' ? before(e) : [];
    results.set(e.id, each(shapes.get(e.id)!, fed, (v, i) => {
      const [value, keep] = one(e, type, v, held[i], dt, choices);
      if (keep !== undefined) kept.push(keep);
      return value;
    }));
    if (kept.length) after.push([e.id, kept]);
  }
  // A unit delay takes what this step gave it only when all is worked out.
  for (const e of elements) if (e.kind === 'unit-delay') after.push([e.id, of(feeds.get(e.id)![0]!)]);

  return {
    memory: Object.fromEntries(after),
    outputs: Object.fromEntries(logic.outputs.map((p) => { const v = of(ends.get(p.id)!); return [p.id, p.length === undefined ? v[0] : v]; })),
  };
}

/** Value by value. One value that goes with a vector is used for each of its places. */
function each(shape: Shape, fed: readonly (readonly Scalar[])[], f: (values: Scalar[], i: number) => Scalar): Scalar[] {
  // Every vector here has the length of the result, so a list of one is one value, or a vector of 1 beside vectors of 1.
  return Array.from({ length: shape.length ?? 1 }, (_, i) => f(fed.map((v) => (v.length === 1 ? v[0] : v[i])), i));
}

/**
 * How many equal values in a row a time takes. At the first one no time has passed, so it is one more than the steps.
 * 2 s at 0.01 s are 200 steps, and lie between value 1 and value 201.
 */
const valuesFor = (time: number, dt: number) => stepsOf(time, dt) + 1;

type Pointwise = Exclude<LogicElement, { kind: Gate | 'unit-delay' | 'constant' }>;

/** What an element gives for single values, and what it keeps for the next step, if it keeps anything. */
function one(e: Pointwise, type: NumberType, v: readonly Scalar[], held: Scalar | undefined, dt: number, choices: Choices): [Scalar, Scalar?] {
  switch (e.kind) {
    case 'NOT': return [!v[0]];
    case 'compare': return [compare(e.op, type, v[0], v[1], e.tolerance, choices)];
    case 'select': return [v[0] ? v[1] : v[2]];
    case 'latch': {
      const [set, reset] = v as boolean[];
      const now = e.wins === 'set' ? set || (held as boolean && !reset) : !reset && (set || held as boolean);
      return [now, now];
    }
    case 'edge': {
      const [now] = v as boolean[];
      const rising = held === false && now, falling = held === true && !now;
      return [e.edge === 'rising' ? rising : e.edge === 'falling' ? falling : rising || falling, now];
    }
    case 'on-delay': {
      // The true values in a row, this one too. The count stops at the time, so it never grows too large.
      const most = valuesFor(e.time, dt), count = v[0] ? Math.min((held as number) + 1, most) : 0;
      return [v[0] === true && count >= most, count];
    }
    case 'off-delay': {
      const most = valuesFor(e.time, dt), count = v[0] ? 0 : Math.min((held as number) + 1, most);
      return [v[0] === true || count < most, count];
    }
    case 'multiply': return [arithmetic(e.kind, type, v[0], written(type, e.by)!, choices)];
    case 'add': case 'subtract': case 'min': case 'max': return [arithmetic(e.kind, type, v[0], v[1], choices)];
    case 'negate': case 'abs': return [arithmetic(e.kind, type, v[0], v[0], choices)];
  }
}

/** A value that comes from outside has to be just what the port says. Nothing is converted or cut. */
function take(name: string, shape: Shape, value: Value | undefined): readonly Scalar[] {
  const list = value === undefined ? [] : listOf(value);
  const sized = shape.length === undefined ? value !== undefined && !Array.isArray(value) : Array.isArray(value) && list.length === shape.length;
  if (!sized || !list.every((v) => holds(shape.type, v))) throw new Error(`The value for port "${name}" is not ${shape.length === undefined ? `a ${shape.type}` : `a vector of ${shape.length} × ${shape.type}`}.`);
  // A copy, so that a list which the caller changes later does not change the memory.
  return [...list];
}
