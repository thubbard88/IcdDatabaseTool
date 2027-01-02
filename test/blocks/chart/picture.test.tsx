import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { chartFaults } from '../../../src/core/blocks/chart/faults';
import { startChart, stepChart, type ChartMemory } from '../../../src/core/blocks/chart/step';
import type { Chart } from '../../../src/core/blocks/chart/types';
import type { Project, SoftwareBlock } from '../../../src/core/model/types';
import { ChartDiagram } from '../../../src/webview/components/chart/Diagram';
import { drawChart } from '../../../src/webview/components/chart/layout';
import { readPicture } from './readPicture';

/* Issue #447: what the picture of a chart says, read from the drawn elements, is what the interpreter does. */

const SEEDS = Number(process.env.SEEDS ?? 30);
afterEach(cleanup);

/** mulberry32 */
function randomFrom(seed: number): (below: number) => number {
  let a = seed * 7919 + 1;
  return (below) => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * below);
  };
}

const ID = 'ICD-BLK-100004';
const IN = ['a', 'b', 'c'];
const PORTS = IN.map((name) => ({ id: name, name, direction: 'in' as const, type: 'boolean' }));
type Record_ = NonNullable<SoftwareBlock['chart']>;

/** A chart that runs, with each sort of transition, several between two states, and states in up to three levels. */
function randomChart(n: (below: number) => number): Record_ {
  const states: Record_['states'] = [];
  const count = 3 + n(6);
  for (let i = 0; i < count; i++) {
    const outer = i > 1 && n(2) ? states[n(states.length)] : undefined;
    states.push({ id: `${ID}-S${100000 + i}`, name: `S${i}`, ...(outer && { outer: outer.id }) });
  }
  const first = (outer: string | undefined) => { const own = states.filter((s) => s.outer === outer); return own.length ? own[n(own.length)].id : undefined; };
  for (const s of states) { const start = first(s.id); if (start) s.start = start; }
  const inside = (outer: string, s: string | undefined): boolean => { const up = states.find((x) => x.id === s)?.outer; return up !== undefined && (up === outer || inside(outer, up)); };
  const orders = new Map<string, number>();
  const transitions = Array.from({ length: count + n(8) }, (_, i) => {
    const from = states[n(states.length)].id;
    const to = n(5) ? states[n(states.length)].id : from;
    const sort = `${from} ${inside(from, to)}`;
    const order = (orders.get(sort) ?? 0) + 1 + n(2);
    orders.set(sort, order);
    const condition = [undefined, 'a', '!a', 'b && c', 'c || !b', 'after(2, sec)', 'duration(a, sec) >= 1'][n(7)];
    return { id: `${ID}-T${100000 + n(900) * 1000 + i}`, from, to, order, ...(condition && { condition }) };
  });
  return { start: first(undefined), states, transitions };
}

/** The leaf after each of 200 steps, by names. */
function trace(chart: Pick<Chart, 'start' | 'states' | 'transitions'>, n: (below: number) => number): string {
  const whole: Chart = { ...chart, ports: PORTS };
  const names = new Map(chart.states.map((s) => [s.id, s.name]));
  let memory: ChartMemory = startChart(whole);
  return Array.from({ length: 200 }, () => {
    memory = stepChart(whole, memory, Object.fromEntries(IN.map((name) => [name, n(3) === 0])), 0.5).memory;
    return `${memory.active.map((id) => names.get(id)).join('.')} ${Object.values(memory.since).join()}`;
  }).join('\n');
}

const picture = (chart: Record_, at?: Record<string, { x: number; y: number }>, marked: string[] = []) => {
  const block = { id: ID, name: 'modes', kind: 'chart', ports: [], chart } as SoftwareBlock;
  const project = { blocks: [block], ...(at && { blockPlaces: [{ id: ID, at }] }) } as unknown as Project;
  const { container } = render(<ChartDiagram drawing={drawChart(project, block, new Set(marked))} label="Chart" editor={{ onDrag: () => {} }} lit={new Set()} findings={new Map(marked.map((id) => [id, { level: 'Warning' }]))} onSelect={() => {}} onOpen={() => {}} />);
  const read = readPicture(container.querySelector('svg')!);
  cleanup();
  return read;
};

describe('the picture of a chart', () => {
  it.each(['without places', 'with places'])('says what the interpreter does, %s', (how) => {
    let soft = 0;
    let all = 0;
    for (let seed = 1; seed <= SEEDS; seed++) {
      const n = randomFrom(seed);
      const chart = randomChart(n);
      const at = how === 'with places' ? Object.fromEntries(chart.states.map((s) => [s.id, { x: n(700), y: n(500) }])) : undefined;
      const read = picture(chart, at, chart.transitions.filter((_t, i) => i % 4 === 0).map((t) => t.id));
      expect(read.hard, `seed ${seed}`).toEqual([]);
      expect(trace(read.chart, randomFrom(seed)), `seed ${seed}`).toBe(trace(chart, randomFrom(seed)));
      soft += read.soft.length;
      all += chart.transitions.length;
    }
    // Words can lie on something in a crowded chart, but seldom.
    expect(soft / all).toBeLessThan(0.1);
  }, 60_000);

  it('a transition that is said never to be taken can go, and the chart does the same', () => {
    let said = 0;
    for (let seed = 1; seed <= SEEDS * 5; seed++) {
      const chart = randomChart(randomFrom(seed));
      const gone = new Set(chartFaults({ ...chart, ports: PORTS }, 0.5).filter((f) => f.kind === 'never-taken').flatMap((f) => f.about.slice(1)));
      said += gone.size;
      expect(trace({ ...chart, transitions: chart.transitions.filter((t) => !gone.has(t.id)) }, randomFrom(seed)), `seed ${seed}`).toBe(trace(chart, randomFrom(seed)));
    }
    expect(said).toBeGreaterThan(SEEDS);
  }, 60_000);

  it('draws a line between two states that are inside each other from edge to edge, as they stand side by side', () => {
    const [a, b] = [`${ID}-S100000`, `${ID}-S100001`];
    const read = picture({ start: a, states: [{ id: a, name: 'A', outer: b }, { id: b, name: 'B', outer: a }], transitions: [{ id: `${ID}-T100000`, from: a, to: b, order: 1, condition: 'a' }] });
    expect(read.hard).toEqual([]);
    expect(read.chart.transitions).toMatchObject([{ from: 'A', to: 'B' }]);
  });

  it('keeps all lines between two states apart, also where there are many', () => {
    const states = [0, 1].map((i) => ({ id: `${ID}-S10000${i}`, name: `S${i}` }));
    for (const ends of [[0, 1], [0, 0]]) {
      const transitions = Array.from({ length: 5 }, (_, i) => ({ id: `${ID}-T10000${i}`, from: states[ends[0]].id, to: states[ends[1]].id, order: i + 1, condition: 'a' }));
      expect(picture({ start: states[0].id, states, transitions }).hard).toEqual([]);
    }
  });
});
