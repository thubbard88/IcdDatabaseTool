import { describe, expect, it } from 'vitest';
import { recordsBehind } from '../src/storage/records';
import { addTarget } from '../src/webview/lib/bindings/edit';
import { bindingEffect } from '../src/webview/lib/bindings/follow';
import { cellsOf, runOf } from '../src/webview/lib/bindings/cells';
import { columnsOf } from '../src/webview/lib/bindings/columns';
import { bindingsToCsv, readCsv } from '../src/webview/lib/bindings/csv';
import { enterCell } from '../src/webview/lib/bindings/quickEntry';
import { connectionPlan } from '../src/webview/lib/bindings/plan/build';
import { resolve } from '../src/webview/lib/bindings/resolve';
import { valueRows } from '../src/webview/lib/bindings/rows';
import type { Configuration, Project, SignalBinding, Target } from '../src/webview/model/types';
import { ADC, ADL, airData, bind, BENCH, CAS, FCCA, FCCB, FSW, FTI, HIL, reference, SAT, sub, TARGETS } from './bindingsResolverFixture';
import { made } from './integrationFixture';

const TM = 'ICD-TGT-100004';
const LOG = 'ICD-TGT-100005';
const RECORDERS: Target[] = [
  { id: TM, key: 'tm', name: 'Telemetry', kind: 'observer', names: 'target', place: 6 },
  { id: LOG, key: 'log', name: 'Logger', kind: 'observer', names: 'target', place: 7 },
];

/** ADAHRS-L and ADAHRS-C send the airspeed to FCC-A, and all but the recorders is flight software. */
function setup() {
  const { project, data } = reference(airData({ sources: 2 }));
  const mappings = [
    ...project.mappings,
    { device: 'ADAHRS-L', signalId: SAT, variable: 'air.sat', type: 'float32', requirement: '' },
    { device: 'ADAHRS-C', signalId: CAS, variable: 'air.cas_c', type: 'float32', requirement: '' },
  ];
  const p: Project = { ...project, mappings, targets: [...TARGETS, ...RECORDERS], signalBindings: data.signalBindings };
  return p;
}
const wire = (target: string, lru: string, signal: string, path: string, more: Partial<SignalBinding> = {}) => bind(target, lru, signal, path, { point: 'wire', sample: 'update', ...more });
const inside = (target: string, lru: string, signal: string, path: string, more: Partial<SignalBinding> = {}) => bind(target, lru, signal, path, { point: 'variable', sample: { rateHz: 10 }, ...more });

const configuration = (observers: string[], more: Partial<Configuration> = {}): Configuration => ({ id: BENCH, name: 'Bench', default: 'hardware', lrus: { [ADL]: FSW, [ADC]: FSW }, observers, ...more });
const run = (p: Project, bindings: SignalBinding[], c: Configuration) => resolve({ ...p, signalBindings: undefined }, { targets: p.targets, signalBindings: bindings, configurations: [c] }, c.id);
const codes = (r: ReturnType<typeof run>) => r.diagnostics.filter((d) => d.observer).map((d) => `${d.code} ${d.level}`);

const THREE = () => [wire(FTI, ADL, CAS, 'ADC_L_CAS'), wire(FTI, ADC, CAS, 'ADC_R_CAS'), inside(TM, ADL, CAS, 'tm_cas'), wire(LOG, ADL, SAT, 'log_sat')];

