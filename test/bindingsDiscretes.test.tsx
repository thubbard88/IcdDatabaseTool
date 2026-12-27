import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readPlan, readTable, runPlan } from '../examples/simulation/plan.mjs';
import { recordsBehind } from '../src/storage/records';
import { SetAsideLine } from '../src/webview/components/bindings/SetAsideLine';
import { bindingsToCsv, BINDING_HEADER, readCsv } from '../src/webview/lib/bindings/csv';
import { bindingsOfDiscrete, discreteRows } from '../src/webview/lib/bindings/discretes';
import { addBinding, addConfiguration, addTarget } from '../src/webview/lib/bindings/edit';
import { bindingEffect, setAside, variablesAside } from '../src/webview/lib/bindings/follow';
import { connectionPlan } from '../src/webview/lib/bindings/plan/build';
import { resolve } from '../src/webview/lib/bindings/resolve';
import { searchAll } from '../src/webview/lib/bindings/search';
import { pendingChanges } from '../src/webview/lib/changes';
import { withDiscreteName } from '../src/webview/lib/discreteVariables';
import { nextDiscreteId } from '../src/webview/lib/discreteEdit';
import { removeDiscrete } from '../src/webview/lib/discreteEdit';
import { simulationFiles } from '../src/webview/lib/simulation/files';
import { simulinkFiles } from '../src/webview/lib/simulink/files';
import { readFile } from '../src/webview/lib/sheets/files';
import { sheetsOf, xlsxFile } from '../src/webview/lib/sheets/workbook';
import { toCsv } from '../src/webview/lib/csv';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import { sampleProject } from '../src/webview/model/sample';
import type { Project, SignalBinding } from '../src/webview/model/types';
import { plan as planSheet } from './sheetFixture';
import { Software } from '../src/webview/screens/Software';

/** Issue #338: rows for discretes on Signal bindings. The sample has two, set by FCC-A and read by FCC-B. */

const [HEALTHY, CONTROL] = ['ICD-DSC-0001', 'ICD-DSC-0002'];
const [FCCA, FCCB] = ['ICD-DEV-0004', 'ICD-DEV-0005'];
const [FSW, SIM] = ['ICD-TGT-0001', 'ICD-TGT-0002'];

/** A bench target and a recorder, and a configuration in which both LRUs run on the bench. */
function bench(p: Project = sampleProject()) {
  const hil = addTarget(p, { key: 'hil', name: 'Bench HIL', kind: 'software', names: 'target' });
  const fti = addTarget(hil.project!, { key: 'fti', name: 'Recorder', kind: 'observer', names: 'target' });
  const made = addConfiguration(fti.project!, { name: 'Bench', default: 'hardware', lrus: { [FCCA]: hil.id!, [FCCB]: hil.id! }, observers: [fti.id!] });
  return { p: made.project!, hil: hil.id!, fti: fti.id!, cfg: made.id! };
}
const bind = (p: Project, target: string, device: string, discreteId: string, path: string, more: Partial<SignalBinding> = {}) => {
  const made = addBinding(p, { target, device, discreteId, path, ...more } as Omit<SignalBinding, 'id'>);
  if (made.refused !== undefined) throw new Error(made.refused);
  return made.project;
};
function named() {
  const b = bench();
  let p = bind(b.p, b.hil, FCCA, HEALTHY, 'out.healthy');
  p = bind(p, b.hil, FCCB, HEALTHY, 'in.healthy');
  p = bind(p, b.fti, FCCA, HEALTHY, 'FTI_HEALTHY', { point: 'wire', sample: 'update' });
  return { ...b, p };
}
const found = (p: Project, cfg: string) => resolve(p, p, cfg);

let now: Project;
let history: { undo: () => void };
function Spy() {
  const at = useProject();
  now = at.project;
  history = at;
  return null;
}
const setup = (p: Project, param = 'FCC-A') => render(<ProjectProvider initial={p}><Spy /><SetAsideLine /><Software param={param} /></ProjectProvider>);
beforeEach(() => { window.location.hash = ''; localStorage.clear(); });
afterEach(cleanup);

