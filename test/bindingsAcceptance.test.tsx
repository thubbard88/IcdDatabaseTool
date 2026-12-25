// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readPlan, readTable, runPlan } from '../examples/simulation/plan.mjs';
import { checksum } from '../src/model/keys';
import { layoutOf } from '../src/storage/layout';
import { named, stored } from '../src/storage/names';
import { recordsBehind } from '../src/storage/records';
import { SaveBar } from '../src/webview/components/SaveBar';
import { approvalStates, approve } from '../src/webview/lib/approvals';
import { baselineProject, candidateOf, release } from '../src/webview/lib/baselines';
import { valueOf } from '../src/webview/lib/bindings/bound';
import { bindingsToCsv, readCsv } from '../src/webview/lib/bindings/csv';
import { addBinding, addConfiguration, addTarget, changeBinding, changeTarget } from '../src/webview/lib/bindings/edit';
import { fixPaths, openedPaths } from '../src/webview/lib/bindings/fixPaths';
import { catalogueOf, readChannels, resolveNames } from '../src/webview/lib/bindings/names';
import { pathsOfLru } from '../src/webview/lib/bindings/paths';
import { connectionPlan } from '../src/webview/lib/bindings/plan/build';
import { resolve } from '../src/webview/lib/bindings/resolve';
import { pathRows, type PathRow } from '../src/webview/lib/bindings/rows';
import { busLoad } from '../src/webview/lib/busLoad';
import { commitChanges, pendingChanges } from '../src/webview/lib/changes';
import { changeId } from '../src/webview/lib/diff';
import { subscribe, stopTransmitting } from '../src/webview/lib/designEdits';
import { projectRequirements, requirementsCsv } from '../src/webview/lib/requirements';
import { simulationFiles } from '../src/webview/lib/simulation/files';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project, SignalBinding, SoftwareMapping } from '../src/webview/model/types';
import { Software } from '../src/webview/screens/Software';
import { ADL, airData, bind, CAS, FCCA, FCCB, FSW, sub } from './bindingsResolverFixture';
import { readFolder, writeFolder } from './folder';
import { made, seeded } from './integrationFixture';
import { fromFiles, jsonRepository, toFiles } from './present';
import { releasable } from './releaseFixture';

/**
 * The lines of "Accepted when" of issue #276 that no other test holds as a whole, and the regression case of its comment
 * about two physical paths.
 */

const AIRSPEED = '[Calibrated Airspeed]';
let now: Project;
let saved: Project;
function Spy() {
  const at = useProject();
  now = at.project;
  saved = at.saved;
  return null;
}
const page = (p: Project, lru = 'FCC-A') => render(<ProjectProvider initial={p}><Spy /><SaveBar /><Software param={lru} /></ProjectProvider>);
beforeEach(() => { window.location.hash = ''; localStorage.clear(); sessionStorage.clear(); });
afterEach(cleanup);

/** The cell of a path in a column, which is called by the ID of its target, or "fsw". */
const cellAt = (row: PathRow, col: string) => document.querySelector(`tr[data-row="${CSS.escape(row.key)}"] [data-col="${col}"]`) as HTMLElement;
const enterAt = (row: PathRow, col: string, value: string) => {
  fireEvent.keyDown(cellAt(row, col), { key: 'Enter' });
  const box = document.querySelector('tbody input') as HTMLInputElement;
  box.focus();
  fireEvent.change(box, { target: { value } });
  fireEvent.keyDown(box, { key: 'Enter' });
};
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const reopened = (p: Project) => openedPaths(named(fromFiles(toFiles(stored(p)))));
/** A project with everything committed, as a release needs it. */
const committed = (p: Project): Project => commitChanges(p, pendingChanges(p).map(changeId), { message: 'x', author: 'Ann', date: '2026-05-06T07:00:00.000Z' });
const released = (p: Project, label: string): Project => {
  const out = release(p, candidateOf(p), label, 'R. Viewer', '2026-05-06T07:08:09Z');
  expect(out.error).toBeUndefined();
  return out.project;
};

