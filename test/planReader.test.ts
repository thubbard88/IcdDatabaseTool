import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { readPlan, readTable, runPlan, type Row } from '../examples/simulation/plan.mjs';
import { recordsBehind } from '../src/storage/records';
import { connectionPlan } from '../src/webview/lib/bindings/plan/build';
import { simulationFiles } from '../src/webview/lib/simulation/files';
import type { Configuration, Project, SignalBinding } from '../src/webview/model/types';
import { analogProject } from './analogFixture';
import { ADC, ADL, ADR, airData, bind, CAS, FCCA, FSW, reference, SAT, SIL, sub } from './bindingsResolverFixture';

/** A knot in m/s. */
const KNOT = 1852 / 3600;

interface Change { invalid?: boolean; onLoss?: string }

/**
 * The reference case with everything that the reader needs to say: ADAHRS and FCC-A run the desktop SIL, in m/s and K.
 * The airspeed is a 16-bit count of 0.0625 kt, and the temperature a float.
 */
function connected({ sources = 1, invalid = true, onLoss = 'the last valid value' }: Change & { sources?: number } = {}) {
  const made = airData({ sources });
  const p: Project = {
    ...made, records: undefined,
    signals: made.signals.map((s) => ({ ...s, staleAfter: '100 ms', valueOnLoss: s.id === CAS ? onLoss : 'mark invalid' })),
    realizations: made.realizations.map((r) => ({
      ...r, frames: r.frames.map((f) => ({ ...f, layout: { ...f.layout!, fields: f.layout!.fields.map((x) => (x.signalId === CAS
        ? { ...x, len: 2, detail: 'uint16', code: { name: x.code && !Array.isArray(x.code) ? x.code.name : 'v0', value: 'double' as const, raw: 'u16' as const, scale: 0.0625, ...(invalid ? { invalid: [65535] } : {}) } }
        : x)) } })),
    })),
  };
  const design = { ...p, records: recordsBehind(p) };
  const senders = [ADL, ADC, ADR].slice(0, sources);
  const bindings: SignalBinding[] = [
    ...senders.map((lru) => bind(SIL, lru, CAS, 'out.cas_mps', { type: 'float64', unit: 'm/s' })),
    bind(SIL, ADL, SAT, 'out.sat_k', { type: 'float64', unit: 'K' }),
    ...senders.map((_, i) => bind(SIL, FCCA, CAS, `in.cas_mps_${i + 1}`, { type: 'float64', unit: 'm/s', subscriptionId: sub(design, 'FCC-A', i + 1) })),
    bind(SIL, FCCA, SAT, 'in.sat_f', { type: 'float64', unit: '°F', subscriptionId: sub(design) }),
  ];
  const configuration: Configuration = { id: 'ICD-CFG-9', name: 'Both on the desktop', default: 'hardware', lrus: Object.fromEntries([...senders, FCCA].map((id) => [id, SIL])) };
  const project = { ...design, targets: reference(design).data.targets, signalBindings: bindings, configurations: [configuration] };
  const { text } = connectionPlan(project, 'ICD-CFG-9');
  const simulation = new TextEncoder().encode(simulationFiles(project)[0].make());
  return { project, text, simulation, ...readPlan(text, simulation) };
}

const table = (rows: string[]) => readTable(['time_ms,lru,variable,value,unit', ...rows].join('\n'));
const AIR = ['0,ADAHRS-L,out.cas_mps,100,m/s', '0,ADAHRS-L,out.sat_k,300,K'];
const run = (c: ReturnType<typeof connected>, rows: Row[], options = {}) => runPlan(c.file, c.plan, rows, options);
const at = (r: ReturnType<typeof runPlan>, variable: string, tMs: number) => r.writes.find((w) => w.variable === variable && w.tMs === tMs)!;

