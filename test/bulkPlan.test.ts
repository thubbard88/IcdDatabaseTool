// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { changeSignals } from '../src/core/editSignals';
import type { Project } from '../src/core/model/types';
import { signalById } from '../src/core/routing';
import { named } from '../src/core/stored/names';
import { opened } from '../src/core/stored/records';
import { emptyProject } from '../src/core/model/empty';
import type { StoredProject } from '../src/core/stored/storedProject';
import { FLIGHT_SOFTWARE } from '../src/core/bindings/columns';
import { pathRows } from '../src/core/bindings/rows';
import { block, planNames } from '../src/webview/lib/bulk/names';
import { sharedRevisions, sorted, stateOf } from '../src/webview/lib/bulk/plan';
import { pastedSignals, planSignals, readFigure, readSignals, type SignalEntry } from '../src/webview/lib/bulk/signals';
import { sampleProject } from '../src/webview/model/sample';
import { reviseFrom } from '../src/core/instances/revisions';
import { done, threeAdcs } from './instances/fixtures';
import { big } from './manySignals';

/* What an edit of many rows would do, before it is made (issue 411). */

const plan = (p: Project, text: string, ...more: [Parameters<typeof readSignals>[2]?]) => { const t = readSignals(p, text, ...more); return planSignals(p, pastedSignals(p, t), { heads: t.heads }); };
const all = (p: Project, cells: SignalEntry['cells'], ids = p.signals.map((s) => s.id)) => planSignals(p, ids.map((id) => ({ key: id, id, name: signalById(p, id)!.name, cells })));
const problems = (x: ReturnType<typeof plan>) => x.rows.flatMap((r) => r.cells.flatMap((c) => c.problem ?? []));
const small = () => big({ signals: 20, lrus: 4, buses: 1 });
const holding = (d: object) => { const { history: _h, baselines: _b, committed: _c, ...rest } = emptyProject(); return named(opened({ ...rest, ...d, history: [], baselines: [], committed: { ...d, requirementIds: rest.requirementIds } } as unknown as StoredProject)); };

describe('a figure that is pasted', () => {
  it('is taken in its own unit and in no other', () => {
    expect(readFigure('5 mW', 'mW')).toEqual({ value: '5' });
    expect(readFigure('5 mW', 'MW')).toEqual({ problem: expect.stringContaining('in mW, and this value is in MW') });
    expect(readFigure('5', 'MW', 'mW')).toEqual({ problem: expect.stringContaining('Nothing is converted') });
    expect(readFigure('0.02 s', 'ms')).toHaveProperty('problem');
    expect(readFigure('5 ft', undefined)).toEqual({ problem: expect.stringContaining('no unit') });
  });
  it('is not guessed where it can be read in two ways, and an empty cell says nothing', () => {
    expect(readFigure('60,000', 'ft')).toHaveProperty('problem');
    expect(readFigure('soon', 'ft')).toHaveProperty('problem');
    expect(readFigure(' ', 'ft')).toBeUndefined();
    expect(readFigure('-', 'ft')).toBeUndefined();
  });
});

