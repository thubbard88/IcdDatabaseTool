/**
 * The units that signal bindings can convert between, and whether a range fits a type. The list is fixed: a project cannot
 * add to it, and a binding states its own conversion for what is not here.
 */

/**
 * Other ways to write a unit, also read by the Simulink export, one part of a unit such as ft/sec at a time. The export
 * takes a unit only when Simulink knows what it stands for here, so an entry for a unit Simulink lacks changes no file.
 */
export const SPELT: Record<string, string> = {
  '°': 'deg', kt: 'kn', kts: 'kn', knot: 'kn', knots: 'kn', '°C': 'degC', '℃': 'degC', sec: 's',
  '°F': 'degF', '℉': 'degF', 'µs': 'us', 'μs': 'us', nmi: 'NM',
};

export type Quantity =
  | 'speed' | 'acceleration' | 'length' | 'angle' | 'angular rate' | 'angular acceleration' | 'temperature' | 'pressure' | 'time' | 'frequency'
  | 'mass' | 'mass flow' | 'force' | 'voltage' | 'current' | 'ratio';

/** A straight line to the SI unit: SI = value × factor + zero. */
interface Unit { quantity: Quantity; factor: number; zero: number }

// Exact by definition: the international foot and pound of 1959, the nautical mile, and standard gravity.
const FOOT = 0.3048;
const INCH = FOOT / 12;
const NAUTICAL_MILE = 1852;
const POUND = 0.45359237;
const GRAVITY = 9.80665;
const DEGREE = Math.PI / 180;
/** The pound-force on a square inch. */
const PSI = (POUND * GRAVITY) / (INCH * INCH);
/** The conventional inch of mercury: mercury of 13595.1 kg/m³ under standard gravity (NIST SP 811). */
const INHG = INCH * 13595.1 * GRAVITY;

const of = (quantity: Quantity, factors: Record<string, number>): [string, Unit][] =>
  Object.entries(factors).map(([symbol, factor]) => [symbol, { quantity, factor, zero: 0 }]);

/**
 * By the symbol Simulink uses, where it has one. "g" is standard gravity, not the gram: the table has no gram, mass being
 * kg and lbm. "M" and "lb" are left out: each can mean more than one thing.
 */
const UNITS = new Map<string, Unit>([
  ...of('speed', { 'm/s': 1, kn: NAUTICAL_MILE / 3600, 'km/h': 1000 / 3600, 'ft/s': FOOT, 'ft/min': FOOT / 60 }),
  ...of('acceleration', { 'm/s^2': 1, 'ft/s^2': FOOT, 'kn/s': NAUTICAL_MILE / 3600, g: GRAVITY }),
  ...of('length', { m: 1, mm: 1 / 1000, cm: 1 / 100, km: 1000, in: INCH, ft: FOOT, NM: NAUTICAL_MILE }),
  ...of('angle', { rad: 1, deg: DEGREE }),
  ...of('angular rate', { 'rad/s': 1, 'deg/s': DEGREE, rpm: (2 * Math.PI) / 60 }),
  ...of('angular acceleration', { 'rad/s^2': 1, 'deg/s^2': DEGREE }),
  ['K', { quantity: 'temperature', factor: 1, zero: 0 }],
  ['degC', { quantity: 'temperature', factor: 1, zero: 273.15 }],
  // 32 °F is 0 °C, so absolute zero is at -459.67 °F.
  ['degF', { quantity: 'temperature', factor: 5 / 9, zero: (459.67 * 5) / 9 }],
  ...of('pressure', { Pa: 1, hPa: 100, kPa: 1000, MPa: 1e6, mbar: 100, bar: 1e5, psi: PSI, inHg: INHG }),
  ...of('time', { s: 1, ms: 1 / 1000, us: 1 / 1e6, min: 60, h: 3600 }),
  ...of('frequency', { Hz: 1, kHz: 1000, MHz: 1e6 }),
  ...of('mass', { kg: 1, lbm: POUND }),
  // "lb/h" is a flow, so its "lb" can only be the pound mass.
  ...of('mass flow', {
    'kg/s': 1, 'kg/min': 1 / 60, 'kg/h': 1 / 3600, 'kg/hr': 1 / 3600,
    'lb/s': POUND, 'lb/min': POUND / 60, 'lb/h': POUND / 3600, 'lb/hr': POUND / 3600,
    'lbm/s': POUND, 'lbm/min': POUND / 60, 'lbm/h': POUND / 3600, 'lbm/hr': POUND / 3600,
  }),
  ...of('force', { N: 1, kN: 1000, lbf: POUND * GRAVITY }),
  ...of('voltage', { V: 1, mV: 1 / 1000, kV: 1000 }),
  ...of('current', { A: 1, mA: 1 / 1000, uA: 1 / 1e6 }),
  ...of('ratio', { '1': 1, '%': 1 / 100 }),
]);

