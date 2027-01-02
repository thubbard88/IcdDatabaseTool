// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { ACTIVE, MODE } from '../../../src/core/blocks/logic/cases';
import { definitionOf, ELEMENTS } from '../../../src/core/blocks/logic/elements';
import { faceOf, logicFaults } from '../../../src/core/blocks/logic/rules';
import type { DataType, ElementOptions, Logic, LogicElement, LogicLine } from '../../../src/core/blocks/logic/types';
import { build, typeOf } from './build';

const says = (logic: Logic, dt: number | undefined = 0.01) => logicFaults(logic, dt).map((p) => p.text);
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
    for (const options of [{ kind: 'NOT' }, { kind: 'edge', edge: 'both' }, { kind: 'on-delay', time: { value: 1, unit: 's' } }, { kind: 'off-delay', time: { value: 1, unit: 's' } }] as const) expect(alone(options, 'float32')[0], options.kind).toContain('It has to be boolean.');
    expect(alone({ kind: 'latch' }, 'boolean', 'float32')[0]).toContain('"b" is float32. It has to be boolean.');
  });
  it('the number of ports is a whole number from 1, and NOT has one', () => {
    for (const inputs of [0, -1, 1.5, 65536, 1e12]) expect(alone({ kind: 'OR', inputs })).toEqual(['OR "e" needs a whole number of ports, from 1 to 65535.']);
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
      e1: [{ kind: 'negate' }, 'a'], e2: [{ kind: 'multiply', value: ['2'] }, 'e1'], e3: [{ kind: 'select' }, 's', 'e2', 'a'], e4: [{ kind: 'unit-delay', type: typeOf('int8 ft'), start: '0' }, 'e3'], e5: [{ kind: 'compare', op: '>' }, 'e4', 'limit'],
    }, { y: ['boolean', 'e5'] });
    expect(says(logic('int8 ft'))).toEqual([]);
    expect(says(logic('int8 m'))).toEqual(['Comparison "e5": Unit delay "e4" is in ft and "limit" is in m. Both need the same unit.']);
  });
  it('a tolerance is for == and != on floating point', () => {
    const near = (op: string, tolerance: unknown, type: string) => alone({ kind: 'compare', op, tolerance, type: typeOf(type) } as ElementOptions, type, type);
    for (const tolerance of ['0', '0.1', '1e-3', '.5']) expect(near('==', tolerance, 'float32')).toEqual([]);
    expect(near('<', '0.1', 'float32')).toEqual(['Comparison "e" has a tolerance. Only == and != can have one.']);
    expect(near('==', '1', 'int8')).toEqual(['Comparison "e" has a tolerance. Only float32 and float64 can have one.']);
    for (const tolerance of ['-1', 'nan', 'inf', 'NaN', 'Infinity', '', ' 1', '1,5', '0x10', 1]) expect(near('==', tolerance, 'float32')).toEqual(['Comparison "e" needs a tolerance of 0 or more.']);
    expect(near('==', '1e-60', 'float32')).toEqual(['Comparison "e" has a tolerance that float32 cannot hold.']);
  });
  it('a comparison with a written value has one port, and the type and unit of the value are those of the port', () => {
    const limit = (type: object | undefined, a: string, ...more: string[]) => alone({ kind: 'compare', op: '>', value: ['50'], type } as ElementOptions, a, ...more);
    expect(limit(typeOf('int16 m'), 'int16 m')).toEqual([]);
    // After a merge: one person changed the unit of the port, and the other wrote the value.
    expect(limit(typeOf('int16 m'), 'int16 ft')).toEqual(['Comparison "e": what is written in it is in m and "a" is in ft. Both need the same unit.']);
    expect(limit(typeOf('int16'), 'int16 ft')).toEqual(['Comparison "e": what is written in it has no unit and "a" is in ft. Both need the same unit.']);
    expect(limit(typeOf('int16'), 'int32')).toEqual(['Comparison "e": what is written in it is int16 and "a" is int32. Both need the same type.']);
    expect(limit(undefined, 'int16')).toEqual(['Comparison "e" needs the type of the value that is written in it.']);
    // One person joined the second port, and the other wrote a value.
    expect(limit(typeOf('int16'), 'int16', 'int16')).toEqual(['Comparison "e" compares with the value that is written in it, so it has no port 2.']);
    expect(alone({ kind: 'compare', op: '>' }, 'int16')).toEqual(['Port 2 of Comparison "e" has no line.']);
    // A tolerance has a unit as well. A type that is left over from a value that is gone says nothing.
    expect(alone({ kind: 'compare', op: '==', tolerance: '1', type: typeOf('float32 m') }, 'float32 ft', 'float32 ft')[0]).toContain('is in m and "a" is in ft.');
    expect(alone({ kind: 'compare', op: '==', type: typeOf('float32 m') }, 'float32 ft', 'float32 ft')).toEqual([]);
  });
  it('a written value for each place needs a vector of that length', () => {
    const limits = (value: string[], type: string, a: string) => alone({ kind: 'compare', op: '>', value, type: typeOf(type) }, a);
    for (const [value, type, a] of [[['1'], 'int8', 'int8[3]'], [['1'], 'int8[3]', 'int8[3]'], [['1', '2', '3'], 'int8[3]', 'int8[3]']] as const) expect(limits([...value], type, a)).toEqual([]);
    expect(limits(['1', '2', '3'], 'int8', 'int8[3]')).toEqual(['Comparison "e" has 3 values, and is one value. Give one value, or one for each place.']);
    expect(limits(['1', '2'], 'int8[3]', 'int8[3]')).toEqual(['Comparison "e" has 2 values, and is a vector of 3. Give one value, or one for each place.']);
    for (const a of ['int8', 'int8[2]']) expect(limits(['1', '2', '3'], 'int8[3]', a)).toEqual(['Comparison "e": what is written in it is for a vector of 3, and no such vector arrives.']);
    const times = (value: unknown, a: string) => alone({ kind: 'multiply', value } as ElementOptions, a);
    for (const [value, a] of [[['2'], 'int8[3]'], [['1', '2', '3'], 'int8[3]']] as const) expect(times(value, a)).toEqual([]);
    expect(times(['1', '2'], 'int8[3]')).toEqual(['Multiply by a constant "e" has 2 constants, and "a" is not a vector of 2. Give one constant, or one for each place.']);
    for (const value of [undefined, [], '2']) expect(times(value, 'int8')).toEqual(['Multiply by a constant "e" needs a constant.']);
  });
  it('a constant has to fit its type', () => {
    const constant = (type: string, value: unknown) => alone({ kind: 'constant', type: typeOf(type), value } as ElementOptions);
    for (const [type, value] of [['int8', ['-128']], ['uint8', ['255']], ['int64', ['9223372036854775807']], ['float32', ['0.1']], ['boolean', ['false']], ['int8[2]', ['1', '2']], ['int8[2]', ['1']], ['int8', undefined], ['int8', ['1e1']], ['int8', ['5.0']], ['boolean', undefined]] as const) expect(constant(type, value), type).toEqual([]);
    for (const [type, value] of [['int8', ['128']], ['uint8', ['-1']], ['int8', ['1.5']], ['int64', ['9223372036854775808']], ['uint64', ['18446744073709551616']], ['float32', ['1e39']], ['float32', ['1e-60']], ['float64', ['1e-400']], ['float64', ['nan']], ['float64', ['inf']], ['boolean', ['1']], ['int8[2]', ['1', '200']], ['int8', [1]], ['int64', [1]], ['int8', ['']]] as const) {
      expect(constant(type, value), `${type} ${String(value)}`).toEqual([`Constant "e" has a value that ${type.replace('[2]', '')} cannot hold.`]);
    }
    for (const value of [[], '5']) expect(constant('int8', value)).toEqual(['Constant "e" has no value.']);
    expect(constant('int8', ['1', '2'])).toEqual(['Constant "e" has 2 values, and is one value. Give one value, or one for each place.']);
    expect(constant('word', ['1'])).toEqual(['Constant "e" has the type word, which a logic block does not know.']);
    expect(alone({ kind: 'constant', value: ['1'] } as unknown as ElementOptions)).toEqual(['Constant "e" has no type.']);
    expect(alone({ kind: 'multiply', value: ['1.5'] }, 'int8')).toEqual(['Multiply by a constant "e" has a constant that int8 cannot hold.']);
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
    expect(alone({ kind: 'multiply', value: ['2'] }, 'float32', 'float32')).toEqual(['Multiply by a constant "e" cannot multiply two signals. Use a code block for that.']);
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
    expect(says(more({ from: { port: 'gone' }, to: { port: 'y' } }))).toEqual(['Port "y" has a line that begins at no in port and no element of the block. Draw the line again.']);
    // A line that begins nowhere is one fault, and not also a port without a line.
    const from = (...[a, b]: LogicLine['from'][]) => says({ ...ok, lines: [{ ...ok.lines[0], from: a }, { ...ok.lines[1], from: b }] });
    expect(from({ port: 'gone' }, { element: 'e' })).toEqual(['Port 1 of NOT "e" has a line that begins at no in port and no element of the block. Draw the line again.']);
    expect(from({ port: 'y' }, { element: 'gone' })).toEqual(['Port 1 of NOT "e" has a line from "y", which is an out port. Draw the line again.', 'Port "y" has a line that begins at no in port and no element of the block. Draw the line again.']);
    const gate = (inputs: number) => alone({ kind: 'AND', inputs });
    expect([gate(2), gate(65535)]).toEqual([['Ports 1 and 2 of AND "e" have no line.'], ['65535 ports of AND "e" have no line.']]);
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
    expect(says(build({ a: 'boolean' }, {}, { y: ['boolean[0]', 'a'] }))).toContain('Port "y" needs a length that is a whole number from 1 to 65535.');
    expect(says(build({ a: 'boolean[65536]' }, {}, {}))).toEqual(['Port "a" needs a length that is a whole number from 1 to 65535.']);
  });
  it('a loop needs a unit delay, and the sentence names only what is in the loop', () => {
    const loop = (last: ElementOptions): Logic => build({ a: 'boolean' }, { after: [{ kind: 'NOT' }, 'g'], g: [{ kind: 'AND', inputs: 2 }, 'a', 'back'], back: [last, 'g'] }, { y: ['boolean', 'after'] });
    expect(says(loop({ kind: 'NOT' }))).toEqual(['There is a loop without a unit delay: NOT "back" → AND "g" → NOT "back". Put a unit delay into it.']);
    expect(says(loop({ kind: 'on-delay', time: { value: 1, unit: 's' } }))[0]).toContain('There is a loop without a unit delay');
    expect(says(loop({ kind: 'unit-delay', type: typeOf('boolean'), start: 'false' }))).toEqual([]);
  });
  it('a unit delay gets just what it states', () => {
    const delay = (type: string, a: string, start: unknown = '0') => alone({ kind: 'unit-delay', type: typeOf(type), start } as ElementOptions, a);
    expect(delay('int8[2] ft', 'int8[2] ft')).toEqual([]);
    expect(delay('int8', 'int16')).toEqual(['Unit delay "e" is int8, and "a" is int16. Both need the same type.']);
    expect(delay('int8[2]', 'int8')).toEqual(['Unit delay "e" is a vector of 2, and "a" is one value. Both need the same length.']);
    expect(delay('int8 ft', 'int8 m')).toEqual(['Unit delay "e": it is in ft and "a" is in m. Both need the same unit.']);
    for (const start of ['300', 0, 'true']) expect(delay('int8', 'int8', start)).toEqual(['Unit delay "e" has a start value that int8 cannot hold.']);
    expect(delay('word', 'int8')).toEqual(['Unit delay "e" has the type word, which a logic block does not know.']);
    expect(delay('int8[0]', 'int8')).toEqual(['Unit delay "e" needs a length that is a whole number from 1 to 65535.']);
    expect(alone({ kind: 'unit-delay' } as unknown as ElementOptions, 'int8')).toEqual(['Unit delay "e" has no type.']);
  });
  it('options that are written by hand are checked', () => {
    const wrong: [object, string][] = [
      [{ kind: 'compare', op: '=' }, 'has no comparison that is known'], [{ kind: 'latch', wins: 'both' }, 'whether set or reset wins'], [{ kind: 'latch', start: true }, 'a start value that is true or false'], [{ kind: 'latch', start: '1' }, 'a start value that is true or false'],
      [{ kind: 'edge', edge: 'up' }, 'a rising edge, a falling edge or both'], [{ kind: 'on-delay', time: { value: -1, unit: 's' } }, 'a time of 0 or more, in ms or s'], [{ kind: 'off-delay', time: { value: NaN, unit: 's' } }, 'a time of 0 or more, in ms or s'],
    ];
    for (const time of [undefined, 2, {}, { value: '2', unit: 's' }, { value: 2, unit: 'min' }, { value: 2, unit: 'toString' }, { value: Infinity, unit: 's' }, { value: 2 }]) wrong.push([{ kind: 'on-delay', time }, 'a time of 0 or more, in ms or s']);
    for (const [options, text] of wrong) { const found = alone(options as ElementOptions); expect(found).toHaveLength(1); expect(found[0]).toContain(text); }
  });
  it('a time delay needs the rate of the block', () => {
    const time = { value: 2, unit: 's' } as const;
    const logic = build({ x: 'boolean' }, { d1: [{ kind: 'on-delay', time }, 'x'], d2: [{ kind: 'off-delay', time }, 'x'] }, { on: ['boolean', 'd1'], off: ['boolean', 'd2'] });
    expect(logicFaults(logic, undefined).map((p) => [p.about, p.text])).toEqual([[['d1', 'd2'], '2 elements need the rate of the block. Give the block a rate.']]);
    expect(logicFaults(ok, undefined)).toEqual([]);
    expect(says(logic, 0)).toEqual(['The step time of the block is 0 s. It must be a number above 0. Give the block another rate.']);
    expect(says(logic, 1e-12)[0]).toContain('takes more than 100 million steps');
  });
  it('a name is said instead of the ID', () => {
    expect(says({ ...ok, elements: [{ ...ok.elements[0], name: 'not ready' } as LogicElement], lines: ok.lines.slice(1) })).toEqual(['Port 1 of NOT "not ready" has no line.']);
  });
});