describe('a project with a primary and an old simulation name and several subscriptions', () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'icd-accept-')); });
  afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));

  it('is opened and saved twice in format 5 with no name doubled, no trace lost and the old release as it was', async () => {
    const base = airData({ sources: 3 });
    const subs = [1, 2, 3].map((n) => sub(base, 'FCC-A', n));
    expect(new Set(subs).size).toBe(3);
    const mappings: SoftwareMapping[] = [
      { device: 'ADAHRS-L', signalId: CAS, variable: 'air.cas', simulation: 'SIM_AIR', type: 'float32', requirement: 'SRS-1' },
      ...subs.map((s, i): SoftwareMapping => ({ device: 'FCC-A', signalId: CAS, subscriptionId: s, variable: `in.cas_${i + 1}`, simulation: `SIM_IN_${i + 1}`, type: 'float32', requirement: `SRS-${i + 2}` })),
    ];
    const was = released(committed({ ...base, mappings }), '1.0');
    // As a version from before wrote it.
    writeFolder(dir, toFiles(was, layoutOf(4)));
    expect(JSON.parse(readFolder(dir)['project.json']).formatVersion).toBe(4);

    const repo = () => jsonRepository(dir);
    const first = (await repo().load())!;
    const trace = (p: Project) => requirementsCsv(p, projectRequirements(p));
    for (const word of ['SRS-1', 'SRS-2', 'SRS-3', 'SRS-4', 'in.cas_3']) expect(trace(first.project)).toContain(word);
    await repo().save(first.project, first.revision);
    const once = readFolder(dir);
    expect(JSON.parse(once['project.json']).formatVersion).toBe(5);
    const second = (await repo().load())!;
    await repo().save(second.project, second.revision);
    expect(readFolder(dir)).toEqual(once);
    const third = (await repo().load())!;
    expect(third.warning).toBeUndefined();

    const names = (p: Project) => p.mappings.map((m) => [m.device, m.subscriptionId ?? '', m.variable, m.simulation, m.requirement].join(' ')).sort();
    expect(names(third.project)).toEqual(names(first.project));
    expect(third.project.mappings).toHaveLength(4);
    expect(third.project.mappings.map((m) => [m.variable, m.simulation])).toEqual(expect.arrayContaining([['air.cas', 'SIM_AIR'], ['in.cas_1', 'SIM_IN_1'], ['in.cas_2', 'SIM_IN_2'], ['in.cas_3', 'SIM_IN_3']]));
    // A line for each name in the files of the software, in the design and in what was committed.
    for (const under of ['software/', 'committed/software/']) {
      const text = Object.entries(once).filter(([n]) => n.startsWith(under)).map(([, t]) => t).join('');
      expect(['air.cas', 'in.cas_1', 'in.cas_2', 'in.cas_3'].map((x) => text.split(`"${x}"`).length - 1)).toEqual([1, 1, 1, 1]);
    }
    expect(third.project.records!.subscriptions).toEqual(first.project.records!.subscriptions);
    expect(trace(third.project)).toBe(trace(first.project));

    expect(third.project.baselines).toEqual(was.baselines);
    for (const b of third.project.baselines) if (b.snapshot) expect(checksum(b.snapshot)).toBe(b.checksum);
    expect(third.project.baselines.filter((b) => b.snapshot).length).toBeGreaterThan(0);
  });
});

