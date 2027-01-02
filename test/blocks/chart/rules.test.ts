// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compared as compare } from '../../../src/core/blocks/logic/values';
import { chartFaults } from '../../../src/core/blocks/chart/faults';
import { startChart, stepChart, type PortValues } from '../../../src/core/blocks/chart/step';
import type { Chart } from '../../../src/core/blocks/chart/types';
import { MAX_STEPS } from '../../../src/core/blocks/steps';
import { readTrace } from '../trace';
import { chartOf, leaves, MODE, run, shuffled } from './charts';

/** One test for each rule of docs/design/software-blocks-charts.md, named by its number. */

const t = true, f = false;
/** A row for each letter of each port: on({ a: '011' }) is a = 0, 1, 1. */
const on = (ports: Record<string, string>): PortValues[] => [...Object.values(ports)[0]].map((_, i) => Object.fromEntries(Object.entries(ports).map(([name, all]) => [name, all[i] === '1'])));
const none = (n: number): PortValues[] => Array.from({ length: n }, () => ({}));

describe('which state is active', () => {
  it('R1: one leaf is active, with every state that it is inside', () => {
    const chart = chartOf('a:boolean', 'A', { A: { start: 'B' }, 'A/B': { start: 'C' }, 'B/C': {}, 'A/D': {}, E: {} }, 'C->D 1: a', 'D->E 1: a');
    expect(run(chart, on({ a: '0111' })).map((s) => s.active)).toEqual([['A', 'B', 'C'], ['A', 'D'], ['E'], ['E']]);
  });

  it('R2: the first step only goes in: no transition and no during action', () => {
    const chart = chartOf('a:boolean >y:int32', 'A', { A: { entry: 'y=1', during: 'y=2' }, B: { entry: 'y=3' } }, 'A->B 1: a');
    expect(run(chart, on({ a: '11' })).map((s) => [s.active[0], s.outputs.y])).toEqual([['A', 1], ['B', 3]]);
  });

  it('R3: going in follows the default transitions to a leaf, with entry actions from outside in', () => {
    const chart = chartOf('>y:int32 >z:int32', 'A', { A: { start: 'B', entry: 'y=1 z=7' }, 'A/B': { start: 'C', entry: 'y=2' }, 'B/C': { entry: 'y=3' } });
    expect(run(chart, none(1))[0]).toMatchObject({ active: ['A', 'B', 'C'], outputs: { y: 3, z: 7 } });
  });

  it('R4: a chart without a needed default transition does not run, also with only one substate', () => {
    expect(() => run(chartOf('', 'A', { A: {}, 'A/B': {} }), none(1))).toThrow('State "A" has states inside and no default transition.');
    expect(() => run(chartOf('', undefined, { A: {} }), none(1))).toThrow('The top level of the chart has states inside and no default transition.');
  });
});

