// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { logicProblems } from '../../../src/core/blocks/logic/rules';
import type { ElementOptions, Logic, LogicElement, LogicLine } from '../../../src/core/blocks/logic/types';
import { build } from './build';
import { DIAGRAMS } from './diagrams';

const says = (logic: Logic, dt: number | undefined = 0.01) => logicProblems(logic, dt).map((p) => p.text);
/** One element "e" that reads the ports a, b, c, … of these shapes. Its result is not led to a port, because only what goes in is looked at. */
const alone = (options: ElementOptions, ...shapes: string[]) => {
  const names = shapes.map((_, i) => 'abcdefgh'[i]);
  return says(build(Object.fromEntries(shapes.map((s, i) => [names[i], s])), { e: [options, ...names] }, {}));
};

describe('what a gate takes', () => {
  it.each(['AND', 'OR', 'XOR', 'NAND', 'NOR', 'NXOR'] as const)('%s: one vector, several scalars, a vector and a scalar, two vectors of one length', (kind) => {
    expect(alone({ kind, inputs: 1 }, 'boolean[3]')).toEqual([]);
    expect(alone({ kind, inputs: 3 }, 'boolean', 'boolean', 'boolean')).toEqual([]);
    expect(alone({ kind, inputs: 2 }, 'boolean[3]', 'boolean')).toEqual([]);
    expect(alone({ kind, inputs: 2 }, 'boolean[3]', 'boolean[3]')).toEqual([]);
  });
  it.each(['AND', 'OR', 'XOR', 'NAND', 'NOR', 'NXOR'] as const)('%s: vectors of different length are refused', (kind) => {
    expect(alone({ kind, inputs: 2 }, 'boolean[3]', 'boolean[2]')).toEqual([`${kind} "e": "a" is a vector of 3 and "b" is a vector of 2. Vectors need the same length.`]);
    expect(alone({ kind, inputs: 3 }, 'boolean', 'boolean[3]', 'boolean[1]')).toEqual([`${kind} "e": "b" is a vector of 3 and "c" is a vector of 1. Vectors need the same length.`]);
  });
  it('a number is refused', () => {
    expect(alone({ kind: 'AND', inputs: 2 }, 'boolean', 'int8')).toEqual(['AND "e": "b" is int8. It has to be boolean. Use a comparison first.']);
    for (const options of [{ kind: 'NOT' }, { kind: 'edge', edge: 'both' }, { kind: 'on-delay', time: 1 }, { kind: 'off-delay', time: 1 }] as const) expect(alone(options, 'float32')[0], options.kind).toContain('It has to be boolean.');
    expect(alone({ kind: 'latch' }, 'boolean', 'float32')[0]).toContain('"b" is float32. It has to be boolean.');
  });
  it('the number of ports is a whole number from 1, and NOT has one', () => {
    for (const inputs of [0, -1, 1.5]) expect(alone({ kind: 'OR', inputs })).toEqual(['OR "e" needs a whole number of ports, 1 or more.']);
    expect(alone({ kind: 'NOT', inputs: 2 } as ElementOptions, 'boolean', 'boolean')).toEqual(['NOT "e" always has one port.']);
    expect(alone({ kind: 'NOT' }, 'boolean', 'boolean')).toEqual(['NOT "e" has no port 2.']);
  });
  it('one port with a vector gives one value, and NOT gives a vector', () => {
    const to = (options: ElementOptions, out: string) => says(build({ v: 'boolean[3]' }, { e: [options, 'v'] }, { y: [out, 'e'] }));
    expect(to({ kind: 'AND', inputs: 1 }, 'boolean')).toEqual([]);
    expect(to({ kind: 'AND', inputs: 1 }, 'boolean[3]')).toEqual(['Port "y" is a vector of 3, and AND "e" is one value. Both need the same length.']);
    expect(to({ kind: 'NOT' }, 'boolean[3]')).toEqual([]);
    expect(to({ kind: 'NOT' }, 'boolean')).toEqual(['Port "y" is one value, and NOT "e" is a vector of 3. Both need the same length.']);
  });
});

