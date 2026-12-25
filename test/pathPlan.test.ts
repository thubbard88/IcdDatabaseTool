// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readPlan, readTable, runPlan } from '../examples/simulation/plan.mjs';
import { run as cli } from '../src/cli/run';
import { recordsBehind } from '../src/storage/records';
import type { Integration } from '../src/webview/lib/bindings/data';
import { LEADS } from '../src/webview/lib/bindings/findings';
import { catalogueOf, unassignedText, readCatalogue, readChannels, resolveNames } from '../src/webview/lib/bindings/names';
import { connectionPlan } from '../src/webview/lib/bindings/plan/build';
import { resolve, type Code, type Resolved } from '../src/webview/lib/bindings/resolve';
import { noUnitText } from '../src/webview/lib/bindings/resolve/convert';
import { gapText, type GapCode } from '../src/webview/lib/simulation/gaps';
import { simulationFiles } from '../src/webview/lib/simulation/files';
import type { Configuration, Project, SignalBinding, SoftwareMapping } from '../src/webview/model/types';
import { ADL, airData, bind, CAS, FCCA, FCCB, FSW, FTI, HIL, SAT, SIL, sub, TARGETS } from './bindingsResolverFixture';
import { folderOf, scratch } from './cliFolder';

/** The resolver, the plan and its reader by physical path: section 8 and 10 of docs/design/signal-bindings.md. */

const LOG = 'ICD-TGT-100005';
const [F1, F9] = ['ICD-PHY-0001-F1', 'ICD-PHY-0009-F1'];
const redo = (p: Project, change: (q: Project) => Project): Project => { const { records: _, ...rest } = p; const q = change(rest as Project); return { ...q, records: recordsBehind(q) }; };

/** ADAHRS-L sends its air data on CAN-A and on CAN-B, and FCC-A has a port on both. */
const twoBuses = (mappings: SoftwareMapping[] = []): Project => redo(airData({ mappings }), (x) => ({
  ...x, buses: [...x.buses, { ...x.buses[0], id: 'ICD-BUS-0002', name: 'CAN-B' }],
  signals: x.signals.map((s) => ({ ...s, staleAfter: '100 ms', valueOnLoss: 'mark invalid' })),
  devices: x.devices.map((d) => (d.id === 'FCC-B' ? d : { ...d, ports: [...d.ports, { id: 'P2', name: 'CAN2', bus: 'CAN-B' }] })),
  realizations: [...x.realizations, { ...x.realizations[0], id: 'ICD-PHY-0009', bus: 'CAN-B', frames: [{ ...x.realizations[0].frames[0], id: F9 }] }],
}));
const p = twoBuses();
const S = sub(p);
const A = { subscriptionId: S, frameId: F1, port: 'P1' };
const B = { subscriptionId: S, frameId: F9, port: 'P2' };

const config = (more: Partial<Configuration> = {}): Configuration => ({ id: 'ICD-CFG-9', name: 'Test', default: 'hardware', lrus: { [ADL]: SIL, [FCCA]: SIL }, ...more });
const data = (signalBindings: SignalBinding[], more: Partial<Configuration> = {}): Integration => ({ targets: TARGETS, signalBindings, configurations: [config(more)] });
const run = (signalBindings: SignalBinding[], more: Partial<Configuration> = {}, q = p) => resolve(q, data(signalBindings, more), 'ICD-CFG-9');
const of = (r: Resolved, code: Code) => r.diagnostics.filter((d) => d.code === code);
const sends = (frameId: string, n: number) => [bind(SIL, ADL, CAS, `out.cas_${n}`, { frameId }), bind(SIL, ADL, SAT, `out.sat_${n}`, { frameId })];
const takes = (at: typeof A, n: number) => [bind(SIL, FCCA, CAS, `in.cas_${n}`, at), bind(SIL, FCCA, SAT, `in.sat_${n}`, at)];
const WHOLE = [...sends(F1, 1), ...sends(F9, 2), ...takes(A, 1), ...takes(B, 2)];
const ROWS = readTable('lru,variable,value\nADAHRS-L,out.cas_1,100\nADAHRS-L,out.sat_1,10\nADAHRS-L,out.cas_2,200\nADAHRS-L,out.sat_2,20');

