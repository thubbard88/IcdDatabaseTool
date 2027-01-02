import { caseType } from '../../../src/core/blocks/logic/cases';
import { definitionOf, ELEMENTS, type ElementOptions } from '../../../src/core/blocks/logic/elements';
import { logicFaults, prepare } from '../../../src/core/blocks/logic/rules';
import type { BaseType, DataType, Logic, LogicElement, LogicLine, LogicPort, NumberType, Scalar, Source, Value } from '../../../src/core/blocks/logic/types';
import { isNumberType, sameType, written } from '../../../src/core/blocks/logic/values';
import { any, limits, random, variants } from '../logic/cppCases';
import { type AnyDefinition, optionsOf } from '../logic/ofCase';

/**
 * Random logic diagrams (#449). The elements, their options and what they take come from the cases in the definitions, so
 * that a new element is in them without a word here. Loops through delayed elements, vectors of 1, 2 and 64, and names
 * that C++ cannot take are in them.
 */

interface Template { d: AnyDefinition; options: ElementOptions; fed: DataType[] }
const TEMPLATES: Template[][] = (ELEMENTS as readonly AnyDefinition[]).map((d) => d.cases.flatMap((c) => [...variants(d, optionsOf(d, c), c.in.map(caseType))].map(([options, fed]) => ({ d, options, fed }))));

/** By element, the templates in groups with the same options, so that one that few cases have, such as a tolerance, comes as often as the others. */
const grouped = (list: readonly Template[]): Template[][] => {
  const groups = new Map<string, Template[]>();
  for (const t of list) { const key = Object.keys(t.options).sort().join(); const group = groups.get(key); if (group) group.push(t); else groups.set(key, [t]); }
  return [...groups.values()];
};

type Random = ReturnType<typeof random>;
const pick = <T>(next: Random, list: readonly T[]): T => list[next(list.length)];

/** Names that the code uses itself, that C++ refuses, or that two elements share. */
const NAMES = ['in', 'out', 'i', 'std', 'types', 'step', 'init', 'and', 'too high', '9 lives', 'limit', 'limit', 'x_', 'x__y', 'a*/b', 'line\nbreak', 'held_count', 'held', 'count', '', 'y0', 'u0', 'NAN', 'Block', 'In'];

interface Signal extends DataType { source: Source }

/** A random value as it is written in an element. */
function textOf(base: BaseType, next: Random): string {
  if (typeof base === 'object') return pick(next, base.values).id;
  const value = any(base, next);
  return typeof value === 'number' && !Number.isFinite(value) ? '0' : String(value);
}

/** The options and the ports of a template, for a diagram whose vectors have this length. */
function shaped({ options, fed }: Template, width: number | undefined, next: Random): { options: ElementOptions; fed: DataType[] } {
  const length = (): { length?: number } => (width !== undefined && next(2) ? { length: width } : {});
  const copy = { ...options } as unknown as Record<string, unknown>;
  const ports = fed.map(({ length: had, ...t }): DataType => ({ ...t, ...(had === undefined ? length() : width === undefined ? {} : { length: width }) }));
  const type = copy.type as DataType | undefined;
  const many = Object.entries(copy).find((x): x is [string, string[]] => Array.isArray(x[1]) && x[1].length > 1);
  if (type) {
    const { length: _, ...rest } = type;
    copy.type = { ...rest, ...(many ? (width === undefined ? {} : { length: width }) : length()) };
  }
  if (many) copy[many[0]] = Array.from({ length: width ?? 1 }, (_, i) => many[1][i % many[1].length]);
  // A value that is written in the element is often another one at each place of a vector.
  const value = copy.value as string[] | undefined;
  const base = type?.base ?? ports[0]?.base;
  if (value && base && width !== undefined && next(2) && ports.every((t) => t.length === width || !t.length)) {
    if (type) copy.type = { ...type, length: width };
    copy.value = Array.from({ length: width }, () => textOf(base, next));
    if (ports[0]) ports[0] = { ...ports[0], length: width };
  }
  // A time that some hundred steps reach.
  if (copy.time) copy.time = { value: pick(next, [0, 0.01, 0.5, 1, 2]), unit: 's' };
  if (copy.time && next(2)) copy.time = { value: pick(next, [10, 30, 700]), unit: 'ms' };
  return { options: copy as unknown as ElementOptions, fed: ports };
}

export interface Made { logic: Logic; dt: number }

