// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { chartFindings } from '../../../src/core/blocks/chart/findings';
import { step, type ChartMemory, type PortValues } from '../../../src/core/blocks/chart/step';
import type { Chart } from '../../../src/core/blocks/chart/types';
import { readTrace } from '../trace';

/** Each <chart>.<case>.trace belongs to <chart>.chart.json. The generated C++ (#446) has to pass the same files. */

const FOLDER = join(import.meta.dirname, '../../fixtures/blocks/traces/chart');
const TRACES = readdirSync(FOLDER).filter((f) => f.endsWith('.trace'));

it.each(TRACES)('%s', (file) => {
  const chart = JSON.parse(readFileSync(join(FOLDER, `${file.split('.')[0]}.chart.json`), 'utf8')) as Chart;
  const trace = readTrace(readFileSync(join(FOLDER, file), 'utf8'));
  const ports = (direction: string) => chart.ports.filter((p) => p.direction === direction).map(({ name, type }) => ({ name, type }));
  expect([trace.in, trace.out]).toEqual([ports('in'), ports('out')]);
  expect(chartFindings(chart, trace.dt)).toEqual([]);
  let state: ChartMemory | undefined;
  for (const row of trace.rows) {
    const after = step(chart, state, row.inputs as PortValues, trace.dt);
    state = after.state;
    expect(after.outputs, `line ${row.line}`).toEqual(row.outputs);
  }
});

it('there is a trace of 100 steps', () => {
  expect(readTrace(readFileSync(join(FOLDER, 'modes.hundred-steps.trace'), 'utf8')).rows).toHaveLength(100);
});
