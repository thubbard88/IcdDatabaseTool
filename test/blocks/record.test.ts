// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { chartFaults } from '../../src/core/blocks/chart/faults';
import { chartOf } from '../../src/core/blocks/chart/record';
import { startChart, stepChart, type PortValues } from '../../src/core/blocks/chart/step';
import type { Chart } from '../../src/core/blocks/chart/types';
import { kindOf } from '../../src/core/blocks/chart/values';
import { startLogic, stepLogic } from '../../src/core/blocks/logic/evaluate';
import { logicOf } from '../../src/core/blocks/logic/record';
import { logicFaults } from '../../src/core/blocks/logic/rules';
import type { LogicValues } from '../../src/core/blocks/logic/evaluate';
import { linesOf } from '../../src/core/blocks/find';
import { stepTimeOf } from '../../src/core/blocks/order';
import { judge } from '../../src/core/checks';
import { analyse } from '../../src/core/checks/analysis';
import { chartRules } from '../../src/core/checks/charts';
import { logicRules } from '../../src/core/checks/logic';
import type { BlockType, Project } from '../../src/core/model/types';
import { shapeProblems } from '../../src/core/stored/validate';
import { random } from './chart/charts';
import { BLOCK, blocks, blockTypes, PORT, TYPE, withBlocks } from './fixture';
import { DIAGRAMS } from './logic/diagrams';
import { readLogicTrace } from './logic/logicTrace';
import { same } from './logic/ofCase';
import { INSIDE, storedChart, storedLogic, type Program } from './toRecords';
import { readTrace } from './trace';

/** From the records of a block to what the evaluators take (#445, #448). */

const TRACES = join(import.meta.dirname, '../fixtures/blocks/traces');
const text = (...path: string[]) => readFileSync(join(TRACES, ...path), 'utf8');
const files = (kind: string) => readdirSync(join(TRACES, kind)).filter((f) => f.endsWith('.trace'));
const chartOfFile = (file: string) => JSON.parse(text('chart', `${file.split('.')[0]}.chart.json`)) as Chart;

describe('a trace goes through the stored form, with the rate of the outer block', () => {
  it.each(files('chart'))('chart: %s', (file) => {
    const trace = readTrace(text('chart', file));
    const p = storedChart(chartOfFile(file), trace.dt);
    const chart = chartOf(p, INSIDE), dt = stepTimeOf(p, INSIDE)!;
    expect(dt).toBeCloseTo(trace.dt, 12);
    expect(chartFaults(chart, dt)).toEqual([]);
    let memory = startChart(chart);
    for (const row of trace.rows) {
      const after = stepChart(chart, memory, row.inputs as PortValues, dt);
      memory = after.memory;
      expect(after.outputs, `line ${row.line}`).toEqual(row.outputs);
    }
  });
  it.each(files('logic'))('logic: %s', (file) => {
    const trace = readLogicTrace(text('logic', file));
    const p = storedLogic(DIAGRAMS[file.replace('.trace', '')], trace.dt);
    const logic = logicOf(p, INSIDE), dt = stepTimeOf(p, INSIDE)!;
    expect(logicFaults(logic, dt)).toEqual([]);
    expect(logic.lines.map((l) => l.id).sort()).toEqual(linesOf(p, INSIDE).map((l) => l.id));
    let memory = startLogic(logic, dt);
    for (const row of trace.rows) {
      const now = stepLogic(logic, memory, Object.fromEntries(Object.entries(row.inputs).map(([name, v]) => [p.ids.get(name)!, v])), dt);
      memory = now.memory;
      for (const [name, want] of Object.entries(row.outputs)) {
        const got = [now.outputs[p.ids.get(name)!]].flat(), all = [want].flat();
        expect(got.length === all.length && got.every((v, i) => same(v as boolean, all[i])), `line ${row.line}, ${name}`).toBe(true);
      }
    }
  });
});