describe('enumerations', () => {
  const OTHER = { id: 'ICD-BTY-000002', name: 'Phase', base: 'int8', values: [{ id: 'ICD-BTY-000002-V000001', name: 'Climb', number: '2' }] } as const;
  const two = (options: ElementOptions, ...types: DataType[]) => {
    const inputs = types.map((type, i) => ({ id: 'abc'[i], name: 'abc'[i], type }));
    return says({ inputs, outputs: [], elements: [{ id: 'e', ...options }], lines: inputs.map((p, i) => ({ id: `l${i}`, from: { port: p.id }, to: { element: 'e', at: i + 1 } })) });
  };
  const mode: DataType = { base: MODE }, phase: DataType = { base: OTHER };
  it('are compared only with == and !=, chosen and delayed', () => {
    for (const op of ['==', '!='] as const) expect(two({ kind: 'compare', op }, mode, mode)).toEqual([]);
    for (const op of ['<', '<=', '>', '>='] as const) expect(two({ kind: 'compare', op }, mode, mode)).toEqual(['Comparison "e": "a" is the enumeration Mode, which has no order. Use == or !=.']);
    expect(two({ kind: 'select' }, { base: 'boolean' }, mode, mode)).toEqual([]);
    expect(two({ kind: 'unit-delay', type: mode, start: ACTIVE }, mode)).toEqual([]);
    expect(two({ kind: 'compare', op: '==', tolerance: '1', type: mode }, mode, mode)).toEqual(['Comparison "e" has a tolerance. Only float32 and float64 can have one.']);
  });
  it('are the same only with the same ID, and are neither numbers nor booleans', () => {
    expect(two({ kind: 'compare', op: '==' }, mode, { base: { ...MODE, name: 'Renamed' } })).toEqual([]);
    expect(two({ kind: 'compare', op: '==' }, mode, phase)).toEqual(['Comparison "e": "a" is the enumeration Mode and "b" is the enumeration Phase. Both need the same type.']);
    expect(two({ kind: 'compare', op: '==' }, mode, { base: 'uint8' })[0]).toContain('Both need the same type.');
    expect(two({ kind: 'abs' }, mode)).toEqual(['Abs "e": "a" is the enumeration Mode. It has to be a number.']);
    expect(two({ kind: 'NOT' }, mode)).toEqual(['NOT "e": "a" is the enumeration Mode. It has to be boolean. Use a comparison first.']);
  });
  it('a value is written by its ID, not by its name or its number', () => {
    expect(two({ kind: 'constant', type: mode, value: [ACTIVE] })).toEqual([]);
    for (const value of ['Active', '1', OTHER.values[0].id]) expect(two({ kind: 'constant', type: mode, value: [value] })).toEqual(['Constant "e" has a value that Mode does not have.']);
    expect(two({ kind: 'unit-delay', type: mode, start: 'Active' }, mode)).toEqual(['Unit delay "e" has a start value that Mode does not have.']);
  });
  it('without a written value it is the one with the number 0, and where there is none, one has to be chosen', () => {
    expect(two({ kind: 'constant', type: mode })).toEqual([]);
    expect(two({ kind: 'constant', type: phase })).toEqual(['Constant "e" needs a value, because the enumeration has none with the number 0.']);
    expect(two({ kind: 'unit-delay', type: phase }, phase)).toEqual(['Unit delay "e" needs a start value, because the enumeration has none with the number 0.']);
  });
  it('one that reaches a port of the block is refused, and so is a port without a type', () => {
    const a = { id: 'a', name: 'a', type: mode }, lines: LogicLine[] = [{ id: 'l', from: { port: 'a' }, to: { port: 'y' } }];
    expect(says({ inputs: [a], outputs: [{ id: 'y', name: 'y', type: mode }], elements: [], lines })).toEqual(['Port "y" gives a value of the enumeration Mode. A logic block gives only booleans. Compare it with one of its values, or use a code block.']);
    expect(says({ inputs: [a], outputs: [{ id: 'y', name: 'y' }], elements: [], lines })).toEqual(['Port "y" has no type.']);
  });
  it('the element shows the name of the value, and C++ gets it with its type', () => {
    const d = definitionOf({ kind: 'compare' })!, options = { kind: 'compare', op: '==', value: [ACTIVE], type: mode } as const;
    expect(d.face(options)).toBe('== Active');
    expect('own' in d.cpp && d.cpp.own!({ options, types: [MODE], place: 0, dt: 1 })).toBe('types::Mode::Active');
  });
});