describe('which transition is taken', () => {
  it('R5: from the outermost state in: what leaves it, its during actions, its inner transitions, then the state inside', () => {
    const inner = { A: { start: 'B' }, 'A/B': {}, 'A/C': {}, D: {}, E: {} };
    expect(leaves(chartOf('a:boolean', 'A', inner, 'B->C 1: a', 'A->D 9: a'), on({ a: '01' }))).toBe('B D');
    expect(leaves(chartOf('a:boolean', 'A', inner, 'A->D 10: a', 'A->E 2: a'), on({ a: '01' }))).toBe('B E');
    // A lower number never puts an inner transition before one that leaves the state.
    expect(leaves(chartOf('a:boolean b:boolean', 'A', inner, 'A->C 1: a', 'A->D 2: b'), on({ a: '0111', b: '0001' }))).toBe('B C C D');
    // Also when it ends more than one level inside.
    expect(leaves(chartOf('a:boolean b:boolean', 'A', { ...inner, 'A/C': { start: 'F' }, 'C/F': {} }, 'A->F 1: a', 'A->D 2: b'), on({ a: '0111', b: '0001' }))).toBe('B F F D');
    // Among the inner ones the lowest number is first, and they come before the transitions of the state inside.
    expect(leaves(chartOf('a:boolean', 'A', { ...inner, 'A/F': {} }, 'A->C 3: a', 'A->F 2: a', 'B->D 1: a'), on({ a: '01' }))).toBe('B F');
    // A transition to the state itself leaves it, so it comes before an inner one.
    expect(leaves(chartOf('a:boolean', 'A', inner, 'A->C 1: a', 'A->A 2: a'), on({ a: '01' }))).toBe('B B');
  });

  it('R6: the first true transition is taken, and only one in a step', () => {
    expect(leaves(chartOf('', 'A', { A: {}, B: {}, C: {} }, 'A->B 1: true', 'B->C 1: true', 'C->A 1: true'), none(5))).toBe('A B C A B');
    expect(leaves(chartOf('a:boolean b:boolean', 'A', { A: {}, B: {}, C: {} }, 'A->B 1: a', 'A->C 2: b'), on({ a: '00', b: '01' }))).toBe('A C');
    // The outer state goes to C. C was just entered, so its own transition waits for the next step.
    expect(leaves(chartOf('a:boolean', 'A', { A: { start: 'B' }, 'A/B': {}, 'A/C': {} }, 'A->C 1: a', 'C->B 1: true'), on({ a: '0100' }))).toBe('B C B B');
    // The same with an inner transition that stays true: C is entered again at every step, and its own transition is never looked at.
    expect(leaves(chartOf('a:boolean', 'A', { A: { start: 'B' }, 'A/B': {}, 'A/C': {}, D: {} }, 'A->C 1: a', 'C->D 1: true'), on({ a: '01110' }))).toBe('B C C C D');
  });

  it('R7: two transitions of one state and one sort with the same order stop the chart', () => {
    expect(() => run(chartOf('a:boolean', 'A', { A: {}, B: {} }, 'A->B 1: a', 'A->A 1: a'), on({ a: '0' }))).toThrow('2 transitions that leave state "A" have the order 1.');
    const inner = { A: { start: 'B' }, 'A/B': {}, 'A/C': {}, D: {} };
    expect(() => run(chartOf('a:boolean', 'A', inner, 'A->B 1: a', 'A->C 1: a'), on({ a: '0' }))).toThrow('2 inner transitions of state "A" have the order 1.');
    expect(leaves(chartOf('a:boolean', 'A', inner, 'A->C 1: a', 'A->D 1: !a'), on({ a: '010' }))).toBe('B C D');
  });

  it('R8: a transition from an outer state leaves from any substate', () => {
    const chart = chartOf('a:boolean b:boolean', 'A', { A: { start: 'B' }, 'A/B': {}, 'A/C': {}, D: {} }, 'B->C 1: b', 'A->D 1: a');
    expect(leaves(chart, on({ a: '01', b: '00' }))).toBe('B D');
    expect(leaves(chart, on({ a: '001', b: '010' }))).toBe('B C D');
  });

  it('R9: an empty or absent condition is always true', () => {
    const chart = chartOf('', 'A', { A: {}, B: {} }, 'A->B 1: ');
    expect(leaves(chart, none(2))).toBe('A B');
    expect(leaves({ ...chart, transitions: chart.transitions.map(({ condition: _, ...rest }) => rest) }, none(2))).toBe('A B');
  });
});

