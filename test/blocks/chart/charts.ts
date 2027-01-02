import { startChart, stepChart, type ChartMemory, type PortValues } from '../../../src/core/blocks/chart/step';
import type { Chart, ChartEnumeration, ChartPort, ChartState } from '../../../src/core/blocks/chart/types';

/** Short ways to write a chart in a test. */

/** An enumeration of the tests. It has no value with the number 0. */
export const MODE: ChartEnumeration = { id: 'E1', name: 'Mode', values: [{ id: 'V1', name: 'Standby', number: '1' }, { id: 'V2', name: 'Active', number: '2' }, { id: 'V3', name: 'Failed', number: '200' }] };
/** Another one with a value of the same name, and with a 0. */
export const PUMP: ChartEnumeration = { id: 'E2', name: 'Pump', values: [{ id: 'V4', name: 'Off', number: '0' }, { id: 'V5', name: 'Standby', number: '1' }] };
const ENUMERATIONS = [MODE, PUMP];

/** "a:boolean x:float32[deg] >y:int32=5 m:Mode": ports, with ">" before an out port, and "=" before its first value. The IDs are P1, P2, and so on. */
export const ports = (text: string): ChartPort[] => text.split(' ').filter(Boolean).map((p, i) => {
  const [, out, name, type, unit, initial] = /^(>?)(\w+):(\w+)(?:\[(.+)\])?(?:=(.+))?$/.exec(p)!;
  const enumeration = ENUMERATIONS.find((e) => e.name === type);
  return { id: `P${i + 1}`, name, direction: out ? 'out' : 'in', type: enumeration ? 'uint8' : type, ...(unit && { unit }), ...(enumeration && { enumeration }), ...(initial && { initial }) };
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
  return { ...chart, ports: mix(chart.ports).map((p) => (p.enumeration ? { ...p, enumeration: { ...p.enumeration, values: mix(p.enumeration.values) } } : p)), states: mix(chart.states).map(mixed), transitions: mix(chart.transitions) };
}