const cell = (column: string, name = '[Channel A Healthy]') => screen.getByLabelText(new RegExp(`^${column} for ${name.replace(/[[\]]/g, '\\$&')}`));
const enter = (el: Element, value: string) => {
  fireEvent.keyDown(el, { key: 'Enter' });
  const box = document.activeElement as HTMLInputElement;
  fireEvent.change(box, { target: { value } });
  fireEvent.keyDown(box, { key: 'Enter' });
};

describe('the grid and the inspector', () => {
  it('have a row for a discrete at the LRU that sets it and at the one that reads it', () => {
    const { p } = bench();
    expect(discreteRows(p, 'FCC-A').map((r) => [r.discrete.id, r.role, r.where])).toEqual([[HEALTHY, 'Sends', 'DISC-J4 · to FCC-B'], [CONTROL, 'Sends', 'DISC-J4 · to FCC-B']]);
    expect(discreteRows(p, 'FCC-B').map((r) => [r.discrete.id, r.role, r.from])).toEqual([[HEALTHY, 'Receives', 'FCC-A'], [CONTROL, 'Receives', 'FCC-A']]);
    setup(p, 'FCC-B');
    expect(document.querySelectorAll('tbody tr[data-row*="ICD-DSC"]')).toHaveLength(2);
    act(() => cell('Bench HIL').focus());
    expect(screen.getByText('Discrete on DISC-J4, from FCC-A')).toBeTruthy();
    expect(screen.queryByLabelText(/^Type of /)).toBeNull();
    expect(screen.queryByLabelText(/^Unit of /)).toBeNull();
  });

  it('take a name for a target, which Undo takes back', () => {
    const { p, hil } = bench();
    setup(p);
    enter(cell('Bench HIL'), 'out.healthy');
    const [b] = bindingsOfDiscrete(now, hil, discreteRows(now, 'FCC-A')[0]);
    expect(b).toMatchObject({ discreteId: HEALTHY, device: FCCA, path: 'out.healthy' });
    expect(b).not.toHaveProperty('signalId');
    expect(b).not.toHaveProperty('type');
    expect(cell('Bench HIL').textContent).toContain('out.healthy');
    act(() => history.undo());
    expect(now.signalBindings ?? []).toEqual([]);
  });

  it('take a name for flight software and the simulation, in one record of the ICD, which Undo takes back', () => {
    const { p } = bench();
    setup(p);
    const open = () => document.querySelector('[data-head="fsw"] .bd-count')?.textContent;
    const before = open();
    enter(cell('Flight software'), 'dout.healthy');
    expect(now.mappings.filter((m) => m.discreteId)).toEqual([{ device: 'FCC-A', discreteId: HEALTHY, variable: 'dout.healthy' }]);
    expect(cell('Flight software').textContent).toContain('dout.healthy');
    expect(open()).not.toBe(before);
    expect(document.body.textContent).not.toContain('cannot be stored');
    expect(pendingChanges(now).length).toBe(pendingChanges(p).length + 1);
    // Beside the ICD nothing changes.
    expect(now.signalBindings).toEqual(p.signalBindings);
    act(() => history.undo());
    expect(now.mappings).toEqual(p.mappings);
    const both = withDiscreteName(withDiscreteName(p, 'FCC-A', HEALTHY, { variable: 'a' }), 'FCC-A', HEALTHY, { simulation: 'Sim/a' });
    expect(both.mappings.filter((m) => m.discreteId)).toEqual([{ device: 'FCC-A', discreteId: HEALTHY, variable: 'a', simulation: 'Sim/a' }]);
    expect(withDiscreteName(withDiscreteName(both, 'FCC-A', HEALTHY, { variable: '' }), 'FCC-A', HEALTHY, { simulation: '' }).mappings).toEqual(p.mappings);
  });

  it('refuse a type, a unit and a name in a target of the design', () => {
    const { p, hil } = bench();
    const no = (target: string, more: Partial<SignalBinding> = {}) => addBinding(p, { target, device: FCCA, discreteId: HEALTHY, path: 'x', ...more } as Omit<SignalBinding, 'id'>).refused;
    expect(no(FSW)).toMatch(/part of the design/);
    expect(no(SIM)).toMatch(/part of the design/);
    expect(no(hil, { type: 'boolean' })).toMatch(/no type, unit or requirement/);
  });
});

