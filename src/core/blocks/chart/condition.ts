/**
 * The closed language of conditions (#445): names of ports, numbers, true and false, == != < <= > >=, && || !, parentheses,
 * duration(condition, unit) > n and after(n, unit). No calls, no assignment, no arithmetic. This file only reads the text.
 * conditionTypes.ts says whether it makes sense for the ports of a block.
 */

/** Where something starts. Both count from 1. */
export interface Place { line: number; column: number }

export type Comparison = '==' | '!=' | '<' | '<=' | '>' | '>=';
export type TimeComparison = '<' | '<=' | '>' | '>=';

export type Value =
  | { kind: 'number'; value: number; at: Place }
  | { kind: 'boolean'; value: boolean; at: Place }
  /** A port. Only conditionTypes.ts says what a name stands for, so that it can also be a value of an enumeration later. */
  | { kind: 'name'; name: string; at: Place };

export type Condition =
  | Value
  | { kind: 'not'; of: Condition; at: Place }
  | { kind: 'and' | 'or'; left: Condition; right: Condition; at: Place }
  | { kind: 'compare'; op: Comparison; left: Condition; right: Condition; at: Place }
  /** How long `of` has been true, compared with a time in seconds. */
  | { kind: 'duration'; of: Condition; op: TimeComparison; seconds: number; at: Place }
  /** How long the source state has been active. */
  | { kind: 'after'; seconds: number; at: Place };

export type Duration = Extract<Condition, { kind: 'duration' }>;

export interface ConditionProblem extends Place {
  /** What could have stood there. */
  expected: string;
  /** The whole sentence, with line and column. */
  text: string;
}

export type Read<T> = { value: T } | { problem: ConditionProblem };

/** Words of the language, which no port may have as its name. */
export const RESERVED = ['true', 'false', 'duration', 'after'];

/** As in Stateflow. The value is how many of them make a second: a division is more exact than times 0.001. */
const UNITS: Record<string, number> = { sec: 1, msec: 1_000, usec: 1_000_000 };
const UNIT_WORDS = 'the unit sec, msec or usec';
const VALUE_WORDS = 'a port, a number, true, false, "(" or "!"';

/** Deeper than a person writes. It keeps a damaged text from ending the program. */
const MAX_DEPTH = 100;
/** For the same reason: each "&&" and "||" makes the tree of the condition one deeper. */
const MAX_JOINS = 1000;

interface Token { kind: 'name' | 'number' | 'sign' | 'end' | 'wrong'; text: string; at: Place }