describe('actions, and what is left and entered', () => {
  it('R10: a state runs its during actions when no transition that leaves it is taken, and before its inner ones', () => {
    const chart = chartOf('x:int32 go:boolean >a:int32 >b:int32 >c:int32', 'A', { A: { start: 'B', during: 'a=x' }, 'A/B': { during: 'b=x' }, 'A/C': { during: 'c=x' } }, 'B->C 1: go');
    const rows = [{ x: 1, go: f }, { x: 2, go: f }, { x: 3, go: t }, { x: 4, go: f }];
    expect(run(chart, rows).map(({ outputs: { a, b, c } }) => [a, b, c])).toEqual([[0, 0, 0], [2, 2, 0], [3, 2, 0], [4, 2, 4]]);
    // The source of an inner transition runs them too. The state that is left and the one that is entered do not.
    const inner = { ...chart, transitions: chartOf('', 'A', {}, 'A->C 1: go').transitions };
    expect(run(inner, rows).map(({ outputs: { a, b, c } }) => [a, b, c])).toEqual([[0, 0, 0], [2, 2, 0], [3, 2, 0], [4, 2, 4]]);
    // One that leaves it: no during action of A.
    const out = chartOf('x:int32 go:boolean >a:int32', 'A', { A: { during: 'a=x' }, B: {} }, 'A->B 1: go');
    expect(run(out, rows).map((s) => s.outputs.a)).toEqual([0, 2, 2, 2]);
  });

  it('R11: the order is during outside, exit from inside out, entry from outside in', () => {
    // The last state to set y wins, so each chart shows which of two comes later.
    const last = (all: Record<string, string>) => {
      const said = (id: string) => ({ during: all[`${id}.during`], exit: all[`${id}.exit`], entry: all[`${id}.entry`] });
      const chart = chartOf('x:int32 go:boolean >y:int32', 'O', { O: { start: 'A', ...said('O') }, 'O/A': { start: 'B', ...said('A') }, 'A/B': said('B'), 'O/C': { start: 'D', ...said('C') }, 'C/D': { start: 'E', ...said('D') }, 'D/E': said('E') }, 'A->D 1: go');
      return run(chart, [{ x: 0, go: f }, { x: 1, go: t }])[1].outputs.y;
    };
    expect(last({ 'O.during': 'y=1', 'B.exit': 'y=2' })).toBe(2);
    expect(last({ 'B.exit': 'y=2', 'A.exit': 'y=3' })).toBe(3);
    expect(last({ 'A.exit': 'y=3', 'C.entry': 'y=4' })).toBe(4);
    expect(last({ 'C.entry': 'y=4', 'D.entry': 'y=5' })).toBe(5);
    expect(last({ 'D.entry': 'y=5', 'E.entry': 'y=6' })).toBe(6);
    // With an inner transition, the during actions of its source come before the exit actions inside it.
    const inner = chartOf('go:boolean >y:int32', 'A', { A: { start: 'B', during: 'y=1' }, 'A/B': { exit: 'y=2' }, 'A/C': {} }, 'A->C 1: go');
    expect(run(inner, on({ go: '01' }))[1].outputs.y).toBe(2);
  });

  it('R12: a state that holds both the source and the target is not left', () => {
    const chart = chartOf('a:boolean >n:int32 >m:int32', 'O', { O: { start: 'A', exit: 'n=1' }, 'O/A': { start: 'B' }, 'A/B': {}, 'O/C': { start: 'D', entry: 'm=1' }, 'C/D': {}, 'C/E': {} }, 'B->E 1: a');
    const [, after] = run(chart, on({ a: '01' }));
    expect(after).toMatchObject({ active: ['O', 'C', 'E'], since: { O: 1, C: 0, E: 0 }, outputs: { n: 0, m: 1 } });
  });

  it('R13: a transition from a state to itself leaves it and enters it again', () => {
    const chart = chartOf('a:boolean b:boolean >n:int32 >m:int32', 'A', { A: { start: 'B', exit: 'n=1', entry: 'm=5' }, 'A/B': {}, 'A/C': { exit: 'm=6' } }, 'A->A 1: a', 'B->C 1: b');
    const all = run(chart, on({ a: '0001', b: '0100' }));
    expect(all[2]).toMatchObject({ active: ['A', 'C'], since: { A: 2, C: 1 }, outputs: { n: 0 } });
    // m is set by the exit of C first, and then by the entry of A.
    expect(all[3]).toEqual({ active: ['A', 'B'], since: { A: 0, B: 0 }, held: {}, outputs: { n: 1, m: 5 } });
  });

  it('R14: a transition between a state and a state inside it does not leave the outer one', () => {
    const list = { A: { start: 'B', entry: 'n=1', exit: 'n=2', during: 'n=3' }, 'A/B': {}, 'A/C': { entry: 'm=1', exit: 'm=2' } };
    const inwards = run(chartOf('a:boolean >n:int32 >m:int32', 'A', list, 'A->C 1: a'), on({ a: '011' }));
    expect(inwards[1]).toMatchObject({ active: ['A', 'C'], since: { A: 1, C: 0 }, outputs: { n: 3, m: 1 } });
    // Again, although C is active already.
    expect(inwards[2]).toMatchObject({ active: ['A', 'C'], since: { A: 2, C: 0 }, outputs: { n: 3, m: 1 } });
    // To a state deeper inside: what lies between is left and entered again too.
    const deep = run(chartOf('a:boolean', 'A', { A: { start: 'B' }, 'A/B': { start: 'C' }, 'B/C': {}, 'B/D': {} }, 'A->D 1: a'), on({ a: '001' }));
    expect(deep[2]).toMatchObject({ active: ['A', 'B', 'D'], since: { A: 2, B: 0, D: 0 } });
    const outwards = run(chartOf('a:boolean b:boolean >n:int32 >m:int32', 'A', list, 'B->C 1: b', 'C->A 1: a'), on({ a: '001', b: '010' }));
    expect(outwards[2]).toMatchObject({ active: ['A', 'B'], since: { A: 2, B: 0 }, outputs: { n: 3, m: 2 } });
  });

  it('R15: actions take the in ports of this step, and one list sets a port only once', () => {
    const chart = chartOf('x:float64 >y:float64 >z:float64', 'A', { A: { entry: 'y=x z=5', during: 'z=x' } });
    expect(run(chart, [{ x: 2 }, { x: 3 }]).map((s) => s.outputs)).toEqual([{ y: 2, z: 5 }, { y: 2, z: 3 }]);
    expect(() => run(chartOf('>y:int8', 'A', { A: { entry: 'y=1 y=2' } }), none(1))).toThrow('The entry actions of state "A" set "y" more than once.');
  });

  it('R16: an out port keeps its value until it is set again, and begins as 0 or false', () => {
    const chart = chartOf('a:boolean >y:int32 >b:boolean', 'A', { A: {}, B: { entry: 'y=4 b=true' }, C: {} }, 'A->B 1: a', 'B->C 1: a');
    expect(run(chart, on({ a: '0101' })).map((s) => s.outputs)).toEqual([{ y: 0, b: f }, { y: 4, b: t }, { y: 4, b: t }, { y: 4, b: t }]);
    // A port can have another first value. An enumeration begins with the value that has the number 0, and needs one chosen when there is none.
    const first = (ports: string) => startChart(chartOf(ports, 'A', { A: {} })).outputs;
    expect(first('>y:int8=-5 >b:boolean=true >x:float32=0.1 >w:uint64 >v:uint64=18446744073709551615 >p:Pump >m:Mode=V3')).toEqual({ y: -5, b: t, x: Math.fround(0.1), w: 0n, v: 18446744073709551615n, p: 0, m: 200 });
    expect(() => first('>m:Mode')).toThrow('"m" is Mode, which has no value with the number 0. Choose its first value.');
  });
});