describe('readiness and checks', () => {
  it('ask for the name of a flight software end, and are complete with both', () => {
    const { p, cfg } = bench();
    const q = { ...p, configurations: p.configurations!.map((c) => ({ ...c, lrus: { [FCCA]: FSW, [FCCB]: c.lrus[FCCB] }, observers: [] })) };
    const bare = found({ ...q, discreteLinks: [] }, cfg);
    const r = found(q, cfg);
    expect(r.ready).toBe(bare.ready);
    const [x] = r.discretes;
    expect(x.complete).toBe(false);
    expect(x.unnamed).toContainEqual({ lru: FCCA, target: FSW, reason: 'not-entered' });
    const mine = r.diagnostics.filter((d) => d.discrete === HEALTHY && d.lru === FCCA);
    expect(mine.map((d) => [d.code, d.level])).toEqual([['unbound', 'warning']]);
    const all = { ...q, configurations: q.configurations.map((c) => ({ ...c, lrus: { [FCCA]: FSW, [FCCB]: FSW } })) };
    const done = withDiscreteName(withDiscreteName(all, 'FCC-A', HEALTHY, { variable: 'dout.healthy' }), 'FCC-B', HEALTHY, { variable: 'din.healthy' });
    expect(found(done, cfg).discretes[0]).toMatchObject({ complete: true, variables: [{ lru: FCCA, target: FSW, access: 'read', path: 'dout.healthy' }, { lru: FCCB, target: FSW, access: 'write', path: 'din.healthy' }] });
    // A plan of a release has the names of that release.
    expect(resolve(all, done, cfg).discretes[0].complete).toBe(false);
  });

  it('warn of an end without a name, and of two bindings and one name written twice', () => {
    const { p, hil, cfg } = bench();
    expect(found(p, cfg).diagnostics.filter((d) => d.discrete === HEALTHY).map((d) => d.code)).toEqual(['unbound', 'unbound']);
    const twice = bind(bind(p, hil, FCCA, HEALTHY, 'a'), hil, FCCA, HEALTHY, 'b');
    expect(found(twice, cfg).diagnostics.map((d) => d.code)).toContain('duplicate-binding');
    const same = bind(bind(p, hil, FCCB, HEALTHY, 'in.x'), hil, FCCB, CONTROL, 'in.x');
    expect(found(same, cfg).diagnostics.filter((d) => d.code === 'written-twice').map((d) => d.discrete).sort()).toEqual([HEALTHY, CONTROL]);
  });

  it('record a discrete from the wire, or from a variable that the software has', () => {
    const { p, cfg, fti } = named();
    expect(found(p, cfg).discretes[0].observed).toMatchObject([{ target: fti, lru: FCCA, path: 'FTI_HEALTHY', point: 'wire' }]);
    const inside = bind(p, fti, FCCB, CONTROL, 'FTI_CONTROL', { point: 'variable', sample: 'update' });
    expect(found(inside, cfg).diagnostics.filter((d) => d.observer && d.discrete === CONTROL).map((d) => [d.code, d.level])).toEqual([['observer-no-source', 'error']]);
  });
});

const read = (p: Project, cfg: string) => readPlan(connectionPlan(p, cfg).text, new TextEncoder().encode(simulationFiles(p)[0].make()));
/** The sample is not ready for other reasons, which the reader would stop at. */
const ready = (p: Project, cfg: string) => {
  const plan = { ...connectionPlan(p, cfg).plan, ready: true };
  return readPlan(JSON.stringify(plan), new TextEncoder().encode(simulationFiles(p)[0].make()));
};