describe('numbers', () => {
  const pairs: ElementOptions[] = [{ kind: 'compare', op: '<' }, { kind: 'add' }, { kind: 'subtract' }, { kind: 'min' }, { kind: 'max' }];
  it.each(pairs.map((o) => [o.kind, o] as const))('%s: the same type, unit and length', (_, options) => {
    expect(alone(options, 'float32[2] ft', 'float32 ft')).toEqual([]);
    expect(alone(options, 'float32', 'float64')[0]).toContain('"a" is float32 and "b" is float64. Both need the same type.');
    expect(alone(options, 'float32 ft', 'float32 m')[0]).toContain('"a" is in ft and "b" is in m. Both need the same unit.');
    expect(alone(options, 'float32 ft', 'float32')[0]).toContain('"a" is in ft and "b" has no unit. Both need the same unit.');
    expect(alone(options, 'float32[2]', 'float32[3]')[0]).toContain('Vectors need the same length.');
    expect(alone(options, 'float32', 'boolean')[0]).toContain('"b" is boolean. It has to be a number.');
  });
  it('a unit may be spelled in another way, and one that nobody knows is equal to itself', () => {
    expect(alone({ kind: 'add' }, 'float32 kt', 'float32 kn')).toEqual([]);
    expect(alone({ kind: 'add' }, 'float32 widgets', 'float32 widgets')).toEqual([]);
  });
  it('select needs a boolean to choose, and two of the same', () => {
    expect(alone({ kind: 'select' }, 'boolean', 'int8 s', 'int8 s')).toEqual([]);
    expect(alone({ kind: 'select' }, 'int8', 'int8', 'int8')[0]).toContain('"a" is int8. It has to be boolean.');
    expect(alone({ kind: 'select' }, 'boolean', 'int8', 'boolean')[0]).toContain('Both need the same type.');
    expect(alone({ kind: 'select' }, 'boolean', 'int8 s', 'int8 ms')[0]).toContain('Both need the same unit.');
    expect(alone({ kind: 'select' }, 'boolean[2]', 'int8[3]', 'int8')[0]).toContain('Vectors need the same length.');
  });
  it('the unit goes on through arithmetic, select and unit delay', () => {
    const logic = (limit: string) => build({ s: 'boolean', a: 'int8 ft', limit }, {
      e1: [{ kind: 'negate' }, 'a'], e2: [{ kind: 'multiply', by: 2 }, 'e1'], e3: [{ kind: 'select' }, 's', 'e2', 'a'], e4: [{ kind: 'unit-delay', type: 'int8', unit: 'ft', start: 0 }, 'e3'], e5: [{ kind: 'compare', op: '>' }, 'e4', 'limit'],
    }, { y: ['boolean', 'e5'] });
    expect(says(logic('int8 ft'))).toEqual([]);
    expect(says(logic('int8 m'))).toEqual(['Comparison "e5": Unit delay "e4" is in ft and "limit" is in m. Both need the same unit.']);
  });
  it('a tolerance is for == and != on floating point', () => {
    expect(alone({ kind: 'compare', op: '==', tolerance: 0.1 }, 'float32', 'float32')).toEqual([]);
    expect(alone({ kind: 'compare', op: '<', tolerance: 0.1 }, 'float32', 'float32')).toEqual(['Comparison "e" has a tolerance. Only == and != can have one.']);
    expect(alone({ kind: 'compare', op: '==', tolerance: 1 }, 'int8', 'int8')).toEqual(['Comparison "e" has a tolerance. Only float32 and float64 can have one.']);
    for (const tolerance of [-1, NaN, Infinity]) expect(alone({ kind: 'compare', op: '==', tolerance }, 'float32', 'float32')).toEqual(['Comparison "e" needs a tolerance of 0 or more.']);
    expect(alone({ kind: 'compare', op: '==', tolerance: 1e-60 }, 'float32', 'float32')).toEqual(['Comparison "e" has a tolerance that float32 cannot hold.']);
  });
  it('a constant has to fit its type', () => {
    const constant = (type: string, value: unknown) => alone({ kind: 'constant', type, value } as ElementOptions);
    for (const [type, value] of [['int8', -128], ['uint8', 255], ['int64', 2n ** 63n - 1n], ['float32', 0.1], ['boolean', false], ['int8', [1, 2]]] as const) expect(constant(type, value), type).toEqual([]);
    for (const [type, value] of [['int8', 128], ['uint8', -1], ['int8', 1.5], ['int64', 1], ['uint64', 2n ** 64n], ['float32', 1e39], ['float32', 1e-60], ['float64', NaN], ['boolean', 1], ['int8', [1, 200]], ['int8', undefined]] as const) expect(constant(type, value), `${type} ${String(value)}`).toEqual([`Constant "e" has a value that ${type} cannot hold.`]);
    expect(constant('int8', [])).toEqual(['Constant "e" has no value.']);
    expect(constant('word', 1)).toEqual(['Constant "e" has the type word, which a logic block does not know.']);
    expect(alone({ kind: 'multiply', by: 1.5 }, 'int8')).toEqual(['Multiply by a constant "e" has a constant that int8 cannot hold.']);
  });
});