describe('time', () => {
  const timed = (condition: string) => chartOf('a:boolean b:boolean', 'A', { A: {}, B: {} }, `A->B 1: ${condition}`);
  /** The step, counted from 1, at which B is entered first. */
  const at = (condition: string, a: string, dt = 1, b = a.replace(/./g, '0')) => run(timed(condition), on({ a, b }), dt).findIndex((s) => s.active[0] === 'B') + 1;

  it('R17: after counts the steps since the source state was entered, and that step is 0', () => {
    expect(at('after(3, sec)', '000000')).toBe(4);
    // Away at step 2 and back at step 3: the time starts again.
    const chart = chartOf('a:boolean', 'A', { A: {}, B: {}, C: {} }, 'A->B 1: a', 'B->A 1: true', 'A->C 2: after(3, sec)');
    expect(leaves(chart, on({ a: '0100000' }))).toBe('A B A A A C C');
  });

  it('R18: duration counts while its source state is active, and goes back to 0 when the condition is false or the state is left', () => {
    // True for the first time at step 2, where 0 has passed. 3 have passed at step 5.
    expect(at('duration(a, sec) >= 3', '0111111')).toBe(5);
    // True already at step 1, which enters the state: 0 has passed there.
    expect(at('duration(a, sec) >= 3', '1111111')).toBe(4);
    expect(at('duration(a, sec) >= 3', '01101111')).toBe(8);
    // While a is false the duration is 0, which is less than any time.
    expect(['< 3', '<= 3'].map((c) => at(`duration(a, sec) ${c}`, '000'))).toEqual([2, 2]);
    // B is not active at first, so its count does not run although a is true all the time.
    const other = chartOf('a:boolean b:boolean', 'A', { A: {}, B: {}, C: {} }, 'A->B 1: b', 'B->A 2: b', 'B->C 1: duration(a, sec) >= 2');
    expect(leaves(other, on({ a: '1111111', b: '0001000' }))).toBe('A A A B B C C');
    // B is left and entered again: it starts from 0.
    expect(leaves(other, on({ a: '1111111', b: '0111000' }))).toBe('A B A B B C C');
  });

  it('R19: every duration is counted at every step, also when nothing asks for it', () => {
    // b && ... and b || ... would skip the duration in C++. An earlier transition would skip it too.
    expect(at('b && duration(a, sec) >= 3', '0111111', 1, '0000010')).toBe(6);
    expect(at('(b || duration(a, sec) >= 3) && !b', '01111', 1, '01110')).toBe(5);
    const outer = chartOf('a:boolean b:boolean', 'A', { A: { start: 'X' }, 'A/X': {}, 'A/Y': {}, B: {} }, 'X->Y 1: b', 'Y->X 1: b', 'A->B 1: duration(a, sec) >= 4');
    expect(leaves(outer, on({ a: '011111', b: '011100' }))).toBe('X Y X Y Y B');
    // The inner transition is taken at steps 2 to 4. The duration goes on, because A is not left, and ends the stay in A at step 5.
    const before = chartOf('a:boolean b:boolean', 'A', { A: { start: 'X' }, 'A/X': {}, B: {} }, 'A->X 1: b', 'A->B 2: duration(a, sec) >= 3');
    expect(leaves(before, on({ a: '01111', b: '01111' }))).toBe('X X X X B');
  });

  it('R20: several durations in one condition count each for itself', () => {
    const both = 'duration(a, sec) >= 2 && duration(b, sec) >= 3';
    expect(at(both, '0111111', 1, '0001111')).toBe(7);
    expect(at(both, '01110111', 1, '00111111')).toBe(8);
    expect(run(timed(both), on({ a: '0110', b: '0111' })).map((s) => s.held['A->B 1'])).toEqual([[0, 0], [1, 1], [2, 2], [0, 3]]);
  });

  it('R21: a time is rounded up to whole steps, and the count stops above the longest time', () => {
    const a = '0'.concat('1'.repeat(12));
    // a is true from step 2. 2 s at 0.3 s is 6.67 steps: true 7 steps after that, at step 9.
    expect(['>= 2', '> 2'].map((c) => at(`duration(a, sec) ${c}`, a, 0.3))).toEqual([9, 9]);
    // 2 s at 0.5 s is 4 steps: "at least" 4 steps after step 2, "more than" 5 steps after it.
    expect(['>= 2', '> 2'].map((c) => at(`duration(a, sec) ${c}`, a, 0.5))).toEqual([6, 7]);
    expect([0.3, 0.5].map((dt) => at('after(2, sec)', a, dt))).toEqual([8, 5]);
    // "<" is the opposite of ">=", and "<=" of ">".
    expect(['< 2', '<= 2'].map((c) => at(`a && !(duration(a, sec) ${c})`, a, 0.5))).toEqual([6, 7]);
    // The same time in another unit, and seconds without a unit.
    expect(['a, msec) >= 2000', 'a, usec) >= 2000000', 'a) >= 2'].map((c) => at(`duration(${c}`, a, 0.5))).toEqual([6, 6, 6]);
    // A time above 0 takes at least one step, however short it is.
    expect(['a, usec) >= 1e-9', 'a, usec) > 1e-9'].map((c) => at(`duration(${c}`, '000111'))).toEqual([5, 5]);
    expect(at('after(1e-9, usec)', '000')).toBe(2);
    const long = { active: ['A'], since: { A: MAX_STEPS + 2 }, held: { 'A->B 1': [MAX_STEPS + 2] }, outputs: {} };
    expect(stepChart(timed('duration(a, sec) < 2 && b'), long, { a: t, b: f }, 1).memory).toEqual(long);
    // The longest time is still reached: "more than" is one step after "at least".
    const almost = { ...long, held: { 'A->B 1': [MAX_STEPS] } };
    for (const [c, leaf] of [['>=', 'B'], ['>', 'A']]) expect(stepChart(timed(`duration(a, sec) ${c} ${MAX_STEPS}`), almost, { a: t, b: f }, 1).memory.active).toEqual([leaf]);
    expect(stepChart(timed(`duration(a, sec) > ${MAX_STEPS}`), { ...long, held: { 'A->B 1': [MAX_STEPS + 1] } }, { a: t, b: f }, 1).memory.active).toEqual(['B']);
  });

  it('R22: a time that makes no sense is refused', () => {
    for (const c of ['after(0, sec)', 'duration(a) > 0', 'duration(a) == 2', 'duration(a) != 2', 'duration(after(1, sec)) > 2', 'duration(duration(a) > 1) > 2', 'after(-1, sec)', 'after(1e-320, usec)', 'duration(a, usec) < 1e-320']) expect(() => run(timed(c), on({ a: '0', b: '0' })), c).toThrow(/cannot run/);
    // Said at the first step, and not when the condition is looked at.
    expect(() => run(timed('b && after(100000001, sec)'), on({ a: '0', b: '0' }))).toThrow(/more than 100000000 steps/);
    for (const dt of [0, -1, NaN, undefined]) expect(() => stepChart(timed('a'), startChart(timed('a')), { a: f, b: f }, dt as number)).toThrow(/step time/);
  });
});