function read(q: Project, signalBindings = WHOLE) {
  const project = { ...q, ...data(signalBindings) };
  const { text } = connectionPlan(project, 'ICD-CFG-9');
  return readPlan(text, new TextEncoder().encode(simulationFiles(project)[0].make()));
}

describe('two paths into FCC-A', () => {
  it('are two variables, two deliveries and two frames, each with its own', () => {
    const r = run(WHOLE);
    expect([r.ready, r.diagnostics]).toEqual([true, []]);
    expect(r.variables.filter((v) => v.lru === FCCA && v.signal === CAS).map((v) => [v.path, v.frame, v.port])).toEqual([['in.cas_1', F1, 'P1'], ['in.cas_2', F9, 'P2']]);
    const named = (id: string | undefined) => r.variables.find((v) => v.id === id)?.path;
    expect(r.frames.map((f) => [f.frame, ...f.fields.map((x) => named(x.variable))])).toEqual([[F1, 'out.cas_1', 'out.sat_1'], [F9, 'out.cas_2', 'out.sat_2']]);
    expect(r.deliveries.filter((d) => d.lru === FCCA).map((d) => [d.frame, d.port, ...d.writes.map((w) => named(w.variable))])).toEqual([[F1, 'P1', 'in.cas_1', 'in.sat_1'], [F9, 'P2', 'in.cas_2', 'in.sat_2']]);
  });

  it('write two variables in the reader, and one that is cut is not filled from the other', () => {
    const { file, plan } = read(p);
    const last = (r: ReturnType<typeof runPlan>, variable: string) => { const w = r.writes.filter((x) => x.variable === variable).at(-1)!; return [w.state, w.value === null ? null : Math.round(w.value as number)]; };
    const whole = runPlan(file, plan, ROWS);
    expect(['in.cas_1', 'in.sat_1', 'in.cas_2', 'in.sat_2'].map((x) => last(whole, x))).toEqual([['ok', 100], ['ok', 10], ['ok', 200], ['ok', 20]]);
    const seen = new Set<string>();
    const cut = runPlan(file, plan, ROWS, { cuts: [{ lru: FCCA, port: 'P2', fromMs: 500 }], onFrame: (e) => { seen.add(`${e.transmission} ${e.frame.id}`); } });
    expect([last(cut, 'in.cas_1'), last(cut, 'in.cas_2')]).toEqual([['ok', 100], ['stale', null]]);
    // A hook sees the frame as the files name it.
    expect([...seen]).toEqual([`ICD-PHY-0001 ${F1}`, `ICD-PHY-0009 ${F9}`]);
    const dropped = runPlan(file, plan, ROWS, { drop: (e) => e.transmission === 'ICD-PHY-0001' });
    expect([dropped.writes.some((w) => w.variable === 'in.cas_1' && w.value !== null), last(dropped, 'in.cas_2')]).toEqual([false, ['ok', 200]]);
  });

  it('are kept apart in the reader too where one transmission has the signal in two frames', () => {
    const q = redo(airData(), (x) => ({ ...x, realizations: x.realizations.map((r) => ({ ...r, frames: [{ ...r.frames[0], signalIds: [CAS, SAT] }, { ...r.frames[0], id: 'ICD-PHY-0001-F2', address: '0x200', signalIds: [CAS, SAT] }] })) }));
    const second = { subscriptionId: sub(q), frameId: 'ICD-PHY-0001-F2', port: 'P1' };
    const { file, plan } = read(q, [...sends(F1, 1), ...sends('ICD-PHY-0001-F2', 2), ...takes({ ...A, subscriptionId: sub(q) }, 1), ...takes(second, 2)]);
    const r = runPlan(file, plan, ROWS);
    expect([...new Set(r.writes.filter((w) => w.variable.startsWith('in.cas')).map((w) => `${w.variable} ${w.value}`))].sort()).toEqual(['in.cas_1 100', 'in.cas_2 200']);
  });

  it('two ports on one bus are two paths of one frame', () => {
    const q = redo(airData(), (x) => ({ ...x, devices: x.devices.map((d) => (d.id === 'FCC-A' ? { ...d, ports: [...d.ports, { id: 'P2', name: 'CAN2', bus: 'CAN-A' }] } : d)) }));
    const at = (port: string) => ({ subscriptionId: sub(q), frameId: F1, port });
    const r = run([...sends(F1, 1), ...takes(at('P1'), 1), ...takes(at('P2'), 2)], {}, q);
    expect([r.ready, r.frames.length]).toEqual([true, 1]);
    expect(r.deliveries.filter((d) => d.lru === FCCA).map((d) => [d.port, d.writes.length])).toEqual([['P1', 2], ['P2', 2]]);
  });

  it('a missing one is reported with its frame and port, and never filled from the other', () => {
    for (const [left, gone] of [[takes(A, 1), B], [takes(B, 2), A]] as const) {
      const r = run([...sends(F1, 1), ...sends(F9, 2), ...left]);
      expect(r.ready).toBe(false);
      expect(of(r, 'unbound').map((d) => [d.level, d.signal, d.frame, d.port])).toEqual([CAS, SAT].map((s) => ['error', s, gone.frameId, gone.port]));
      expect(r.deliveries.find((d) => d.lru === FCCA && d.frame === gone.frameId)!.writes).toEqual([]);
      expect(r.variables.filter((v) => v.lru === FCCA).every((v) => v.frame !== gone.frameId)).toBe(true);
    }
    const sender = run([...sends(F1, 1), ...takes(A, 1), ...takes(B, 2)]);
    expect(of(sender, 'unbound').map((d) => [d.signal, d.frame, d.port])).toEqual([[CAS, F9, undefined], [SAT, F9, undefined]]);
    expect(sender.frames.find((f) => f.frame === F9)!.fields).toEqual([{ signal: CAS }, { signal: SAT }]);
  });

  it('hold for the variables of flight software and the old simulation names alike', () => {
    const m = (at: object, variable: string): SoftwareMapping => ({ device: 'FCC-A', signalId: CAS, variable, simulation: `s.${variable}`, type: 'float32', requirement: '', ...at });
    const q = twoBuses([m(A, 'a.cas')]);
    for (const [target, name] of [[FSW, 'a.cas'], ['ICD-TGT-0002', 's.a.cas']]) {
      const r = run([], { lrus: { [FCCA]: target } }, q);
      expect(r.variables).toMatchObject([{ id: `${target}/${FCCA}/${CAS}/${S}/${F1}/P1`, path: name, frame: F1, port: 'P1' }]);
      expect(of(r, 'unbound').filter((d) => d.signal === CAS)).toMatchObject([{ frame: F9, port: 'P2' }]);
    }
  });

  it('that write one name are written-twice, also from one LRU', () => {
    const same = [bind(SIL, FCCA, CAS, 'in.cas', A), bind(SIL, FCCA, CAS, 'in.cas', B), ...[takes(A, 1)[1], takes(B, 2)[1]]];
    const r = run([...sends(F1, 1), ...sends(F9, 2), ...same]);
    expect(of(r, 'written-twice').map((d) => [d.level, d.frame])).toEqual([['error', F1], ['error', F9]]);
    expect(of(r, 'written-twice')[0].message).toContain(`${F1} on CAN-A at CAN1 from ADAHRS-L and FCC-A, [Calibrated Airspeed] in ${F9} on CAN-B at CAN2`);
    // One variable that the sender fills both frames from is read twice, and that is meant.
    const sent = run([bind(SIL, ADL, CAS, 'out', { frameId: F1 }), bind(SIL, ADL, CAS, 'out', { frameId: F9 }), sends(F1, 1)[1], sends(F9, 2)[1], ...takes(A, 1), ...takes(B, 2)]);
    expect([sent.ready, sent.diagnostics]).toEqual([true, []]);
  });

  it('give the same bytes in whatever order the records are', () => {
    const turn = <T,>(x: T[] | undefined) => [...(x ?? [])].reverse();
    const bindings = [...WHOLE.slice(2), bind(SIL, ADL, CAS, 'one'), bind(SIL, ADL, CAS, 'two'), bind(HIL, ADL, CAS, 'x', { frameId: 'ICD-PHY-7' })];
    const q = twoBuses([{ device: 'FCC-B', signalId: CAS, variable: 'b', type: 'uint8', requirement: '' }]);
    const more = { lrus: { [ADL]: SIL, [FCCA]: SIL, [FCCB]: FSW } };
    const other = redo(q, (x) => ({ ...x, buses: turn(x.buses).map((b) => ({ ...b, protocol: b.protocol })), devices: turn(x.devices), signals: turn(x.signals), realizations: turn(x.realizations), mappings: turn(x.mappings) }));
    const text = JSON.stringify(run(bindings, more, q));
    expect(run(turn(bindings), more, other)).toEqual(run(bindings, more, q));
    expect(JSON.stringify(run(turn(bindings), more, other))).toBe(text);
    expect(JSON.stringify(run(bindings, more, q))).toBe(text);
  });
});

