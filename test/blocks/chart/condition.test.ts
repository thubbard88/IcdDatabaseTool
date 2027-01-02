// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readCondition, readValue, parts, type Condition } from '../../../src/core/blocks/chart/condition';
import { conditionProblems, valueProblems } from '../../../src/core/blocks/chart/conditionTypes';
import { parseCondition } from '../../../src/core/blocks/chart/parse';
import { ports, random } from './charts';

/** A condition with every parenthesis written out. */
function full(c: Condition): string {
  switch (c.kind) {
    case 'number': case 'boolean': return String(c.value);
    case 'name': return c.name;
    case 'not': return `!${full(c.of)}`;
    case 'and': return `(${full(c.left)} && ${full(c.right)})`;
    case 'or': return `(${full(c.left)} || ${full(c.right)})`;
    case 'compare': return `(${full(c.left)} ${c.op} ${full(c.right)})`;
    case 'duration': return `(duration ${full(c.of)} ${c.op} ${c.seconds} s)`;
    case 'after': return `after ${c.seconds} s`;
  }
}
const read = (text: string) => { const r = readCondition(text); return 'problem' in r ? r.problem.text : full(r.value); };

describe('reading a condition', () => {
  it.each([
    ['a', 'a'], ['  ', 'true'], ['true||false', '(true || false)'],
    ['a || b && c', '(a || (b && c))'], ['a && b && c', '((a && b) && c)'], ['(a || b) && c', '((a || b) && c)'],
    ['!a && !!b', '(!a && !!b)'], ['x >= -1.5e-3', '(x >= -0.0015)'], ['!(x<3)', '!(x < 3)'],
    ['duration(x > 3, msec) > 250 && b', '((duration (x > 3) > 0.25 s) && b)'], ['duration(a) <= 2', '(duration a <= 2 s)'],
    ['after(5,usec)', 'after 0.000005 s'], ['!(duration(a || b, sec) < 2)', '!(duration (a || b) < 2 s)'],
  ])('%s', (text, all) => { expect(read(text)).toBe(all); });

  it('knows where each part begins', () => {
    const r = readCondition('a &&\n  speed > 3\r\n || b');
    expect('value' in r && parts(r.value).map((c) => [c.kind, c.at.line, c.at.column])).toEqual([['or', 3, 2], ['and', 1, 3], ['name', 1, 1], ['compare', 2, 9], ['name', 2, 3], ['number', 2, 11], ['name', 3, 5]]);
  });

  it.each([
    ['a &&', 'Line 1, column 5: expected a port, a number, true, false, "(" or "!", but found the end.'],
    ['a\n  && > 3', 'Line 2, column 6: expected a port, a number, true, false, "(" or "!", but found ">".'],
    ['a b', 'Line 1, column 3: expected "&&", "||", a comparison or the end, but found "b".'],
    ['(a && b', 'Line 1, column 8: expected "&&", "||", a comparison or ")", but found the end.'],
    ['x = 3', 'Line 1, column 3: expected "==", but found "=".'],
    ['a & b', 'Line 1, column 3: expected "&&", but found "&".'],
    ['a | b', 'Line 1, column 3: expected "||", but found "|".'],
    ['~a', 'Line 1, column 1: expected "!", but found "~".'],
    ['1 < x < 3', 'Line 1, column 7: expected "&&", "||", a comparison or the end, but found "<".'],
    ['x + 1 > 3', 'Line 1, column 3: expected "&&", "||", a comparison or the end, but found "+".'],
    ['abs(x) > 3', 'Line 1, column 4: expected "&&", "||", a comparison or the end, but found "(".'],
    ['a.b', 'Line 1, column 2: expected "&&", "||", a comparison or the end, but found ".".'],
    ['x > -y', 'Line 1, column 6: expected a number, but found "y".'],
    ['x > 1e999', 'Line 1, column 5: expected a number that is not so large, but found "1e999".'],
    ['duration a', 'Line 1, column 10: expected "(", but found "a".'],
    ['duration(a sec) > 2', 'Line 1, column 12: expected "&&", "||", a comparison, "," and a unit, or ")", but found "sec".'],
    ['duration(a, s) > 2', 'Line 1, column 13: expected the unit sec, msec or usec, but found "s".'],
    ['duration(a, sec > 2', 'Line 1, column 17: expected ")", but found ">".'],
    ['duration(a, sec)', 'Line 1, column 17: expected ">", ">=", "<" or "<=" and a time, but found the end.'],
    ['duration(a, sec) == 2', 'Line 1, column 18: expected ">", ">=", "<" or "<=" and a time, but found "==".'],
    ['duration(a, sec) > x', 'Line 1, column 20: expected a time above 0, but found "x".'],
    ['duration(a, sec) > 0', 'Line 1, column 20: expected a time above 0, but found "0".'],
    ['duration(a, sec) > 2 > 1', 'Line 1, column 22: expected "&&", "||" or the end: a duration is compared once, but found ">".'],
    ['!duration(a, sec) > 2', 'Line 1, column 2: expected "(" before the duration, as in !(duration(a, sec) > 2), but found "duration".'],
    ['2 < duration(a, sec)', 'Line 1, column 21: expected ">", ">=", "<" or "<=" and a time, but found the end.'],
    ['after(2)', 'Line 1, column 8: expected "," and the unit sec, msec or usec, but found ")".'],
    ['after(2, tick)', 'Line 1, column 10: expected the unit sec, msec or usec, but found "tick".'],
    ['after(2, toString)', 'Line 1, column 10: expected the unit sec, msec or usec, but found "toString".'],
    ['after(-2, sec)', 'Line 1, column 7: expected a time above 0, but found "-".'],
    ['after(1e-320, usec)', 'Line 1, column 7: expected a time above 0, but found "1e-320".'],
    ['after(2, sec', 'Line 1, column 13: expected ")", but found the end.'],
  ])('%s is refused with line, column and what was expected', (text, why) => { expect(read(text)).toBe(why); });

  it('a text of very many parentheses or "!" is refused and does not end the program', () => {
    expect(read('('.repeat(100_000))).toMatch(/^Line 1, column \d+: expected no more than 100 conditions inside each other/);
    expect(read('!'.repeat(100_000))).toMatch(/expected no more than 100/);
    for (const sign of ['&&', '||']) {
      expect(read(`a${`${sign}a`.repeat(100_000)}`)).toMatch(/^Line 1, column 3002: expected no more than 1000 "&&" and "\|\|"/);
      const long = readCondition(`a${`${sign}a`.repeat(1000)}`);
      expect('value' in long && parts(long.value).length).toBe(2001);
    }
    expect(read(`${'('.repeat(90)}a${')'.repeat(90)}`)).toBe('a');
  });

  it('no text makes it fail in another way, and every problem has a place inside the text', () => {
    const words = ['a', '3', '-', '(', ')', '!', '&&', '||', '>', '==', 'duration', 'after', ',', 'sec', '\n', ' ', '@', '='];
    const { below, of } = random(445);
    for (let i = 0; i < 20_000; i++) {
      const text = Array.from({ length: 1 + below(9) }, () => of(words)).join(below(2) ? ' ' : '');
      const r = readCondition(text);
      if ('value' in r) continue;
      const line = text.split('\n')[r.problem.line - 1];
      if (line === undefined || r.problem.column < 1 || r.problem.column > line.length + 1 || !r.problem.expected) throw new Error(`${JSON.stringify(text)}: ${r.problem.text}`);
    }
  });
});