describe('two SIL targets and one HIL target', () => {
  it('keep their names apart through a rename, a CSV round trip of all, and an edit of one', () => {
    const n = seeded();
    let p = named(sampleProject());
    const ids: string[] = [];
    for (const [key, name] of [['sila', 'SIL A'], ['silb', 'SIL B'], ['hil', 'Bench HIL']]) {
      const t = made(addTarget(p, { key, name, kind: 'software', names: 'lru' }, n));
      ids.push(t.id);
      p = t.project;
    }
    for (const lru of ['ADC-1', 'FCC-A']) {
      const row = pathRows(p, lru).find((r) => r.signal.id === CAS && r.path)!;
      for (const [i, key] of ['sila', 'silb', 'hil'].entries()) {
        p = made(addBinding(p, { target: ids[i], ...valueOf(p, row), frameId: row.path!.frameId, ...(row.path!.port === undefined ? {} : { port: row.path!.port }), path: `${key}.${lru}`, type: 'float32', unit: i === 2 ? 'm/s' : 'kt' }, n)).project;
      }
    }
    const before = p.signalBindings!;
    p = made(changeTarget(p, ids[1], { key: 'desk', name: 'Desktop' })).project;
    expect(p.signalBindings).toEqual(before);

    const rowsOf = (q: Project, d: string) => bindingsToCsv(q, d).split('\n').filter((l) => /,(sila|desk|hil),value,[^,]/.test(l));
    expect(rowsOf(p, 'FCC-A').map((l) => l.split(',').slice(7, 10).join(' '))).toEqual(['sila value sila.FCC-A', 'desk value silb.FCC-A', 'hil value hil.FCC-A']);
    for (const d of p.devices) {
      const read = readCsv(p, d.id, bindingsToCsv(p, d.id));
      expect([d.id, read.changes, read.refused]).toEqual([d.id, [], []]);
      expect(read.project).toBe(p);
    }
    // Into a project that has the targets and no names, the files bring back every one, each for its own target.
    let empty: Project = { ...p, signalBindings: [] };
    for (const d of p.devices) empty = readCsv(empty, d.id, bindingsToCsv(p, d.id)).project;
    const what = (q: Project) => (q.signalBindings ?? []).map((b) => [b.target, b.device, b.signalId, b.subscriptionId ?? '', b.frameId, b.path, b.type, b.unit].join(' ')).sort();
    expect(what(empty)).toEqual(what(p));

    const edited = readCsv(p, 'FCC-A', bindingsToCsv(p, 'FCC-A').replace('silb.FCC-A', 'silb.new'));
    expect(edited.changes.map((c) => [c.target, c.fields])).toEqual([['Desktop', [{ field: 'path', was: 'silb.FCC-A', now: 'silb.new' }]]]);
    const changed = edited.project.signalBindings!.filter((b) => !p.signalBindings!.includes(b));
    expect(changed.map((b) => [b.target, b.path])).toEqual([[ids[1], 'silb.new']]);
    expect(edited.project.signalBindings!.map((b) => b.path).sort()).toEqual(['hil.ADC-1', 'hil.FCC-A', 'sila.ADC-1', 'sila.FCC-A', 'silb.ADC-1', 'silb.new']);
  });
});