describe('observers in the resolver', () => {
  it('turning one off changes no frame, no schedule and no other observation', () => {
    const p = setup();
    const three = THREE();
    const all = run(p, three, configuration([FTI, TM, LOG]));
    const without = run(p, three, configuration([TM, LOG]));
    for (const key of ['variables', 'frames', 'deliveries', 'external', 'lrus'] as const) expect(without[key]).toEqual(all[key]);
    expect(without.observations).toEqual(all.observations.filter((o) => o.target !== FTI));
    expect(all.observations.map((o) => o.path).sort()).toEqual(['ADC_L_CAS', 'ADC_R_CAS', 'log_sat', 'tm_cas']);
    expect([all.observersReady, without.observersReady, all.recording]).toEqual([true, true, [FTI, TM, LOG].sort()]);
  });

  it('keeps left and right airspeed apart, each with its frame, conversion and rate', () => {
    const r = run(setup(), THREE(), configuration([FTI, TM]));
    expect(r.observations.find((o) => o.path === 'ADC_R_CAS')).toMatchObject({ lru: ADC, frame: 'ICD-PHY-0002-F1', point: 'wire', sample: 'update' });
    expect(r.observations.find((o) => o.path === 'ADC_L_CAS')).toMatchObject({ lru: ADL, frame: 'ICD-PHY-0001-F1', fromIcd: { scale: 1, offset: 0 } });
    expect(r.observations.find((o) => o.path === 'tm_cas')!.reads).toMatchObject({ target: FSW, path: 'air.cas', toIcd: { scale: 1, offset: 0 } });
    // The ICD cannot show that a recorder is wired to a bus.
    expect(codes(r)).toEqual(['tap-not-shown not-checked', 'tap-not-shown not-checked']);
  });

  it('reads nothing inside real hardware, and refuses one name for two values', () => {
    const p = setup();
    const c = configuration([FTI], { lrus: {} });
    const r = run(p, [inside(FTI, ADL, CAS, 'x'), wire(FTI, ADC, CAS, 'y')], c);
    expect(codes(r)).toEqual(['no-read-path error', 'tap-not-shown not-checked']);
    expect([r.observations.map((o) => o.path), r.observersReady, r.ready]).toEqual([['y'], false, true]);
    // Also an earlier name counts.
    const twice = run(p, [wire(FTI, ADL, CAS, 'SAME'), wire(FTI, ADC, CAS, 'NEW', { alternates: ['SAME'] })], configuration([FTI]));
    expect(codes(twice).filter((x) => x.startsWith('channel'))).toEqual(['channel-twice error', 'channel-twice error']);
    expect(twice.observersReady).toBe(false);
  });

  it('cannot make a connection ready, and cannot stand in for a publisher that is off', () => {
    const p = setup();
    const connected = run(p, [], configuration([], { default: FSW, lrus: {} }));
    const watched = run(p, [wire(FTI, FCCA, CAS, 'z', { subscriptionId: sub(p) })], configuration([FTI], { default: FSW, lrus: {} }));
    expect(watched.ready).toBe(connected.ready);
    expect(watched.diagnostics.filter((d) => !d.observer)).toEqual(connected.diagnostics);
    for (const point of [wire, inside]) {
      const off = run(p, [point(FTI, FCCA, CAS, 'z', { subscriptionId: sub(p) })], configuration([FTI], { lrus: { [ADL]: 'off', [FCCA]: FSW } }));
      expect(codes(off)).toEqual(['observer-no-source error']);
      expect([off.observations, off.observersReady]).toEqual([[], false]);
      // Its source is reported to the connections as it is without the recorder.
      expect(off.diagnostics.some((d) => d.code === 'source-off' && !d.observer)).toBe(true);
    }
  });

  it('says that a sender that is off, a missing name and a software without it leave nothing to record', () => {
    const p = setup();
    const one = (b: SignalBinding, c = configuration([FTI])) => codes(run(p, [b], c));
    expect(one(wire(FTI, ADL, CAS, 'x'), configuration([FTI], { lrus: { [ADL]: 'off' } }))).toEqual(['observer-no-source error']);
    expect(one(inside(FTI, FCCB, SAT, 'x', { subscriptionId: sub(p, 'FCC-B') }), configuration([FTI], { lrus: { [ADL]: FSW, [FCCB]: HIL } }))).toEqual(['observer-no-source error']);
    expect(one(inside(FTI, ADL, CAS, 'x', { optional: true }), configuration([FTI], { lrus: {} }))).toEqual(['no-read-path warning']);
    expect(run(p, [inside(FTI, ADL, CAS, 'x', { optional: true })], configuration([FTI], { lrus: {} })).observersReady).toBe(true);
    expect(one(wire(FTI, ADL, CAS, 'x', { sample: { rateHz: 100 } }))).toEqual(['faster-than-source note', 'tap-not-shown not-checked']);
    expect(one(wire(FTI, ADL, CAS, 'x', { unit: 'ft' }))).toContain('unit-incompatible error');
    expect(one(wire(FTI, ADL, CAS, 'x'), configuration([TM, 'ICD-TGT-999999'])).sort()).toEqual(['target-gone error']);
  });

  it('writes the observations into the plan, which stays of format 1', () => {
    const p = { ...setup(), signalBindings: THREE(), configurations: [configuration([FTI, TM])] };
    const { plan } = connectionPlan(p, BENCH);
    expect([plan.formatVersion, plan.observersReady, plan.observations.length]).toEqual([1, true, 3]);
    expect(plan.observations.find((o) => o.path === 'tm_cas')).toMatchObject({ fromIcd: { scale: 1, offset: 0, basis: 'units' }, reads: { path: 'air.cas', toIcd: { basis: 'units' } } });
  });
});

