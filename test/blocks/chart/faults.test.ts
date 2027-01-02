// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { chartFaults } from '../../../src/core/blocks/chart/faults';
import type { Chart, ChartEnumeration } from '../../../src/core/blocks/chart/types';
import { chartOf, MODE } from './charts';

const good = () => chartOf('a:boolean >y:boolean', 'A', { A: { entry: 'y=true' }, B: { start: 'C' }, 'B/C': {}, 'B/D': {} }, 'A->B 1: a', 'C->D 1: after(1, sec)', 'D->A 1: !a');
const found = (chart: Chart, dt: number | undefined = 1) => chartFaults(chart, dt).map((f) => `${f.kind} ${f.about.join(',')}${f.stops ? ' stops' : ''}: ${f.text}`);

describe('the faults of a chart', () => {
  it('a good chart has none', () => { expect(found(good())).toEqual([]); });

  it('a state that no way leads to, and what only it leads to', () => {
    const chart = chartOf('a:boolean', 'A', { A: {}, B: {}, C: { start: 'D' }, 'C/D': {}, 'C/E': {}, F: {} }, 'B->F 1: a', 'F->B 1: a', 'A->E 1: a');
    expect(found(chart)).toEqual(['B', 'D', 'F'].map((s) => `unreachable ${s}: No way leads to state "${s}". Draw a transition to it, or remove it.`));
  });

  it('a transition leaves an outer state from any substate, and one to the outer state reaches its first substate', () => {
    expect(found(chartOf('a:boolean', 'A', { A: { start: 'B' }, 'A/B': {}, C: {} }, 'A->C 1: a'))).toEqual([]);
    expect(found(chartOf('a:boolean', 'X', { X: {}, A: { start: 'B' }, 'A/B': {}, 'A/C': {} }, 'X->C 1: a', 'C->A 1: a'))).toEqual([]);
  });

  it('missing and wrong default transitions', () => {
    expect(found({ ...good(), start: undefined })).toEqual(['no-default  stops: The top level of the chart has states inside and no default transition. Say which of them is first.']);
    expect(found({ ...good(), start: 'C' })).toEqual(['wrong-default  stops: The default transition of the top level does not lead to a state directly inside it. Choose one of those.']);
    expect(found(chartOf('', 'A', { A: {}, 'A/B': {} }))).toEqual(['no-default A stops: State "A" has states inside and no default transition. Say which of them is first.']);
    expect(found(chartOf('', 'A', { A: { start: 'A' } }))).toEqual(['wrong-default A stops: The default transition of state "A" does not lead to a state directly inside it. Choose one of those.']);
    expect(found(chartOf('', undefined, {}))).toEqual(['no-state  stops: The chart has no state. Draw one.']);
  });

  it('orders', () => {
    expect(found(chartOf('a:boolean', 'A', { A: {}, B: {} }, 'A->B 1: a', 'A->A 1: a', 'B->A 1: a'))).toEqual(['same-order A->A 1,A->B 1 stops: 2 transitions that leave state "A" have the order 1. Nothing says which one is first. Give each its own order.']);
    expect(found(chartOf('a:boolean', 'A', { A: {} }, 'A->A 0: a'))).toEqual(['wrong-order A->A 0 stops: The transition from "A" to "A" needs a whole number of 1 or more as its order, not 0.']);
  });

  it('the order counts among the transitions that leave a state, and among its inner ones', () => {
    const states = { A: { start: 'B' }, 'A/B': {}, 'A/C': {}, D: {} };
    expect(found(chartOf('a:boolean', 'A', states, 'A->D 1: a', 'A->C 1: a'))).toEqual([]);
    expect(found(chartOf('a:boolean', 'A', states, 'A->D 1: a', 'A->A 1: a', 'A->B 1: a', 'A->C 1: a'))).toEqual([
      'same-order A->A 1,A->D 1 stops: 2 transitions that leave state "A" have the order 1. Nothing says which one is first. Give each its own order.',
      'same-order A->B 1,A->C 1 stops: 2 inner transitions of state "A" have the order 1. Nothing says which one is first. Give each its own order.',
    ]);
  });

  it('a step time that is not above 0 is said once, and is no error of the program', () => {
    for (const dt of [0, -0.1, NaN, Infinity]) {
      const text = [`wrong-rate  stops: The step time of the block is ${dt} s. It must be a number above 0. Give the block another rate.`];
      expect(found(good(), dt)).toEqual(text);
      // Also without a time: the interpreter stops with it too (R22).
      expect(found(chartOf('', 'A', { A: {} }), dt)).toEqual(text);
    }
  });

  it('conditions that cannot be read or do not fit the ports', () => {
    expect(found(chartOf('a:boolean', 'A', { A: {}, B: {} }, 'A->B 1: a &&', 'B->A 1: b'))).toEqual([
      'condition A->B 1 stops: The transition from "A" to "B" has a wrong condition. Line 1, column 5: expected a port, a number, true, false, a value such as Mode::Standby, "(" or "!", but found the end.',
      'condition B->A 1 stops: The transition from "B" to "A" has a wrong condition. Line 1, column 1: the block has no port "b".',
    ]);
  });

  it('a timed condition on a block without a rate, or with too long a time', () => {
    expect(chartFaults(good(), undefined).map((f) => [f.kind, f.about, f.text])).toEqual([['no-rate', ['C->D 1'], 'The transition from "C" to "D" waits for a time, but the block has no rate. Give the block a rate.']]);
    // One cause, one fault: a rate ends the waiting of all.
    const two = chartOf('a:boolean', 'A', { A: {}, B: {} }, 'A->B 1: after(1, sec)', 'B->A 1: duration(a) > 2 || after(3, sec)');
    expect(chartFaults(two, undefined).map((f) => [f.kind, f.about, f.text])).toEqual([['no-rate', ['A->B 1', 'B->A 1'], '2 transitions wait for a time, but the block has no rate. Give the block a rate.']]);
    expect(found(two, 1e-9)).toHaveLength(2);
    expect(found(good(), 1e-9)).toEqual(['time-too-long C->D 1 stops: The transition from "C" to "D" waits for 1 s. That is more than 100000000 steps of 1e-9 s. Use a shorter time or a lower rate.']);
  });

  it('an out port that is never set, and wrong actions', () => {
    expect(found(chartOf('a:boolean >y:boolean >z:int8', 'A', { A: { entry: 'y=3 a=true', during: 'q=1', exit: 'y=' } }))).toEqual([
      'action A stops: An entry action of state "A" is wrong. "a" is an in port. A chart sets only out ports.',
      'action A stops: An entry action of state "A" is wrong. "y" is boolean. It can only be true or false, not 3.',
      'action A stops: A during action of state "A" is wrong. The block has no port "q" that holds a value.',
      'action A stops: An exit action of state "A" is wrong. Line 1, column 1: expected a number, true, false, a value such as Mode::Standby or an in port, but found the end.',
      'never-assigned P3: No state sets the out port "z". It keeps its first value for ever. Set it in a state, or remove the port.',
    ]);
    expect(found(chartOf('>y:boolean', 'A', { A: { entry: 'y=true y=false', exit: 'y=true' } }))).toEqual(['action A stops: The entry actions of state "A" set "y" more than once. Nothing says which value is right. Keep one.']);
  });

  it('names, IDs and references', () => {
    const c = good();
    expect(found({ ...c, states: c.states.map((s) => (s.id === 'D' ? { ...s, name: 'C' } : s)) })).toEqual(['same-name C,D: Two states at the same level have the name "C". Give each its own name.']);
    expect(found({ ...c, states: [...c.states, c.states[1]] })).toEqual(['same-id B stops: Two parts of the chart have the ID B. Each needs its own.']);
    expect(found({ ...c, states: c.states.map((s) => (s.id === 'B' ? { ...s, entry: [{ id: 'A-entry-A1', port: 'y', value: 'true' }] } : s)) })).toEqual(['same-id A-entry-A1 stops: Two parts of the chart have the ID A-entry-A1. Each needs its own.']);
    expect(found({ ...c, transitions: [...c.transitions, { id: 't', from: 'A', to: 'Z', condition: 'a', order: 2 }] })).toEqual(['transition-end t stops: The transition from "A" to a state that is gone needs a state at both ends. Draw it again, or remove it.']);
    expect(found({ ...c, states: [...c.states, { id: 'Z', name: 'Z', outer: 'none' }] })).toEqual(['outer Z stops: State "Z" is inside a state that is gone. Move it to where it belongs.']);
    expect(found({ ...c, states: [...c.states, { id: 'P', name: 'P', outer: 'Q', start: 'Q' }, { id: 'Q', name: 'Q', outer: 'P', start: 'P' }] })).toEqual(['outer P,Q stops: The states "P" and "Q" are inside each other, in a circle. Move one of them to where it belongs.']);
    // What is only inside a circle has no fault of its own, and nobody misses the default transition of the top level as well.
    expect(found({ ports: [], transitions: [], states: [{ id: 'P', name: 'P', outer: 'P' }, { id: 'R', name: 'R', outer: 'P' }] })).toEqual(['outer P stops: State "P" is inside itself. Move it to where it belongs.']);
    expect(found(chartOf('after:boolean __x:boolean a:boolean a:boolean', 'A', { A: {} }))).toEqual([
      'port-name P3,P4 stops: Two ports have the name "a".',
      'port-name P2 stops: "__x" cannot be the name of a port. Use letters, digits and _, and begin with a letter.',
      'reserved-name P1 stops: A port cannot have the name "after". It is a word of the conditions.',
    ]);
  });

  it('an out port without a usable first value', () => {
    const at = (port: string) => found(chartOf(`>${port}`, 'A', { A: { entry: 'y=y0' } })).filter((f) => f.startsWith('first-value'));
    expect(['y:Mode=V2', 'y:Pump', 'y:int64=-9223372036854775808', 'y:boolean=true', 'y:float32=0.1'].flatMap(at)).toEqual([]);
    expect(['y:Mode', 'y:Mode=V4', 'y:int8=128', 'y:boolean=1'].flatMap(at)).toEqual([
      'first-value P1 stops: The out port "y" is Mode, which has no value with the number 0. Choose its first value.',
      'first-value P1 stops: The first value of the out port "y" is wrong. Mode does not have this value.',
      'first-value P1 stops: The first value of the out port "y" is wrong. 128 does not fit into int8.',
      'first-value P1 stops: The first value of the out port "y" is wrong. It can only be true or false, not 1.',
    ]);
  });

  it('an enumeration with a number that does not fit, or with one name twice, cannot be used', () => {
    const chart = chartOf('m:Mode', 'A', { A: {} }, 'A->A 1: m == Mode::Active');
    const other = (values: ChartEnumeration['values']) => found({ ...chart, ports: [{ ...chart.ports[0], enumeration: { ...MODE, values } }] });
    expect(other([{ id: 'V2', name: 'Active', number: '256' }])).toEqual(['condition A->A 1 stops: The transition from "A" to "A" has a wrong condition. Line 1, column 6: The number of Mode::Active is wrong. 256 does not fit into uint8.']);
    expect(other([...MODE.values, { id: 'V9', name: 'Active', number: '9' }])).toEqual(['condition A->A 1 stops: The transition from "A" to "A" has a wrong condition. Line 1, column 6: Mode has more than one value "Active".']);
  });

  it('a transition that stands after one that is always true', () => {
    const on = (...lines: string[]) => found(chartOf('a:boolean', 'A', { A: { start: 'C' }, 'A/C': {}, 'A/D': {}, B: {} }, 'B->A 1: a', ...lines)).filter((x) => x.startsWith('never-taken'));
    const says = (rest: string) => [`never-taken ${rest}`];
    expect(on('A->B 1: ', 'A->A 2: a', 'C->D 1: a')).toEqual(says('A->B 1,A->A 2,C->D 1: The transition from "A" to "B" is always true and is looked at before the one from "A" to "A" and the one from "C" to "D". So those are never taken. Give the first one a condition.'));
    expect(on('C->D 1: a || true', 'C->B 2: a')).toEqual(says('C->D 1,C->B 2: The transition from "C" to "D" is always true and is looked at before the one from "C" to "B". So that one is never taken. Give the first one a condition, or put it last.'));
    // An inner one is looked at after all that leave the state, whatever its number is.
    expect(on('A->B 2: ', 'A->D 1: a')).toHaveLength(1);
    // The last one, one that waits, and one on another level can be as they are.
    for (const lines of [['A->A 1: a', 'A->B 2: '], ['A->B 1: after(1, sec)', 'A->A 2: a'], ['C->B 1: ', 'A->B 1: a'], ['A->D 1: ', 'A->B 1: a']]) expect(on(...lines), lines.join()).toEqual([]);
  });

  it('an inner transition whose condition stays true by itself, and no other one', () => {
    const inner = (condition: string, more = 'B->C 1: a') => found(chartOf('a:boolean', 'A', { A: { start: 'B' }, 'A/B': {}, 'A/C': {} }, `A->C 1: ${condition}`, more));
    const text = (why: string) => [`enters-again A->C 1: The transition from "A" to "C" is an inner transition, and its condition ${why}. So "C" is left and entered again at every step at which no other transition comes first, and no transition of the states inside "A" is looked at. Most often a transition between the states inside is meant.`];
    for (const c of ['', 'true', '!false', 'a || true', 'true && !false']) expect(inner(c), c).toEqual(text('is always true'));
    for (const c of ['after(2, sec)', 'after(2, sec) && true', 'after(1, sec) || after(2, sec)', 'false || after(2, sec)', 'after(2, sec) || a', 'a || after(2, sec)', 'duration(a) > 2 || (after(1, sec) && true)']) expect(inner(c), c).toEqual(text('stays true after its time'));
    // These follow the in ports, or are never true, or end by themselves.
    for (const c of ['a', 'after(2, sec) && a', '(after(2, sec) || a) && a', '!(after(2, sec) || a)', 'duration(a) > 2', 'false', 'after(2, sec) && false', '!after(2, sec)']) expect(inner(c), c).toEqual([]);
    // Not an inner one: between two states inside, to the state itself, and from a state inside to the outer one.
    for (const t of ['B->C 1: true', 'A->A 1: after(2, sec)', 'B->A 1: true']) expect(inner('a', t), t).toEqual([]);
  });
});
