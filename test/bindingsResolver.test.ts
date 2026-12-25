import { describe, expect, it } from 'vitest';
import { recordsBehind } from '../src/storage/records';
import type { Integration } from '../src/webview/lib/bindings/data';
import { RANGE_ROUNDING, resolve, type Code, type Resolved } from '../src/webview/lib/bindings/resolve';
import { convert } from '../src/webview/lib/bindings/resolve/convert';
import { redundantExample } from '../src/webview/model/sampleRedundant';
import type { Configuration, Project, SignalBinding, Signal } from '../src/webview/model/types';
import { A, analogProject, editChannel } from './analogFixture';
import { ADC, ADL, ADR, AIRCRAFT, airData, BENCH, bind, CAS, configurations, DESKTOP, FCCA, FCCB, FSW, FTI, HIL, reference, SAT, SIL, SIMU, sub, TARGETS } from './bindingsResolverFixture';

const KNOT = 1852 / 3600;
const of = (r: Resolved, code: Code) => r.diagnostics.filter((d) => d.code === code);
const errors = (r: Resolved) => r.diagnostics.filter((d) => d.level === 'error');
/** A design changed, with the records worked out anew. */
const redo = (p: Project, change: (q: Project) => Project): Project => { const { records: _, ...rest } = p; const q = change(rest as Project); return { ...q, records: recordsBehind(q) }; };
const config = (lrus: Record<string, string>, more: Partial<Configuration> = {}): Configuration => ({ id: 'ICD-CFG-9', name: 'Test', default: 'hardware', lrus, ...more });
const data = (lrus: Record<string, string>, signalBindings: SignalBinding[] = [], more: Partial<Configuration> = {}): Integration => ({ targets: TARGETS, signalBindings, configurations: [config(lrus, more)] });
const run = (p: Project, d: Integration) => resolve(p, d, 'ICD-CFG-9');
/** ADAHRS-L on the bench, with the given bindings. */
const bench = (signalBindings: SignalBinding[], p = airData()) => run(p, data({ [ADL]: HIL }, signalBindings));
const cas = (more: Partial<SignalBinding> = {}) => bind(HIL, ADL, CAS, 'CAS', more);
const sat = (more: Partial<SignalBinding> = {}) => bind(HIL, ADL, SAT, 'SAT', more);