/** The airspeed also goes by a second bus, so a recorder has two paths. */
function twoPaths(): Project {
  const p = setup();
  const second = { ...p.buses[0], id: 'ICD-BUS-0099', name: 'CAN-B' };
  const realization = p.realizations[0];
  const made2 = {
    ...p, records: undefined, buses: [...p.buses, second],
    devices: p.devices.map((d) => ({ ...d, ports: [...d.ports, { id: 'P2', name: 'CAN2', bus: 'CAN-B' }] })),
    realizations: [...p.realizations, { ...realization, id: 'ICD-PHY-0009', bus: 'CAN-B', frames: realization.frames.map((f) => ({ ...f, id: 'ICD-PHY-0009-F1' })) }],
  } as Project;
  return { ...made2, records: recordsBehind(made2) };
}

describe('a recorder and edits of the design', () => {
  it('asks for a path, keeps the one chosen, and offers those that remain when its frame is deleted', () => {
    const p = twoPaths();
    const b = wire(FTI, ADL, CAS, 'ADC_L_CAS', { alternates: ['OLD'] });
    expect(codes(run(p, [b], configuration([FTI])))).toEqual(['path-not-chosen error']);
    const chosen = { ...b, via: 'ICD-PHY-0009' };
    expect(run(p, [chosen], configuration([FTI])).observations).toMatchObject([{ frame: 'ICD-PHY-0009-F1', bus: 'ICD-BUS-0099' }]);

    const before = { ...p, signalBindings: [chosen] };
    const after = { ...before, records: undefined, realizations: before.realizations.filter((r) => r.id !== 'ICD-PHY-0009') };
    expect(bindingEffect(before, after)).toEqual(['1 signal binding in 1 target will lose the path it is recorded from: Recorder 1. It is kept, and asks for another path.']);
    const gone = run(after, [chosen], configuration([FTI]));
    expect(codes(gone)).toEqual(['via-gone error']);
    expect(gone.observations).toEqual([]);
    // With a configuration and without one the cell says so, and offers the path that remains.
    for (const at of [undefined, runOf(gone, ADL)]) {
      const rows = valueRows(after, 'ADAHRS-L');
      const columns = columnsOf(after);
      const row = rows.find((r) => r.signal.id === CAS)!;
      const cell = cellsOf(after, 'ADAHRS-L', rows, columns, at).get(row.key)![columns.findIndex((c) => c.target === FTI)];
      expect(cell).toMatchObject({ state: 'problem', note: 'its path is gone', vias: [{ id: 'ICD-PHY-0001', text: 'CAN-A · ICD-PHY-0001-F1' }] });
    }
  });
});

describe('making the binding of a recorder', () => {
  const p = () => ({ ...setup(), signalBindings: undefined });

  it('by typing in its cell, and by its key in another cell', () => {
    const q = p();
    const columns = columnsOf(q);
    const row = valueRows(q, 'ADAHRS-L').find((r) => r.signal.id === CAS)!;
    for (const [column, text] of [[FTI, 'CAS_REC'], ['fsw', 'fti:CAS_REC']]) {
      const entry = enterCell(q, columns, row, columns.find((c) => c.key === column)!, text);
      expect(entry.project!.signalBindings).toMatchObject([{ target: FTI, path: 'CAS_REC', point: 'wire', sample: 'update' }]);
    }
  });

  it('from a CSV, which keeps the earlier names', () => {
    const q = p();
    const csv = `${bindingsToCsv(q, 'ADAHRS-L').split('\n')[0]}\nADAHRS-L,${CAS},x,,fti,value,ADC_L_CAS_KTS,float32,kt,,ADAHRS_L_CAS_KT; ADC1_CAS`;
    const read = readCsv(q, 'ADAHRS-L', csv);
    expect(read.refused).toEqual([]);
    expect(read.project.signalBindings).toMatchObject([{ target: FTI, path: 'ADC_L_CAS_KTS', point: 'wire', sample: 'update', alternates: ['ADAHRS_L_CAS_KT', 'ADC1_CAS'] }]);
  });

  it('a recorder can be added as a target', () => {
    const at = made(addTarget(setup(), { key: 'rec', name: 'Rec', kind: 'observer', names: 'target' }));
    expect(columnsOf(at.project).map((c) => c.name)).toContain('Rec');
  });
});