describe('the codes that are about a path', () => {
  const rest = [...sends(F1, 1), ...sends(F9, 2), takes(A, 1)[1], takes(B, 2)[1]];

  it('path-not-assigned at each path that needs a name, naming the one binding', () => {
    for (const open of [bind(SIL, FCCA, CAS, 'in.cas', { subscriptionId: S }), bind(SIL, FCCA, CAS, 'in.cas', { subscriptionId: S, unassigned: true })]) {
      const r = run([...rest, open]);
      expect(of(r, 'path-not-assigned').map((d) => [d.level, d.record, d.frame, d.port])).toEqual([['error', open.id, F1, 'P1'], ['error', open.id, F9, 'P2']]);
      expect(of(r, 'path-not-assigned')[0].message).toBe(`FCC-A receives [Calibrated Airspeed] in ${F1} on CAN-A at CAN1. in.cas of Desktop SIL is not assigned to a path, and could be for ${F1} on CAN-A at CAN1 or ${F9} on CAN-B at CAN2. Assign it.`);
      expect([of(r, 'unbound'), r.variables.filter((v) => v.path === 'in.cas'), r.ready]).toEqual([[], [], false]);
      // Assigned to one, the other has no name.
      const { unassigned: _, ...assigned } = { ...open, ...A };
      expect(run([...rest, assigned]).diagnostics.map((d) => [d.code, d.frame])).toEqual([['unbound', F9]]);
    }
  });
  it('path-not-assigned once, as a warning, where no path waits for the name', () => {
    const open = bind(HIL, FCCA, CAS, 'x', { subscriptionId: S });
    const r = run([...WHOLE, open]);
    expect(r.diagnostics).toMatchObject([{ code: 'path-not-assigned', level: 'warning', record: open.id }]);
    expect([r.diagnostics[0].frame, r.ready]).toEqual([undefined, true]);
  });
  it('path-not-assigned where a port that does not fit takes the other path away, and says why', () => {
    // CAN-B is made CAN FD, and the ports on it are for classic CAN.
    const q: Project = {
      ...p, buses: p.buses.map((b) => (b.name === 'CAN-B' ? { ...b, settings: [...b.settings.filter(([l]) => l !== 'Variant'), ['Variant', 'CAN FD'] as [string, string]] } : b)),
      deviceTypes: [{ id: 'T', name: 'T', partNumber: 'T', revision: 'A', ports: [{ id: 'CAN2', protocol: 'CAN', variant: 'CAN 2.0' }] }],
      devices: p.devices.map((d) => ({ ...d, typeId: 'T', ports: d.ports.map((x) => (x.name === 'CAN2' ? { ...x, portId: 'CAN2' } : x)) })),
    };
    const open = bind(SIL, FCCA, CAS, 'in.cas', { subscriptionId: sub(q) });
    const said = of(run([...rest, open], {}, q), 'path-not-assigned');
    expect(said.map((d) => [d.level, d.frame])).toEqual([['error', F1]]);
    expect(said[0].message).toContain(`It may be for ${F9} on CAN-B at CAN2, which does not work: `);
  });
  it('set-aside with why the path is gone, and the name goes nowhere else', () => {
    const lost = (change: (q: Project) => Project, binding: SignalBinding) => {
      const r = run([...WHOLE.filter((b) => b.path !== 'in.cas_2'), binding], {}, change(p));
      expect(r.variables.some((v) => v.path === binding.path)).toBe(false);
      return of(r, 'set-aside').filter((d) => d.record === binding.id).map((d) => [d.level, d.reason, d.frame, d.port]);
    };
    const mine = bind(SIL, FCCA, CAS, 'mine', B);
    expect(lost((q) => redo(q, (x) => ({ ...x, realizations: x.realizations.slice(0, 1) })), mine)).toEqual([['warning', 'frame-gone', F9, 'P2']]);
    expect(lost((q) => redo(q, (x) => ({ ...x, realizations: x.realizations.map((r) => (r.id === 'ICD-PHY-0009' ? { ...r, frames: r.frames.map((f) => ({ ...f, signalIds: [SAT] })) } : r)) })), mine)).toEqual([['warning', 'not-carried', F9, 'P2']]);
    expect(lost((q) => redo(q, (x) => ({ ...x, devices: x.devices.map((d) => (d.id === 'FCC-A' ? { ...d, ports: d.ports.slice(0, 1) } : d)) })), mine)).toEqual([['warning', 'port-gone', F9, 'P2']]);
    const chosen = (q: Project) => ({ ...q, records: { ...q.records!, subscriptions: q.records!.subscriptions.map((s) => (s.id === S ? { ...s, bindings: [{ realizationId: 'ICD-PHY-0001', port: 'P1' }] } : s)) } });
    expect(lost(chosen, mine)).toEqual([['warning', 'not-chosen', F9, 'P2']]);
  });
  it('set-aside for a variable of the design only where its LRU runs as that target', () => {
    const q = twoBuses([{ device: 'FCC-A', signalId: CAS, variable: 'old', type: 'float32', requirement: '', subscriptionId: S, frameId: 'ICD-PHY-7', port: 'P1' }]);
    expect(of(run([], { lrus: { [FCCA]: FSW } }, q), 'set-aside')).toMatchObject([{ target: FSW, frame: 'ICD-PHY-7', reason: 'frame-gone' }]);
    expect(of(run([], { lrus: { [FCCA]: SIL } }, q), 'set-aside')).toEqual([]);
  });
  it('set-aside for a variable from before, which does not say whether it was sent or received', () => {
    const q = redo(airData({ mappings: [{ device: 'FCC-A', signalId: CAS, variable: 'old', type: 'float32', requirement: '' }] }), (x) => ({ ...x, messages: x.messages.map((m) => ({ ...m, signalIds: [SAT] })) }));
    const [d] = of(run([], { lrus: { [FCCA]: FSW } }, q), 'set-aside');
    expect([d.reason, d.message]).toEqual(['not-handled', 'FCC-A, [Calibrated Airspeed], old: the Flight software variable is set aside, because the LRU neither sends nor receives the signal now. Assign it to a path again, or remove it.']);
  });
  it('none is a code of the file for simulation too', () => {
    const isGap = (x: string) => { try { return !!gapText(x as GapCode); } catch { return false; } };
    expect([isGap('variable-path'), Object.keys(LEADS).filter(isGap)]).toEqual([true, []]);
  });
  it('field-twice', () => {
    const q = redo(p, (x) => ({ ...x, realizations: x.realizations.map((r) => (r.id === 'ICD-PHY-0009' ? r : { ...r, frames: r.frames.map((f) => ({ ...f, layout: { ...f.layout!, fields: [...f.layout!.fields, { ...f.layout!.fields[0], tag: 'V9', start: 6, len: 2 }] } })) })) }));
    expect(of(run(WHOLE, {}, q), 'field-twice').map((d) => [d.level, d.record, d.lru, d.signal])).toEqual([['warning', F1, ADL, CAS], ['warning', F1, FCCA, CAS]]);
    expect(of(run(WHOLE), 'field-twice')).toEqual([]);
  });
  it('signal-without-unit, an error for a number and a warning for a yes/no', async () => {
    const typed = (type: 'float' | 'bool') => redo(airData(), (x) => ({ ...x, signals: x.signals.map((s) => (s.id === CAS ? { id: s.id, name: '[Mach]', type } : s)) }));
    const names = (unit: string, type: string) => [bind(SIL, ADL, CAS, 'mach', { unit, type }), bind(SIL, ADL, SAT, 'sat')];
    const number = run(names('m/s', 'float32'), { lrus: { [ADL]: SIL } }, typed('float'));
    expect(number.diagnostics).toMatchObject([{ code: 'signal-without-unit', level: 'error', message: `ADAHRS-L, [Mach] in Desktop SIL ${noUnitText('m/s', 'Take the unit out, or state a conversion.')}` }]);
    expect(number.ready).toBe(false);
    const yes = run(names('V', 'boolean'), { lrus: { [ADL]: SIL } }, typed('bool'));
    expect(yes.diagnostics).toMatchObject([{ code: 'signal-without-unit', level: 'warning' }]);
    expect(yes.ready).toBe(true);
    // Flight software cannot state a conversion. The command line says it, and a warning does not make it fail.
    const m = (signalId: string, unit?: string): SoftwareMapping => ({ device: 'ADAHRS-L', signalId, variable: `v.${signalId}`, type: signalId === CAS ? 'boolean' : 'float32', requirement: '', ...(unit ? { unit } : {}) });
    const folder = folderOf({ ...typed('bool'), mappings: [m(CAS, 'V'), m(SAT)], configurations: [config({ lrus: { [ADL]: FSW } })] });
    const said = await cli(['connections', folder, '--configuration', 'Test', '--out', join(scratch(), 'plan.json')]);
    expect(said.stdout).toContain('signal-without-unit: ADAHRS-L, [Mach] in Flight software states the unit V, and the signal has no unit. Take the unit out.');
    expect(said.code).toBe(0);
  });
});

