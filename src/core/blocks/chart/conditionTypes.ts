import { fits, sameUnit } from '../../units';
import type { Condition, Place, Value } from './condition';
import type { ChartPort } from './types';

/** Whether a condition or an action makes sense for the ports of a block. Each answer is a list of whole sentences. */

export const isBoolean = (type: string) => type === 'boolean';
export const isNumber = (type: string) => /^(u?int(8|16|32|64)|float(32|64))$/.test(type);

const say = ({ line, column }: Place, text: string) => `Line ${line}, column ${column}: ${text}`;

const withUnit = (p: ChartPort) => (p.unit ? `"${p.name}" in ${p.unit}` : `"${p.name}" without a unit`);

const unitsMatch = (a: ChartPort, b: ChartPort) => (a.unit && b.unit ? sameUnit(a.unit, b.unit) : !a.unit && !b.unit);

/** What keeps a number from being a value of this type, or nothing. */
function unfit(value: number, type: string): string | undefined {
  if (type.startsWith('float')) return fits(type, value, value) === 'fits' ? undefined : `${value} is too large for ${type}.`;
  if (!Number.isInteger(value)) return `${value} is not a whole number, but ${type} holds only whole numbers.`;
  if (!Number.isSafeInteger(value)) return `${value} is too large to be exact.`;
  return fits(type, value, value) === 'fits' ? undefined : `${value} does not fit into ${type}.`;
}

export function conditionProblems(condition: Condition, ports: readonly ChartPort[]): string[] {
  const found: string[] = [];
  const add = (at: Place, text: string) => { found.push(say(at, text)); };
  const byName = new Map(ports.map((p) => [p.name, p]));

  /** An in port that a chart can read, or a sentence that says why not. An enumeration would begin here and in `compares`. */
  const portOf = (c: Extract<Value, { kind: 'name' }>): ChartPort | undefined => {
    const port = byName.get(c.name);
    if (!port) add(c.at, `the block has no port "${c.name}".`);
    else if (port.direction === 'out') add(c.at, `"${c.name}" is an out port. A condition reads only in ports.`);
    else if (!isBoolean(port.type) && !isNumber(port.type)) add(c.at, `"${c.name}" has the type ${port.type}. A condition reads only a boolean or a number.`);
    else return port;
    return undefined;
  };

  const needsBoolean = (c: Condition, inDuration: boolean) => {
    switch (c.kind) {
      case 'boolean': return;
      case 'number': add(c.at, `${c.value} is a number, but true or false is needed here.`); return;
      case 'name': {
        const port = portOf(c);
        if (port && isNumber(port.type)) add(c.at, `"${c.name}" is a number, but true or false is needed here. Compare it, as in ${c.name} > 0.`);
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

  const compares = ({ left, right, at }: Extract<Condition, { kind: 'compare' }>, inDuration: boolean) => {
    const sides = [left, right].map((c) => {
      if (c.kind === 'number') return { number: c };
      if (c.kind === 'name') {
        const port = portOf(c);
        if (port && !isNumber(port.type)) add(c.at, `"${c.name}" is true or false, but a comparison needs two numbers. Write ${c.name} or !${c.name}.`);
        else if (port) return { port };
        return {};
      }
      if (c.kind === 'boolean') add(c.at, `${c.value} is not a number, but a comparison needs two numbers.`);
      else { add(c.at, 'a comparison needs two numbers, but this is true or false.'); needsBoolean(c, inDuration); }
      return {};
    });
    const [a, b] = sides;
    if (a.number && b.number) add(at, 'both sides are numbers that never change. Compare a port.');
    for (const [one, other] of [[a, b], [b, a]]) {
      const why = one.number && other.port && unfit(one.number.value, other.port.type);
      if (why) add(one.number!.at, `"${other.port!.name}" is ${other.port!.type}. ${why}`);
    }
    if (!a.port || !b.port) return;
    if (a.port.type !== b.port.type) add(at, `"${a.port.name}" is ${a.port.type} and "${b.port.name}" is ${b.port.type}. Both sides need the same type.`);
    if (!unitsMatch(a.port, b.port)) add(at, `${withUnit(a.port)} is compared with ${withUnit(b.port)}. Both sides need the same unit.`);
  };

  needsBoolean(condition, false);
  return found;
}

/** Whether an out port can take this value. */
export function valueProblems(value: Value, out: ChartPort, ports: readonly ChartPort[]): string[] {
  if (!isBoolean(out.type) && !isNumber(out.type)) return [`"${out.name}" has the type ${out.type}. A chart sets only a boolean or a number.`];
  if (value.kind === 'boolean') return isBoolean(out.type) ? [] : [`"${out.name}" is ${out.type} and cannot be ${value.value}.`];
  if (value.kind === 'number') {
    const why = isBoolean(out.type) ? `It can only be true or false, not ${value.value}.` : unfit(value.value, out.type);
    return why ? [`"${out.name}" is ${out.type}. ${why}`] : [];
  }
  const from = ports.find((p) => p.name === value.name);
  if (!from) return [say(value.at, `the block has no port "${value.name}".`)];
  if (from.direction === 'out') return [say(value.at, `"${value.name}" is an out port. An action reads only in ports.`)];
  return [
    ...(from.type === out.type ? [] : [`"${out.name}" is ${out.type} and "${from.name}" is ${from.type}. Both need the same type.`]),
    ...(unitsMatch(from, out) ? [] : [`${withUnit(out)} cannot take ${withUnit(from)}. Both need the same unit.`]),
  ];
}
