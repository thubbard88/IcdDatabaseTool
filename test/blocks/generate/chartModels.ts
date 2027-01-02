import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { startChart, stepChart, type PortValue, type PortValues } from '../../../src/core/blocks/chart/step';
import type { Chart, ChartPort } from '../../../src/core/blocks/chart/types';
import { chartCpp, type ChartCpp } from '../../../src/core/blocks/generate/chart';
import { typesHeader } from '../../../src/core/blocks/generate/types';
import { stepTimeOf } from '../../../src/core/blocks/order';
import type { BlockType, Project, SoftwareBlock } from '../../../src/core/model/types';
import { readTrace } from '../trace';
import { block, blockId, portId, program, typeId } from './programs';

/**
 * Charts as blocks of a project, and the C++ program that runs them (#446). scripts/chartCpp.mjs writes the files of
 * test/cpp/cases/chart-traces with this, and chart.test.ts builds its program of random charts with it.
 */

export const SOURCE = 'working copy on baseline B1';

export interface Named { name: string; chart: Chart; dt: number }

const BASES: Record<string, string> = { boolean: 'bool', float32: 'float', float64: 'double' };

/** Each chart as a root block of its own, with its step time as its rate. Enumerations of one name are one type. */
export function projectOf(charts: readonly Named[]): Project {
  const types: BlockType[] = [];
  const typeOfEnum = (port: ChartPort): string => {
    const { name, values } = port.enumeration!;
    let held = types.find((t) => t.name === name);
    if (!held) types.push((held = { id: typeId(types.length + 1), name, kind: 'enum', base: port.type, values: values.map((v, i) => ({ id: v.id, name: v.name, place: i + 1, number: v.number })) }));
    return held.id;
  };
  const blocks = charts.map(({ name, chart, dt }, n): SoftwareBlock => {
    const ids = new Map(chart.ports.map((p, i) => [p.id, portId(n + 1, i + 1)]));
    const byName = new Map(chart.ports.map((p, i) => [p.name, portId(n + 1, i + 1)]));
    const actions = (list: Chart['states'][number]['entry']) => list?.map((a) => ({ ...a, port: byName.get(a.port) ?? a.port }));
    const ports = chart.ports.map((p) => ({
      name: p.name, direction: p.direction, ...(p.initial !== undefined && { initial: p.initial }),
      type: { base: p.enumeration ? typeOfEnum(p) : BASES[p.type] ?? p.type, ...(p.unit && { unit: p.unit }) },
    }));
    return block(n + 1, name, 'chart', ports, {
      rateHz: 1 / dt,
      chart: {
        start: chart.start,
        states: chart.states.map((s) => ({ ...s, entry: actions(s.entry), during: actions(s.during), exit: actions(s.exit) })),
        transitions: chart.transitions.map((t) => ({ ...t, ...(t.units && { units: Object.fromEntries(Object.entries(t.units).map(([id, unit]) => [ids.get(id) ?? id, unit])) }) })),
      } as SoftwareBlock['chart'],
    });
  });
  return program(blocks, types);
}

export interface Made {
  project: Project;
  /** types.hpp and the two files of each block, by path. */
  files: Record<string, string>;
  /** Each chart with what was generated of it, and the step time that the block has. */
  charts: (Named & { made: ChartCpp })[];
}

export function make(charts: readonly Named[]): Made {
  const project = projectOf(charts);
  const types = typesHeader(project, charts.map((_, i) => blockId(i + 1)), SOURCE);
  if (types.leftOut.length) throw new Error(types.leftOut.map((x) => x.reason).join('\n'));
  const files: Record<string, string> = { 'icd_blocks/types.hpp': types.text };
  const made = charts.map((c, i) => {
    const one = chartCpp(project, blockId(i + 1), SOURCE);
    if ('leftOut' in one) throw new Error(one.leftOut);
    files[`icd_blocks/${c.name}.hpp`] = one.header;
    files[`icd_blocks/${c.name}.cpp`] = one.code;
    return { ...c, dt: stepTimeOf(project, blockId(i + 1)) ?? c.dt, made: one };
  });
  return { project, files, charts: made };
}

// ---- The C++ that calls a chart ----

export const CPP: Record<string, string> = { boolean: 'bool', float32: 'float', float64: 'double', ...Object.fromEntries([8, 16, 32, 64].flatMap((n) => [[`int${n}`, `std::int${n}_t`], [`uint${n}`, `std::uint${n}_t`]])) };
export const cppTypeOf = (p: ChartPort): string => (p.enumeration ? `::icd_blocks::types::${p.enumeration.name}` : CPP[p.type]);
export const inPorts = (c: Chart) => c.ports.filter((p) => p.direction === 'in');
export const outPorts = (c: Chart) => c.ports.filter((p) => p.direction === 'out');