it('parseCondition reads and checks at once', () => {
  expect(parseCondition('a', ports('a:boolean'))).toMatchObject({ value: { kind: 'name', name: 'a' } });
  expect(parseCondition(undefined, [])).toMatchObject({ value: { kind: 'boolean', value: true } });
  expect(parseCondition('a &&', ports('a:boolean'))).toMatchObject({ problems: [expect.stringMatching(/^Line 1, column 5: expected a port/)] });
  expect(parseCondition('b || c', [])).toEqual({ problems: ['Line 1, column 1: the block has no port "b".', 'Line 1, column 6: the block has no port "c".'] });
});

describe('the types in a condition', () => {
  const block = ports('a:boolean x:float32[deg] y:float32[deg] r:float32[rad] n:int32 u:uint8 w:float64 v:status >o:boolean');
  const problems = (text: string) => { const r = readCondition(text); if ('problem' in r) throw new Error(r.problem.text); return conditionProblems(r.value, block); };

  it.each(['a', '!a || x > 3.5', 'x < y', 'duration(x > 3 && a, sec) > 2', 'u == 255', 'n >= -7', 'after(1, sec) && a', ''])('"%s" is right', (text) => { expect(problems(text)).toEqual([]); });

  it.each([
    ['x', 'Line 1, column 1: "x" is a number, but true or false is needed here. Compare it, as in x > 0.'],
    ['a && 3', 'Line 1, column 6: 3 is a number, but true or false is needed here.'],
    ['a == true', ['Line 1, column 1: "a" is true or false, but a comparison needs two numbers. Write a or !a.', 'Line 1, column 6: true is not a number, but a comparison needs two numbers.']],
    ['!a > 3', 'Line 1, column 1: a comparison needs two numbers, but this is true or false.'],
    ['speed > 3', 'Line 1, column 1: the block has no port "speed".'],
    ['a ||\n o', 'Line 2, column 2: "o" is an out port. A condition reads only in ports.'],
    ['v', 'Line 1, column 1: "v" has the type status. A condition reads only a boolean or a number.'],
    ['x > r', 'Line 1, column 3: "x" in deg is compared with "r" in rad. Both sides need the same unit.'],
    ['x > n', ['Line 1, column 3: "x" is float32 and "n" is int32. Both sides need the same type.', 'Line 1, column 3: "x" in deg is compared with "n" without a unit. Both sides need the same unit.']],
    ['n > 3.5', 'Line 1, column 5: "n" is int32. 3.5 is not a whole number, but int32 holds only whole numbers.'],
    ['u > 256', 'Line 1, column 5: "u" is uint8. 256 does not fit into uint8.'],
    ['-1 < u', 'Line 1, column 1: "u" is uint8. -1 does not fit into uint8.'],
    ['x > 1e39', 'Line 1, column 5: "x" is float32. 1e+39 is too large for float32.'],
    ['1 > 2', 'Line 1, column 3: both sides are numbers that never change. Compare a port.'],
    ['duration(x, sec) > 2', 'Line 1, column 10: "x" is a number, but true or false is needed here. Compare it, as in x > 0.'],
    ['duration(after(1, sec), sec) > 2', 'Line 1, column 10: after cannot stand inside duration.'],
  ])('%s', (text, why) => { expect(problems(text)).toEqual([why].flat()); });

  it('the value of an action has the type and the unit of the out port', () => {
    const say = (value: string, out: string) => { const r = readValue(value); return 'problem' in r ? [r.problem.text] : valueProblems(r.value, ports(`>${out}`)[0], block); };
    for (const [value, out] of [['true', 'z:boolean'], ['a', 'z:boolean'], ['-3', 'z:int8'], ['x', 'z:float32[deg]'], ['2.5', 'z:float64[V]']]) expect(say(value, out)).toEqual([]);
    expect(say('1', 'z:boolean')).toEqual(['"z" is boolean. It can only be true or false, not 1.']);
    expect(say('true', 'z:int8')).toEqual(['"z" is int8 and cannot be true.']);
    expect(say('128', 'z:int8')).toEqual(['"z" is int8. 128 does not fit into int8.']);
    expect(say('x', 'z:float32[rad]')).toEqual(['"z" in rad cannot take "x" in deg. Both need the same unit.']);
    expect(say('n', 'z:int16')).toEqual(['"z" is int16 and "n" is int32. Both need the same type.']);
    expect(say('o', 'z:boolean')).toEqual(['Line 1, column 1: "o" is an out port. An action reads only in ports.']);
    expect(say('q', 'z:boolean')).toEqual(['Line 1, column 1: the block has no port "q".']);
    expect(say('x + 1', 'z:float32')).toEqual(['Line 1, column 3: expected the end, but found "+".']);
    expect(say('', 'z:float32')).toEqual(['Line 1, column 1: expected a number, true, false or an in port, but found the end.']);
    expect(say('true', 'z:status')).toEqual(['"z" has the type status. A chart sets only a boolean or a number.']);
  });
});