describe('a recorder that is added on the page', () => {
  it('is still a recorder with its name after its column was hidden and restored, and after reopening', () => {
    // Saved once, so that the ports have their IDs.
    page(named(fromFiles(toFiles(sampleProject()))));
    click('+ Add target');
    const form = within(screen.getByRole('form', { name: 'Add a target' }));
    fireEvent.change(form.getByLabelText('Name of the new target'), { target: { value: 'Flight test' } });
    fireEvent.change(form.getByLabelText('Its key'), { target: { value: 'fti' } });
    fireEvent.change(form.getAllByRole('combobox')[0], { target: { value: 'observer' } });
    fireEvent.click(form.getByRole('button', { name: 'Add target' }));
    const rec = now.targets!.find((t) => t.key === 'fti')!;
    expect([rec.kind, rec.names]).toEqual(['observer', 'target']);
    const row = pathRows(now, 'FCC-A').find((r) => r.signal.id === CAS)!;
    // Quick entry from the cell of another column.
    enterAt(row, 'fsw', 'fti:ADC_L_CAS_KTS');
    const mapping = () => (now.signalBindings ?? []).map((b) => [b.target, b.path, b.point, b.sample, b.frameId, b.port, b.subscriptionId]);
    const entered = [[rec.id, 'ADC_L_CAS_KTS', 'wire', 'update', row.path!.frameId, row.path!.port, valueOf(now, row).subscriptionId]];
    expect(mapping()).toEqual(entered);
    expect(cellAt(row, 'fsw').textContent).toContain('adc_in.cas_kt');

    const column = () => within(screen.getByRole('group', { name: 'Columns' })).getByRole('button', { name: 'Flight test' });
    fireEvent.click(column());
    expect(cellAt(row, rec.id)).toBeNull();
    expect(mapping()).toEqual(entered);
    fireEvent.click(column());
    expect(cellAt(row, rec.id).textContent).toContain('ADC_L_CAS_KTS');

    click('Save');
    const again = named(fromFiles(toFiles(saved)));
    cleanup();
    page(again);
    expect(now.targets!.find((t) => t.id === rec.id)).toMatchObject({ key: 'fti', name: 'Flight test', kind: 'observer' });
    expect(mapping().map((x) => x.slice(0, 5))).toEqual(entered.map((x) => x.slice(0, 5)));
    expect(cellAt(pathRows(now, 'FCC-A').find((r) => r.key === row.key)!, rec.id).textContent).toContain('ADC_L_CAS_KTS');
    click('Manage targets');
    expect(screen.getByRole('region', { name: 'Targets' }).textContent).toContain('Recorder · 1 signal binding');
  });
});

describe('a recorder channel that is renamed with its old name kept, against a released baseline', () => {
  it('reads an old flight and a new one, and leaves revision, checksum and approvals as they are', () => {
    const n = seeded();
    // Saved once, so that the ports have their IDs and a binding changes nothing in the design.
    const clean = named(fromFiles(toFiles(releasable())));
    const rec = made(addTarget(clean, { key: 'fti', name: 'FTI', kind: 'observer', names: 'target' }, n));
    const row = pathRows(rec.project, 'FCC-A').find((r) => r.signal.id === CAS)!;
    const bound = made(addBinding(rec.project, { target: rec.id, ...valueOf(rec.project, row), frameId: row.path!.frameId, port: row.path!.port, path: 'ADC_CAS_OLD', type: 'float32', unit: 'kt', point: 'wire', sample: 'update' }, n));
    let p = released(bound.project, '2.4');
    p = approve(p, candidateOf(p), p.approvals[0], 'R. Viewer', '2026-05-06T08:00:00Z').project;
    expect(approvalStates(p)[0].current).toBeDefined();
    const of = () => {
      const b = now.baselines.find((x) => x.label === '2.4')!;
      return { candidate: candidateOf(now), baseline: b, sum: checksum(b.snapshot!), approvals: approvalStates(now), records: now.approvalRecords, history: now.history, committed: now.committed };
    };

    page(p);
    const was = of();
    act(() => cellAt(row, rec.id).focus());
    const primary = screen.getByLabelText(new RegExp('^Primary name of ')) as HTMLInputElement;
    primary.focus();
    fireEvent.change(primary, { target: { value: 'ADC_CAS_NEW' } });
    fireEvent.keyDown(primary, { key: 'Enter' });
    click('Keep ADC_CAS_OLD as the first alternate name');
    expect(now.signalBindings!.map((b) => [b.path, b.alternates])).toEqual([['ADC_CAS_NEW', ['ADC_CAS_OLD']]]);

    const after = of();
    expect(after).toEqual(was);
    expect(after.sum).toBe(after.baseline.checksum);

    // The catalogue for the released design, with the names of today.
    const old = baselineProject(now, after.baseline)!;
    const { catalogue } = catalogueOf({ ...old, targets: now.targets, signalBindings: now.signalBindings }, rec.id);
    const found = (channels: string) => resolveNames(catalogue, readChannels(channels)).map((x) => x.found);
    expect(found('ADC_CAS_NEW')).toMatchObject([{ status: 'resolved', name: 'ADC_CAS_NEW', as: 'primary' }]);
    expect(found('ADC_CAS_OLD')).toMatchObject([{ status: 'resolved', name: 'ADC_CAS_OLD', as: 'alternate' }]);
    expect(Object.values(catalogue.names)[0].frame).toBe(row.path!.frameId);
  });
});

