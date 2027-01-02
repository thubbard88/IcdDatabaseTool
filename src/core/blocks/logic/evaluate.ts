import type { At, Memory as Keeps } from './definition';
import { definitionOf } from './elements';
import { logicFaults, prepare } from './rules';
import type { BaseType, DataType, ElementOptions, Logic, LogicElement, Scalar, Source, Value } from './types';
import { holds, typeName } from './values';

/**
 * The reference for the generated C++ (#449): what a logic diagram gives at each step.
 * docs/design/software-blocks-logic.md has the rules by number.
 */

/**
 * What is kept from one step to the next, by the ID of the element: one value for each value of a vector. The list
 * is empty before the first step for an element that has to know that there was no step before it.
 */
export type LogicMemory = Readonly<Record<string, readonly Scalar[]>>;
export type LogicValues = Readonly<Record<string, Value>>;

/** The memory before the first step. */
export function startLogic(logic: Logic, dt: number): LogicMemory {
  refuse(logic, dt);
  const { shapes } = prepare(logic);
  return Object.fromEntries(logic.elements.flatMap((e): [string, Scalar[]][] => {
    const memory = definitionOf(e)!.memory;
    if (!memory) return [];
    const start = memory.start(e, dt);
    return [[e.id, start === undefined ? [] : Array.from({ length: shapes.get(e.id)!.length ?? 1 }, () => start)]];
  }));
}

/** A diagram with a fault has no meaning, so it is not worked out. */
function refuse(logic: Logic, dt: number): void {
  const [first] = logicFaults(logic, dt);
  if (first) throw new Error(first.text);
}

/** Whether this can be the memory of the element. One of an older diagram would give wrong results without an error. */
function fits(memory: Keeps<ElementOptions>, e: LogicElement, kept: readonly Scalar[], { base, length = 1 }: DataType, dt: number): boolean {
  if (kept.length !== length && !(!kept.length && memory.start(e, dt) === undefined)) return false;
  return kept.every((v) => (memory.holds === 'count' ? typeof v === 'number' : holds(base, v)));
}

const listOf = (v: Value): readonly Scalar[] => (Array.isArray(v) ? v : [v as Scalar]);

/**
 * One step. Nothing that is given is changed. What goes in and comes out is by the ID of the port. dt is the time of one
 * step in seconds, and has to be the same at every step, because a time is counted in steps.
 */
export function stepLogic(logic: Logic, memory: LogicMemory, inputs: LogicValues, dt: number): { memory: LogicMemory; outputs: LogicValues } {
  const { memory: after, of } = stepElements(logic, memory, inputs, dt);
  const { ends } = prepare(logic);
  return { memory: after, outputs: Object.fromEntries(logic.outputs.map((p) => { const v = of(ends.get(p.id)!); return [p.id, p.type!.length === undefined ? v[0] : v]; })) };
}

/** One step, with a way to read what each element and each port gives: a list, also for one value. */
export function stepElements(logic: Logic, memory: LogicMemory, inputs: LogicValues, dt: number): { memory: LogicMemory; of(s: Source): readonly Scalar[] } {
  refuse(logic, dt);
  const { elements, feeds, shapes } = prepare(logic);

  const given = new Map(logic.inputs.map((p) => [p.id, take(p.name, p.type!, Object.hasOwn(inputs, p.id) ? inputs[p.id] : undefined)]));
  const results = new Map<string, readonly Scalar[]>();
  const of = (s: Source) => ('port' in s ? given.get(s.port)! : results.get(s.element)!);
  const typeOf = (s: Source): BaseType => ('port' in s ? logic.inputs.find((p) => p.id === s.port)!.type! : shapes.get(s.element)!).base;
  const before = (e: LogicElement, keeps: Keeps<ElementOptions>) => {
    const kept = Object.hasOwn(memory, e.id) ? memory[e.id] : undefined;
    if (!kept || !fits(keeps, e, kept, shapes.get(e.id)!, dt)) throw new Error(`The memory has nothing for "${e.name ?? e.id}" that fits this diagram. Begin with startLogic.`);
    return kept;
  };

  const after: [string, readonly Scalar[]][] = [];
  const late: (() => void)[] = [];
  for (const e of elements) {
    const { memory: keeps, gathers, evaluate } = definitionOf(e)!;
    const sources = feeds.get(e.id)! as readonly Source[], shape = shapes.get(e.id)!;
    const held = keeps ? before(e, keeps) : [];
    const at: At<ElementOptions> = { options: e, types: sources.map(typeOf), place: 0, dt };
    const give = (fed: readonly (readonly Scalar[])[]) => { results.set(e.id, gathers && fed.length === 1 ? [evaluate(fed[0], at, undefined)] : each(shape, fed, (v, place) => evaluate(v, { ...at, place }, held[place]))); };
    const keep = () => { if (keeps) after.push([e.id, each(shape, sources.map(of), (v, place) => keeps.next(v, { ...at, place }, held[place]))]); };
    // It gives only what it held, and takes what this step gives it when all is worked out.
    if (keeps?.delayed) { give([]); late.push(keep); } else { give(sources.map(of)); keep(); }
  }
  for (const keep of late) keep();

  return { memory: Object.fromEntries(after), of };
}

/** Value by value. One value that goes with a vector is used for each of its places. */
function each(shape: DataType, fed: readonly (readonly Scalar[])[], f: (values: Scalar[], i: number) => Scalar): Scalar[] {
  // Every vector here has the length of the result, so a list of one is one value, or a vector of 1 beside vectors of 1.
  return Array.from({ length: shape.length ?? 1 }, (_, i) => f(fed.map((v) => (v.length === 1 ? v[0] : v[i])), i));
}

/** A value that comes from outside has to be just what the port says. Nothing is converted or cut. */
function take(name: string, shape: DataType, value: Value | undefined): readonly Scalar[] {
  const kind = typeName(shape.base).replace(/^the /, 'value of the ');
  const list = value === undefined ? [] : listOf(value);
  const sized = shape.length === undefined ? value !== undefined && !Array.isArray(value) : Array.isArray(value) && list.length === shape.length;
  if (!sized || !list.every((v) => holds(shape.base, v))) throw new Error(`The value for port "${name}" is not ${shape.length === undefined ? `a ${kind}` : `a vector of ${shape.length} × ${kind}`}.`);
  // A copy, so that a list which the caller changes later does not change the memory.
  return [...list];
}