describe('what chartOf and logicOf make of the records', () => {
  const p = { blocks: blocks(), blockTypes: blockTypes() };

  it('a chart has the words of the evaluators, the enumeration, the first value, and the names of ports in its actions', () => {
    const chart = chartOf(p, BLOCK.modes);
    expect(chart.ports).toEqual([
      { id: PORT.modesAlarm, name: 'alarm', direction: 'in', type: 'boolean' },
      { id: PORT.mode, name: 'mode', direction: 'out', type: 'uint8', initial: `${TYPE.mode}-V100001`, enumeration: expect.objectContaining({ id: TYPE.mode, name: 'Mode' }) },
    ]);
    expect(chart.states.map((s) => [...(s.entry ?? []), ...(s.during ?? [])].map((a) => a.port))).toEqual([['mode'], ['mode']]);
    expect(chartFaults(chart, stepTimeOf(p, BLOCK.modes))).toEqual([]);
  });
  it('a logic diagram has its lines from the field from, and the units of what is written in it', () => {
    const logic = logicOf(p, BLOCK.monitor), [high, late] = [`${BLOCK.monitor}-E100001`, `${BLOCK.monitor}-E100002`];
    expect(logic.inputs).toEqual([{ id: PORT.value, name: 'value', type: { base: 'float64', unit: 'ft' } }]);
    expect(logic.elements[0]).toEqual({ id: high, name: 'too_high', description: 'From the flight test.', kind: 'compare', op: '>', value: ['50'], type: { base: 'float64', unit: 'ft' } });
    expect(logic.lines).toEqual([
      { id: `${high}.1`, from: { port: PORT.value }, to: { element: high, at: 1 } },
      { id: `${late}.1`, from: { element: high }, to: { element: late, at: 1 } },
      { id: PORT.alarm, from: { element: late }, to: { port: PORT.alarm } },
    ]);
    expect(logicFaults(logic, stepTimeOf(p, BLOCK.monitor))).toEqual([]);
  });
  it('a type that they do not know is said by its name, also when that is a word of the evaluators', () => {
    const named: BlockType[] = [{ id: 'ICD-BTY-900001', name: 'boolean', kind: 'struct' }, { id: 'ICD-BTY-900002', name: 'Broken', kind: 'enum', base: 'float' }];
    const types: [object | undefined, string, string][] = [
      [{ base: 'ICD-BTY-900001' }, 'The transition from "Standby" to "Active" has a wrong condition. Line 1, column 10: "alarm" has the type struct boolean. A condition reads only a boolean, a number or an enumeration.', 'has the type boolean, which a logic block does not know.'],
      [{ base: 'ICD-BTY-900002' }, 'Port "alarm" has an enumeration that is wrong itself.', 'has the type Broken, which a logic block does not know.'],
      [{ base: 'ICD-BTY-999999' }, 'Port "alarm" has a type that is gone.', 'has a type that is gone.'],
      [undefined, 'Port "alarm" has no type.', 'has no type.'],
    ];
    for (const [type, chart, logic] of types) {
      const of = (kind: 'chart' | 'logic'): Program => ({ blockTypes: [...named, ...blockTypes()], blocks: blocks().map((b) => (b.id !== BLOCK.modes && b.id !== BLOCK.monitor ? b : { ...b, kind, ports: b.ports.map((x) => (x.direction === 'in' ? { ...x, type } : x)) })) as Program['blocks'] });
      expect(chartFaults(chartOf(of('chart'), BLOCK.modes), 1).map((f) => f.text)[0]).toBe(chart);
      expect(logicFaults(logicOf(of('logic'), BLOCK.monitor), 1).map((f) => f.text)).toEqual([`Port "value" ${logic}`]);
    }
    const array = { ...p, blocks: p.blocks.map((b) => (b.id === BLOCK.modes ? { ...b, ports: b.ports.map((x) => ({ ...x, type: { ...x.type!, length: 3 } })) } : b)) };
    expect(chartOf(array, BLOCK.modes).ports.map((x) => x.type)).toEqual(['boolean[3]', 'enumeration Mode[3]']);
  });
  it('a block that is not there, or has no contents, gives an empty one', () => {
    for (const id of ['ICD-BLK-999999', BLOCK.filter]) {
      expect(chartFaults(chartOf(p, id), 1).map((f) => f.kind)).toContain('no-state');
      expect(logicOf(p, id).elements).toEqual([]);
    }
  });
});

/* ---------- Damaged records ---------- */

