// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { disagreement, holdsItself, kindOf, typeById, typeText, valueOf, valueTypeOf } from '../../src/core/blocks/types';
import { BASIC_TYPES } from '../../src/core/model/types';
import type { BlockPort, BlockType, CallSignature, DataType } from '../../src/core/model/types';
import { BLOCK, blocks, blockTypes, PORT, TYPE } from './fixture';

const OTHER = 'ICD-BTY-100009';
const types = (): BlockType[] => [
  ...blockTypes(),
  { id: OTHER, name: 'Outer', kind: 'struct', members: [{ id: `${OTHER}-M100001`, name: 'nav', place: 1, type: { base: TYPE.navState } }] },
];
/** The fixture, with ports changed by ID. */
const program = (change: Record<string, Partial<BlockPort>> = {}) => ({
  blocks: blocks().map((b) => ({ ...b, ports: b.ports.map((x) => ({ ...x, ...change[x.id] })) })),
  blockTypes: types(),
});
/** baro_alt of nav_filter feeds value of monitor. */
const between = (from: DataType | undefined, to: DataType | undefined) => disagreement(program({ [PORT.altitude]: { type: from }, [PORT.value]: { type: to } }), PORT.value);

describe('the kind of a line', () => {
  const kind = (type: DataType | undefined) => kindOf(program({ [PORT.altitude]: { type } }), PORT.value);

  it('goes by the port that the line comes from', () => {
    expect(kind({ base: 'double' })).toBe('scalar');
    expect(kind({ base: TYPE.mode })).toBe('scalar');
    expect(kind({ base: 'uint8', length: 64 })).toBe('array');
    expect(kind({ base: TYPE.navState, length: 1 })).toBe('array');
    expect(kind({ base: TYPE.navState })).toBe('struct');
    expect(kind({ base: OTHER })).toBe('struct');
    expect(kind({ base: TYPE.queue })).toBe('opaque');
    expect(kind(undefined)).toBe('unknown');
    expect(kind({ base: 'ICD-BTY-999999' })).toBe('unknown');
  });

  it('is call for a call line, and unknown for a line from nothing', () => {
    const p = program({ [PORT.clock]: { calls: PORT.handle }, [PORT.value]: { from: 'ICD-BLK-999999-P100001' } });
    expect(kindOf(p, PORT.clock)).toBe('call');
    expect(kindOf(p, PORT.value)).toBe('unknown');
    expect(kindOf(p, PORT.navState)).toBe('unknown');
    expect(disagreement(p, PORT.value)).toBeUndefined();
  });

  it('is that of the port for a line from an element, and unknown between elements', () => {
    expect(kindOf(program(), PORT.alarm)).toBe('scalar');
    expect(kindOf(program(), `${BLOCK.monitor}-E100001.1`)).toBe('scalar');
    expect(kindOf(program(), `${BLOCK.monitor}-E100002.1`)).toBe('unknown');
  });
});

describe('types in words', () => {
  it('writes the text after the colon', () => {
    const p = program();
    expect(typeText(p, { base: 'double', unit: 'ft' })).toBe('double');
    expect(typeText(p, { base: 'uint8', length: 64 })).toBe('uint8[64]');
    expect(typeText(p, { base: TYPE.navState })).toBe('NavState');
    expect(typeText(p, { base: 'ICD-BTY-999999' })).toBe('a type that is gone');
    expect(typeText(p, undefined)).toBe('no type');
    expect(typeById(p, TYPE.queue)?.name).toBe('Queue');
    expect(typeById({}, TYPE.queue)).toBeUndefined();
  });

  it('finds a value of an enumeration by its name', () => {
    expect(valueOf(program(), { base: TYPE.mode }, 'Active')?.number).toBe('1');
    expect(valueOf(program(), { base: TYPE.mode }, 'Off')).toBeUndefined();
    expect(valueOf(program(), { base: 'double' }, 'Active')).toBeUndefined();
  });

  it('gives the words of the evaluators', () => {
    expect(BASIC_TYPES.map((base) => valueTypeOf(program(), { base }))).toEqual(['boolean', 'int8', 'uint8', 'int16', 'uint16', 'int32', 'uint32', 'int64', 'uint64', 'float32', 'float64']);
    expect(valueTypeOf(program(), { base: TYPE.mode })).toBeUndefined();
    expect(valueTypeOf(program(), undefined)).toBeUndefined();
  });

  it('finds a struct that holds itself, also through others, and does not hang', () => {
    expect(holdsItself(program(), OTHER)).toBe(false);
    const member = (id: string, base: string) => ({ id: `${id}-M100001`, name: 'm', place: 1, type: { base, length: 2 } });
    const loop: BlockType[] = [
      { id: 'A', name: 'A', kind: 'struct', members: [member('A', 'B')] },
      { id: 'B', name: 'B', kind: 'struct', members: [member('B', 'A')] },
      { id: 'C', name: 'C', kind: 'struct', members: [member('C', 'A')] },
    ];
    expect(['A', 'B', 'C', 'D'].map((id) => holdsItself({ blockTypes: loop }, id))).toEqual([true, true, false, false]);
  });
});