describe('the connection plan', () => {
  it('has the connection of a discrete, apart from what a reader of signals takes', () => {
    const { p, cfg, hil, fti } = named();
    const { plan } = connectionPlan(p, cfg);
    expect(plan.formatVersion).toBe(3);
    expect(plan.discretes![0]).toMatchObject({ discrete: HEALTHY, from: FCCA, to: FCCB, activeState: 'Ground', complete: true, variables: [{ lru: FCCA, target: hil, access: 'read', path: 'out.healthy' }, { lru: FCCB, target: hil, access: 'write', path: 'in.healthy' }] });
    expect(plan.discretes![1]).toMatchObject({ discrete: CONTROL, complete: false, unnamed: [{ reason: 'not-entered' }, { reason: 'not-entered' }] });
    expect(plan.variables.every((v) => v.signal !== undefined)).toBe(true);
    expect(plan.observations.map((o) => o.target)).not.toContain(fti);
    expect(plan.targets.map((t) => t.id)).toEqual(expect.arrayContaining([hil, fti]));
    expect(plan).not.toHaveProperty('notInPlan');
  });

  it('is of format 3 where a discrete has a name, which the reader of 0.0.29 refuses, and else of 2, which it runs', async () => {
    const old: string = './fixtures/reader-0.0.29/plan.mjs';
    const before = (await import(old)) as { readPlan: typeof readPlan };
    const { p, cfg, hil, fti } = named();
    const none = { ...p, signalBindings: [] };
    const version = (q: Project) => connectionPlan(q, cfg).plan.formatVersion;
    const only = (target: string) => ({ ...p, signalBindings: p.signalBindings!.filter((b) => b.target === target) });
    expect([version(p), version(only(hil)), version(only(fti)), version(none), version({ ...none, discreteLinks: [] })]).toEqual([3, 3, 3, 2, 2]);
    const files = (q: Project) => [JSON.stringify({ ...connectionPlan(q, cfg).plan, ready: true }), new TextEncoder().encode(simulationFiles(q)[0].make())] as const;
    expect(() => before.readPlan(...files(p))).toThrow('The plan has format version 3, and this program reads version 2.');
    expect(() => before.readPlan(...files(none))).not.toThrow();
    for (const q of [p, none]) expect(() => readPlan(...files(q))).not.toThrow();
  });

  it('is run by the reader, which carries the value and says what is not complete', () => {
    const { p, cfg } = named();
    const { file, plan } = ready(p, cfg);
    const out = runPlan(file, plan, readTable('time_ms,lru,variable,value\n0,FCC-A,out.healthy,true\n20,FCC-A,out.healthy,false'), { untilMs: 40 });
    expect(out.writes.filter((w) => w.variable === 'in.healthy').map((w) => [w.tMs, w.value])).toEqual([[0, true], [20, false]]);
    expect(out.records.filter((r) => r.variable === 'FTI_HEALTHY').map((r) => r.value)).toEqual([true, false]);
    expect(out.leftOut.join('\n')).toContain(`Discrete ${CONTROL}, which is not complete: the end at FCC-A has no variable and the end at FCC-B has no variable.`);
  });

  it('is checked by the reader', () => {
    const { p, cfg } = named();
    const { plan } = connectionPlan(p, cfg);
    const simulation = new TextEncoder().encode(simulationFiles(p)[0].make());
    const broken = (change: object) => () => readPlan(JSON.stringify({ ...plan, ready: true, discretes: [{ ...plan.discretes![0], ...change }] }), simulation);
    expect(broken({ from: 'ICD-DEV-0099' })).toThrow('joins an LRU that the plan does not have');
    expect(broken({ variables: [] })).toThrow('is called complete');
    expect(broken({ variables: [{ ...plan.discretes![0].variables[0], target: 'ICD-TGT-9' }] })).toThrow('not its own');
    expect(() => read(p, cfg)).toThrow('not ready');
  });
});