type Random = ReturnType<typeof random>;
/** Every list and every object inside a value. */
function inside(x: unknown, out: (unknown[] | Record<string, unknown>)[] = []): typeof out {
  if (Array.isArray(x)) { out.push(x); for (const y of x) inside(y, out); } else if (x && typeof x === 'object') { out.push(x as Record<string, unknown>); for (const y of Object.values(x)) inside(y, out); }
  return out;
}
/** One thing that a Git merge or a hand can leave: an entry that is gone or there twice, a field that is gone, a text from elsewhere, an odd number. */
function damage(p: Program, { below, of }: Random): void {
  const all = inside([p.blocks, p.blockTypes]).slice(1);
  const texts = [...new Set(all.flatMap((x) => Object.values(x)).filter((v): v is string => typeof v === 'string'))];
  const at = of(all);
  if (Array.isArray(at)) {
    if (!at.length) return;
    const i = below(at.length);
    if (below(3)) at.splice(i, 1); else at.push(structuredClone(at[i]));
    return;
  }
  const key = of([...Object.keys(at), 'from', 'type', 'start', 'outer']);
  if (below(4) === 0) delete at[key];
  else if (typeof at[key] === 'number') at[key] = of([0, -1, 1.5, 1e12, 1e-320, 70000]);
  else if (typeof at[key] === 'object') at[key] = of([{}, [], { base: of(texts) }, { base: 'bool', length: 3 }, { x: of(texts), '01': of(texts), 1: of(texts) }]);
  else at[key] = of([...texts, '', '5', '-1e400', 'after(1, sec) || x']);
}

describe('damaged records', () => {
  const good: Program[] = [
    { blocks: blocks(), blockTypes: blockTypes() },
    ...files('chart').map((f) => storedChart(chartOfFile(f), 0.1)),
    ...Object.values(DIAGRAMS).map((d) => { const { blocks, blockTypes } = storedLogic(d, 0.1); return { blocks, blockTypes }; }),
  ];
  const project = withBlocks();
  it('give faults and never an error of the program, and without a fault the block can be run', () => {
    let [opened, faulty, ran] = [0, 0, 0];
    for (let seed = 1; seed <= 6000; seed++) {
      const r = random(seed), p = structuredClone(r.of(good));
      for (let n = 1 + r.below(3); n; n--) damage(p, r);
      // Another shape is refused when a project is opened.
      if (shapeProblems('blocks', p.blocks).length || shapeProblems('blockTypes', p.blockTypes).length) continue;
      opened++;
      const whole: Project = { ...project, ...p };
      const say = `seed ${seed}`;
      const { findings } = judge(analyse(whole), [...chartRules, ...logicRules]);
      expect(new Set(findings.map((f) => f.id)).size, say).toBe(findings.length);
      if (findings.length) faulty++;
      for (const b of p.blocks) {
        const dt = stepTimeOf(p, b.id);
        const chart = chartOf(p, b.id), logic = logicOf(p, b.id);
        if (!chartFaults(chart, dt).some((f) => f.stops)) {
          const row = Object.fromEntries(chart.ports.filter((x) => x.direction === 'in' && kindOf(x)).map((x) => [x.name, x.type === 'boolean' ? true : x.type.endsWith('int64') ? 1n : 1]));
          if (dt === undefined) startChart(chart); else { stepChart(chart, stepChart(chart, startChart(chart), row, dt).memory, row, dt); ran++; }
        }
        if (dt !== undefined && !logicFaults(logic, dt).length && logic.outputs.length) {
          const row: LogicValues = Object.fromEntries(logic.inputs.map(({ id, type }) => {
            const base = typeof type!.base === 'string' ? type!.base : type!.base.base;
            const one = base === 'boolean' ? true : base.endsWith('int64') ? 1n : 1;
            return [id, type!.length === undefined ? one : Array.from({ length: type!.length }, () => one)];
          }));
          stepLogic(logic, stepLogic(logic, startLogic(logic, dt), row, dt).memory, row, dt);
          ran++;
        }
      }
    }
    expect(Math.min(opened / 1000, faulty / 500, ran / 500), `${opened} opened, ${faulty} with a finding, ${ran} ran`).toBeGreaterThan(1);
  }, 60_000);
});
