import { describe, expect, it } from 'vitest';
import { conversion, fits, inverse, type Line } from '../src/webview/lib/units';
import { simulinkUnit } from '../src/webview/lib/simulink/matlab';

const line = (from: string, to: string): Line => {
  const made = conversion(from, to);
  if ('problem' in made) throw new Error(`${from} to ${to}: ${made.problem}`);
  return made;
};
const convert = (value: number, { scale, offset }: Line) => value * scale + offset;

/** What 1 of each unit, or a given value, is in another. Worked out from published figures, not from the table. */
const KNOWN: [string, number, string, number][] = [
  ['kt', 1, 'm/s', 0.514444444444],
  ['km/h', 36, 'm/s', 10],
  ['ft/s', 1, 'm/s', 0.3048],
  ['ft/min', 1000, 'm/s', 5.08],
  ['g', 1, 'ft/s²', 32.17404856],
  ['g', 1, 'm/s^2', 9.80665],
  ['kt/s', 1, 'ft/s^2', 1.68780985710],
  ['deg/s²', 180, 'rad/s^2', 3.14159265359],
  ['km', 1, 'm', 1000],
  ['cm', 1, 'm', 0.01],
  ['mm', 1, 'm', 0.001],
  ['in', 1, 'mm', 25.4],
  ['ft', 1, 'm', 0.3048],
  ['NM', 1, 'ft', 6076.11548556],
  ['deg', 180, 'rad', 3.14159265359],
  ['deg/s', 90, 'rad/s', 1.57079632679],
  ['rpm', 60, 'deg/s', 360],
  ['degC', 0, 'K', 273.15],
  ['degF', 0, 'K', 255.372222222222],
  ['hPa', 1013.25, 'inHg', 29.9213],
  ['kPa', 1, 'Pa', 1000],
  ['MPa', 1, 'kPa', 1000],
  ['mbar', 1, 'hPa', 1],
  ['bar', 1, 'Pa', 100000],
  ['psi', 1, 'Pa', 6894.757293168],
  ['inHg', 1, 'Pa', 3386.388640341],
  ['ms', 1500, 's', 1.5],
  ['us', 1500, 'ms', 1.5],
  ['min', 1, 's', 60],
  ['h', 1, 'min', 60],
  ['kHz', 1, 'Hz', 1000],
  ['MHz', 1, 'kHz', 1000],
  ['lbm', 1, 'kg', 0.45359237],
  ['kN', 1, 'N', 1000],
  ['lbf', 1, 'N', 4.4482216152605],
  ['mV', 1500, 'V', 1.5],
  ['kV', 1, 'V', 1000],
  ['mA', 4, 'A', 0.004],
  ['uA', 1000, 'mA', 1],
  ['%', 50, '1', 0.5],
];