it('nothing that is written by hand or left by a merge makes the faults or the text on an element throw', () => {
  const anything: unknown[] = [
    undefined, null, 0, 1.5, NaN, '', '5', 'true', [], ['5'], [null], [1], {}, { value: 1, unit: 's' }, { value: '1', unit: 's' }, { base: null }, { base: {} }, { base: 'word' },
    { base: 'int8' }, { base: 'int8', length: 2 }, { base: 'int8', unit: 5 }, { base: 'int8', unit: null }, { base: MODE }, { base: { ...MODE, values: [null] } }, { base: { ...MODE, values: [{}] } },
  ];
  for (const { kind, options } of ELEMENTS) {
    // The first three options in every mix. A comparison has one more, which needs one that is right.
    const [a, b, c] = Object.keys(options).filter((k) => k !== 'op');
    for (const x of anything) for (const y of b ? anything : [0]) for (const z of c ? anything : [0]) {
      const e = { id: 'e', kind, op: '==', ...(c && { [c]: z }), ...(b && { [b]: y }), ...(a && { [a]: x }) } as unknown as LogicElement;
      const logic: Logic = { inputs: [{ id: 'a', name: 'a', type: { base: 'int8' } }], outputs: [], elements: [e], lines: [1, 2, 3].map((at) => ({ id: `l${at}`, from: { port: 'a' }, to: { element: 'e', at } })) };
      expect(() => { logicFaults(logic, 0.1); faceOf(e); }, JSON.stringify(e)).not.toThrow();
    }
  }
});
it('an element with a wrong option shows its name, and one of an unknown kind shows the kind', () => {
  expect(faceOf({ id: 'e', kind: 'on-delay', time: { value: 2, unit: 's' } })).toBe('on 2 s');
  for (const e of [{ kind: 'on-delay' }, { kind: 'on-delay', time: { value: 2, unit: 'min' } }]) expect(faceOf({ id: 'e', ...e } as LogicElement)).toBe('On delay');
  expect(faceOf({ id: 'e', kind: 'divide' } as unknown as LogicElement)).toBe('divide');
});