describe('CSV and search', () => {
  it('gives the names of discretes out and takes them in', () => {
    const { p, hil } = named();
    const text = bindingsToCsv(p, 'FCC-B');
    expect(text).toContain(`FCC-B,${HEALTHY},[Channel A Healthy],FCC-A,DISC-J4,,,hil,value,in.healthy`);
    expect(readCsv(p, 'FCC-B', text)).toMatchObject({ changes: [], refused: [] });
    const made = readCsv(p, 'FCC-B', text.replace('in.healthy', 'in.ok'));
    expect(made.changes).toMatchObject([{ signalId: HEALTHY, target: 'Bench HIL', fields: [{ field: 'path', was: 'in.healthy', now: 'in.ok' }] }]);
    expect(bindingsOfDiscrete(made.project, hil, discreteRows(made.project, 'FCC-B')[0]).map((b) => b.path)).toEqual(['in.ok']);
    const fresh = readCsv(bench().p, 'FCC-B', text);
    expect(fresh.changes).toHaveLength(1);
  });

  it('takes a flight software variable of a discrete from a file, and gives it out', () => {
    const { p } = named();
    const file = toCsv([BINDING_HEADER, ['FCC-A', HEALTHY, '', '', '', '', '', 'fsw', 'value', 'healthy', '', '', '', '']]);
    const made = readCsv(p, 'FCC-A', file);
    expect(made.refused).toEqual([]);
    expect(made.project.mappings.filter((m) => m.discreteId)).toEqual([{ device: 'FCC-A', discreteId: HEALTHY, variable: 'healthy' }]);
    expect(readCsv(made.project, 'FCC-A', bindingsToCsv(made.project, 'FCC-A'))).toMatchObject({ changes: [], refused: [] });
    expect(readCsv(p, 'FCC-A', bindingsToCsv(made.project, 'FCC-A')).project.mappings).toEqual(made.project.mappings);
    const old = readCsv(p, 'FCC-A', `signal_id,variable\n${HEALTHY},healthy\n`);
    expect([old.refused, old.project.mappings]).toEqual([[], made.project.mappings]);
    const typed = toCsv([BINDING_HEADER, ['FCC-A', HEALTHY, '', '', '', '', '', 'fsw', 'value', 'healthy', 'float32', '', '', '']]);
    expect(readCsv(p, 'FCC-A', typed).refused[0].why).toBe('A discrete has no type.');
  });

  it('finds a flight software variable of a discrete', () => {
    const p = withDiscreteName(bench().p, 'FCC-A', HEALTHY, { variable: 'dout.healthy' });
    expect(searchAll(p, 'dout.healthy')).toHaveLength(1);
  });

  it('finds a discrete by its name and by what a target calls it', () => {
    const { p } = named();
    expect(searchAll(p, 'in.healthy').map((x) => [x.what, x.where])).toEqual([['Bench HIL name', 'FCC-B on DISC-J4 · from FCC-A']]);
    expect(searchAll(p, 'channel a control').map((x) => [x.what, x.signal.id])).toEqual([['Discrete', CONTROL], ['Discrete', CONTROL]]);
  });
});

describe('a name without a discrete', () => {
  const deleted = (p: Project) => removeDiscrete(p, 'DISC-J4', HEALTHY);
  /** The link runs from FCC-A to DCU instead. */
  const rewired = (p: Project) => ({ ...p, discreteLinks: p.discreteLinks.map((l) => ({ ...l, to: 'DCU' })) });

  it.each([['deleted', deleted, 'discrete-gone', 3], ['rewired', rewired, 'discrete-rewired', 1]] as const)('is set aside and kept where the discrete was %s', (_, change, reason, many) => {
    const { p, cfg } = named();
    const q = change(p);
    expect(q.signalBindings).toEqual(p.signalBindings);
    expect(setAside(q).map((x) => x.reason)).toEqual(Array(many).fill(reason));
    expect(bindingEffect(p, q).join(' ')).toContain('set aside');
    const r = found({ ...q, records: recordsBehind(q) }, cfg);
    expect(r.diagnostics.filter((d) => d.code === 'set-aside').map((d) => d.reason)).toEqual(Array(many).fill(reason));
  });

  it('is set aside and kept as well when it is a flight software variable, moves, and comes back', () => {
    const p = withDiscreteName(bench().p, 'FCC-A', HEALTHY, { variable: 'dout.healthy' });
    for (const [change, reason] of [[deleted, 'discrete-gone'], [rewired, 'discrete-rewired']] as const) {
      const q = change(p);
      expect(q.mappings).toEqual(p.mappings);
      // Rewired, FCC-A still sets it: only the name at the other end is set aside.
      expect(variablesAside(q).map((x) => x.reason)).toEqual(reason === 'discrete-gone' ? [reason] : []);
    }
    const other = withDiscreteName(p, 'FCC-B', HEALTHY, { variable: 'din.healthy' });
    expect(variablesAside(rewired(other)).map((x) => [x.binding.variable, x.reason])).toEqual([['din.healthy', 'discrete-rewired']]);
    expect(variablesAside(other)).toEqual([]);
    const renamed = { ...p, discreteLinks: p.discreteLinks.map((l) => ({ ...l, discretes: l.discretes.map((d) => (d.id === HEALTHY ? { ...d, name: '[Other]' } : d)) })) };
    expect(variablesAside(renamed)).toEqual([]);
    setup(deleted(p));
    const list = screen.getByRole('region', { name: 'Set aside' });
    fireEvent.change(within(list).getByLabelText(/^Move to: FCC-A /), { target: { value: CONTROL } });
    fireEvent.click(within(list).getByRole('button', { name: 'Move' }));
    expect(now.mappings.filter((m) => m.discreteId)).toEqual([{ device: 'FCC-A', discreteId: CONTROL, variable: 'dout.healthy' }]);
  });

  it('is listed, can be moved to another discrete, and comes back with it', () => {
    const { p } = named();
    setup(deleted(p));
    const list = screen.getByRole('region', { name: 'Set aside' });
    expect(within(list).getByText('out.healthy')).toBeTruthy();
    const pick = within(list).getByLabelText(/^Move to: FCC-A .*Bench HIL/);
    fireEvent.change(pick, { target: { value: CONTROL } });
    fireEvent.click(within(list).getByRole('button', { name: 'Move' }));
    expect(now.signalBindings!.find((b) => b.path === 'out.healthy')!.discreteId).toBe(CONTROL);
  });

  it('does not give its discrete ID to a new one', () => {
    const { p } = named();
    const q = { ...deleted(p), committed: { ...p.committed, discreteLinks: [] }, baselines: [], history: [] };
    const source = { source: (_: string, used: Set<string>) => () => (used.has(HEALTHY) ? 'free' : HEALTHY) };
    expect(nextDiscreteId(q, source as never)).toBe('free');
  });
});