describe('a recorder', () => {
  const wire = (at: Partial<SignalBinding>, name = 'REC') => bind(FTI, FCCA, CAS, name, { point: 'wire', sample: 'update', ...at });
  const on = (b: SignalBinding[], more: Partial<Configuration> = {}, q = p) => run([...WHOLE, ...b], { observers: [FTI], ...more }, q);

  it('reads its own path from the wire, and the variable of that path', () => {
    const r = on([wire(A, 'REC_A'), wire(B, 'REC_B'), wire({ ...B, field: 'other' as 'value' })]);
    expect(r.observations.map((o) => [o.path, o.frame, o.port, o.transmission, o.bus])).toEqual([['REC_A', F1, 'P1', 'ICD-PHY-0001', 'ICD-BUS-0001'], ['REC_B', F9, 'P2', 'ICD-PHY-0009', 'ICD-BUS-0002']]);
    const inside = on([wire({ ...B, point: 'variable' })]);
    expect(inside.observations).toMatchObject([{ frame: F9, port: 'P2', reads: { path: 'in.cas_2' } }]);
    // Without a name for that path there is nothing to read, whatever the other has.
    const none = run([...WHOLE.filter((b) => b.path !== 'in.cas_2'), wire({ ...B, point: 'variable' })], { observers: [FTI] });
    expect([none.observations, of(none, 'observer-no-source').length, none.observersReady]).toEqual([[], 1, false]);
  });
  it('of before with a transmission of one frame still works', () => {
    const r = on([wire({ subscriptionId: S, via: 'ICD-PHY-0009' })]);
    expect(r.observations).toMatchObject([{ path: 'REC', frame: F9, port: 'P2' }]);
    expect(r.observersReady).toBe(true);
  });
  it('is not ready where its path is gone or not assigned, unless the binding is optional', () => {
    const gone = { ...B, frameId: 'ICD-PHY-7' };
    for (const [at, code] of [[gone, 'set-aside'], [{ subscriptionId: S }, 'path-not-assigned']] as const) {
      const r = on([wire(at)]);
      expect(of(r, code)).toMatchObject([{ level: 'error', observer: true }]);
      expect([r.ready, r.observersReady, r.observations]).toEqual([true, false, []]);
      const optional = on([wire({ ...at, optional: true })]);
      expect(of(optional, code)).toMatchObject([{ level: 'warning', observer: true }]);
      expect(optional.observersReady).toBe(true);
      // Off, it is a name that is kept, and no more.
      const off = run([...WHOLE, wire(at)]);
      expect([of(off, code)[0].level, off.observersReady]).toEqual(['warning', true]);
    }
    expect(of(on([wire(gone)]), 'set-aside')[0].message).toBe('FCC-A, [Calibrated Airspeed], REC: the Recorder binding was for ICD-PHY-7 at CAN2. It is set aside, because that frame is not in this design. Assign it to a path again, or remove it.');
  });
  it('takes its samples in the reader from its own frame', () => {
    const project = { ...p, ...data([...WHOLE, wire(A, 'REC_A'), wire(B, 'REC_B'), bind(LOG, FCCA, CAS, 'IN_B', { point: 'variable', sample: 'update', ...B })], { observers: [FTI, LOG] }), targets: [...TARGETS, { id: LOG, key: 'log', name: 'Logger', kind: 'observer' as const, names: 'target' as const }] };
    const { file, plan } = readPlan(connectionPlan(project, 'ICD-CFG-9').text, new TextEncoder().encode(simulationFiles(project)[0].make()));
    const seen = new Set(runPlan(file, plan, ROWS).records.map((x) => `${x.variable} ${x.value}`));
    expect([...seen].sort()).toEqual(['IN_B 200', 'REC_A 100', 'REC_B 200']);
  });
  it('has the path of each name in its catalogue, and leaves out and counts those that have none', async () => {
    const [one, open, aside] = [wire(A, 'REC_A'), wire({ subscriptionId: S, unassigned: true }, 'OPEN'), wire({ ...B, frameId: 'ICD-PHY-7' }, 'OLD')];
    const q = { ...p, ...data([one, open, aside]) };
    const { catalogue, unassigned, text } = catalogueOf(q, FTI);
    expect(catalogue.formatVersion).toBe(1);
    expect(catalogue.names[one.id]).toMatchObject({ primary: 'REC_A', subscription: S, bus: 'ICD-BUS-0001', frame: F1, port: 'P1' });
    // One that is set aside is still for old recordings.
    expect(catalogue.names[aside.id]).toMatchObject({ primary: 'OLD', frame: 'ICD-PHY-7', port: 'P2' });
    expect([Object.keys(catalogue.names).length, unassigned, readCatalogue(text).edited]).toEqual([2, 1, false]);
    const said = await cli(['names', 'export', folderOf(q), '--target', 'fti', '--out', join(scratch(), 'names.json')]);
    expect(said.stdout).toContain(unassignedText(1));
    expect(unassignedText(1)).toBe('1 name is not assigned to a path and is left out.');
    expect(resolveNames(catalogue, readChannels('OPEN')).every((x) => x.found.status === 'missing')).toBe(true);
  });
});