describe('values', () => {
  const when = (type: string, condition: string, x: number | bigint) => leaves(chartOf(`x:${type}`, 'A', { A: {}, B: {} }, `A->B 1: ${condition}`), [{ x }, { x }]) === 'A B';

  it('R23: a number in a condition has the type of the port that it is compared with', () => {
    // 0.1 as float32 is a little more than 0.1 as float64.
    expect(Math.fround(0.1) > 0.1).toBe(true);
    expect(when('float32', 'x > 0.1', Math.fround(0.1))).toBe(false);
    expect(when('float32', '0.1 == x', 0.1)).toBe(true);
    expect(when('float64', 'x > 0.1', Math.fround(0.1))).toBe(true);
    expect(run(chartOf('>y:float32', 'A', { A: { entry: 'y=0.1' } }), none(1))[0].outputs.y).toBe(Math.fround(0.1));
    // Read as a float64 first: this text is a little more than halfway to the next float32, and its float64 is exactly halfway.
    expect(when('float32', 'x == 1.0000000596046448', 1)).toBe(true);
    // The value of an in port too.
    expect(run(chartOf('x:float32 >y:float32', 'A', { A: { entry: 'y=x' } }), [{ x: 0.1 }])[0].outputs.y).toBe(Math.fround(0.1));
  });

  it('R24: the six comparisons', () => {
    const ops = ['<', '<=', '==', '!=', '>=', '>'] as const;
    expect([4, 5, 6].map((x) => ops.filter((op) => compare(op, x, 5)).join(' '))).toEqual(['< <= !=', '<= == >=', '!= >= >']);
    for (const op of ops) for (const x of [4, 5, 6]) expect(when('int32', `x ${op} 5`, x)).toBe(compare(op, x, 5));
    expect([compare('==', 0, -0), compare('<', -0, 0), compare('<', 1, Infinity)]).toEqual([true, false, true]);
  });

  it('R25: every comparison with NaN is false, only != is true, as in C++', () => {
    for (const op of ['<', '<=', '==', '>=', '>'] as const) {
      expect([compare(op, NaN, 5), compare(op, 5, NaN), compare(op, NaN, NaN)]).toEqual([f, f, f]);
      expect([when('float32', `x ${op} 5`, NaN), when('float32', `!(x ${op} 5)`, NaN)]).toEqual([f, t]);
    }
    expect([compare('!=', NaN, 5), compare('!=', 5, NaN), compare('!=', NaN, NaN), when('float32', 'x != 5', NaN)]).toEqual([t, t, t, t]);
    // How a person catches NaN. The design page shows these conditions.
    for (const type of ['float32', 'float64']) {
      expect([NaN, 6, 4, Infinity].map((x) => when(type, 'x != x', x))).toEqual([t, f, f, f]);
      expect([NaN, 6, 4].map((x) => when(type, 'x == x && !(x > 5)', x))).toEqual([f, f, t]);
    }
    // NaN also ends a duration.
    const chart = chartOf('x:float32', 'A', { A: {}, B: {} }, 'A->B 1: duration(x > 5) >= 2');
    expect(leaves(chart, [6, 6, NaN, 6, 6, 6].map((x) => ({ x })))).toBe('A A A A A B');
  });

  it('R26: "!" goes before comparisons, then "&&", then "||"', () => {
    const chart = (c: string) => chartOf('a:boolean b:boolean c:boolean', 'A', { A: {}, B: {} }, `A->B 1: ${c}`);
    for (let n = 0; n < 8; n++) {
      const [a, b, c] = [4, 2, 1].map((bit) => (n & bit) > 0);
      const rows = [{ a, b, c }, { a, b, c }];
      expect(leaves(chart('a || b && !c'), rows) === 'A B').toBe(a || (b && !c));
      expect(leaves(chart('!a && b || c'), rows) === 'A B').toBe((!a && b) || c);
      expect(leaves(chart('!(a || b) && c'), rows) === 'A B').toBe(!(a || b) && c);
    }
  });

  it('R27: a condition reads only in ports, as they are at this step', () => {
    expect(() => run(chartOf('>y:boolean', 'A', { A: { entry: 'y=true' } }, 'A->A 1: y'), none(1))).toThrow('"y" is an out port');
    expect(leaves(chartOf('a:boolean', 'A', { A: {}, B: {} }, 'A->B 1: a', 'B->A 1: !a'), on({ a: '10110' }))).toBe('A A B B A');
  });

  it('R28: a value that is missing or has the wrong type is refused and never guessed', () => {
    const chart = chartOf('a:boolean n:int32 x:float32', 'A', { A: {} });
    const good = { a: t, n: 1, x: NaN };
    expect(leaves(chart, [good])).toBe('A');
    for (const [wrong, name] of [[{ a: 1 }, 'a'], [{ n: 1.5 }, 'n'], [{ n: NaN }, 'n'], [{ n: 2 ** 60 }, 'n'], [{ x: false }, 'x'], [{ x: undefined }, 'x'], [{ n: 2 ** 31 }, 'n'], [{ x: 1e39 }, 'x']] as const) {
      expect(() => run(chart, [{ ...good, ...wrong } as PortValues])).toThrow(`The in port "${name}"`);
    }
    for (const [type, x] of [['int8', 128], ['int8', -129], ['uint8', 256], ['uint8', -1], ['uint64', -1], ['uint64', -1n], ['uint64', 2n ** 64n], ['int64', 2n ** 63n], ['int64', 5], ['int32', 5n], ['float64', 5n]] as const) expect(() => run(chartOf(`x:${type}`, 'A', { A: {} }), [{ x }]), `${type} ${x}`).toThrow('The in port "x"');
    for (const [type, x] of [['int8', -128], ['uint8', 255], ['float32', Infinity], ['float64', 1e39], ['uint64', 2n ** 64n - 1n], ['int64', -(2n ** 63n)]] as const) expect(leaves(chartOf(`x:${type}`, 'A', { A: {} }), [{ x }])).toBe('A');
    // Exact in all 64 bits: 2^53 and the next whole number are one float64.
    expect(['x > 9007199254740992', 'x == 9007199254740993', 'x == 9007199254740992'].map((c) => when('int64', c, 9007199254740993n))).toEqual([t, t, f]);
    expect(run(chartOf('x:int64 >y:int64 >z:uint64', 'A', { A: { entry: 'y=x z=18446744073709551615' } }), [{ x: -9007199254740993n }])[0].outputs).toEqual({ y: -9007199254740993n, z: 18446744073709551615n });
    // A whole number has no -0. C++ would give 0.
    expect(run(chartOf('x:int8 >y:int8 >z:int8 >f:float32', 'A', { A: { entry: 'y=x z=-0 f=-0' } }), [{ x: -0 }])[0].outputs).toEqual({ y: 0, z: 0, f: -0 });
  });
});