describe('unit conversion (#280)', () => {
  it.each(KNOWN)('%s %d is %s %d, and comes back', (from, value, to, expected) => {
    const there = line(from, to);
    expect(convert(value, there) / (expected || 1)).toBeCloseTo(expected ? 1 : 0, 5);
    expect(convert(convert(value, there), inverse(there)!)).toBeCloseTo(value, 9);
    expect(convert(convert(value, there), line(to, from))).toBeCloseTo(value, 9);
  });

  it('gives 100 m/s as 194.384 kt', () => {
    const there = line('m/s', 'kt');
    expect(convert(100, there)).toBeCloseTo(194.384, 3);
    expect(convert(convert(100, there), inverse(there)!)).toBeCloseTo(100, 9);
  });

  it('has an offset between temperatures', () => {
    expect(line('°C', 'K')).toEqual({ scale: 1, offset: 273.15 });
    for (const [f, c] of [[-40, -40], [32, 0], [212, 100]]) {
      expect(convert(f, line('°F', '°C'))).toBeCloseTo(c, 9);
      expect(convert(c, inverse(line('°F', '°C'))!)).toBeCloseTo(f, 9);
    }
  });

  it('leaves a value alone between spellings of one unit', () => {
    expect(line('kts', 'kn')).toEqual({ scale: 1, offset: 0 });
    expect(line('℃', 'degC')).toEqual({ scale: 1, offset: 0 });
    expect(Object.is(inverse(line('ft', 'ft'))!.offset, 0)).toBe(true);
  });

  it('needs no conversion between a unit and itself, known or not (#381)', () => {
    for (const [a, b] of [['furlong', 'furlong'], [' %FS ', '%FS'], ['lb', 'lb']]) expect(conversion(a, b)).toEqual({ scale: 1, offset: 0 });
    expect(conversion('%FS', '%fs')).toEqual({ problem: 'unit-unknown', sides: ['from', 'to'] });
    expect(conversion('', ' ')).toEqual({ problem: 'unit-unknown', sides: ['from', 'to'] });
  });

  it('converts mass flow (#381)', () => {
    expect(line('lb/h', 'kg/h').scale).toBeCloseTo(0.45359237, 12);
    expect(line('lb/h', 'kg/s').scale).toBeCloseTo(0.45359237 / 3600, 15);
    expect(line('kg/min', 'kg/h').scale).toBeCloseTo(60, 12);
    expect(line('lbm/hr', 'lb/h')).toEqual({ scale: 1, offset: 0 });
    expect(line('LB/H', 'lb/h')).toEqual({ scale: 1, offset: 0 });
    expect(conversion('lb/h', 'lbm')).toEqual({ problem: 'unit-incompatible' });
  });

  it('says what it cannot convert', () => {
    expect(conversion('kt', 'ft')).toEqual({ problem: 'unit-incompatible' });
    expect(conversion('g', 'kg')).toEqual({ problem: 'unit-incompatible' });
    expect(conversion('deg/s²', 'm/s²')).toEqual({ problem: 'unit-incompatible' });
    expect(conversion('rpm', 'Hz')).toEqual({ problem: 'unit-incompatible' });
    expect(conversion('furlong', 'm')).toEqual({ problem: 'unit-unknown', sides: ['from'] });
    expect(conversion('m', 'furlong')).toEqual({ problem: 'unit-unknown', sides: ['to'] });
    expect(conversion(undefined, ' ')).toEqual({ problem: 'unit-unknown', sides: ['from', 'to'] });
    expect(conversion('constructor', 'm')).toEqual({ problem: 'unit-unknown', sides: ['from'] });
    expect(inverse({ scale: 0, offset: 1 })).toBeUndefined();
  });

  it.each([
    [' Knots ', 'kt'], ['KTS', 'kt'], ['FT/SEC', 'ft/s'], ['°/s', 'deg/s'], ['DegC', '°C'], ['deg/sec', 'deg/s'],
    ['HZ', 'Hz'], ['µs', 'us'], ['μs', 'us'], ['℉', 'degF'], ['nmi', 'NM'],
    ['m/s²', 'm/s^2'], ['FT/SEC²', 'ft/s^2'], ['°/s²', 'deg/s^2'], ['deg/sec^2', 'deg/s²'], ['rad/sec²', 'rad/s^2'], ['KTS/S', 'kt/s'],
  ])('reads %s as %s', (spelling, unit) => expect(line(spelling, unit)).toEqual({ scale: 1, offset: 0 }));

  it('keeps apart what a capital changes', () => {
    for (const x of ['MV', 'mv', 'M', 'MA', 'ma', 'mhz', 'mHz', 'Mpa', 'pA', 'KN', 'Kn', 'Nm', 'nm', 'S', 'k', 'G', 'M/S^2', 'lb']) {
      expect(conversion(x, 'furlong')).toEqual({ problem: 'unit-unknown', sides: ['from', 'to'] });
    }
  });

  it('knows the units of the bundled samples, and none of its error terms', () => {
    for (const x of ['kt', 'ft', 'degC', '°C', 'ft/min', 'deg', 'deg/s', 'kt/s']) expect(conversion(x, 'furlong')).toEqual({ problem: 'unit-unknown', sides: ['to'] });
    // %FS, LSB and ppmFS/°C are error terms of analog channels.
    for (const x of ['%FS', 'LSB', 'ppmFS/°C', 'V or mA']) expect(conversion(x, 'furlong')).toEqual({ problem: 'unit-unknown', sides: ['from', 'to'] });
  });

  it('writes the same units for Simulink as before', () => {
    expect(['kt', 'knots', '℃', '°', 'ft/sec', 'm/s^2'].map(simulinkUnit)).toEqual(['kn', 'kn', 'degC', 'deg', 'ft/s', 'm/s^2']);
    for (const x of ['°F', '℉', 'µs', 'μs', 'nmi', 'KTS']) expect(simulinkUnit(x)).toBeUndefined();
  });
});

describe('whether a range fits a type (#280)', () => {
  it('does not fit 0 to 70000 in uint16', () => expect(fits('uint16', 0, 70000)).toBe('range-too-small'));

  it.each([
    ['boolean', 0, 1], ['int8', -128, 127], ['uint8', 0, 255], ['int16', -32768, 32767], ['uint16', 0, 65535],
    ['int32', -2147483648, 2147483647], ['uint32', 0, 4294967295],
    ['int64', -(2 ** 63), 2 ** 63 - 1024], ['uint64', 0, 2 ** 64 - 2048],
    ['float32', -3.4028234663852886e38, 3.4028234663852886e38], ['float64', -Number.MAX_VALUE, Number.MAX_VALUE],
  ])('%s holds %d to %d and no more', (type, min, max) => {
    expect(fits(type, min, max)).toBe('fits');
    const past = (x: number) => (Math.abs(x) < 2 ** 40 ? x + Math.sign(x || -1) : x * (1 + 4 * Number.EPSILON));
    expect(fits(type, past(min), max)).toBe('range-too-small');
    // The 64-bit limits are 2^63 and 2^64 once rounded, which is past them.
    expect(fits(type, min, type === 'boolean' ? 2 : type.endsWith('64') && type !== 'float64' ? max + 2048 : past(max))).toBe('range-too-small');
  });

  it('does not check another type', () => {
    for (const x of ['float', 'u16', 'uint24', 'double', '']) expect(fits(x, 0, 1)).toBe('type-not-checked');
  });
});