describe('a table of signals', () => {
  it('is matched by ID or name, with the columns told by their headings', () => {
    const p = small();
    const x = plan(p, 'Signal\tMax [kt]\tLatency\tRemark\nSignal 1\t500\t20 ms\tx\n[Signal 2]\t450\t\ty');
    expect(problems(x)).toEqual([]);
    expect(x.rows.map(stateOf)).toEqual(['change', 'same']);
    expect(x.project.signals[0]).toMatchObject({ max: 500, latencyMs: 20 });
    expect(x.project.signals[1]).toBe(p.signals[1]);
    expect(readSignals(p, 'Signal\tUpdate period\nSignal 1\t20').columns).toEqual(['name', 'skip']);
  });
  it('changes nothing while one row is invalid, and says of each why', () => {
    const p = small();
    const x = plan(p, 'Signal\tMax\nSignal 1\t500 kt\nSignal 2\t500 m\nSignal 99\t1\nSignal 1\t2');
    expect(x.project).toBe(p);
    expect(problems(x)).toEqual([expect.stringContaining('in m, and this value is in kt'), 'No signal has this ID or name.', 'It is in the table twice.']);
    expect(sorted(x.rows).count).toEqual({ change: 1, same: 0, readOnly: 0, invalid: 3 });
  });
  it('does not change a unit, and asks for the column that names the signals', () => {
    const p = small();
    expect(problems(plan(p, 'Signal\tUnit\nSignal 1\tm/s'))).toEqual([expect.stringContaining('changed on its own page')]);
    expect(plan(p, 'Signal\tUnit\nSignal 1\tkts').rows.map(stateOf)).toEqual(['same']);
    expect(problems(plan(p, 'Signal\tMax\nSignal 1\t5', { 0: 'skip' }))).toEqual([expect.stringContaining('No column says')]);
  });
  it('loses no line for a quotation mark in a text, and no cell for an empty one at the end', () => {
    const p = small();
    const x = plan(p, 'Signal\tDescription\nSignal 1\tA 5" pipe\nSignal 2\t\nSignal 3\tA 6" pipe\nSignal 4\t\nSignal 5\t');
    expect(problems(x)).toEqual([]);
    expect(x.rows.map(stateOf)).toEqual(['change', 'same', 'change', 'same', 'same']);
    expect([0, 2].map((i) => x.project.signals[i].description)).toEqual(['A 5" pipe', 'A 6" pipe']);
  });
  it('refuses a line in which an empty cell may have moved the others', () => {
    const p = small();
    // Two blanks part the cells, so the empty minimum of Signal 2 is not seen, and 400 stands under it.
    const x = plan(p, 'Signal  Min  Max\nSignal 1  5  500\nSignal 2  400\nSignal 3  6  500');
    expect(problems(x)).toEqual([expect.stringContaining('more or fewer cells')]);
    expect(x.project).toBe(p);
  });
  it('says of a column beyond the headings that it is not used', () => {
    const p = small();
    const t = readSignals(p, 'Signal\tMax\nSignal 1\t500\t7\t8');
    expect(t.columns).toEqual(['name', 'max', 'skip', 'skip']);
    expect(plan(p, 'Signal\tMax\nSignal 1\t500\t7\t8').project.signals[0]).toMatchObject({ min: 0, max: 500 });
  });
  it('shows a figure as it is stored, with a decimal comma read and an empty cell left', () => {
    const p = small();
    const x = plan(p, 'Signal\tMax\tDelay\nSignal 1\t500,5\t\nSignal 2\t12345678901234567890\t2.50');
    expect(problems(x)).toEqual([]);
    expect(x.rows[0].cells.map((c) => [c.before, c.after, c.unit])).toEqual([['450', '500.5', 'kt'], ['', '', 'ms']]);
    expect(x.rows[1].cells.map((c) => c.after)).toEqual(x.project.signals.slice(1, 2).flatMap((s) => [String(s.max), String(s.latencyMs)]));
  });
  it('shows a range in words that figures take the place of', () => {
    const q = small();
    const { min: _a, max: _b, ...s } = q.signals[0];
    const p = { ...q, signals: [{ ...s, range: 'See note 4' }, ...q.signals.slice(1)] };
    const x = plan(p, 'Signal\tMin\tMax\nSignal 1\t0\t9');
    expect(x.rows[0].cells.at(-1)).toMatchObject({ column: 'Range', before: 'See note 4', after: '0 to 9' });
  });
  it('refuses a minimum above the maximum', () => {
    const p = small();
    const x = all(p, { min: '900' }, [p.signals[0].id]);
    expect(stateOf(x.rows[0])).toBe('invalid');
    expect(x.project).toBe(p);
  });
});

