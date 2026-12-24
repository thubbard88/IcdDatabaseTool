/** What MATLAB and Simulink take as a name, a text, a number and a unit. */

/** What iskeyword lists. */
const KEYWORDS = new Set('break case catch classdef continue else elseif end for function global if otherwise parfor persistent return spmd switch try while'.split(' '));
/** Longest name up to R2024b. Later versions take more, and a file has to work in both. */
export const MAX_NAME = 63;

/** Why MATLAB cannot use a name, or undefined when it can. */
export function refusedInMatlab(name: string): string | undefined {
  if (!name) return 'it is blank';
  if (!/^[A-Za-z0-9_]+$/.test(name)) return 'it may only hold the letters A to Z, digits and underscores';
  if (!/^[A-Za-z]/.test(name)) return 'it does not start with a letter';
  if (KEYWORDS.has(name)) return 'it is a reserved word in MATLAB';
  if (name.length > MAX_NAME) return `it has ${name.length} characters, and MATLAB up to R2024b takes ${MAX_NAME}`;
  return undefined;
}

/**
 * Text as a MATLAB expression. Everything outside printable ASCII goes in as a number, so no text can end the literal or
 * the line, and the file reads the same whatever encoding MATLAB takes it for.
 */
export function quoted(text: string): string {
  const parts = text.match(/[ -~]+|[^ -~]+/g) ?? [];
  const made = parts.map((x) => (/^[ -~]/.test(x) ? `'${x.replace(/'/g, "''")}'` : `char(${x.length === 1 ? x.charCodeAt(0) : `[${Array.from({ length: x.length }, (_, i) => x.charCodeAt(i)).join(' ')}]`})`));
  return made.length === 0 ? "''" : made.length === 1 ? made[0] : `[${made.join(' ')}]`;
}

/** Text in a comment stays on its line. */
export const remark = (text: string) => text.replace(/\s+/g, ' ').replace(/[^ -~]/g, '?').trim();

export function numeral(n: number | undefined): string {
  if (n === undefined) return '[]';
  if (!Number.isFinite(n)) throw new Error(`${n} is not a number that can be exported.`);
  return n === 0 ? '0' : String(n);
}
export const vector = (values: number[]) => (values.length ? `[${values.map(numeral).join(' ')}]` : '[]');
export const cells = (values: string[]) => `{${values.map(quoted).join(', ')}}`;

/** Symbols in the list of supported Simulink units, and other ways to write them. "g" and "M" are left out: here they can mean other things. */
const UNITS = new Set('deg rad kn ft in m s min h degC K V A Hz N Pa psi bar L rpm lbm lbf'.split(' '));
const SPELT: Record<string, string> = { '°': 'deg', kt: 'kn', kts: 'kn', knot: 'kn', knots: 'kn', '°C': 'degC', '℃': 'degC', sec: 's' };

/** A unit as Simulink writes it, or undefined for one that this cannot tell. Such a unit is still in the description and the data. */
export function simulinkUnit(text: string | undefined): string | undefined {
  const plain = (text ?? '').trim().replace(/²/g, '^2').replace(/³/g, '^3').replace(/·/g, '*');
  if (plain === '%') return plain;
  const parts = plain.split(/([*/])/).map((x) => x.trim());
  const made = parts.map((x, i) => {
    if (i % 2) return x;
    const [, base, power = ''] = /^(.+?)(\^[1-9])?$/.exec(x) ?? [];
    const symbol = base && (Object.hasOwn(SPELT, base) ? SPELT[base] : base);
    // A scale with its zero elsewhere, such as degC, says nothing as part of another unit.
    return symbol && UNITS.has(symbol) && (parts.length === 1 && !power || symbol !== 'degC') ? symbol + power : undefined;
  });
  return made.includes(undefined) ? undefined : made.join('');
}