const TOKEN = /(?<space>\s+)|(?<number>\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|(?<name>[A-Za-z_]\w*)|(?<sign>&&|\|\||[=!<>]=|[!<>(),-])|(?<wrong>[\s\S])/uy;

function tokens(text: string): Token[] {
  const found: Token[] = [];
  let [line, start] = [1, 0];
  TOKEN.lastIndex = 0;
  for (let m = TOKEN.exec(text); m; m = TOKEN.exec(text)) {
    const { space, number, name, sign } = m.groups!;
    if (space === undefined) found.push({ kind: number ? 'number' : name ? 'name' : sign ? 'sign' : 'wrong', text: m[0], at: { line, column: m.index - start + 1 } });
    else for (const brk of space.matchAll(/\n/g)) { line++; start = m.index + brk.index + 1; }
  }
  return [...found, { kind: 'end', text: '', at: { line, column: text.length - start + 1 } }];
}

/** Signs of other languages, or half of a sign, and what this language writes. */
const MEANT = new Map([['=', '"=="'], ['&', '"&&"'], ['|', '"||"'], ['~', '"!"']]);

class Problem extends Error {
  constructor(readonly token: Token, readonly expected: string) { super(expected); }
}

class Reader {
  private readonly tokens: Token[];
  private next = 0;
  private depth = 0;
  private joins = 0;
  constructor(text: string) { this.tokens = tokens(text); }

  private get token() { return this.tokens[this.next]; }
  private fail(expected: string): never { throw new Problem(this.token, MEANT.get(this.token.text) ?? expected); }
  private take(): Token { return this.tokens[this.next++]; }
  private is(...signs: string[]) { return this.token.kind === 'sign' && signs.includes(this.token.text); }
  private sign(sign: string, expected = `"${sign}"`): Token { return this.is(sign) ? this.take() : this.fail(expected); }

  /** Takes "&&" or "||". */
  private join(): Place {
    if (++this.joins > MAX_JOINS) this.fail(`no more than ${MAX_JOINS} "&&" and "||"`);
    return this.take().at;
  }

  end(expected: string) { if (this.token.kind !== 'end') this.fail(expected); }

  condition(): Condition {
    if (++this.depth > MAX_DEPTH) this.fail(`no more than ${MAX_DEPTH} conditions inside each other`);
    let left = this.all();
    while (this.is('||')) { const at = this.join(); left = { kind: 'or', left, right: this.all(), at }; }
    this.depth--;
    return left;
  }

  private all(): Condition {
    let left = this.comparison();
    while (this.is('&&')) { const at = this.join(); left = { kind: 'and', left, right: this.comparison(), at }; }
    return left;
  }

  private comparison(): Condition {
    const left = this.single();
    if (!this.is('==', '!=', '<', '<=', '>', '>=')) return left;
    if (left.kind === 'duration') this.fail('"&&", "||" or the end: a duration is compared once');
    const { text, at } = this.take();
    return { kind: 'compare', op: text as Comparison, left, right: this.single(), at };
  }

  private single(): Condition {
    const { token } = this;
    if (this.is('!')) {
      this.take();
      // In C++ and in Stateflow the "!" would belong to the duration and not to the comparison.
      if (this.token.kind === 'name' && this.token.text === 'duration') this.fail('"(" before the duration, as in !(duration(a, sec) > 2)');
      if (++this.depth > MAX_DEPTH) this.fail(`no more than ${MAX_DEPTH} conditions inside each other`);
      const of = this.single();
      this.depth--;
      return { kind: 'not', of, at: token.at };
    }
    if (this.is('(')) {
      this.take();
      const inside = this.condition();
      this.sign(')', '"&&", "||", a comparison or ")"');
      return inside;
    }
    if (token.kind === 'name' && token.text === 'duration') return this.duration();
    if (token.kind === 'name' && token.text === 'after') return this.after();
    return this.simple(VALUE_WORDS);
  }

  simple(expected: string): Value {
    const { token } = this;
    if (token.kind === 'number' || this.is('-')) return { kind: 'number', value: this.number('a number'), at: token.at };
    if (token.kind !== 'name' || token.text === 'duration' || token.text === 'after') this.fail(expected);
    this.take();
    if (token.text === 'true' || token.text === 'false') return { kind: 'boolean', value: token.text === 'true', at: token.at };
    return { kind: 'name', name: token.text, at: token.at };
  }

  private number(expected: string): number {
    const sign = this.is('-') ? -1 : 1;
    if (sign < 0) this.take();
    if (this.token.kind !== 'number') this.fail(expected);
    const value = Number(this.token.text);
    if (!Number.isFinite(value)) this.fail('a number that is not so large');
    this.take();
    return sign * value;
  }

  private unit(): number {
    if (this.token.kind !== 'name' || !Object.hasOwn(UNITS, this.token.text)) this.fail(UNIT_WORDS);
    return UNITS[this.take().text];
  }

  /** A time above 0. At 0 a timed condition would be true or false for ever (R22). */
  private time(): number {
    const { token } = this;
    // Also above 0 as seconds: the smallest numbers become 0 when they are divided.
    if (token.kind !== 'number' || !(Number(token.text) / UNITS.usec > 0)) this.fail('a time above 0');
    return this.number('a time above 0');
  }

  private duration(): Duration {
    const { at } = this.take();
    this.sign('(');
    const of = this.condition();
    const hasUnit = this.is(',');
    if (hasUnit) this.take();
    const perSecond = hasUnit ? this.unit() : UNITS.sec;
    this.sign(')', hasUnit ? '")"' : '"&&", "||", a comparison, "," and a unit, or ")"');
    if (!this.is('<', '<=', '>', '>=')) this.fail('">", ">=", "<" or "<=" and a time');
    const op = this.take().text as TimeComparison;
    return { kind: 'duration', of, op, seconds: this.time() / perSecond, at };
  }

  private after(): Condition {
    const { at } = this.take();
    this.sign('(');
    const time = this.time();
    this.sign(',', '"," and the unit sec, msec or usec');
    const seconds = time / this.unit();
    this.sign(')');
    return { kind: 'after', seconds, at };
  }
}

function read<T>(text: string, work: (reader: Reader) => T): Read<T> {
  try {
    return { value: work(new Reader(text)) };
  } catch (e) {
    if (!(e instanceof Problem)) throw e;
    const { token: { at, kind, text: found }, expected } = e;
    return { problem: { ...at, expected, text: `Line ${at.line}, column ${at.column}: expected ${expected}, but found ${kind === 'end' ? 'the end' : `"${found}"`}.` } };
  }
}

/** Reads a condition. An empty text is always true (R9). */
export function readCondition(text: string): Read<Condition> {
  if (text.trim() === '') return { value: { kind: 'boolean', value: true, at: { line: 1, column: 1 } } };
  return read(text, (r) => {
    const all = r.condition();
    r.end('"&&", "||", a comparison or the end');
    return all;
  });
}

/** Reads what an action gives to an out port: a number, true, false or the name of an in port. */
export function readValue(text: string): Read<Value> {
  return read(text, (r) => {
    const value = r.simple('a number, true, false or an in port');
    r.end('the end');
    return value;
  });
}

/** A condition and all that is inside it, in the order of the text. */
export function parts(c: Condition): Condition[] {
  switch (c.kind) {
    case 'and': case 'or': case 'compare': return [c, ...parts(c.left), ...parts(c.right)];
    case 'not': case 'duration': return [c, ...parts(c.of)];
    default: return [c];
  }
}

export const durationsIn = (c: Condition): Duration[] => parts(c).filter((x) => x.kind === 'duration');

export const isTimed = (c: Condition): boolean => parts(c).some((x) => x.kind === 'duration' || x.kind === 'after');
