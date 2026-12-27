/**
 * The electrical characteristics of a discrete link that are figures, as text such as "1.5 V", and which of them have to
 * agree. The form of a discrete and the checks both compare them here (issue 408).
 */

type Quantity = 'current' | 'voltage' | 'time';
type Rows = [label: string, q?: Quantity][];

/** The rows of the end that sets the wire, and of the one that reads it. */
export const SOURCE: Rows = [['Output'], ['Maximum sink current', 'current'], ['Voltage when closed', 'voltage'], ['Leakage when open', 'current']];
export const RECEIVER: Rows = [['Input'], ['Reads ground below', 'voltage'], ['Reads open above', 'voltage'], ['Debounce', 'time'], ['Max latency', 'time']];
const QUANTITY = new Map<string, Quantity | undefined>([...SOURCE, ...RECEIVER].map(([label, q]) => [label, q]));
const UNITS: Record<Quantity, Record<string, number>> = {
  current: { A: 1, mA: 1e-3, 'µA': 1e-6, 'μA': 1e-6, uA: 1e-6 },
  voltage: { V: 1, mV: 1e-3 },
  time: { s: 1, ms: 1e-3, 'µs': 1e-6, 'μs': 1e-6, us: 1e-6 },
};

export const quantityOf = (label: string): Quantity | undefined => QUANTITY.get(label);

/** In A, V or s. Undefined when it cannot be read. */
export function readLimit(label: string, text: string): number | undefined {
  const q = QUANTITY.get(label);
  // With a space before the unit, or in one piece, so that a long text is read once and not from each digit again.
  const m = /^[<>≤≥]?\s*(?:(\d+(?:\.\d+)?)\s+(\S+)|(?=\S+$)(\d+(?:\.\d+)?)(\S+))$/.exec(text.trim());
  const [value, unit] = m ? [m[1] ?? m[3], m[2] ?? m[4]] : [];
  const scale = q && unit !== undefined ? UNITS[q][unit] : undefined;
  return scale !== undefined ? Number(value) * scale : undefined;
}

const PAIRS = [
  // A closed output has to be read as ground.
  { kind: 'ground', low: 'Voltage when closed', high: 'Reads ground below', fits: (a: number, b: number) => a < b },
  // No voltage may be read as both.
  { kind: 'overlap', low: 'Reads ground below', high: 'Reads open above', fits: (a: number, b: number) => a <= b },
  { kind: 'debounce', low: 'Debounce', high: 'Max latency', fits: (a: number, b: number) => a <= b },
] as const;

export interface Compared {
  kind: (typeof PAIRS)[number]['kind'];
  low: string;
  high: string;
  /** The two texts, trimmed. */
  a: string;
  b: string;
  /** Undefined when one of the two is missing or cannot be read. */
  fits?: boolean;
}

/** Each pair that has to agree, with the values that `valueOf` gives by label. */
export function compareLimits(valueOf: (label: string) => string): Compared[] {
  return PAIRS.map(({ kind, low, high, fits }) => {
    const [a, b] = [valueOf(low).trim(), valueOf(high).trim()];
    const [x, y] = [readLimit(low, a), readLimit(high, b)];
    return { kind, low, high, a, b, ...(x === undefined || y === undefined ? {} : { fits: fits(x, y) }) };
  });
}

/** How Checks begins the text of a link that is not assessed. */
export const LEVELS_OPEN = 'It is not checked whether all levels fit';