describe('the three configurations of issue #276', () => {
  const { project, data: d } = reference(airData());
  const reads = (r: Resolved) => r.variables.filter((v) => v.access === 'read').map((v) => `${v.lru} ${v.path}`);
  const writes = (r: Resolved) => r.variables.filter((v) => v.access === 'write').map((v) => `${v.lru} ${v.path}`);

  it('Desktop SIL reads the model, and writes the flight software of FCC-A', () => {
    const r = resolve(project, d, DESKTOP);
    expect(reads(r)).toEqual([`${ADL} model.cas_mps`, `${ADL} model.sat_k`]);
    expect(writes(r)).toEqual([`${FCCA} calibratedAirspeed_mps`, `${FCCA} staticAirTemp`]);
    const [c, t] = r.variables;
    // 1 kt is 1852 m in 3600 s. °C is K less 273.15.
    expect(c.toIcd!.scale).toBeCloseTo(3600 / 1852, 12);
    expect(c.toIcd!.offset).toBe(0);
    expect(t.toIcd!.scale).toBe(1);
    expect(t.toIcd!.offset).toBeCloseTo(-273.15, 10);
    expect(r.deliveries.find((x) => x.lru === FCCA)!.writes.map((w) => w.variable)).toEqual([`${FSW}/${FCCA}/${CAS}/${sub(project)}/ICD-PHY-0001-F1/P1`, `${FSW}/${FCCA}/${SAT}/${sub(project)}/ICD-PHY-0001-F1/P1`]);
    expect(errors(r)).toEqual([]);
    expect(r.ready).toBe(true);
  });
  it('HIL bench 01 reads the bench and writes nothing at FCC-A, which has an external connection', () => {
    const r = resolve(project, d, BENCH);
    expect(reads(r)).toEqual([`${ADL} ADAHRS_L_CAS`]);
    expect(writes(r)).toEqual([]);
    expect(r.external.find((x) => x.lru === FCCA)).toEqual({ lru: FCCA, port: 'P1', bus: 'ICD-BUS-0001', direction: 'receives', frames: ['ICD-PHY-0001-F1'] });
    expect(r.deliveries.find((x) => x.lru === FCCA)).toMatchObject({ writes: [], external: true, physical: false });
    expect(of(r, 'unbound')).toMatchObject([{ level: 'error', record: SAT, lru: ADL, signal: SAT, target: HIL }]);
    expect(r.ready).toBe(false);
  });
  it('Aircraft is the wiring alone', () => {
    const r = resolve(project, d, AIRCRAFT);
    expect([r.variables, r.frames]).toEqual([[], []]);
    expect(r.deliveries.map((x) => [x.lru, x.physical])).toEqual([[FCCA, true], [FCCB, true]]);
    expect(r.external.map((x) => `${x.lru} ${x.direction}`)).toEqual([`${ADL} sends`, `${FCCA} receives`, `${FCCB} receives`]);
    expect(r.diagnostics).toEqual([]);
    expect(r.ready).toBe(true);
  });
  it('sends a frame once, with what fills each field, however many receive it', () => {
    const r = resolve(project, d, DESKTOP);
    expect(r.frames).toEqual([{
      transmission: 'ICD-PHY-0001', frame: 'ICD-PHY-0001-F1', lru: ADL, bus: 'ICD-BUS-0001', ports: ['P1'],
      fields: [{ signal: CAS, variable: r.variables[0].id }, { signal: SAT, variable: r.variables[1].id }],
    }]);
    expect(r.deliveries).toHaveLength(2);
  });
  it('is the same whatever the order of the files', () => {
    const turn = <T,>(x: T[]) => [...x].reverse();
    const other = redo(project, (p) => ({ ...p, devices: turn(p.devices), signals: turn(p.signals), messages: turn(p.messages), realizations: turn(p.realizations), mappings: turn(p.mappings) }));
    const dup = { ...d, signalBindings: [...d.signalBindings!, bind(SIL, ADL, CAS, 'again')] };
    const turned = { targets: turn(dup.targets!), signalBindings: turn(dup.signalBindings), configurations: turn(dup.configurations!) };
    for (const c of configurations()) expect(JSON.stringify(resolve(other, turned, c.id))).toBe(JSON.stringify(resolve(project, dup, c.id)));
  });
  it('reads a flight software variable as the ICD unit, and Simulation by its old name', () => {
    const p = airData({ mappings: [{ device: 'ADAHRS-L', signalId: CAS, variable: 'air.cas', type: 'float32', requirement: '', simulation: 'sim/cas' }] });
    const flight = run(p, data({ [ADL]: FSW })).variables[0];
    expect(flight).toMatchObject({ id: `${FSW}/${ADL}/${CAS}/ICD-PHY-0001-F1`, frame: 'ICD-PHY-0001-F1', path: 'air.cas', unit: 'kt', icdUnit: 'kt', toIcd: { scale: 1, offset: 0 }, basis: 'units' });
    const simulation = run(p, data({ [ADL]: SIMU }));
    expect(simulation.variables[0]).toMatchObject({ path: 'sim/cas', toIcd: { scale: 1, offset: 0 }, basis: 'units' });
    expect(simulation.diagnostics.map((x) => x.code)).toEqual(['unbound']);
  });
});

describe('conversions', () => {
  const at = (unit: string, extra: Partial<SignalBinding> = {}) => {
    const p = airData();
    return run(p, data({ [FCCA]: HIL }, [bind(HIL, FCCA, SAT, 'sat', { unit, subscriptionId: sub(p), ...extra })]));
  };
  it('gives a receiver the inverse', () => {
    // °C = (°F − 32) × 5/9, so °F = °C × 1.8 + 32.
    const v = at('°F').variables[0];
    expect(v.fromIcd!.scale).toBeCloseTo(1.8, 12);
    expect(v.fromIcd!.offset).toBeCloseTo(32, 10);
    expect(v.toIcd).toBeUndefined();
    const p = airData();
    const speed = run(p, data({ [FCCA]: HIL }, [bind(HIL, FCCA, CAS, 'cas', { unit: 'm/s', subscriptionId: sub(p) })])).variables[0];
    expect(speed.fromIcd!.scale).toBeCloseTo(KNOT, 12);
  });
  it('takes a stated conversion over the units', () => {
    // ICD = variable × 0.5 + 10, so variable = ICD × 2 − 20.
    expect(at('counts', { conversion: { scale: 0.5, offset: 10 } }).variables[0]).toMatchObject({ basis: 'stated', fromIcd: { scale: 2, offset: -20 } });
  });
  it('needs no unit for a boolean', () => {
    const made = convert({ id: 's', name: 's', type: 'bool' }, { path: 'a', type: 'boolean' }, 'binding');
    expect([made.basis, made.problems]).toEqual(['none', []]);
  });
});