/* ---------- The regression case of the comment on #276 ---------- */

const [CAN, A429] = ['ICD-PHY-0001-F1', 'ICD-PHY-0009-F1'];
const CONFIG = 'ICD-CFG-900001';
const REC = 'ICD-TGT-100003';

/**
 * One publication of the airspeed by ADAHRS-L and one subscription of FCC-A: on CAN-A in frame 0x18F to CAN1, and on
 * A429-TX3 in label 206 to RX1.
 */
function twoPaths(): Project {
  const { records: _, ...air } = airData();
  const sample = sampleProject();
  const a429 = sample.buses.find((b) => b.name === 'A429-TX3')!;
  const label = sample.realizations.flatMap((r) => r.frames).find((f) => f.id === 'ICD-PHY-0302-F1')!;
  const { 'FCC-B': _b, ...roles } = air.roles['ICD-MSG-0001'];
  const can = air.realizations[0];
  const p = {
    ...air,
    buses: [...air.buses, a429],
    signals: air.signals.filter((s) => s.id === CAS).map((s) => ({ ...s, staleAfter: '100 ms', valueOnLoss: 'mark invalid' })),
    messages: air.messages.map((m) => ({ ...m, signalIds: [CAS] })),
    roles: { 'ICD-MSG-0001': roles },
    devices: air.devices.filter((d) => d.id !== 'FCC-B').map((d) => ({ ...d, ports: [...d.ports, d.id === 'FCC-A' ? { id: 'P2', name: 'RX1', bus: 'A429-TX3', role: 'Receiver' as const } : { id: 'P2', name: 'TX3', bus: 'A429-TX3', role: 'Transmitter' as const }] })),
    realizations: [
      { ...can, frames: [{ ...can.frames[0], address: '0x18F', signalIds: [CAS], layout: { ...can.frames[0].layout!, fields: can.frames[0].layout!.fields.slice(0, 1) } }] },
      { id: 'ICD-PHY-0009', messageId: 'ICD-MSG-0001', bus: 'A429-TX3', title: '', frames: [{ ...label, id: A429, signalIds: [CAS] }] },
    ],
    targets: [{ id: REC, key: 'fti', name: 'FTI', kind: 'observer' as const, names: 'target' as const, place: 3 }],
    configurations: [{ id: CONFIG, name: 'Bench', default: 'hardware' as const, lrus: { [ADL]: FSW, [FCCA]: FSW }, observers: [REC] }],
  } as Project;
  return { ...p, records: recordsBehind(p) };
}

const rowsOf = (p: Project, lru: string) => { const rows = pathRows(p, lru); return [CAN, A429].map((f) => rows.find((r) => r.path?.frameId === f)!); };

/** The names of the table, typed on the page: both rows of both LRUs, in the one configuration. */
function named2(sent = ['out.can', 'out.a429']): Project {
  let p = twoPaths();
  for (const [lru, fsw, fti] of [['ADAHRS-L', sent, undefined], ['FCC-A', ['can.cas', 'a429.cas'], ['CAS_CAN', 'CAS_429']]] as const) {
    page(p, lru);
    const rows = rowsOf(now, lru);
    expect(rows.map((r) => r.path!.bus)).toEqual(['CAN-A', 'A429-TX3']);
    for (const [i, row] of rows.entries()) {
      enterAt(row, 'fsw', fsw[i]);
      if (fti) enterAt(row, REC, fti[i]);
    }
    p = now;
    cleanup();
  }
  for (const [name, old] of [['CAS_CAN', 'OLD_CAS_CAN'], ['CAS_429', 'OLD_CAS_429']]) {
    p = made(changeBinding(p, p.signalBindings!.find((b) => b.path === name)!.id, { alternates: [old] })).project;
  }
  return p;
}

