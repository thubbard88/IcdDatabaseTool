// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { renameInChart, renameInText, type Renamed } from '../../../src/core/blocks/chart/rename';
import { chartOf } from './charts';

describe('new names in the text of a chart', () => {
  const port: Renamed[] = [{ port: 'a', to: 'b2' }];
  it.each([
    ['a && aa || a_1 > 3 && !a', 'b2 && aa || a_1 > 3 && !b2'],
    ['duration(a,sec)>2\r\n||\ta', 'duration(b2,sec)>2\r\n||\tb2'],
    // A text with a mistake too.
    ['a && (3a > = a @ 1e5 é', 'b2 && (3a > = b2 @ 1e5 é'],
    // A type and a value can have the name of a port.
    ['a == a::a', 'b2 == a::a'], ['a==Mode :: a', 'b2==Mode :: a'], ['a == a::', 'b2 == a::'],
    // A word of other letters, and a number that the language does not take, are not cut into names.
    ['aé > 1 && éa && a\u0301 && a', 'aé > 1 && éa && a\u0301 && b2'], ['x > 1.a && 😀a', 'x > 1.a && 😀b2'],
    ['', ''],
  ])('of a port: %s', (text, after) => { expect(renameInText(text, port)).toBe(after); });

  it('a port with the name of a unit, and the words of the language', () => {
    expect(renameInText('duration(sec, sec) > 2 && sec', [{ port: 'sec', to: 'x' }])).toBe('duration(x, sec) > 2 && x');
    expect(renameInText('after(2, sec) && true', [{ port: 'after', to: 'x' }, { port: 'true', to: 'y' }])).toBe('after(2, sec) && true');
  });

  it('of a type and of a value', () => {
    const text = 'Mode == Mode::Standby || p == Pump::Standby || Standby && x == Mode\n::\nStandby';
    expect(renameInText(text, [{ type: 'Mode', to: 'Phase' }])).toBe('Mode == Phase::Standby || p == Pump::Standby || Standby && x == Phase\n::\nStandby');
    expect(renameInText(text, [{ type: 'Mode', value: 'Standby', to: 'Idle' }])).toBe('Mode == Mode::Idle || p == Pump::Standby || Standby && x == Mode\n::\nIdle');
    // The value is named by the type name that stands in the text, also when both change.
    expect(renameInText('m == Mode::Standby', [{ type: 'Mode', to: 'Phase' }, { type: 'Mode', value: 'Standby', to: 'Idle' }])).toBe('m == Phase::Idle');
  });

  it('two names can be exchanged', () => { expect(renameInText('a < b && a', [{ port: 'a', to: 'b' }, { port: 'b', to: 'a' }])).toBe('b < a && b'); });

  it('reaches every condition and every list of actions, and leaves all else as the same object', () => {
    const chart = chartOf('a:boolean >y:boolean', 'A', { A: { entry: 'y=a', during: 'y=a', exit: 'y=a' }, B: { entry: 'y=true' } }, 'A->B 1: a', 'B->A 1: a &&', 'B->B 2: after(2, sec)');
    const next = renameInChart(chart, [...port, { port: 'y', to: 'z' }]);
    expect(next).toEqual({ ...chartOf('', 'A', { A: { entry: 'z=b2', during: 'z=b2', exit: 'z=b2' }, B: { entry: 'z=true' } }, 'A->B 1: b2', 'B->A 1: b2 &&', 'B->B 2: after(2, sec)'), ports: chart.ports });
    expect(next.transitions[2]).toBe(chart.transitions[2]);
    expect(renameInChart(chart, port).states[1]).toBe(chart.states[1]);
    expect(renameInChart(chart, [{ port: 'q', to: 'r' }])).toBe(chart);
    // A transition without a condition does not get one.
    const { condition: _, ...bare } = chart.transitions[0];
    expect(renameInChart({ ...chart, transitions: [bare] }, port).transitions[0]).toBe(bare);
  });
});