describe('the range and the type', () => {
  const signal = (min: number, max: number): Signal => ({ id: 's', name: 's', type: 'float', min, max });
  const codes = (s: Signal, type: string) => convert(s, { path: 'a', type, conversion: { scale: 1, offset: 0 } }, 'binding').problems.map((x) => x.code);
  it(`allows for the rounding of a computed bound, ${RANGE_ROUNDING} of it, and no more`, () => {
    expect(codes(signal(0, 65535.0000001), 'uint16')).toEqual([]);
    expect(codes(signal(0, 65535.001), 'uint16')).toEqual(['range-too-small']);
    expect(codes(signal(-1e-10, 65535), 'uint16')).toEqual([]);
    expect(codes(signal(-0.001, 65535), 'uint16')).toEqual(['range-too-small']);
    expect(codes(signal(-32768.0000001, 32767.0000001), 'int16')).toEqual([]);
    expect(codes(signal(-32768.001, 0), 'int16')).toEqual(['range-too-small']);
  });
  it('converts the range before it asks whether it fits', () => {
    // 0 to 450 kt is 0 to 231.5 m/s, and in ft/min 0 to 45 577.
    const s = signal(0, 450);
    const type = (unit: string) => convert({ ...s, unit: 'kt' }, { path: 'a', unit, type: 'uint8' }, 'binding').problems.map((x) => x.code);
    expect(type('m/s')).toEqual([]);
    expect(type('kt')).toEqual(['range-too-small']);
    expect(type('ft/min')).toEqual(['range-too-small']);
  });
  it('says so for an integer whose signal has no range, and not for a float', () => {
    const s: Signal = { id: 's', name: 's', type: 'uint' };
    expect(codes(s, 'uint8')).toEqual(['type-not-checked']);
    expect(codes(s, 'float32')).toEqual([]);
  });
});