const variables = (p: Project) => p.mappings.map((m) => [m.device, m.variable, m.frameId, m.port ?? ''].join(' ')).sort();
const channels = (p: Project) => (p.signalBindings ?? []).map((b) => [b.path, b.alternates?.join(), b.frameId, b.port].join(' ')).sort();
const NAMED = [`ADAHRS-L out.a429 ${A429} `, `ADAHRS-L out.can ${CAN} `, `FCC-A a429.cas ${A429} P2`, `FCC-A can.cas ${CAN} P1`];
const CHANNELS = [`CAS_429 OLD_CAS_429 ${A429} P2`, `CAS_CAN OLD_CAS_CAN ${CAN} P1`];

const planOf = (p: Project) => {
  const { text } = connectionPlan(p, CONFIG);
  return { text, plan: JSON.parse(text), bytes: new TextEncoder().encode(simulationFiles(p)[0].make()) };
};
function ran(p: Project, table: string) {
  const { text, bytes } = planOf(p);
  const { file, plan } = readPlan(text, bytes);
  return runPlan(file, plan, readTable(`lru,variable,value\n${table}`));
}
type Run = ReturnType<typeof runPlan>;
/** Every value that a variable or a channel was given. */
const values = (list: { variable: string; value: unknown }[]) => Object.fromEntries([...new Set(list.map((x) => x.variable))].sort().map((v) => [v, [...new Set(list.filter((x) => x.variable === v).map((x) => Math.round(x.value as number)))]]));
const got = (r: Run) => ({ written: values(r.writes), recorded: values(r.records) });