describe('what keeps a logic block a monitor', () => {
  it('a number that reaches a port of the block is refused', () => {
    const text = 'Port "y" gives a number (float32). A logic block gives only booleans. Compare the number with a limit, or use a code block.';
    const sum = (out: string) => build({ a: 'float32' }, { e: [{ kind: 'abs' }, 'a'] }, { y: [out, 'e'] });
    expect(says(sum('float32'))).toEqual([text]);
    // Also when the port says that it is boolean.
    expect(says(sum('boolean'))).toEqual([text]);
    expect(says(build({ a: 'float32' }, {}, { y: ['float32', 'a'] }))).toEqual([text]);
  });
  it('two signals cannot be multiplied', () => {
    expect(alone({ kind: 'multiply', by: 2 }, 'float32', 'float32')).toEqual(['Multiply by a constant "e" cannot multiply two signals. Use a code block for that.']);
  });
  it('an element that is not on the list is refused', () => {
    for (const kind of ['divide', 'IMPLY', 'toString']) expect(alone({ kind } as unknown as ElementOptions, 'float32', 'float32')).toEqual([`Element "e" is of the kind "${kind}", which a logic block does not have. Use a code block for it.`]);
  });
});

describe('lines, loops and options', () => {
  const ok = build({ a: 'boolean' }, { e: [{ kind: 'NOT' }, 'a'] }, { y: ['boolean', 'e'] });
  const more = (...lines: Omit<LogicLine, 'id'>[]): Logic => ({ ...ok, lines: [...ok.lines, ...lines.map((l, i) => ({ ...l, id: `more${i}` }))] });
  it('each port has one line, and each line two ends', () => {
    expect(says(ok)).toEqual([]);
    expect(says({ ...ok, lines: ok.lines.slice(1) })).toEqual(['Port 1 of NOT "e" has no line.']);
    expect(says({ ...ok, lines: ok.lines.slice(0, 1) })).toEqual(['Port "y" has no line.']);
    expect(says(more({ from: { port: 'gone' }, to: { port: 'y' } }))).toEqual(['A line begins at "gone", which is not there.']);
    expect(says(more({ from: { port: 'a' }, to: { element: 'gone', at: 1 } }, { from: { port: 'a' }, to: { port: 'a' } }))).toEqual(['A line ends at "gone", which is not there.', 'A line ends at "a", which is not there.']);
  });
  it('after a merge, two lines to one port are said, and none is chosen', () => {
    expect(says(more({ from: { port: 'a' }, to: { element: 'e', at: 1 } }))).toEqual(['Port 1 of NOT "e" has two lines. It can have one.']);
    expect(says(more({ from: { port: 'a' }, to: { port: 'y' } }))).toEqual(['Port "y" has two lines. It can have one.']);
  });
  it('no ID is used twice', () => {
    expect(says({ ...ok, elements: [...ok.elements, { id: 'e', kind: 'latch' }] })).toEqual(['Two elements have the ID "e". Each needs its own.']);
    expect(says({ ...ok, outputs: [...ok.outputs, ok.inputs[0]] })).toEqual(['Two ports of the block have the ID "a". Each needs its own.']);
    expect(says({ ...ok, lines: [...ok.lines, ok.lines[0]] })).toEqual(['Two lines have the ID "line1". Each needs its own.']);
  });
  it('a port needs a type that is known, and a length of 1 or more', () => {
    expect(says(build({ a: 'word' }, { e: [{ kind: 'NOT' }, 'a'] }, { y: ['boolean', 'e'] }))).toEqual(['Port "a" has the type word, which a logic block does not know.']);
    expect(says(build({ a: 'boolean' }, {}, { y: ['boolean[0]', 'a'] }))).toContain('Port "y" needs a length that is a whole number, 1 or more.');
  });
  it('a loop needs a unit delay, and the sentence names only what is in the loop', () => {
    const loop = (last: ElementOptions): Logic => build({ a: 'boolean' }, { after: [{ kind: 'NOT' }, 'g'], g: [{ kind: 'AND', inputs: 2 }, 'a', 'back'], back: [last, 'g'] }, { y: ['boolean', 'after'] });
    expect(says(loop({ kind: 'NOT' }))).toEqual(['There is a loop without a unit delay: NOT "back" → AND "g" → NOT "back". Put a unit delay into it.']);
    expect(says(loop({ kind: 'on-delay', time: 1 }))[0]).toContain('There is a loop without a unit delay');
    expect(says(loop({ kind: 'unit-delay', type: 'boolean', start: false }))).toEqual([]);
  });
  it('a unit delay gets just what it states', () => {
    const delay = (shape: object, a: string) => alone({ kind: 'unit-delay', start: 0, ...shape } as ElementOptions, a);
    expect(delay({ type: 'int8', length: 2, unit: 'ft' }, 'int8[2] ft')).toEqual([]);
    expect(delay({ type: 'int8' }, 'int16')).toEqual(['Unit delay "e" is int8, and "a" is int16. Both need the same type.']);
    expect(delay({ type: 'int8', length: 2 }, 'int8')).toEqual(['Unit delay "e" is a vector of 2, and "a" is one value. Both need the same length.']);
    expect(delay({ type: 'int8', unit: 'ft' }, 'int8 m')).toEqual(['Unit delay "e": it is in ft and "a" is in m. Both need the same unit.']);
    expect(delay({ type: 'int8', start: 300 }, 'int8')).toEqual(['Unit delay "e" has a start value that int8 cannot hold.']);
    expect(delay({ type: 'word' }, 'int8')).toEqual(['Unit delay "e" has the type word, which a logic block does not know.']);
  });
  it('options that are written by hand are checked', () => {
    const wrong: [object, string][] = [
      [{ kind: 'compare', op: '=' }, 'has no comparison that is known'], [{ kind: 'latch', wins: 'both' }, 'whether set or reset wins'], [{ kind: 'latch', start: 1 }, 'a start value that is true or false'],
      [{ kind: 'edge', edge: 'up' }, 'a rising edge, a falling edge or both'], [{ kind: 'on-delay', time: -1 }, 'a time of 0 s or more'], [{ kind: 'off-delay', time: NaN }, 'a time of 0 s or more'],
    ];
    for (const [options, text] of wrong) { const found = alone(options as ElementOptions); expect(found).toHaveLength(1); expect(found[0]).toContain(text); }
  });
  it('a time delay needs the rate of the block', () => {
    const { logic } = DIAGRAMS['delay-whole-steps'];
    expect(logicProblems(logic, undefined).map((p) => [p.about, p.text])).toEqual([['d1', 'On delay "d1" needs the rate of the block. Give the block a rate.'], ['d2', 'Off delay "d2" needs the rate of the block. Give the block a rate.']]);
    expect(logicProblems(ok, undefined)).toEqual([]);
    expect(says(logic, 0)).toEqual(['The time of one step has to be more than 0 s.']);
    expect(says(logic, 1e-12)[0]).toContain('takes more than 100 million steps');
  });
  it('a name is said instead of the ID', () => {
    expect(says({ ...ok, elements: [{ ...ok.elements[0], name: 'not ready' } as LogicElement], lines: ok.lines.slice(1) })).toEqual(['Port 1 of NOT "not ready" has no line.']);
  });
});
