// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { typedValue } from '../../src/core/blocks/logic/rows';

/* Issue 450: what a person types into an in port of "Try it". */

const enumeration = { kind: 'enum', base: 'uint8', values: [{ id: 'a', name: 'Off', place: 1, number: '0' }, { id: 'b', name: 'On', place: 2, number: '4' }] };

describe('a typed value', () => {
  it('is read by the type of the port, and nothing else is taken', () => {
    expect(typedValue({ base: 'boolean' }, 'true')).toBe(true);
    expect(typedValue({ base: 'boolean' }, '0')).toBe(false);
    expect(typedValue({ base: 'boolean' }, 'yes')).toBeUndefined();
    expect(typedValue({ base: 'float64' }, ' 2.5 ')).toBe(2.5);
    expect(typedValue({ base: 'float64' }, '')).toBeUndefined();
    expect(typedValue({ base: 'float64', length: 3 }, '1, 2, 3')).toEqual([1, 2, 3]);
    expect(typedValue({ base: 'float64', length: 3 }, '[1,2,3]')).toEqual([1, 2, 3]);
    expect(typedValue({ base: 'float64', length: 3 }, '1, 2')).toBeUndefined();
    expect(Number(typedValue({ base: enumeration as never }, 'On'))).toBe(4);
    expect(typedValue({ base: enumeration as never }, 'Maybe')).toBeUndefined();
  });
});