describe('each diagnostic', () => {
  const one = (r: Resolved, code: Code, level: string) => {
    expect(of(r, code).map((d) => d.level), JSON.stringify(r.diagnostics, null, 1)).toContain(level);
    expect(of(r, code)[0].message).toMatch(/\.$/);
    return of(r, code)[0];
  };
  const p = airData();

  it('configuration-gone', () => {
    const r = resolve(p, data({}), 'ICD-CFG-0');
    one(r, 'configuration-gone', 'error');
    expect([r.ready, r.frames, r.lrus]).toEqual([false, [], []]);
  });
  it('lru-gone', () => expect(one(run(p, data({ 'ICD-DEV-0099': 'off' })), 'lru-gone', 'warning')).toMatchObject({ lru: 'ICD-DEV-0099' }));
  it('target-gone, said once and not for every value', () => {
    const r = run(p, data({ [ADL]: 'ICD-TGT-999999' }));
    one(r, 'target-gone', 'error');
    expect(r.diagnostics).toHaveLength(1);
  });
  it('target-gone for a binding whose target is not there', () => one(run(p, data({}, [bind('ICD-TGT-5', ADL, CAS, 'x')])), 'target-gone', 'warning'));
  it('target-retired, whose bindings are still used', () => {
    const r = run(p, { ...data({ [ADL]: HIL }, [cas(), sat()]), targets: TARGETS.map((t) => (t.id === HIL ? { ...t, retired: true } : t)) });
    one(r, 'target-retired', 'warning');
    expect([r.variables.length, r.ready]).toEqual([2, true]);
  });
  it('target-is-observer', () => one(run(p, data({ [ADL]: FTI })), 'target-is-observer', 'error'));
  it('no-publisher', () => {
    const q = redo(p, (x) => ({ ...x, roles: { 'ICD-MSG-0001': { 'FCC-A': 'S' } } }));
    one(run(q, data({})), 'no-publisher', 'error');
  });
  it('publisher-not-settled', () => {
    const q = redo(p, (x) => ({ ...x, roles: { 'ICD-MSG-0001': { ...x.roles['ICD-MSG-0001'], 'FCC-B': 'P' } } }));
    one(run(q, data({})), 'publisher-not-settled', 'error');
  });
  it('no-path where no frame carries the value', () => {
    const q = redo(p, (x) => ({ ...x, realizations: x.realizations.map((r) => ({ ...r, frames: r.frames.map((f) => ({ ...f, signalIds: [CAS] })) })) }));
    const r = run(q, data({}));
    expect(one(r, 'no-path', 'error')).toMatchObject({ lru: FCCA, signal: SAT, subscription: sub(q) });
    expect(of(r, 'no-path').map((d) => d.signal)).toEqual([SAT, SAT]);
  });
  describe('two publishers, of which the configuration turns one off', () => {
    const two = airData({ sources: 2 });
    // ADAHRS-L and ADAHRS-C both publish the first message.
    const q = redo(two, (x) => ({ ...x, realizations: x.realizations.slice(0, 1), messages: x.messages.slice(0, 1), roles: { 'ICD-MSG-0001': { 'ADAHRS-L': 'P', 'ADAHRS-C': 'P', 'FCC-A': 'S' } } }));

    it('settles the route, and plans and names the one that is left alone', () => {
      for (const [off, taken] of [[ADC, ADL], [ADL, ADC]]) {
        const r = run(q, data({ [ADL]: HIL, [ADC]: HIL, [off]: 'off' }, [bind(HIL, taken, CAS, 'CAS'), bind(HIL, taken, SAT, 'SAT')]));
        expect([of(r, 'publisher-not-settled'), of(r, 'source-off'), r.ready]).toEqual([[], [], true]);
        expect(r.frames.map((f) => f.lru)).toEqual([taken]);
        expect(new Set(r.deliveries.map((x) => x.publisher))).toEqual(new Set([taken]));
      }
      const wired = run(q, data({ [ADC]: 'off' }));
      expect(wired.external.filter((e) => e.direction === 'sends').map((e) => e.lru)).toEqual([ADL]);
      expect([wired.ready, wired.deliveries[0].publisher]).toEqual([true, ADL]);
    });
    it('is the error with both on, and source-off with both off', () => {
      const both = run(q, data({}));
      expect(one(both, 'publisher-not-settled', 'error').message).toContain('which ADAHRS-C and ADAHRS-L publish');
      expect(both.deliveries.map((x) => x.publisher)).toEqual(both.deliveries.map(() => undefined));
      const none = run(q, data({ [ADL]: 'off', [ADC]: 'off' }));
      expect([of(none, 'publisher-not-settled'), of(none, 'source-off').length, none.deliveries]).toEqual([[], 2, []]);
    });
    it('names those that are on, where two of three are', () => {
      const three = redo(airData({ sources: 3 }), (x) => ({ ...x, roles: { ...x.roles, 'ICD-MSG-0001': { 'ADAHRS-L': 'P', 'ADAHRS-C': 'P', 'ADAHRS-R': 'P', 'FCC-A': 'S' } } }));
      const message = of(run(three, data({ [ADR]: 'off' })), 'publisher-not-settled')[0].message;
      expect(message).toContain('which ADAHRS-C and ADAHRS-L publish');
    });
  });
  it('source-off', () => expect(one(run(p, data({ [ADL]: 'off' })), 'source-off', 'error')).toMatchObject({ lru: FCCA }));
  it('unbound', () => one(bench([cas()]), 'unbound', 'error'));
  it('duplicate-binding, and the lowest ID counts', () => {
    const first = cas();
    const r = bench([cas({ path: 'other' }), sat(), first].reverse());
    one(r, 'duplicate-binding', 'error');
    expect(r.variables[0].id).toBe(first.id);
  });
  it('source-not-named', () => {
    const q = airData({ sources: 2 });
    const two = redo(q, (x) => ({ ...x, mappings: [{ device: 'FCC-A', signalId: CAS, variable: 'cas', type: 'float32', requirement: '' }] }));
    // The same definition from two LRUs, as the records of a project with redundant LRUs have it.
    const records = two.records!;
    const shared = { ...two, records: { ...records, messages: records.messages.map((m) => ({ ...m, definition: records.messages[0].definition })) } };
    one(run(shared, data({ [FCCA]: FSW })), 'source-not-named', 'warning');
    one(run(p, data({}, [bind(HIL, FCCA, CAS, 'x')])), 'source-not-named', 'warning');
  });
  it('path-empty', () => one(bench([cas({ path: ' ' }), sat()]), 'path-empty', 'error'));
  it('type-not-checked', () => {
    one(bench([cas({ type: 'Airspeed_T' }), sat()]), 'type-not-checked', 'not-checked');
    const r = bench([cas({ type: undefined }), sat()]);
    one(r, 'type-not-checked', 'not-checked');
    expect(r.ready).toBe(true);
  });
  it('type-mismatch', () => {
    const q = { ...p, signals: p.signals.map((s) => (s.id === CAS ? { ...s, type: 'enum' as const } : s)) };
    one(bench([cas(), sat()], q), 'type-mismatch', 'error');
  });
  it('range-too-small', () => one(bench([cas({ type: 'int8' }), sat()]), 'range-too-small', 'error'));
  it('unit-not-stated', () => {
    const r = bench([cas({ unit: undefined }), sat()]);
    one(r, 'unit-not-stated', 'not-checked');
    expect(r.variables[0]).toMatchObject({ basis: 'assumed', toIcd: { scale: 1, offset: 0 } });
  });
  it('unit-unknown', () => {
    const r = bench([cas({ unit: 'furlong/fortnight' }), sat()]);
    one(r, 'unit-unknown', 'error');
    expect(r.variables[0].toIcd).toBeUndefined();
  });
  it('unit-incompatible', () => {
    one(bench([cas({ unit: 'ft' }), sat()]), 'unit-incompatible', 'error');
    one(bench([cas({ conversion: { scale: 0, offset: 1 } }), sat()]), 'unit-incompatible', 'error');
  });
  it('read-and-written', () => {
    const r = run(p, data({ [ADL]: HIL, [FCCA]: HIL }, [cas(), sat(), bind(HIL, FCCA, CAS, 'CAS', { subscriptionId: sub(p) }), bind(HIL, FCCA, SAT, 'in', { subscriptionId: sub(p) })]));
    one(r, 'read-and-written', 'warning');
    expect(r.ready).toBe(true);
    expect(of(r, 'read-and-written').map((d) => d.lru)).toEqual([ADL, FCCA]);
  });
  it('a path is once in each LRU where the target says so', () => {
    const r = run(p, data({ [ADL]: SIL, [FCCA]: SIL }, [bind(SIL, ADL, CAS, 'CAS'), bind(SIL, ADL, SAT, 'SAT'), bind(SIL, FCCA, CAS, 'CAS', { subscriptionId: sub(p) }), bind(SIL, FCCA, SAT, 'in', { subscriptionId: sub(p) })]));
    expect(of(r, 'read-and-written')).toEqual([]);
  });
  it('frame-not-received', () => {
    const r = run(p, data({ [ADL]: HIL, [FCCA]: 'off', [FCCB]: 'off' }, [cas()]));
    expect(one(r, 'frame-not-received', 'note')).toMatchObject({ record: 'ICD-PHY-0001-F1', lru: ADL });
    expect([r.frames, r.deliveries, r.variables, r.ready]).toEqual([[], [], [], true]);
  });
  it('unbound at each of several paths, with the path', () => {
    const q = redo(p, (x) => ({
      ...x, buses: [...x.buses, { ...x.buses[0], id: 'ICD-BUS-0002', name: 'CAN-B' }],
      devices: x.devices.map((d) => ({ ...d, ports: [...d.ports, { id: 'P2', name: 'CAN2', bus: 'CAN-B' }] })),
      realizations: [...x.realizations, { ...x.realizations[0], id: 'ICD-PHY-0009', bus: 'CAN-B', frames: [{ ...x.realizations[0].frames[0], id: 'ICD-PHY-0009-F1' }] }],
    }));
    const r = run(q, data({ [FCCA]: HIL }));
    expect(of(r, 'unbound').filter((d) => d.signal === CAS)).toMatchObject([{ frame: 'ICD-PHY-0001-F1', port: 'P1' }, { frame: 'ICD-PHY-0009-F1', port: 'P2' }]);
    expect(of(r, 'unbound').filter((d) => d.signal === CAS)[1].message).toBe('FCC-A receives [Calibrated Airspeed] in ICD-PHY-0009-F1 on CAN-B at CAN2, and Bench HIL has no name for it there. Enter one.');
    expect(r.deliveries).toHaveLength(4);
  });
  it('analog-not-encoded', () => {
    const q = analogProject();
    const r = resolve(q, { configurations: [config({}, { default: FSW })] }, 'ICD-CFG-9');
    // The plan holds the scaling, so a channel that states one is nothing to warn of.
    expect(of(r, 'analog-not-encoded')).toEqual([]);
    expect(r.frames.filter((f) => f.channel).every((f) => f.scaling)).toBe(true);
    const bare = redo(q, (p) => editChannel(p, A, ({ scaling: _, ...c }) => c));
    const found = of(resolve(bare, { configurations: [config({}, { default: FSW })] }, 'ICD-CFG-9'), 'analog-not-encoded');
    expect([...new Set(found.map((d) => `${d.level} ${d.record}`))]).toEqual([`warning ${A}`]);
  });
  it('frame-not-encoded, once for each frame that software sends or receives, and it stays ready', () => {
    const q = redo(p, (x) => ({ ...x, buses: x.buses.map((b) => ({ ...b, protocol: 'Ethernet' as const })) }));
    const both = data({ [ADL]: HIL, [FCCA]: FSW, [FCCB]: FSW }, [cas(), sat()]);
    const r = run(q, both);
    expect(of(r, 'frame-not-encoded')).toMatchObject([{ level: 'warning', record: 'ICD-PHY-0001-F1', lru: ADL }]);
    expect(of(r, 'frame-not-encoded')[0].message).toContain('Encodings are described for CAN, CAN FD and ARINC 429 only. Take its layout from the Messages screen.');
    // Received alone in software it is said too, and between real hardware not at all.
    expect(of(run(q, data({ [FCCA]: FSW })), 'frame-not-encoded')).toMatchObject([{ lru: FCCA }]);
    expect(of(run(q, data({})), 'frame-not-encoded')).toEqual([]);
    const mapped = redo(q, (x) => ({ ...x, mappings: [CAS, SAT].flatMap((signalId) => ['FCC-A', 'FCC-B'].map((device) => ({ device, signalId, variable: `${device}.${signalId}`, type: 'float32', requirement: '' }))) }));
    const whole = run(mapped, both);
    expect([errors(whole), whole.ready, of(whole, 'frame-not-encoded').length]).toEqual([[], true, 1]);
  });
  it('set-aside, with the reason', () => {
    const r = run(p, data({}, [
      bind(HIL, 'ICD-DEV-0099', CAS, 'a'), bind(HIL, ADL, 'ICD-SIG-9999', 'b'), bind(HIL, FCCA, CAS, 'c', { subscriptionId: 'ICD-SUB-9' }),
      bind(HIL, FCCB, CAS, 'd', { subscriptionId: sub(p) }), bind(HIL, FCCB, 'ICD-SIG-0611', 'fine', { subscriptionId: sub(p, 'FCC-B') }),
    ]));
    expect(of(r, 'set-aside').map((d) => [d.lru, d.reason, d.level])).toEqual([
      [FCCA, 'subscription-gone', 'warning'], [FCCB, 'subscription-gone', 'warning'], [ADL, 'signal-gone', 'warning'], ['ICD-DEV-0099', 'lru-gone', 'warning'],
    ].sort((a, b) => (a[0]! < b[0]! ? -1 : 1)));
    const q = redo(p, (x) => ({ ...x, messages: x.messages.map((m) => ({ ...m, signalIds: [CAS] })) }));
    const gone = run(q, data({}, [sat(), bind(HIL, FCCA, SAT, 'e', { subscriptionId: sub(q) })]));
    expect(of(gone, 'set-aside').map((d) => d.reason)).toEqual(['not-sent', 'not-received']);
  });
});