describe('the example reader with a connection plan', () => {
  const c = connected();

  it('sends 100 m/s as 194.384 kt and writes it back within the resolution of the field', () => {
    expect(c.plan.ready).toBe(true);
    expect(c.plan.variables.find((v) => v.path === 'out.cas_mps')!.toIcd!.scale * 100).toBeCloseTo(194.384, 3);
    const r = run(c, table(AIR));
    expect(r.problems).toEqual([]);
    // 194.384 kt is 3110.15 counts of 0.0625 kt: 3110 are sent, 0x0C26.
    expect([...r.sent[0].bytes!.slice(0, 2)]).toEqual([0x26, 0x0c]);
    const back = at(r, 'in.cas_mps_1', 20);
    expect(back).toMatchObject({ lru: 'FCC-A', unit: 'm/s', state: 'ok' });
    // 3110 × 0.0625 kt = 194.375 kt = 99.995139 m/s.
    expect(back.value as number).toBeCloseTo(99.995139, 6);
    expect(Math.abs((back.value as number) - 100)).toBeLessThanOrEqual((0.0625 * KNOT) / 2);
    // 300 K is 26.85 °C, which is 80.33 °F. The field is a float of 32 bits.
    expect(at(r, 'in.sat_f', 20).value as number).toBeCloseTo(80.33, 4);
  });

  it('follows the table in time', () => {
    const r = run(c, table([...AIR, '500,ADAHRS-L,out.cas_mps,50,m/s']));
    expect([at(r, 'in.cas_mps_1', 490).value, at(r, 'in.cas_mps_1', 520).value].map((x) => Math.round(x as number))).toEqual([100, 50]);
  });

  it('reports a value out of range, a wrong unit and a value that is missing, and does not send them', () => {
    const bad = (rows: string[]) => {
      const r = run(c, table(rows));
      expect(r.sent.every((x) => x.lost === 'dropped')).toBe(true);
      expect(r.writes.filter((w) => w.state === 'ok')).toEqual([]);
      return r.problems.map((x) => x.message);
    };
    expect(bad(['0,ADAHRS-L,out.cas_mps,300,m/s', AIR[1]])).toEqual([expect.stringMatching(/^ADAHRS-L out\.cas_mps is 583\.15\d* kt in the ICD unit, out of the range 0 to 450 of \[Calibrated Airspeed\]\.$/)]);
    expect(bad(['0,ADAHRS-L,out.cas_mps,100,kt', AIR[1]])).toEqual(['ADAHRS-L out.cas_mps is given in kt, and the plan reads it in m/s.']);
    expect(bad([AIR[0]])).toEqual(['ADAHRS-L out.sat_k has no value in the table.']);
  });

  it('writes what the file says for a sample that is not valid', () => {
    const sample = (onLoss: string) => {
      const d = connected({ onLoss });
      return at(run(d, table([...AIR, '500,ADAHRS-L,out.cas_mps,invalid,'])), 'in.cas_mps_1', 600);
    };
    expect(sample('the last valid value')).toMatchObject({ state: 'invalid' });
    expect(sample('the last valid value').value as number).toBeCloseTo(99.995139, 6);
    expect(sample('mark invalid')).toMatchObject({ state: 'invalid', value: null });
    expect(sample('0 kt')).toMatchObject({ state: 'invalid', value: 0 });
    const cannot = run(connected({ invalid: false }), table([...AIR, '500,ADAHRS-L,out.cas_mps,invalid,']));
    expect(cannot.problems.map((x) => [x.tMs, x.message])).toEqual([[500, 'ADAHRS-L out.cas_mps is invalid, and its field cannot say so.']]);
  });

  it('takes what recorders see of a 50 Hz source at 10 Hz, with the time and validity of each sample, and changes nothing', () => {
    const RECORDER = 'ICD-TGT-100003';
    const INSIDE = 'ICD-TGT-100006';
    const watch = (target: string, lru: string, path: string, more: Partial<SignalBinding>) => bind(target, lru, CAS, path, { sample: { rateHz: 10 }, unit: 'm/s', ...more });
    const observed = connected({ onLoss: 'mark invalid' });
    const project = {
      ...observed.project,
      targets: [...observed.project.targets!, { id: INSIDE, key: 'log', name: 'Logger', kind: 'observer' as const, names: 'target' as const }],
      signalBindings: [...observed.project.signalBindings, watch(RECORDER, ADL, 'REC_WIRE', { point: 'wire' }), watch(INSIDE, ADL, 'REC_SENDER', { point: 'variable' }), watch(RECORDER, FCCA, 'REC_RECEIVER', { point: 'variable', subscriptionId: sub(observed.project) })],
      configurations: [{ ...observed.project.configurations![0], observers: [RECORDER, INSIDE] }],
    };
    const { text, plan } = connectionPlan(project, 'ICD-CFG-9');
    expect(plan.diagnostics.filter((x) => x.observer && x.level === 'error')).toEqual([]);
    expect([plan.observersReady, plan.observations.map((o) => o.path).sort()]).toEqual([true, ['REC_RECEIVER', 'REC_SENDER', 'REC_WIRE']]);
    const d = { ...observed, ...readPlan(text, observed.simulation) };
    // The sender's value steps at 250 ms, and nothing that it sends from 300 to 600 ms arrives.
    const rows = table([...AIR, '250,ADAHRS-L,out.cas_mps,50,m/s']);
    const options = { untilMs: 800, drop: (e: { tMs: number }) => e.tMs >= 300 && e.tMs < 600 };
    const r = run(d, rows, options);
    const plain = run(observed, rows, options);
    expect([r.writes, r.sent]).toEqual([plain.writes, plain.sent]);
    expect(plain.records).toEqual([]);
    const of = (name: string) => r.records.filter((x) => x.variable === name).map((x) => [x.tMs, x.sampleMs, x.state, Math.round(x.value as number)]);

    // From the wire: the frame of 280 ms is the last before the gap, and is stale from 100 ms after it on.
    expect(of('REC_WIRE')).toEqual([
      [0, 0, 'ok', 100], [100, 100, 'ok', 100], [200, 200, 'ok', 100], [300, 280, 'ok', 50], [400, 280, 'stale', 50], [500, 280, 'stale', 50], [600, 600, 'ok', 50], [700, 700, 'ok', 50], [800, 800, 'ok', 50],
    ]);
    // Inside the sender its variable is there all the time: a drop on the bus is not its concern.
    expect(of('REC_SENDER').map((x) => [x[0], x[1], x[2]])).toEqual([0, 100, 200, 300, 400, 500, 600, 700, 800].map((t) => [t, t, 'ok']));
    // Inside the receiver it has the time of what was received, and is stale when the receiver says so.
    const received = of('REC_RECEIVER');
    expect(received.filter((x) => x[0] === 400 || x[0] === 500).map((x) => [x[2], x[1]])).toEqual([['stale', 280], ['stale', 280]]);
    expect(received.filter((x) => x[2] === 'ok').every((x) => (x[0] as number) - (x[1] as number) <= 100)).toBe(true);
    expect(r.records[0]).toMatchObject({ lru: 'ADAHRS-L', target: 'fti', unit: 'm/s' });
  });

  it('brings three sources to three variables, and with one cut its variable alone is stale', () => {
    const d = connected({ sources: 3, onLoss: 'mark invalid' });
    const rows = table([...AIR, '0,ADAHRS-C,out.cas_mps,110,m/s', '0,ADAHRS-R,out.cas_mps,120,m/s']);
    const states = (r: ReturnType<typeof runPlan>) => [1, 2, 3].map((n) => { const w = at(r, `in.cas_mps_${n}`, 1000); return [w.state, w.value === null ? null : Math.round(w.value as number)]; });
    expect(states(run(d, rows))).toEqual([['ok', 100], ['ok', 110], ['ok', 120]]);
    const cut = run(d, rows, { cuts: [{ lru: ADC, port: 'P1', fromMs: 500 }] });
    expect(states(cut)).toEqual([['ok', 100], ['stale', null], ['ok', 120]]);
    // The last frame arrives shortly after 480 ms, and the signal is stale 100 ms later.
    expect([at(cut, 'in.cas_mps_2', 580).state, at(cut, 'in.cas_mps_2', 590).state]).toEqual(['ok', 'stale']);
  });

  it('refuses a plan that is not ready, and files that do not go together', () => {
    const open = connectionPlan({ ...c.project, signalBindings: c.project.signalBindings.slice(1) }, 'ICD-CFG-9');
    expect(() => readPlan(open.text, c.simulation)).toThrow(/not ready[\s\S]*has no name for it/);
    expect(() => readPlan(c.text, new TextEncoder().encode(`${new TextDecoder().decode(c.simulation)}\n`))).toThrow('another file for simulation');
    expect(() => readPlan(JSON.stringify({ ...c.plan, source: { ...c.plan.source, checksum: '0'.repeat(64) } }), c.simulation)).toThrow('different designs');
    expect(() => readPlan(JSON.stringify({ ...c.plan, formatVersion: 1 }), c.simulation)).toThrow('reads versions 2 and 3');
    expect(() => readPlan('{}', c.simulation)).toThrow('not a connection plan');
    expect(() => run(c, table(['0,ADAHRS-L,out.nothing,1,']))).toThrow('no such variable');
    expect(() => table(['0,ADAHRS-L,out.cas_mps,fast,'])).toThrow('no time or value that can be read');
    expect(() => readTable('variable,value')).toThrow('no column "lru"');
  });

  it('says what it leaves out', () => {
    const said = run(c, table(AIR)).leftOut.join('\n');
    expect(said).toContain('Real hardware: FCC-B receives ICD-PHY-0001-F1 at port P1');
    expect(said).toContain('Not checked: the targets and bindings');
    const p = { ...analogProject(), configurations: [{ id: 'ICD-CFG-8', name: 'All software', default: FSW, lrus: {} }] };
    const { text, plan } = connectionPlan(p, 'ICD-CFG-8');
    // The sample has values with no name in flight software, so its plan is made to say it is ready.
    const simulation = new TextEncoder().encode(simulationFiles(p)[0].make());
    const read = readPlan(JSON.stringify({ ...JSON.parse(text), ready: true }), simulation);
    const rows: Row[] = plan.variables.filter((v) => v.access === 'read').map((v) => ({ tMs: 0, lru: v.lru, variable: v.id, value: 0 }));
    const left = runPlan(read.file, read.plan, rows).leftOut.join('\n');
    expect(left).toContain('Analog channel ICD-PHY-0308-A1 of SPT-L: the file for simulation has no channels');
    expect(left).toContain(`Discrete ${plan.discretes![0].discrete}, which is not complete: the end at`);
    expect(left).toContain('has no variable, and none can be stored for it yet');
  });

  describe('from the command line', () => {
    const dir = mkdtempSync(join(tmpdir(), 'icd-plan-'));
    afterAll(() => rmSync(dir, { recursive: true, force: true }));
    const file = (name: string, text: string | Uint8Array) => { writeFileSync(join(dir, name), text); return join(dir, name); };
    const node = (...args: string[]) => spawnSync(process.execPath, [join(__dirname, '../examples/simulation/run.mjs'), ...args], { encoding: 'utf8' });
    const paths = [file('sim.json', c.simulation), '--plan', file('plan.json', c.text)];
    const values = (rows: string[]) => ['--values', file('values.csv', ['time_ms,lru,variable,value,unit', ...rows].join('\r\n'))];

    it('writes the receiver’s variables', () => {
      const out = join(dir, 'writes.csv');
      const r = node(...paths, ...values(AIR), '--out', out);
      expect([r.status, r.stderr]).toEqual([0, '']);
      expect(r.stdout).toContain('FCC-A in.cas_mps_1 = 99.9951389 m/s (ok at 1000 ms');
      expect(r.stdout).toContain('Left out:\n- ');
      expect(readFileSync(out, 'utf8').split('\n')[0]).toBe('time_ms,lru,variable,value,unit,state');
      expect(readFileSync(out, 'utf8')).toContain('\n20,FCC-A,in.cas_mps_1,99.99513888888');
    });
    it('ends with 1 when a value could not be sent, and with 2 when it cannot run', () => {
      const r = node(...paths, ...values(['0,ADAHRS-L,out.cas_mps,300,m/s', AIR[1]]));
      expect(r.status).toBe(1);
      expect(r.stdout).toContain('Not sent:\n- 0 ms: ADAHRS-L out.cas_mps is ');
      expect(node(...paths).status).toBe(2);
      expect(node(file('other.json', `${new TextDecoder().decode(c.simulation)}\n`), ...paths.slice(1), ...values(AIR)).stderr).toContain('another file for simulation');
    });
  });
});