describe('two people change one chart', () => {
  it('R29: the order of the lists says nothing: shuffled, the traces and the faults are the same', () => {
    const folder = join(import.meta.dirname, '../../fixtures/blocks/traces/chart');
    const files = readdirSync(folder).filter((x) => x.endsWith('.trace'));
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const chart = JSON.parse(readFileSync(join(folder, `${file.split('.')[0]}.chart.json`), 'utf8')) as Chart;
      const trace = readTrace(readFileSync(join(folder, file), 'utf8'));
      const rows = trace.rows.map((r) => r.inputs as PortValues);
      const expected = run(chart, rows, trace.dt);
      for (let seed = 1; seed <= 20; seed++) expect(run(shuffled(chart, seed), rows, trace.dt), `${file}, seed ${seed}`).toEqual(expected);
    }
    // Charts with very many faults, one with two parts that have the same ID.
    const wrong = chartOf('a:boolean a:int8 after:boolean >y:int8 >z:int8 m:Mode', undefined, { A: { entry: 'y=1 y=2 q=3' }, 'A/B': {}, 'A/C': {}, D: { start: 'A' }, 'N/E': {} }, 'A->B 1: a', 'A->C 1: b', 'A->D 1: a &&', 'A->D 2: m', 'D->X 0: after(1, sec)');
    wrong.states.push({ id: 'F', name: 'D' });
    expect(chartFaults(wrong, undefined).length).toBeGreaterThan(12);
    for (const chart of [wrong, { ...wrong, states: [...wrong.states, { id: 'A', name: 'again' }, { id: 'D', name: 'again' }] }]) {
      const faults = chartFaults(chart, undefined);
      for (let seed = 1; seed <= 50; seed++) expect(chartFaults(shuffled(chart, seed), undefined), `seed ${seed}`).toEqual(faults);
    }
  });
});