describe('committed, released and retired signals', () => {
  it('replaces those that are committed, all in one edit', () => {
    const p = sampleProject();
    const ids = p.signals.filter((s) => !s.retiredBy).map((s) => s.id);
    const x = all(p, { latencyMs: '7' }, ids);
    const fresh = ids.flatMap((id) => signalById(x.project, id)?.retiredBy ?? []);
    expect(fresh.length).toBeGreaterThan(3);
    expect(new Set(fresh).size).toBe(fresh.length);
    expect(x.notes).toEqual([expect.stringContaining(`${fresh.length} signals are committed. A new signal takes the place of each`)]);
    for (const id of fresh) expect(signalById(x.project, id)!.latencyMs).toBe(7);
    // Nothing still sends an old one.
    const old = new Set(ids.filter((id) => signalById(x.project, id)!.retiredBy));
    expect(x.project.messages.flatMap((m) => m.signalIds).filter((id) => old.has(id))).toEqual([]);
  });
  it('leaves what a released message holds, and changes the others', () => {
    const released = holding(threeAdcs().d);
    const held = released.signals[0].id;
    const free = { ...released.signals[0], id: 'ICD-SIG-900001', name: '[Free]' };
    const p = { ...released, signals: [...released.signals, free] };
    const x = all(p, { latencyMs: '7' }, [held, free.id]);
    expect(x.rows.map(stateOf)).toEqual(['readOnly', 'change']);
    expect(x.rows[0].readOnly).toMatch(/is released and has this signal\. Make a new revision of it first\./);
    expect(signalById(x.project, held)).toBe(signalById(p, held));
    expect(signalById(x.project, free.id)!.latencyMs).toBe(7);
  });
  it('puts what a released message holds into a new revision when that is chosen, and changes the others too', () => {
    const released = holding(threeAdcs().d);
    const held = released.signals[0].id;
    const free = { ...released.signals[0], id: 'ICD-SIG-900001', name: '[Free]' };
    const p = { ...released, signals: [...released.signals, free] };
    const entries = [held, free.id].map((id) => ({ key: id, id, name: signalById(p, id)!.name, cells: { latencyMs: '7' } }));
    const left = planSignals(p, entries);
    expect(left.released).toMatchObject({ names: ['AirData_Status 1.2'], ids: [held], fresh: ['AirData_Status 1.3'] });
    expect(left.released!.work).toBeUndefined();
    const x = planSignals(p, entries, { into: 'new' });
    expect(x.rows.map(stateOf)).toEqual(['change', 'change']);
    const [old, made] = x.project.records!.definitions[0].revisions;
    expect(old).toEqual(p.records!.definitions[0].revisions[0]);
    const now = made.signalIds.find((id) => !old.signalIds.includes(id))!;
    expect(x.rows[0].note).toBe(`${now} is made for AirData_Status 1.3`);
    expect(made).toMatchObject({ label: '1.3', state: 'working', basedOn: old.id });
    expect(signalById(x.project, now)!.latencyMs).toBe(7);
    expect(signalById(x.project, held)!.retiredBy).toBeUndefined();
    expect(signalById(x.project, free.id)!.latencyMs).toBe(7);
    // Once it is in work, that revision can take the next change.
    const next = planSignals(x.project, [{ key: held, id: held, name: 'x', cells: { latencyMs: '9' } }]);
    expect(next.released!.fresh).toEqual(['AirData_Status 1.4']);
  });
  it('changes the revision that is in work when that is chosen', () => {
    const s = threeAdcs();
    const d = done(reviseFrom(s.d, s.definition, '1.3', s.newId));
    const p = holding(d);
    const held = p.signals[0].id;
    const entries = [{ key: held, id: held, name: 'x', cells: { latencyMs: '7' } }];
    expect(planSignals(p, entries).released).toMatchObject({ work: ['AirData_Status 1.3'], fresh: ['AirData_Status 1.4'] });
    const x = planSignals(p, entries, { into: 'work' });
    const [old, work, none] = x.project.records!.definitions[0].revisions;
    expect(none).toBeUndefined();
    expect(old).toEqual(p.records!.definitions[0].revisions[0]);
    expect(work.signalIds).not.toContain(held);
    expect(work.signalIds).toHaveLength(old.signalIds.length);
  });
  it('names the shared revision and the LRUs that have it', () => {
    const p = holding(threeAdcs({ released: false }).d);
    const x = all(p, { latencyMs: '7' }, [p.signals[0].id]);
    const [r] = sharedRevisions(p, x.project);
    expect(r.lrus).toHaveLength(3);
  });
});

it('keeps each name in its own row when a row is gone by the time it is written', () => {
  const p = sampleProject();
  const rows = p.devices.map((d) => pathRows(p, d.id).filter((r) => !r.noPath)).find((r) => r.length > 2)!.slice(0, 3);
  const x = planNames(p, [rows[0], undefined, rows[2]], [FLIGHT_SOFTWARE], [['a1'], ['b1'], ['c1']], (r) => r.key);
  expect(x.project).toBe(p);
  expect(x.rows.map((r) => [r.key, r.cells[0].after, r.cells[0].problem])).toEqual([[rows[0].key, 'a1', undefined], ['line 2', 'b1', 'This row is not there any more.'], [rows[2].key, 'c1', undefined]]);
});

it('reads a block of cells as a spreadsheet copies it', () => {
  expect(block('a\tb\r\n\r\n"c\nd"\t\r\n')).toEqual([['a', 'b'], [''], ['c\nd', '']]);
  expect(block('x"y\nz')).toEqual([['x"y'], ['z']]);
  expect(block('')).toEqual([['']]);
  // A mark within a text is none of the spreadsheet's, and joins no lines.
  expect(block('5" pipe\ta\n6" pipe\tb')).toEqual([['5" pipe', 'a'], ['6" pipe', 'b']]);
});

it('stays quick with 10,000 signals', () => {
  const p = big();
  // The first call reads the project, which the program has done long before.
  changeSignals(p, new Map([[p.signals[0].id, { latencyMs: '1' }]]));
  const start = performance.now();
  const x = all(p, { latencyMs: '20' });
  expect(sorted(x.rows).count.change).toBe(10_000);
  const text = ['Signal ID\tMaximum (kt)', ...p.signals.map((s) => `${s.id}\t500`)].join('\n');
  expect(sorted(plan(p, text).rows).count.change).toBe(10_000);
  const took = performance.now() - start;
  expect(took).toBeLessThan(3000);
});
