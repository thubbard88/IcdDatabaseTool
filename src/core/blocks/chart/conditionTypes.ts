import { sameUnit } from '../../units';
import { parts, type Condition, type Place, type Value } from './condition';
import type { ChartPort } from './types';
import { exampleOf, isUntyped, kindOf, sameType, typeName, valueIn } from './values';

/** Whether a condition or an action makes sense for the ports of a block. Each answer is a list of whole sentences. */

const say = ({ line, column }: Place, text: string) => `Line ${line}, column ${column}: ${text}`;

const withUnit = (p: ChartPort) => (p.unit ? `"${p.name}" in ${p.unit}` : `"${p.name}" without a unit`);

const unitsMatch = (a: string | undefined, b: string | undefined) => (a && b ? sameUnit(a, b) : !a && !b);

/** A name alone is always a port. Somebody who wrote a value without its type is told so. */
function noPort(name: string, ports: readonly ChartPort[]): string {
  const type = ports.find((p) => p.enumeration?.values.some((v) => v.name === name))?.enumeration;
  return `the block has no port "${name}".${type ? ` A value needs its type in front, as in ${type.name}::${name}.` : ''}`;
}

export function conditionProblems(condition: Condition, ports: readonly ChartPort[]): string[] {
  const found: string[] = [];
  const add = (at: Place, text: string) => { found.push(say(at, text)); };
  const byName = new Map(ports.map((p) => [p.name, p]));

  /** An in port that a chart can read, or a sentence that says why not. */
  const portOf = (c: Extract<Value, { kind: 'name' }>): ChartPort | undefined => {
    const port = byName.get(c.name);
    if (!port) add(c.at, noPort(c.name, ports));
    else if (isUntyped(port)) return undefined;
    else if (port.direction === 'out') add(c.at, `"${c.name}" is an out port. A condition reads only in ports.`);
    else if (!kindOf(port)) add(c.at, `"${c.name}" has the type ${typeName(port)}. A condition reads only a boolean, a number or an enumeration.`);
    else return port;
    return undefined;
  };

  const needsBoolean = (c: Condition, inDuration: boolean) => {
    switch (c.kind) {
      case 'boolean': return;
      case 'number': add(c.at, `${c.text} is a number, but true or false is needed here.`); return;
      case 'enum': add(c.at, `${c.type}::${c.name} is a value of an enumeration, but true or false is needed here. Compare a port with it.`); return;
      case 'name': {
        const port = portOf(c);
        const kind = port && kindOf(port);
        if (kind === 'number') add(c.at, `"${c.name}" is a number, but true or false is needed here. Compare it, as in ${c.name} > 0.`);
        if (kind === 'enumeration') add(c.at, `"${c.name}" is an enumeration, but true or false is needed here. Compare it, as in ${c.name} == ${exampleOf(port!)}.`);
        return;
      }
      case 'not': needsBoolean(c.of, inDuration); return;
      case 'and': case 'or': needsBoolean(c.left, inDuration); needsBoolean(c.right, inDuration); return;
      case 'compare': compares(c, inDuration); return;
      case 'duration': case 'after':
        if (inDuration) add(c.at, `${c.kind} cannot stand inside duration.`);
        if (c.kind === 'duration') needsBoolean(c.of, true);
    }
  };

  const compares = ({ op, left, right, at }: Extract<Condition, { kind: 'compare' }>, inDuration: boolean) => {
    const sides = [left, right].map((c) => {
      if (c.kind === 'number' || c.kind === 'enum') return { typed: c };
      if (c.kind === 'name') {
        const port = portOf(c);
        if (port && kindOf(port) === 'boolean') add(c.at, `"${c.name}" is true or false, but a comparison needs two numbers. Write ${c.name} or !${c.name}.`);
        else if (port) return { port };
        return {};
      }
      if (c.kind === 'boolean') add(c.at, `${c.value} is not a number, but a comparison needs two numbers.`);
      else { add(c.at, 'a comparison needs two numbers, but this is true or false.'); needsBoolean(c, inDuration); }
      return {};
    });
    const [a, b] = sides;
    if (a.typed && b.typed) add(at, 'neither side ever changes. Compare a port.');
    for (const [one, other] of [[a, b], [b, a]]) {
      const held = one.typed && other.port && valueIn(one.typed, other.port);
      if (held && 'why' in held) add(one.typed!.at, held.why);
    }
    const ordered = sides.find((s) => s.port && kindOf(s.port) === 'enumeration')?.port;
    if (ordered && op !== '==' && op !== '!=') add(at, `"${ordered.name}" is an enumeration, which has no order. Compare it with == or !=.`);
    if (!a.port || !b.port) return;
    if (!sameType(a.port, b.port)) add(at, `"${a.port.name}" is ${typeName(a.port)} and "${b.port.name}" is ${typeName(b.port)}. Both sides need the same type.`);
    if (!unitsMatch(a.port.unit, b.port.unit)) add(at, `${withUnit(a.port)} is compared with ${withUnit(b.port)}. Both sides need the same unit.`);
  };

  needsBoolean(condition, false);
  return found;
}

/** Whether an out port can take this value. */
export function valueProblems(value: Value, out: ChartPort, ports: readonly ChartPort[]): string[] {
  if (isUntyped(out)) return [];
  if (!kindOf(out)) return [`"${out.name}" has the type ${typeName(out)}. A chart sets only a boolean, a number or an enumeration.`];
  if (value.kind !== 'name') {
    const held = valueIn(value, out);
    return 'why' in held ? [held.why] : [];
  }
  const from = ports.find((p) => p.name === value.name);
  if (!from) return [say(value.at, noPort(value.name, ports))];
  if (isUntyped(from)) return [];
  if (from.direction === 'out') return [say(value.at, `"${value.name}" is an out port. An action reads only in ports.`)];
  if (!kindOf(from)) return [say(value.at, `"${value.name}" has the type ${typeName(from)}. An action reads only a boolean, a number or an enumeration.`)];
  return [
    ...(sameType(from, out) ? [] : [`"${out.name}" is ${typeName(out)} and "${from.name}" is ${typeName(from)}. Both need the same type.`]),
    ...(unitsMatch(from.unit, out.unit) ? [] : [`${withUnit(out)} cannot take ${withUnit(from)}. Both need the same unit.`]),
  ];
}

/** R31: a number was written for the unit that the port had then. Nothing when that is still its unit. */
function oldUnit(number: Extract<Value, { kind: 'number' }>, unit: string | undefined, port: ChartPort): string[] {
  if (isUntyped(port) || unitsMatch(unit, port.unit)) return [];
  return [say(number.at, `${number.text} was written ${unit ? `in ${unit}` : 'without a unit'}, and "${port.name}" ${port.unit ? `is in ${port.unit}` : 'has no unit'}. Change the number, or confirm it.`)];
}

/** The numbers of a condition whose port has another unit than `units` says, by port ID. */
export function unitProblems(condition: Condition, units: Readonly<Record<string, string>> | undefined, ports: readonly ChartPort[]): string[] {
  return parts(condition).flatMap((c) => {
    if (c.kind !== 'compare') return [];
    return [[c.left, c.right], [c.right, c.left]].flatMap(([number, name]) => {
      const port = name.kind === 'name' && ports.find((p) => p.name === name.name);
      return number.kind === 'number' && port ? oldUnit(number, units?.[port.id], port) : [];
    });
  });
}

/** The same for an action. Only a number has a unit of its own. */
export const actionUnitProblems = (value: Value, unit: string | undefined, out: ChartPort) => (value.kind === 'number' ? oldUnit(value, unit, out) : []);
