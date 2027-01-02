// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readCondition, readValue, parts, type Condition } from '../../../src/core/blocks/chart/condition';
import { conditionProblems, valueProblems } from '../../../src/core/blocks/chart/conditionTypes';
import { parseCondition } from '../../../src/core/blocks/chart/parse';
import { ports, random } from './charts';

/** A condition with every parenthesis written out. */
function full(c: Condition): string {
  switch (c.kind) {
    case 'number': return c.text;
    case 'boolean': return String(c.value);
    case 'enum': return `${c.type}::${c.name}`;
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
    ['!a && !!b', '(!a && !!b)'], ['x >= -1.5e-3', '(x >= -1.5e-3)'], ['!(x<3)', '!(x < 3)'],
    ['duration(x > 3, msec) > 250 && b', '((duration (x > 3) > 0.25 s) && b)'], ['duration(a) <= 2', '(duration a <= 2 s)'],
    ['after(5,usec)', 'after 0.000005 s'], ['x == 18446744073709551615', '(x == 18446744073709551615)'], ['x > - 3', '(x > -3)'],
    ['mode == Mode::Standby && a', '((mode == Mode::Standby) && a)'], ['Mode :: Standby != mode', '(Mode::Standby != mode)'],
    // In front of "::" a word of the language is the name of a type, and behind it the name of a value.
    ['after::duration == x', '(after::duration == x)'], ['!duration::after', '!duration::after'], ['!(duration(a || b, sec) < 2)', '!(duration (a || b) < 2 s)'],
  ])('%s', (text, all) => { expect(read(text)).toBe(all); });

  it('knows where each part begins', () => {
    const r = readCondition('a &&\n  speed > 3\r\n || b');
    expect('value' in r && parts(r.value).map((c) => [c.kind, c.at.line, c.at.column])).toEqual([['or', 3, 2], ['and', 1, 3], ['name', 1, 1], ['compare', 2, 9], ['name', 2, 3], ['number', 2, 11], ['name', 3, 5]]);
  });

  it.each([
    ['a &&', 'Line 1, column 5: expected a port, a number, true, false, a value such as Mode::Standby, "(" or "!", but found the end.'],
    ['a\n  && > 3', 'Line 2, column 6: expected a port, a number, true, false, a value such as Mode::Standby, "(" or "!", but found ">".'],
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
    ['mode == Mode::', 'Line 1, column 15: expected the name of a value of Mode, but found the end.'],
    ['mode ==\n Mode::3', 'Line 2, column 8: expected the name of a value of Mode, but found "3".'],
    ['mode == Mode:Standby', 'Line 1, column 13: expected "::", but found ":".'],
    ['mode == ::Standby', 'Line 1, column 9: expected a port, a number, true, false, a value such as Mode::Standby, "(" or "!", but found "::".'],
    ['mode == Mode::Standby::x', 'Line 1, column 22: expected "&&", "||", a comparison or the end, but found "::".'],
    ['duration(a, sec) > Mode::Active', 'Line 1, column 20: expected a time above 0, but found "Mode".'],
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
    const words = ['a', '3', '-', '(', ')', '!', '::', ':', '&&', '||', '>', '==', 'duration', 'after', ',', 'sec', '\n', ' ', '@', '='];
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
  const block = ports('a:boolean x:float32[deg] y:float32[deg] r:float32[rad] n:int32 u:uint8 w:float64 v:status >o:boolean m:Mode k:Mode p:Pump c:uint64 d:int64');
  const problems = (text: string) => { const r = readCondition(text); if ('problem' in r) throw new Error(r.problem.text); return conditionProblems(r.value, block); };

  it.each(['a', '!a || x > 3.5', 'x < y', 'duration(x > 3 && a, sec) > 2', 'u == 255', 'n >= -7', 'after(1, sec) && a', '', 'm == Mode::Standby', 'Mode::Active != m', 'm == k', 'duration(m != Mode::Failed) > 2', 'c == 18446744073709551615', '-9223372036854775808 < d', 'n > 3e3', 'n == 1.50e1', 'w > 1e300'])('"%s" is right', (text) => { expect(problems(text)).toEqual([]); });

  it.each([
    ['x', 'Line 1, column 1: "x" is a number, but true or false is needed here. Compare it, as in x > 0.'],
    ['a && 3', 'Line 1, column 6: 3 is a number, but true or false is needed here.'],
    ['a == true', ['Line 1, column 1: "a" is true or false, but a comparison needs two numbers. Write a or !a.', 'Line 1, column 6: true is not a number, but a comparison needs two numbers.']],
    ['!a > 3', 'Line 1, column 1: a comparison needs two numbers, but this is true or false.'],
    ['speed > 3', 'Line 1, column 1: the block has no port "speed".'],
    ['a ||\n o', 'Line 2, column 2: "o" is an out port. A condition reads only in ports.'],
    ['v', 'Line 1, column 1: "v" has the type status. A condition reads only a boolean, a number or an enumeration.'],
    ['x > r', 'Line 1, column 3: "x" in deg is compared with "r" in rad. Both sides need the same unit.'],
    ['x > n', ['Line 1, column 3: "x" is float32 and "n" is int32. Both sides need the same type.', 'Line 1, column 3: "x" in deg is compared with "n" without a unit. Both sides need the same unit.']],
    ['n > 3.5', 'Line 1, column 5: "n" is int32. 3.5 is not a whole number, but int32 holds only whole numbers.'],
    ['u > 256', 'Line 1, column 5: "u" is uint8. 256 does not fit into uint8.'],
    ['-1 < u', 'Line 1, column 1: "u" is uint8. -1 does not fit into uint8.'],
    ['x > 1e39', 'Line 1, column 5: "x" is float32. 1e39 is too large for float32.'],
    ['m', 'Line 1, column 1: "m" is an enumeration, but true or false is needed here. Compare it, as in m == Mode::Active.'],
    ['Mode::Active', 'Line 1, column 1: Mode::Active is a value of an enumeration, but true or false is needed here. Compare a port with it.'],
    ['m == Active', 'Line 1, column 6: the block has no port "Active". A value needs its type in front, as in Mode::Active.'],
    ['m == Mode::Off', 'Line 1, column 6: Mode has no value "Off".'],
    ['m == Pump::Standby', 'Line 1, column 6: "m" is Mode and cannot be Pump::Standby.'],
    ['m == 2', 'Line 1, column 6: "m" is Mode, an enumeration. It needs a value with its type, as in Mode::Active, and not the number 2.'],
    ['m == true', 'Line 1, column 6: true is not a number, but a comparison needs two numbers.'],
    ['u == Mode::Active', 'Line 1, column 6: "u" is uint8 and cannot be Mode::Active.'],
    ['m < Mode::Active', 'Line 1, column 3: "m" is an enumeration, which has no order. Compare it with == or !=.'],
    ['m >= k', 'Line 1, column 3: "m" is an enumeration, which has no order. Compare it with == or !=.'],
    ['m == p', 'Line 1, column 3: "m" is Mode and "p" is Pump. Both sides need the same type.'],
    ['m == u', 'Line 1, column 3: "m" is Mode and "u" is uint8. Both sides need the same type.'],
    ['Mode::Active == Mode::Active', 'Line 1, column 14: neither side ever changes. Compare a port.'],
    ['c > 18446744073709551616', 'Line 1, column 5: "c" is uint64. 18446744073709551616 does not fit into uint64.'],
    ['d > 9223372036854775808', 'Line 1, column 5: "d" is int64. 9223372036854775808 does not fit into int64.'],
    ['c > 1e-1', 'Line 1, column 5: "c" is uint64. 1e-1 is not a whole number, but uint64 holds only whole numbers.'],
    ['x > 1e-50', 'Line 1, column 5: "x" is float32. 1e-50 is so small that it would be 0 in float32.'],
    ['1 > 2', 'Line 1, column 3: neither side ever changes. Compare a port.'],
    ['duration(x, sec) > 2', 'Line 1, column 10: "x" is a number, but true or false is needed here. Compare it, as in x > 0.'],
    ['duration(after(1, sec), sec) > 2', 'Line 1, column 10: after cannot stand inside duration.'],
  ])('%s', (text, why) => { expect(problems(text)).toEqual([why].flat()); });

  it('two enumerations of one name are two types', () => {
    const [a, b] = ports('m:Mode k:Mode');
    expect(parseCondition('m == k', [a, { ...b, enumeration: { ...b.enumeration!, id: 'E9' } }])).toEqual({ problems: ['Line 1, column 3: "m" is Mode and "k" is Mode. Both sides need the same type.'] });
  });

  it('an array of an enumeration, or one on a type that is not a whole number, is refused by its real type', () => {
    for (const type of ['uint8[3]', 'float64', 'boolean']) {
      const port = { ...ports('m:Mode')[0], type };
      expect(conditionProblems({ kind: 'name', name: 'm', at: { line: 1, column: 1 } }, [port])).toEqual([`Line 1, column 1: "m" has the type ${type}. A condition reads only a boolean, a number or an enumeration.`]);
      expect(valueProblems({ kind: 'enum', type: 'Mode', name: 'Active', at: { line: 1, column: 1 } }, { ...port, direction: 'out' }, [])).toEqual([`"m" has the type ${type}. A chart sets only a boolean, a number or an enumeration.`]);
    }
  });

  it('the value of an action has the type and the unit of the out port', () => {
    const say = (value: string, out: string) => { const r = readValue(value); return 'problem' in r ? [r.problem.text] : valueProblems(r.value, ports(`>${out}`)[0], block); };
    for (const [value, out] of [['true', 'z:boolean'], ['a', 'z:boolean'], ['-3', 'z:int8'], ['x', 'z:float32[deg]'], ['2.5', 'z:float64[V]'], ['Mode::Active', 'z:Mode'], ['m', 'z:Mode'], ['18446744073709551615', 'z:uint64']]) expect(say(value, out)).toEqual([]);
    expect(say('1', 'z:boolean')).toEqual(['"z" is boolean. It can only be true or false, not 1.']);
    expect(say('true', 'z:int8')).toEqual(['"z" is int8 and cannot be true.']);
    expect(say('128', 'z:int8')).toEqual(['"z" is int8. 128 does not fit into int8.']);
    expect(say('x', 'z:float32[rad]')).toEqual(['"z" in rad cannot take "x" in deg. Both need the same unit.']);
    expect(say('n', 'z:int16')).toEqual(['"z" is int16 and "n" is int32. Both need the same type.']);
    expect(say('o', 'z:boolean')).toEqual(['Line 1, column 1: "o" is an out port. An action reads only in ports.']);
    expect(say('q', 'z:boolean')).toEqual(['Line 1, column 1: the block has no port "q".']);
    expect(say('x + 1', 'z:float32')).toEqual(['Line 1, column 3: expected the end, but found "+".']);
    expect(say('', 'z:float32')).toEqual(['Line 1, column 1: expected a number, true, false, a value such as Mode::Standby or an in port, but found the end.']);
    expect(say('2', 'z:Mode')).toEqual(['"z" is Mode, an enumeration. It needs a value with its type, as in Mode::Active, and not the number 2.']);
    expect(say('p', 'z:Mode')).toEqual(['"z" is Mode and "p" is Pump. Both need the same type.']);
    expect(say('Standby', 'z:Mode')).toEqual(['Line 1, column 1: the block has no port "Standby". A value needs its type in front, as in Mode::Standby.']);
    expect(say('Mode::Active', 'z:uint8')).toEqual(['"z" is uint8 and cannot be Mode::Active.']);
    expect(say('true', 'z:status')).toEqual(['"z" has the type status. A chart sets only a boolean, a number or an enumeration.']);
  });
});