describe('three sources to one FCC', () => {
  const p = airData({ sources: 3 });
  const from = (n: number, path: string) => bind(HIL, FCCA, CAS, path, { subscriptionId: sub(p, 'FCC-A', n) });
  const temp = bind(HIL, FCCA, SAT, 'sat', { subscriptionId: sub(p) });
  const own = [from(1, 'cas_l'), from(2, 'cas_c'), from(3, 'cas_r'), temp];

  it('are three values and three variables', () => {
    const r = run(p, data({ [FCCA]: HIL }, own));
    expect(r.variables.map((v) => v.path)).toEqual(['cas_l', 'cas_c', 'cas_r', 'sat']);
    expect(r.ready).toBe(true);
  });
  it('report the value of a source that is off alone, and the others do not cover it', () => {
    const r = run(p, data({ [FCCA]: HIL, [ADC]: 'off' }, own));
    expect(errors(r)).toMatchObject([{ code: 'source-off', lru: FCCA, signal: CAS, subscription: sub(p, 'FCC-A', 2) }]);
    expect(r.variables.map((v) => v.path)).toEqual(['cas_l', 'cas_r', 'sat']);
    expect(r.deliveries.filter((x) => x.lru === FCCA).map((x) => x.transmission)).toEqual(['ICD-PHY-0001', 'ICD-PHY-0003']);
  });
  it('that write one path are written-twice', () => {
    const d = data({ [FCCA]: HIL }, [from(1, 'cas'), from(2, 'cas'), from(3, 'cas_r'), temp]);
    expect(of(run(p, d), 'written-twice').map((x) => [x.level, x.subscription])).toEqual([['error', sub(p, 'FCC-A', 1)], ['error', sub(p, 'FCC-A', 2)]]);
    // One of them off: nothing writes it twice.
    expect(of(run(p, data({ [FCCA]: HIL, [ADR]: 'off', [ADC]: 'off' }, d.signalBindings)), 'written-twice')).toEqual([]);
  });
  it('are not assigned where one flight software variable could be for each of them', () => {
    const q = airData({ sources: 2, mappings: [{ device: 'FCC-A', signalId: CAS, variable: 'adc.cas', type: 'float32', requirement: '' }] });
    const r = run(q, data({ [FCCA]: FSW }));
    expect(of(r, 'path-not-assigned').map((x) => [x.level, x.frame])).toEqual([['error', 'ICD-PHY-0001-F1'], ['error', 'ICD-PHY-0002-F1']]);
    expect(of(r, 'path-not-assigned')[0].message).toContain('adc.cas of Flight software is not assigned to a path, and could be for ICD-PHY-0001-F1 on CAN-A at CAN1 or ICD-PHY-0002-F1 on CAN-A at CAN1. Assign it.');
    expect(r.variables.filter((v) => v.path === 'adc.cas')).toEqual([]);
  });
  it('nor where one LRU sends it in two messages', () => {
    const q = redo(airData({ sources: 2, mappings: [{ device: 'FCC-A', signalId: CAS, variable: 'adc.cas', type: 'float32', requirement: '' }] }), (x) => ({
      ...x, roles: { ...x.roles, 'ICD-MSG-0002': { 'ADAHRS-L': 'P', 'FCC-A': 'S' } },
    }));
    const r = run(q, data({ [FCCA]: FSW }));
    expect(of(r, 'written-twice')).toEqual([]);
    expect(of(r, 'path-not-assigned').map((x) => x.level)).toEqual(['error', 'error']);
  });
  it('in the example with redundant LRUs, each FCC has a variable for each source', () => {
    const q = redundantExample();
    const d = { configurations: [config({}, { default: FSW })] };
    const r = resolve(q, d, 'ICD-CFG-9');
    const fcc2 = q.devices.find((x) => x.id === 'FCC-2')!.uid!;
    expect(r.variables.filter((v) => v.lru === fcc2 && v.signal === CAS).map((v) => v.path).sort()).toEqual(['air_1.cas_kt', 'air_2.cas_kt']);
    expect(of(r, 'written-twice')).toEqual([]);
  });
  it('warns only for an output that the interface does not require', () => {
    const q = redundantExample();
    const records = q.records!;
    const optional = { ...q, records: { ...records, interfaces: records.interfaces.map((x) => ({ ...x, revisions: x.revisions.map((y) => ({ ...y, outputs: y.outputs.map((o) => ({ ...o, required: false })) })) })) } };
    const r = resolve(optional, { configurations: [config({}, { default: FSW })] }, 'ICD-CFG-9');
    expect(of(r, 'unbound').map((x) => x.level)).toEqual(Array(9).fill('warning'));
    expect(r.ready).toBe(true);
  });
  it('warns only for an input that the interface does not require', () => {
    const q = redundantExample();
    const fcc2 = q.devices.find((x) => x.id === 'FCC-2')!;
    const r = resolve({ ...q, mappings: [] }, { configurations: [config({}, { default: FSW })] }, 'ICD-CFG-9');
    const levels = of(r, 'unbound').filter((x) => x.lru === fcc2.uid).map((x) => x.level);
    expect([levels.filter((x) => x === 'error').length, levels.filter((x) => x === 'warning').length]).toEqual([3, 3]);
  });
});
