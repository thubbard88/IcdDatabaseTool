import { startChart, stepChart, type ChartMemory, type PortValues } from '../../../src/core/blocks/chart/step';
import type { Chart, ChartPort, ChartState } from '../../../src/core/blocks/chart/types';

/** Short ways to write a chart in a test. */

/** "a:boolean x:float32[deg] >y:int32": ports, with ">" before an out port. */
export const ports = (text: string): ChartPort[] => text.split(' ').filter(Boolean).map((p) => {
  const [, out, name, type, unit] = /^(>?)(\w+):(\w+)(?:\[(.+)\])?$/.exec(p)!;
  return { name, direction: out ? 'out' : 'in', type, ...(unit ? { unit } : {}) };
});

type Said = Partial<Pick<ChartState, 'start'>> & { entry?: string; during?: string; exit?: string };
const actions = (id: string, text?: string) => text?.split(' ').map((a, i) => { const [port, value] = a.split('='); return { id: `${id}-A${i + 1}`, port, value }; });

/** States by their path: "A", "A/B". The last part is the ID and the name. */
export const states = (all: Record<string, Said>): ChartState[] => Object.entries(all).map(([path, { start, entry, during, exit }]) => {
  const [id, outer] = path.split('/').reverse();
  return { id, name: id, outer, start, entry: actions(`${id}-entry`, entry), during: actions(`${id}-during`, during), exit: actions(`${id}-exit`, exit) };
});

/** "A->B 1: condition". The ID is "A->B 1". */
export const transitions = (...all: string[]) => all.map((text) => {
  const [, id, from, to, order, condition] = /^((\w+)->(\w+) (\d+)):\s*([\s\S]*)$/.exec(text)!;
  return { id, from, to, order: Number(order), condition };
});

export const chartOf = (portText: string, start: string | undefined, stateList: Record<string, Said>, ...list: string[]): Chart =>
  ({ ports: ports(portText), start, states: states(stateList), transitions: transitions(...list) });

/** Runs a chart and gives what it remembers after each step. */
export function run(chart: Chart, rows: PortValues[], dt = 1): ChartMemory[] {
  let memory = startChart(chart);
  return rows.map((row) => (memory = stepChart(chart, memory, row, dt).memory));
}

/** The active leaf after each step, as one text: "A A B". */
export const leaves = (chart: Chart, rows: PortValues[], dt?: number) => run(chart, rows, dt).map((s) => s.active.at(-1)).join(' ');

/** Numbers that are the same for the same seed. */
export function random(seed: number) {
  let a = seed >>> 0;
  const next = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
  const below = (n: number) => Math.floor(next() * n);
  return { below, of: <T>(list: readonly T[]) => list[below(list.length)] };
}

/** The same chart with each of its lists in another order, as a merge may leave them. */
export function shuffled(chart: Chart, seed: number): Chart {
  const { below } = random(seed);
  const mix = <T>(list: readonly T[]): T[] => { const all = [...list]; for (let i = all.length - 1; i > 0; i--) { const j = below(i + 1); [all[i], all[j]] = [all[j], all[i]]; } return all; };
  const mixed = (s: ChartState): ChartState => ({ ...s, entry: s.entry && mix(s.entry), during: s.during && mix(s.during), exit: s.exit && mix(s.exit) });
  return { ...chart, ports: mix(chart.ports), states: mix(chart.states).map(mixed), transitions: mix(chart.transitions) };
}