/** A value of a port as C++. An enumeration takes any number of the type below it, as hand code can put one in. */
export function cppValue(p: ChartPort, v: PortValue): string {
  if (typeof v === 'boolean') return String(v);
  if (p.enumeration) return `static_cast<${cppTypeOf(p)}>(${v})`;
  if (p.type.startsWith('float')) {
    const limits = `std::numeric_limits<${CPP[p.type]}>`;
    const n = v as number;
    if (Number.isNaN(n)) return `${limits}::quiet_NaN()`;
    if (!Number.isFinite(n)) return `${n < 0 ? '-' : ''}${limits}::infinity()`;
    const digits = Object.is(n, -0) ? '-0' : String(n);
    return `static_cast<${CPP[p.type]}>(${/[.e]/.test(digits) ? digits : `${digits}.0`})`;
  }
  if (v === -(2n ** 63n)) return 'std::numeric_limits<std::int64_t>::min()';
  return `static_cast<${CPP[p.type]}>(${v}${p.type.startsWith('u') ? 'U' : ''})`;
}

/** The number of the state of the interpreter, as the enumeration of the block counts. */
export const stateNumber = (made: ChartCpp, leaf: string | undefined): number => made.states.findIndex((s) => s.id === leaf) + 1;

// ---- The case of the traces ----

/** Each trace through its chart, as one program. It prints one line for each trace. */
export function traceCase(root: string): Record<string, string> {
  const folder = join(root, '../fixtures/blocks/traces/chart');
  const names = readdirSync(folder).filter((f) => f.endsWith('.trace')).sort();
  const charts: Named[] = [];
  const traces = names.map((file) => {
    const of = file.split('.')[0];
    const trace = readTrace(readFileSync(join(folder, file), 'utf8'));
    // Two traces of one chart can have another step time, which is another block.
    const name = `${of.replace(/-/g, '_')}_${String(trace.dt).replace(/[^0-9]/g, '_')}`;
    let at = charts.findIndex((c) => c.name === name);
    if (at < 0) at = charts.push({ name, chart: JSON.parse(readFileSync(join(folder, `${of}.chart.json`), 'utf8')) as Chart, dt: trace.dt }) - 1;
    return { file, trace, at };
  });
  const made = make(charts);
  const functions = traces.map(({ file, trace, at }, n) => {
    const { chart, dt, made: one, name } = made.charts[at];
    const ins = inPorts(chart), outs = outPorts(chart);
    let memory = startChart(chart);
    const rows = trace.rows.flatMap((row) => {
      memory = stepChart(chart, memory, row.inputs as PortValues, dt).memory;
      // The outputs of the trace file, which was worked out by hand. The state is that of the interpreter: a trace has none.
      const right = [`state(block) == ${stateNumber(one, memory.active.at(-1))}`, ...outs.map((p, i) => `same(out${i}, ${cppValue(p, row.outputs[p.name] as PortValue)})`)];
      return [
        ...ins.map((p, i) => `  in${i} = ${cppValue(p, row.inputs[p.name] as PortValue)};`),
        `  block.step({${ins.map((_, i) => `in${i}`).join(', ')}}, {${outs.map((_, i) => `out${i}`).join(', ')}});`,
        `  wrong += check(${row.line}, ${right.join(' && ')});`,
      ];
    });
    return [
      `void trace${n}() {  // ${file}`,
      `  ::icd_blocks::${name}::Block block;`,
      ...ins.map((p, i) => `  ${cppTypeOf(p)} in${i}{};`),
      ...outs.map((p, i) => `  ${cppTypeOf(p)} out${i}{};`),
      '  int wrong = 0;',
      '  block.init();',
      ...rows,
      '  wrong += check(0, !block.stateFault());',
      `  std::cout << "${file}: " << (wrong ? "WRONG" : "${trace.rows.length} steps right") << "\\n";`,
      '}',
    ].join('\n');
  });
  const main = `// Written by test/blocks/generate/chartModels.ts. Every trace of test/fixtures/blocks/traces/chart through the C++ of its chart.
#include <cstdint>
#include <iostream>
#include <limits>

${charts.map((c) => `#include "icd_blocks/${c.name}.hpp"`).join('\n')}

namespace {

template <class Block>
long state(const Block& block) { return static_cast<long>(block.state()); }

/** Equal, and for a NaN both are one. Only a NaN is not equal to itself. */
template <class T>
bool same(T a, T b) {
  const T a2 = a, b2 = b;
  return a == b || (a != a2 && b != b2);
}

int check(int line, bool right) {
  if (!right) std::cout << "line " << line << " differs\\n";
  return right ? 0 : 1;
}

${functions.join('\n\n')}

}  // namespace

int main() {
${traces.map((_, n) => `  trace${n}();`).join('\n')}
}
`;
  return {
    ...made.files,
    'main.cpp': main,
    'expected.txt': traces.map(({ file, trace }) => `${file}: ${trace.rows.length} steps right\n`).join(''),
  };
}