describe('the same source and subscription on two physical paths', () => {
  it('has the fields of the table, one publication and one subscription', () => {
    const p = twoPaths();
    expect(p.records!.subscriptions).toHaveLength(1);
    expect(p.messages.map((m) => m.signalIds)).toEqual([[CAS]]);
    expect(p.realizations.map((r) => [r.bus, r.frames.map((f) => f.address ?? f.label)])).toEqual([['CAN-A', ['0x18F']], ['A429-TX3', ['0206']]]);
    expect(pathsOfLru(p, 'FCC-A').flatMap((x) => x.paths.map((y) => [y.bus, y.port]))).toEqual([['CAN-A', 'P1'], ['A429-TX3', 'P2']]);
  });

  it('is edited row by row in one configuration, and each variable and channel gets the value of its own path only', () => {
    const p = named2();
    expect(variables(p)).toEqual(NAMED);
    expect(channels(p)).toEqual(CHANNELS);
    // One row changed leaves the other.
    page(p);
    enterAt(rowsOf(now, 'FCC-A')[1], 'fsw', 'a429.other');
    expect(variables(now)).toEqual(NAMED.map((x) => x.replace('a429.cas', 'a429.other')));
    expect(channels(now)).toEqual(CHANNELS);
    cleanup();

    const table = 'ADAHRS-L,out.can,100\nADAHRS-L,out.a429,200';
    expect(got(ran(p, table))).toEqual({ written: { 'a429.cas': [200], 'can.cas': [100] }, recorded: { CAS_429: [200], CAS_CAN: [100] } });
    // Also where the recorder reads the variable inside FCC-A.
    const inside = { ...p, signalBindings: p.signalBindings!.map((b): SignalBinding => ({ ...b, point: 'variable' })) };
    expect(got(ran(inside, table)).recorded).toEqual({ CAS_429: [200], CAS_CAN: [100] });
  });

  it('reads a recording with only OLD_CAS_CAN on CAN, and says that A429 is missing', () => {
    const p = named2();
    const { catalogue } = catalogueOf(p, REC);
    const read = resolveNames(catalogue, readChannels('OLD_CAS_CAN'));
    const on = (frame: string) => read.find((x) => x.entry.frame === frame)!;
    expect(on(CAN).found).toMatchObject({ status: 'resolved', name: 'OLD_CAS_CAN', as: 'alternate' });
    expect(on(A429).found).toEqual({ status: 'missing', tried: ['CAS_429', 'OLD_CAS_429'] });
    expect([on(CAN).level, on(A429).level]).toEqual(['ok', 'error']);
    expect(read).toHaveLength(2);
  });

  it('lets one source variable serve both transmissions, or separate ones, and a second receiver adds no transmission', () => {
    const one = named2(['out.cas', 'out.cas']);
    expect(variables(one).slice(0, 2)).toEqual([`ADAHRS-L out.cas ${CAN} `, `ADAHRS-L out.cas ${A429} `]);
    const r = resolve(one, one, CONFIG);
    expect([r.ready, r.diagnostics.filter((d) => d.level === 'error')]).toEqual([true, []]);
    expect(got(ran(one, 'ADAHRS-L,out.cas,150')).written).toEqual({ 'a429.cas': [150], 'can.cas': [150] });

    const two = named2();
    expect(planOf(two).plan.frames.map((f: { frame: string }) => f.frame)).toEqual([CAN, A429]);

    // FCC-B joins the message and is wired to CAN-A only.
    const extra = { ...one, devices: [...one.devices, { ...one.devices.find((d) => d.id === 'FCC-A')!, id: 'FCC-B', uid: FCCB, title: 'FCC-B', ports: [{ id: 'P1', name: 'CAN1', bus: 'CAN-A' }] }] };
    const { records: _, ...rest } = extra;
    const wired = { ...rest, records: recordsBehind(rest as Project) } as Project;
    const more = fixPaths(subscribe(wired, [{ messageId: 'ICD-MSG-0001', device: 'FCC-B' }]), wired);
    expect(pathsOfLru(more, 'FCC-B').flatMap((x) => x.paths.map((y) => y.frameId))).toEqual([CAN]);
    const senders = (p: Project) => p.mappings.filter((m) => m.device === 'ADAHRS-L');
    expect(senders(more)).toEqual(senders(one));
    expect(pathRows(more, 'ADAHRS-L').map((x) => x.path!.frameId)).toEqual(pathRows(one, 'ADAHRS-L').map((x) => x.path!.frameId));
    const load = (p: Project) => p.buses.map((b) => busLoad(p, b));
    expect(load(more)).toEqual(load(one));
    // Both buses carry something, so that the figure that stays is a figure.
    expect(load(one).map((x) => [x.unassessed, x.bitsPerSecond > 0])).toEqual([[undefined, true], [undefined, true]]);
    const plan = planOf({ ...more, configurations: [{ ...more.configurations![0], lrus: { ...more.configurations![0].lrus, [FCCB]: FSW } }] }).plan;
    expect(plan.frames.map((f: { frame: string }) => f.frame)).toEqual([CAN, A429]);
    expect(plan.deliveries.map((d: { lru: string; frame: string }) => [d.lru, d.frame])).toEqual([[FCCA, CAN], [FCCA, A429], [FCCB, CAN]]);
  });

  it('keeps both identities through save and reopen, the CSV, the catalogue of names and the connection plan', () => {
    const p = named2();
    const again = reopened(p);
    expect(variables(again)).toEqual(NAMED);
    expect(channels(again)).toEqual(CHANNELS);

    for (const d of p.devices) {
      const read = readCsv(p, d.id, bindingsToCsv(p, d.id));
      expect([read.changes, read.refused]).toEqual([[], []]);
    }
    let empty: Project = { ...p, mappings: [], signalBindings: [] };
    for (const d of p.devices) empty = readCsv(empty, d.id, bindingsToCsv(p, d.id)).project;
    expect(variables(empty)).toEqual(NAMED);
    expect(channels(empty)).toEqual(CHANNELS);

    const names = Object.entries(catalogueOf(again, REC).catalogue.names);
    expect(names.map(([, e]) => [e.primary, e.alternates, e.frame, e.port]).sort()).toEqual([['CAS_429', ['OLD_CAS_429'], A429, 'P2'], ['CAS_CAN', ['OLD_CAS_CAN'], CAN, 'P1']]);

    const { plan, text } = planOf(again);
    expect(plan.variables.map((v: { path: string; frame: string; port?: string }) => [v.path, v.frame, v.port ?? ''].join(' ')).sort()).toEqual([`a429.cas ${A429} P2`, `can.cas ${CAN} P1`, `out.a429 ${A429} `, `out.can ${CAN} `]);
    // The plan records under the name of today, and each observation is the entry of the catalogue with the earlier ones.
    expect(plan.observations.map((o: { id: string; path: string; frame: string }) => [o.path, o.frame, names.find(([id]) => id === o.id)![1].alternates]).sort()).toEqual([['CAS_429', A429, ['OLD_CAS_429']], ['CAS_CAN', CAN, ['OLD_CAS_CAN']]]);
    expect(text).toBe(planOf(p).text);
  });

  it('leaves a single name from before unassigned where it has two paths', () => {
    const p = twoPaths();
    const s = sub(p);
    const old: Project = {
      ...p,
      mappings: [{ device: 'FCC-A', signalId: CAS, subscriptionId: s, variable: 'legacy', type: 'float32', requirement: '' }],
      signalBindings: [bind(REC, FCCA, CAS, 'LEGACY', { subscriptionId: s, point: 'wire', sample: 'update' })],
    };
    const again = reopened(old);
    expect([again.mappings, again.signalBindings!].map((x) => x.map((y) => [y.frameId, y.port]))).toEqual([[[undefined, undefined]], [[undefined, undefined]]]);
    const r = resolve(again, again, CONFIG);
    expect(r.variables.filter((v) => v.lru === FCCA)).toEqual([]);
    expect(r.observations).toEqual([]);
    // Both paths of flight software ask for it. For the recorder it is said once, since no path has to have a channel.
    expect(r.diagnostics.filter((d) => d.code === 'path-not-assigned' && d.lru === FCCA).map((d) => [d.target, d.level, d.frame])).toEqual([[REC, 'error', undefined], [FSW, 'error', CAN], [FSW, 'error', A429]]);
    expect(catalogueOf(again, REC)).toMatchObject({ unassigned: 1, catalogue: { names: {} } });
  });

  it('does not hand the names of a field that is removed to the path that stays', () => {
    const p = named2();
    for (const [gone, kept, stays] of [['ICD-PHY-0009', CAN, 'can.cas'], ['ICD-PHY-0001', A429, 'a429.cas']] as const) {
      const less = fixPaths(stopTransmitting(p, gone), p);
      expect(variables(less)).toEqual(NAMED);
      expect(channels(less)).toEqual(CHANNELS);
      const r = resolve(less, less, CONFIG);
      expect(r.variables.filter((v) => v.lru === FCCA).map((v) => [v.path, v.frame])).toEqual([[stays, kept]]);
      expect(r.observations.map((o) => [o.path, o.frame])).toEqual([[kept === CAN ? 'CAS_CAN' : 'CAS_429', kept]]);
      expect(r.diagnostics.filter((d) => d.code === 'set-aside').map((d) => d.frame)).not.toContain(kept);
      expect(r.diagnostics.filter((d) => d.code === 'set-aside').length).toBeGreaterThan(0);
    }
  });

  it('is told on the page that discretes have no rows', () => {
    page(twoPaths());
    expect(document.body.textContent).toContain('Discretes are not covered yet, and have no row here.');
  });
});