export function randomLogic(seed: number): Made {
  const next = random(seed * 7919 + 1);
  const width = pick(next, [undefined, undefined, undefined, 1, 1, 2, 2, 2, 64]);
  const dt = pick(next, [0.01, 0.3, 0.5]);
  const numbers = new Set<BaseType>([pick(next, ['float64', 'float32', 'int8', 'uint8', 'int16', 'uint16', 'int32', 'uint32', 'int64', 'uint64'] as NumberType[])]);
  if (next(2)) numbers.add(pick(next, ['float64', 'float32', 'int32', 'uint64'] as NumberType[]));
  /** Only what has the numbers of this diagram. So arithmetic comes as often as gates. */
  const usable = TEMPLATES.map((list) => grouped(list.filter(({ options, fed }) => [...fed, (options as { type?: DataType }).type].every((t) => !t || !isNumberType(t.base) || numbers.has(t.base))))).filter((x) => x.length);
  const inputs: LogicPort[] = [], elements: LogicElement[] = [], lines: LogicLine[] = [], signals: Signal[] = [];
  const line = (from: Source, to: LogicLine['to']) => lines.push({ id: `l${lines.length}`, from, to });
  const port = (type: DataType): Signal => {
    const id = `u${inputs.length}`;
    inputs.push({ id, name: id, type });
    const signal = { ...type, source: { port: id } };
    signals.push(signal);
    return signal;
  };
  port({ base: 'boolean' });
  port({ base: 'boolean', ...(width === undefined ? {} : { length: width }) });

  const fits = (t: DataType) => (s: Signal) => sameType(s.base, t.base) && s.length === t.length;
  const add = (d: AnyDefinition, options: ElementOptions, fed: readonly Signal[]): Signal | undefined => {
    const gives = d.gives(fed.map((s, i) => ({ base: s.base, ...(s.length === undefined ? {} : { length: s.length }), name: `port ${i + 1}` })), options, d.name);
    if (typeof gives === 'string' || Object.values<(o: ElementOptions) => string | undefined>(d.options).some((check) => check(options))) return undefined;
    const name = next(3) ? undefined : pick(next, NAMES);
    // An ID that does not follow the order of the making, so that the order of working out is another one. blockOf keeps it.
    const id = `E${100000 + ((elements.length * 37 + 11) % 101)}`;
    elements.push({ id, ...(name === undefined ? {} : { name }), ...options } as LogicElement);
    fed.forEach((s, i) => line(s.source, { element: id, at: i + 1 }));
    const signal = { ...gives, source: { element: id } };
    signals.push(signal);
    return signal;
  };

  const wanted = 6 + next(20);
  for (let tries = 0; elements.length < wanted && tries < 2000; tries++) {
    const template = pick(next, pick(next, pick(next, usable)));
    const { options, fed } = shaped(template, width, next);
    const chosen = fed.map((t) => {
      const there = signals.filter(fits(t));
      return there.length && next(8) ? pick(next, there) : port(t);
    });
    add(template.d, options, chosen);
  }

  // A delayed element may read what comes after it: a loop.
  for (const l of lines) {
    const { to } = l;
    if (!('element' in to) || !definitionOf(elements.find((e) => e.id === to.element)!)!.memory?.delayed || !next(2)) continue;
    const now = signals.find((s) => JSON.stringify(s.source) === JSON.stringify(l.from))!;
    const there = signals.filter(fits(now));
    l.from = pick(next, there).source;
  }

  // The ports give booleans only. So a number or a value of an enumeration is seen through a comparison.
  const compare = (ELEMENTS as readonly AnyDefinition[]).find((d) => d.kind === 'compare')!;
  for (const s of signals.filter((x) => x.base !== 'boolean' && 'element' in x.source)) {
    const other = pick(next, signals.filter(fits(s)));
    add(compare, { kind: 'compare', op: pick(next, typeof s.base === 'object' ? ['==', '!='] : ['==', '!=', '<', '<=', '>', '>=']) } as ElementOptions, [s, other]);
  }

  const booleans = signals.filter((s) => s.base === 'boolean' && ('element' in s.source || next(8) === 0));
  const outputs: LogicPort[] = booleans.filter(() => next(5) !== 0).flatMap((s) => (next(6) ? [s] : [s, s])).slice(0, 10).map((s, i) => {
    const id = `y${i}`;
    line(s.source, { port: id });
    return { id, name: id, type: { base: 'boolean', ...(s.length === undefined ? {} : { length: s.length }) } };
  });
  return { logic: { inputs, outputs, elements, lines }, dt };
}

/** What goes in, step by step. Each value often stays for some steps, so that a time is reached. */
export function randomInputs(logic: Logic, steps: number, seed: number): Record<string, Value>[] {
  const next = random(seed + 99);
  // The values that are written in the diagram come in too: a comparison with a limit is wrong first at just the limit.
  const own = (base: BaseType): Scalar[] => logic.elements.flatMap((e) => { const { type, value } = e as { type?: DataType; value?: readonly string[] }; return type && value && sameType(type.base, base) ? value.map((v) => written(base, v)!) : []; });
  const values = new Map(logic.inputs.map(({ type }) => [type!.base, own(type!.base)]));
  const one = (base: BaseType): Scalar => { const near = values.get(base)!; return near.length && !next(4) ? pick(next, near) : next(3) ? any(base, next) : pick(next, limits(base)); };
  const now: Record<string, Value> = Object.fromEntries(logic.inputs.map((p) => [p.name, p.type!.length === undefined ? one(p.type!.base) : Array.from({ length: p.type!.length }, () => one(p.type!.base))]));
  return Array.from({ length: steps }, (_, step) => {
    for (const p of logic.inputs) {
      if (!step) continue;
      const { base, length } = p.type!;
      if (length === undefined) { if (next(6) === 0) now[p.name] = one(base); } else if (next(4) === 0) now[p.name] = (now[p.name] as Scalar[]).map((v) => (next(6) ? v : one(base)));
    }
    return { ...now };
  });
}

/** Nothing is wrong with what was made, and this says so. */
export const wrongWith = ({ logic, dt }: Made): string[] => logicFaults(logic, dt).map((f) => f.text);
export const kindsOf = ({ logic }: Made) => prepare(logic).elements.map((e) => e.kind);