describe('what leaves the project', () => {
  const inBoth = () => withDiscreteName(withDiscreteName(bench().p, 'FCC-A', HEALTHY, { variable: 'dout.healthy' }), 'FCC-B', HEALTHY, { variable: 'din.healthy' });

  it('is a plan between two LRUs that run as flight software, which the reader runs', () => {
    const { cfg } = bench();
    const p = { ...inBoth(), configurations: bench().p.configurations!.map((c) => ({ ...c, id: cfg, default: 'hardware', lrus: { [FCCA]: FSW, [FCCB]: FSW }, observers: [] })) };
    const { file, plan } = ready(p, cfg);
    expect(connectionPlan(p, cfg).plan.formatVersion).toBe(3);
    const out = runPlan(file, plan, readTable('time_ms,lru,variable,value\n0,FCC-A,dout.healthy,true\n20,FCC-A,dout.healthy,false'), { untilMs: 40 });
    expect(out.writes.filter((w) => w.variable === 'din.healthy').map((w) => [w.tMs, w.value])).toEqual([[0, true], [20, false]]);
  });

  it('says in the files for simulation and for Simulink which names are left out', () => {
    const p = inBoth();
    expect(simulationFiles(p)[0].make()).toContain('Its software variables are left out too: dout.healthy on FCC-A, din.healthy on FCC-B.');
    const of = (name: string) => simulinkFiles(p).find((f) => f.kind === 'lru' && f.of === name)?.make?.();
    expect(of('FCC-A')).toContain('% Not listed, a discrete is on no bus: FCC-A, dout.healthy for [Channel A Healthy]');
    expect(of('FCC-A')).not.toContain('din.healthy');
    const bare = simulinkFiles(bench().p).find((f) => f.kind === 'lru' && f.of === 'FCC-A')?.make?.();
    expect(bare).not.toContain('a discrete is on no bus');
  });

  it('leaves them out of a spreadsheet, and a spreadsheet does not take them away', async () => {
    const p = inBoth();
    const f = await xlsxFile('x', sheetsOf(p));
    const got = planSheet(p, [await readFile(f.name, f.bytes as Uint8Array)]);
    expect(got.project.mappings.filter((m) => m.discreteId)).toEqual(p.mappings.filter((m) => m.discreteId));
    expect(got.conflicts).toEqual([]);
  });
});