/** ² is read as ^2, and each part of a unit such as deg/sec^2 by its other spellings. */
const squared = (text: string) => text.replace(/²/g, '^2');
const spelt = (part: string) => part.replace(/^[^^]*/, (base) => (Object.hasOwn(SPELT, base) ? SPELT[base] : base));
const exact = (text: string) => UNITS.get(text.split('/').map(spelt).join('/'));

/**
 * Spellings that mean one thing however their capitals are written. Not here: what a capital changes (mV and MV, mHz and
 * MHz, Pa and pA, g and G, NM and Nm, kN and the knot's kn) and single letters.
 */
const CASELESS = new Map(
  'kt kts knot knots km/h ft ft/s ft/sec ft/min deg deg/s deg/sec rad rad/s rad/sec kt/s kts/s ft/s^2 ft/sec^2 deg/s^2 deg/sec^2 rad/s^2 rad/sec^2 degC degF °C °F sec min Hz kHz hPa kPa psi inHg kg lbm lbf rpm nmi kg/h kg/hr lb/h lb/hr lbm/h lbm/hr'
    .split(' ')
    .map((x) => [x.toLowerCase(), x]),
);

function read(text: string | undefined): Unit | undefined {
  const plain = squared((text ?? '').trim());
  const other = CASELESS.get(plain.toLowerCase());
  return exact(plain) ?? (other === undefined ? undefined : exact(other));
}

/** `to = from × scale + offset`. */
export interface Line { scale: number; offset: number }

export type Conversion =
  | Line
  | { problem: 'unit-unknown'; sides: ('from' | 'to')[] }
  | { problem: 'unit-incompatible' };

export function conversion(fromUnit: string | undefined, toUnit: string | undefined): Conversion {
  // The same unit needs no conversion, whether the table knows it or not.
  const same = fromUnit?.trim();
  if (same && same === toUnit?.trim()) return { scale: 1, offset: 0 };
  const from = read(fromUnit);
  const to = read(toUnit);
  if (!from || !to) return { problem: 'unit-unknown', sides: [...(from ? [] : ['from' as const]), ...(to ? [] : ['to' as const])] };
  if (from.quantity !== to.quantity) return { problem: 'unit-incompatible' };
  return { scale: from.factor / to.factor, offset: (from.zero - to.zero) / to.factor };
}

/** The same unit, however it is spelled. One that would need converting is another unit. */
export function sameUnit(a: string, b: string): boolean {
  const c = conversion(a, b);
  return 'problem' in c ? a === b : c.scale === 1 && c.offset === 0;
}

/** The way back. A scale of 0, which only a person could state, has none. */
export function inverse({ scale, offset }: Line): Line | undefined {
  return scale === 0 ? undefined : { scale: 1 / scale, offset: offset === 0 ? 0 : -offset / scale };
}

/** The largest float32, (2 − 2⁻²³) × 2¹²⁷. */
const FLOAT32_MAX = (2 - 2 ** -23) * 2 ** 127;

function limits(type: string): [number, number] | undefined {
  if (type === 'boolean' || type === 'bool') return [0, 1];
  if (type === 'float32') return [-FLOAT32_MAX, FLOAT32_MAX];
  if (type === 'float64') return [-Number.MAX_VALUE, Number.MAX_VALUE];
  const [, unsigned, bits] = /^(u?)int(8|16|32|64)$/.exec(type) ?? [];
  if (!bits) return undefined;
  const above = 2 ** (Number(bits) - (unsigned ? 0 : 1));
  // At 64 bits `above - 1` is not a number that can be held: it is the largest one below `above` that stands for it.
  const most = Number(bits) === 64 ? above * (1 - Number.EPSILON / 2) : above - 1;
  return [unsigned ? 0 : -above, most];
}

export type Fit = 'fits' | 'range-too-small' | 'type-not-checked';

/**
 * Whether the values from min to max lie within what the type can hold. Only the range is checked: not resolution, so a
 * float32 or an integer may still be too coarse for the signal.
 */
export function fits(type: string, min: number, max: number): Fit {
  const held = limits(type);
  if (!held) return 'type-not-checked';
  return min >= held[0] && max <= held[1] ? 'fits' : 'range-too-small';
}