describe('two ends of a line', () => {
  it('agrees in the fixture, on every line', () => {
    const p = program();
    for (const line of [PORT.pitch, PORT.value, PORT.modesAlarm, PORT.execAlarm, PORT.alarm, `${BLOCK.monitor}-E100001.1`]) expect(disagreement(p, line)).toBeUndefined();
  });

  it('names both blocks, both ports and what differs', () => {
    expect(between({ base: 'double', unit: 'ft' }, { base: 'float', unit: 'm' }))
      .toBe('The line from nav_filter.baro_alt to monitor.value has ends that differ. Type: double and float. Unit: ft and m.');
    expect(between({ base: 'uint8', length: 64 }, { base: 'uint8', length: 32 })).toMatch(/Length: 64 and 32\./);
    expect(between({ base: 'uint8', length: 64 }, { base: 'uint8' })).toMatch(/Kind: array and scalar\. Length: 64 and none\./);
    expect(between({ base: TYPE.navState }, { base: OTHER })).toMatch(/Struct: NavState and Outer\./);
    expect(between({ base: 'double', unit: 'ft' }, { base: 'double' })).toMatch(/Unit: ft and no unit\./);
    expect(between({ base: 'double', unit: 's' }, { base: 'double', unit: 'sec' })).toBeUndefined();
    expect(between({ base: 'double', unit: 'furlong' }, { base: 'double', unit: 'furlong' })).toBeUndefined();
  });

  it('checks the ends that are ports of a parent', () => {
    expect(disagreement(program({ [PORT.pitch]: { type: { base: 'double', unit: 'rad' } } }), PORT.pitch))
      .toBe('The line from exec.pitch to nav_filter.pitch has ends that differ. Unit: deg and rad.');
    expect(disagreement(program({ [PORT.execAlarm]: { type: { base: 'uint8' } } }), PORT.execAlarm)).toMatch(/^The line from monitor\.alarm to exec\.alarm .*Type: bool and uint8\./);
  });

  it('does not pass a type that is missing or gone', () => {
    expect(between(undefined, { base: 'double' })).toBe('The line from nav_filter.baro_alt to monitor.value cannot be checked. nav_filter.baro_alt has no type yet.');
    expect(between({ base: 'ICD-BTY-999999' }, { base: 'ICD-BTY-999999' })).toMatch(/has a type that is gone/);
  });

  it('takes the type of the in port for an out port that passes on', () => {
    const p = program({ [PORT.handleOut]: { type: undefined }, [PORT.value]: { from: PORT.handleOut, type: { base: TYPE.queue } } });
    expect(disagreement(p, PORT.value)).toBeUndefined();
    expect(kindOf(p, PORT.value)).toBe('opaque');
  });

  it('holds the signatures of the two ends of a call against each other', () => {
    const signature = (base: string, returns?: string): CallSignature => ({ parameters: [{ id: 'x-A100001', name: 'n', place: 1, type: { base }, direction: 'in' }], ...(returns ? { returns: { base: returns } } : {}) });
    const call = (a: CallSignature | undefined, b: CallSignature | undefined) => disagreement(program({ [PORT.clock]: { call: a, calls: PORT.handle }, [PORT.handle]: { call: b, type: undefined } }), PORT.clock);
    expect(call(signature('uint64', 'bool'), signature('uint64', 'bool'))).toBeUndefined();
    expect(call(signature('uint64', 'bool'), signature('uint32'))).toBe('The line from nav_filter.read_clock to nav_filter.queue has ends that differ. Parameter 1. Type: uint64 and uint32. Result: bool and nothing.');
    expect(call(signature('uint64'), { parameters: [] })).toMatch(/Number of parameters: 1 and 0\./);
    expect(call(signature('uint64'), undefined)).toMatch(/One end is a call port and the other is not\./);
    expect(call(undefined, undefined)).toMatch(/neither end is a call port/);
  });

  it('allows other names of parameters, but not the same names in another order', () => {
    const signature = (...names: string[]): CallSignature => ({ parameters: names.map((name, i) => ({ id: `x-A10000${i}`, name, place: i + 1, type: { base: 'double' }, direction: 'in' })) });
    const call = (a: CallSignature, b: CallSignature) => disagreement(program({ [PORT.clock]: { call: a, calls: PORT.handle }, [PORT.handle]: { call: b, type: undefined } }), PORT.clock);
    expect(call(signature('lat', 'lon'), signature('latitude', 'longitude'))).toBeUndefined();
    // All types agree, so no compiler would notice that the two values are exchanged.
    expect(call(signature('lat', 'lon'), signature('lon', 'lat')))
      .toBe('The line from nav_filter.read_clock to nav_filter.queue has ends that differ. Place of parameter lat: 1 and 2. Place of parameter lon: 2 and 1.');
  });

  it('says what is missing where an out port passes on', () => {
    const passing = (passesOn: string, type?: DataType) => disagreement(program({ [PORT.handle]: { type }, [PORT.handleOut]: { passesOn }, [PORT.value]: { from: PORT.handleOut } }), PORT.value);
    expect(passing(PORT.handle)).toBe('The line from nav_filter.queue_out to monitor.value cannot be checked. nav_filter.queue_out passes on nav_filter.queue, which has no type yet.');
    expect(passing(`${BLOCK.filter}-P999999`)).toBe('The line from nav_filter.queue_out to monitor.value cannot be checked. nav_filter.queue_out passes on a port that is gone.');
  });
});