describe('enumerations, and a number and its unit', () => {
  it('R30: an enumeration is compared with a value of its type, or with a port of it, by == and != only', () => {
    const when = (condition: string, m: number, k = 1) => leaves(chartOf('m:Mode k:Mode Mode:boolean', 'A', { A: {}, B: {} }, `A->B 1: ${condition}`), [{ m, k, Mode: f }, { m, k, Mode: f }]) === 'A B';
    expect([1, 2, 200].map((m) => when('m == Mode::Active', m))).toEqual([f, t, f]);
    expect([1, 2, 200].map((m) => when('Mode::Active != m', m))).toEqual([t, f, t]);
    expect([when('m == k', 1, 1), when('m == k', 1, 2), when('m != k', 1, 2)]).toEqual([t, f, t]);
    // No value has the number 7: == is false for each, and != is true.
    for (const { name } of MODE.values) expect([when(`m == Mode::${name}`, 7), when(`m != Mode::${name}`, 7)]).toEqual([f, t]);
    for (const c of ['m < Mode::Active', 'm == 2', 'm == Active', 'm == Pump::Standby', 'm']) expect(() => when(c, 1), c).toThrow(/cannot run/);
    // The number still has to fit the type below it.
    expect(() => when('m == k', 256)).toThrow('The in port "m" is Mode and cannot be 256.');
    // An action sets a value, or what an in port has, also when no value has that number.
    const chart = chartOf('m:Mode >y:Mode=V1 >z:Mode=V1', 'A', { A: { entry: 'y=Mode::Failed', during: 'z=m' } });
    expect(run(chart, [{ m: 7 }, { m: 7 }]).map((s) => s.outputs)).toEqual([{ y: 200, z: 1 }, { y: 200, z: 7 }]);
  });

  it('R31: a number that was written for another unit stops the chart, until a person has changed or confirmed it', () => {
    const chart = (port: string, condition: string, units?: Record<string, string>, unit?: string): Chart => {
      const c = chartOf(`${port} a:boolean >y:float32[ft]`, 'A', { A: { entry: 'y=5' } }, `A->A 1: ${condition}`);
      return { ...c, states: c.states.map((s) => ({ ...s, entry: s.entry!.map((x) => ({ ...x, unit })) })), transitions: c.transitions.map((x) => ({ ...x, units })) };
    };
    const faults = (c: Chart) => chartFaults(c, 1).map((x) => `${x.kind} ${x.about.join()} ${x.stops}: ${x.text}`);
    const wrong = (text: string) => [`old-unit A->A 1 true: The transition from "A" to "A" has a number for another unit. ${text}`];
    expect(faults(chart('alt:float32[ft]', 'alt > 50', { P1: 'ft' }, 'ft'))).toEqual([]);
    expect(faults(chart('alt:float32[ft]', 'a &&\n 50 < alt', { P1: 'm' }, 'ft'))).toEqual(wrong('Line 2, column 2: 50 was written in m, and "alt" is in ft. Change the number, or confirm it.'));
    expect(faults(chart('alt:float32', 'alt > 50', { P1: 'm' }, 'ft'))).toEqual(wrong('Line 1, column 7: 50 was written in m, and "alt" has no unit. Change the number, or confirm it.'));
    expect(faults(chart('alt:float32[ft]', 'alt > 50', undefined, 'ft'))).toEqual(wrong('Line 1, column 7: 50 was written without a unit, and "alt" is in ft. Change the number, or confirm it.'));
    expect(faults(chart('alt:float32', 'alt > 50', undefined, 'ft'))).toEqual([]);
    // Two names of one unit.
    expect(faults(chart('v:float32[kn]', 'v > 50', { P1: 'kt' }, 'ft'))).toEqual([]);
    // Inside a duration too, and each number by itself.
    expect(faults(chart('alt:float32[ft]', 'duration(alt > 50) > 2 || alt < 3', { P1: 'm' }, 'ft'))).toEqual(wrong('Line 1, column 16: 50 was written in m, and "alt" is in ft. Change the number, or confirm it. Line 1, column 33: 3 was written in m, and "alt" is in ft. Change the number, or confirm it.'));
    // Two ports are compared by the units that they have now, and a time has its own.
    expect(faults(chart('alt:float32[ft]', 'alt == alt && after(2, sec)', undefined, 'ft'))).toEqual([]);
    for (const [unit, said] of [['m', 'in m'], [undefined, 'without a unit']] as const) {
      expect(faults(chart('b:boolean', 'a', undefined, unit))).toEqual([`old-unit A true: An entry action of state "A" has a number for another unit. Line 1, column 1: 5 was written ${said}, and "y" is in ft. Change the number, or confirm it.`]);
    }
    expect(() => startChart(chart('alt:float32[ft]', 'alt > 50', { P1: 'm' }, 'ft'))).toThrow('50 was written in m');
  });
});

it('each rule of the design page has one test, and each test has its rule', () => {
  const numbers = (file: string, found: RegExp) => [...readFileSync(join(import.meta.dirname, file), 'utf8').matchAll(found)].map((m) => m[1]);
  const rules = numbers('../../../docs/design/software-blocks-charts.md', /^- \*\*(R\d+)\*\*/gm);
  expect(rules).toEqual(Array.from({ length: 31 }, (_, i) => `R${i + 1}`));
  expect(numbers('rules.test.ts', /^ {2}it\('(R\d+):/gm)).toEqual(rules);
});