const ROOT = join(__dirname, '..');
const RELEASED = 'bf504d24'; // 0.0.28
const history = (() => { try { execFileSync('git', ['cat-file', '-e', `${RELEASED}^{commit}`], { cwd: ROOT, stdio: 'ignore' }); return true; } catch { return false; } })();
describe.skipIf(!history && !(process.env.CI && process.platform === 'linux'))('the readers of 0.0.28', () => {
  let dir: string;
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'icd-reader-28-')); });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const old = (path: string) => execFileSync('git', ['show', `${RELEASED}:${path}`], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1e8 });

  it('refuse a plan of format 2', async () => {
    for (const name of ['plan.mjs', 'harness.mjs']) writeFileSync(join(dir, name), old(`examples/simulation/${name}`));
    const project = { ...p, ...data(WHOLE) };
    const { text, plan } = connectionPlan(project, 'ICD-CFG-9');
    const file = new TextEncoder().encode(simulationFiles(project)[0].make());
    writeFileSync(join(dir, 'try.mjs'), `import { readFileSync } from 'node:fs';\nimport { readPlan } from './plan.mjs';\ntry { readPlan(readFileSync(process.argv[2], 'utf8'), readFileSync(process.argv[3])); console.log('read'); } catch (e) { console.log(e.message); }`);
    const ask = (x: string) => { writeFileSync(join(dir, 'plan.json'), x); writeFileSync(join(dir, 'sim.json'), file); return execFileSync(process.execPath, ['try.mjs', 'plan.json', 'sim.json'], { cwd: dir, encoding: 'utf8' }).trim(); };
    expect([plan.formatVersion, plan.ready]).toEqual([2, true]);
    expect(ask(text)).toBe('The plan has format version 2, and this program reads version 1.');
    // It is the number that keeps it out, and nothing else.
    expect(ask(text.replace('"formatVersion": 2', '"formatVersion": 1'))).toBe('read');
  });

  it('read a catalogue with paths, and look up the same names', async () => {
    mkdirSync(join(dir, 'v'));
    writeFileSync(join(dir, 'v.tar'), execFileSync('git', ['archive', RELEASED, 'src', 'package.json'], { cwd: ROOT, maxBuffer: 1e9 }));
    execFileSync('tar', ['-xf', join(dir, 'v.tar'), '-C', join(dir, 'v')]);
    const { build } = await import('esbuild');
    await build({ entryPoints: [join(dir, 'v/src/webview/lib/bindings/names.ts')], outfile: join(dir, 'names.cjs'), bundle: true, platform: 'node', format: 'cjs', nodePaths: [join(ROOT, 'node_modules')], logLevel: 'error', logOverride: { 'import-is-undefined': 'silent' } });
    const names = createRequire(__filename)(join(dir, 'names.cjs')) as typeof import('../src/webview/lib/bindings/names');
    const { catalogue, text } = catalogueOf({ ...p, ...data([bind(FTI, FCCA, CAS, 'REC_A', { ...A, alternates: ['OLD_A'], point: 'wire', sample: 'update' }), bind(FTI, FCCA, CAS, 'REC_B', { ...B, point: 'wire', sample: 'update' })]) }, FTI);
    const read = names.readCatalogue(text);
    expect(read.edited).toBe(false);
    const list = names.readChannels('OLD_A\nREC_B');
    expect(names.resolveNames(read.catalogue, list)).toEqual(resolveNames(catalogue, readChannels('OLD_A\nREC_B')));
  }, 60_000);
});
