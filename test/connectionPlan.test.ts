import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import schema from '../docs/connections.schema.json';
import { run } from '../src/cli/run';
import { EXIT } from '../src/cli/result';
import { named } from '../src/storage/names';
import { opened, recordsBehind } from '../src/storage/records';
import { loadReadOnly } from '../src/storage/readOnly';
import { candidateOf, release } from '../src/webview/lib/baselines';
import { commitChanges, pendingChanges } from '../src/webview/lib/changes';
import { changeId } from '../src/webview/lib/diff';
import { integrationChecksum, type Integration } from '../src/webview/lib/bindings/data';
import { connectionPlan } from '../src/webview/lib/bindings/plan/build';
import type { ConnectionPlan } from '../src/webview/lib/bindings/plan/file';
import { sha256 } from '../src/webview/lib/sha256';
import type { SimulationFile } from '../src/webview/lib/simulation/file';
import { simulationFiles } from '../src/webview/lib/simulation/files';
import { sampleProject } from '../src/webview/model/sample';
import type { Project, SignalBinding } from '../src/webview/model/types';
import { analogProject } from './analogFixture';
import { ADL, AIRCRAFT, airData, BENCH, bind, CAS, configurations, DESKTOP, FCCA, FSW, FTI, HIL, reference, SAT, SIL, sub } from './bindingsResolverFixture';
import { folderOf, held, scratch } from './cliFolder';
import { faults } from './simulationSchema';

/** The case of issue #276 as one project, with its integration data. */
function whole(change: (d: Integration) => void = () => {}, p = airData()): Project {
  const { project, data } = reference(p);
  const d = structuredClone(data);
  change(d);
  return { ...project, ...d, records: recordsBehind(project) };
}
const reload = async (folder: string): Promise<Project> => named(opened((await loadReadOnly(folder))!.project));
const released = (project: Project): Project => {
  const p = commitChanges(project, pendingChanges(project).map(changeId), { author: 'A', message: 'm', date: '2026-05-06T07:00:00Z' });
  const r = release(p, candidateOf(p), '2.4', 'someone', '2026-05-06T07:08:09Z');
  if (r.error) throw new Error(r.error);
  return r.project;
};
const read = (file: string): ConnectionPlan => JSON.parse(readFileSync(file, 'utf8'));
const simulationOf = (p: Project): SimulationFile => JSON.parse(simulationFiles(p)[0].make());

/** Every field of the schema, and every field of a value, as paths. */
function described(s: any, at = '$'): string[] {
  if (s.$ref) return described((schema.$defs as any)[s.$ref.replace('#/$defs/', '')], at);
  return [
    ...(s.anyOf ?? []).flatMap((x: any) => described(x, at)),
    ...Object.entries(s.properties ?? {}).flatMap(([k, x]) => [`${at}.${k}`, ...described(x, `${at}.${k}`)]),
    ...(s.items ? described(s.items, `${at}[]`) : []),
  ];
}
function written(v: unknown, at = '$'): string[] {
  if (Array.isArray(v)) return v.flatMap((x) => written(x, `${at}[]`));
  if (!v || typeof v !== 'object') return [];
  return Object.entries(v).flatMap(([k, x]) => [`${at}.${k}`, ...written(x, `${at}.${k}`)]);
}
const follows = (plan: ConnectionPlan) => faults(JSON.parse(JSON.stringify(plan)), schema as Record<string, unknown>);

/** Plans with discretes: complete, incomplete, recorded both ways, with a name set aside and one of a link without both ends. */
function discretePlans(): ConnectionPlan[] {
  const s = sampleProject();
  const [fcca, fccb, dsc] = ['ICD-DEV-0004', 'ICD-DEV-0005', 'ICD-DSC-0001'];
  const own = (target: string, device: string, path: string, more: object = {}) => ({ id: `ICD-BND-${path}`, target, device, discreteId: dsc, path, ...more }) as unknown as SignalBinding;
  const data: Integration = {
    targets: [{ id: HIL, key: 'hil', name: 'Bench HIL', kind: 'software', names: 'target' }, { id: FTI, key: 'fti', name: 'Recorder', kind: 'observer', names: 'target' }],
    signalBindings: [own(HIL, fcca, 'out'), own(HIL, fccb, 'in'), own(FTI, fcca, 'wire', { point: 'wire', sample: 'update' }), own(FTI, fccb, 'kept', { point: 'variable', sample: { rateHz: 10 }, optional: true })],
    configurations: [{ id: 'ICD-CFG-7', name: 'Bench', default: HIL, lrus: {}, observers: [FTI] }, { id: 'ICD-CFG-6', name: 'Flight', default: FSW, lrus: {}, observers: [] }],
  };
  const p = { ...s, ...data };
  const gone = { ...p, discreteLinks: p.discreteLinks.map((l) => ({ ...l, discretes: l.discretes.filter((d) => d.id !== dsc) })) };
  const open = { ...p, discreteLinks: [...p.discreteLinks, { ...p.discreteLinks[0], bus: 'DISC-X', to: '', discretes: [{ ...p.discreteLinks[0].discretes[0], id: 'ICD-DSC-0009' }] }] };
  return [connectionPlan(p, 'ICD-CFG-7').plan, connectionPlan(p, 'ICD-CFG-6').plan, connectionPlan(gone, 'ICD-CFG-7').plan, connectionPlan(open, 'ICD-CFG-7').plan];
}

/** Between them these have every field a plan can have. */
function everyKind(): ConnectionPlan[] {
  const p = whole((d) => {
    d.configurations![0].observers = [FTI];
    d.signalBindings!.push(
      bind(SIL, 'ICD-DEV-0099', CAS, 'gone'),
      bind(FTI, ADL, CAS, 'inside', { point: 'variable', sample: { rateHz: 10 }, optional: true }),
      bind(FTI, FCCA, CAS, 'wired', { point: 'wire', sample: 'update', subscriptionId: sub(airData()) }),
    );
  });
  const analog = analogProject();
  // A recorder on an analog channel, from the wire.
  const link = analog.realizations.find((r) => r.channels?.length)!;
  const channel = link.channels![0];
  const sender = analog.devices.find((d) => analog.roles[link.messageId]?.[d.id] === 'P')!;
  const analogData: Integration = {
    targets: [{ id: FTI, key: 'fti', name: 'Recorder', kind: 'observer', names: 'target' }],
    signalBindings: [bind(FTI, sender.uid!, channel.signalId, 'volts', { point: 'wire', sample: 'update', unit: undefined })],
    configurations: [{ id: 'ICD-CFG-9', name: 'All hardware', default: 'hardware', lrus: {}, observers: [FTI] }, { id: 'ICD-CFG-8', name: 'All software', default: FSW, lrus: {} }],
  };
  const out = released(whole());
  return [
    ...[DESKTOP, BENCH, AIRCRAFT].map((c) => connectionPlan(p, c).plan),
    ...['ICD-CFG-9', 'ICD-CFG-8'].map((c) => connectionPlan({ ...analog, ...analogData }, c).plan),
    connectionPlan(out, DESKTOP, out.baselines.at(-1)).plan,
    connectionPlan({ ...out, baseline: '2.4' }, DESKTOP).plan,
    // With a list of names, against which every name of the HIL is wrong.
    connectionPlan(whole((d) => { d.symbolLists = [{ id: HIL, file: 'hil.csv', read: '2026-05-06T07:08:09Z', symbols: [{ name: 'none' }] }]; }), BENCH).plan,
    ...discretePlans(),
  ];
}

describe('the schema of the connection plan', () => {
  const plans = everyKind();
  it('has every field that a plan has', () => {
    for (const x of plans) expect(follows(x)).toEqual([]);
    expect(follows({ ...plans[0], more: 1 } as ConnectionPlan)).toEqual(['$: more is not in the schema']);
  });
  it('has no field that no plan has', () => {
    const seen = new Set(plans.flatMap((x) => written(x)));
    expect([...new Set(described(schema))].filter((x) => !seen.has(x))).toEqual([]);
  });
});

describe('the connection plan', () => {
  const p = whole();

  it('is the same to the byte for the same input, in whatever order it is stored', () => {
    const turn = <T,>(x: T[] | undefined) => [...(x ?? [])].reverse();
    const shuffled = { ...p, signalBindings: turn(p.signalBindings), targets: turn(p.targets), configurations: turn(p.configurations) };
    // The checksum of a working copy goes by the order of its records, as the file for simulation has it.
    const design = { ...shuffled, records: undefined, devices: turn(p.devices), signals: turn(p.signals), mappings: turn(p.mappings) } as Project;
    const without = ({ source: _source, simulationFile: _file, ...rest }: ConnectionPlan) => JSON.stringify(rest);
    for (const c of [DESKTOP, BENCH, AIRCRAFT]) {
      expect(connectionPlan(shuffled, c).text).toBe(connectionPlan(p, c).text);
      expect(without(connectionPlan(design, c).plan)).toBe(without(connectionPlan(p, c).plan));
    }
  });

  it('says where it is from and what it goes with', () => {
    const { plan, name, text } = connectionPlan(p, BENCH);
    const simulation = simulationFiles(p)[0].make();
    expect(name).toBe('icd-connections-HIL-bench-01.json');
    expect(text.endsWith('}\n')).toBe(true);
    expect(plan).toMatchObject({ format: 'icd-workbench-connections', formatVersion: 2, configuration: { id: BENCH, name: 'HIL bench 01' }, ready: false, observersReady: true, symbols: 'not checked' });
    expect(plan.source).toEqual(JSON.parse(simulation).source);
    expect(plan.simulationFile.sha256).toBe(sha256(new TextEncoder().encode(simulation)));
    expect(plan.integration.sha256).toBe(integrationChecksum(p));
    expect(plan.diagnostics.map((d) => d.code)).toContain('unbound');
    expect(plan.lrus[0]).toEqual({ id: ADL, name: 'ADAHRS-L', runs: 'software', target: HIL });
    expect(plan.targets).toEqual([{ id: HIL, key: 'hil', name: 'Bench HIL', kind: 'software', names: 'target' }]);
    expect(text).not.toMatch(/"date"|"at":/);
  });

  it('has each variable lead back to its binding, subscription and field', () => {
    const { plan } = connectionPlan(p, DESKTOP);
    const sim = simulationOf(p);
    const frames = sim.transmissions.flatMap((t) => t.frames.map((f) => ({ ...f, transmission: t.id })));
    const byId = new Map(plan.variables.map((v) => [v.id, v]));
    expect(byId.size).toBe(plan.variables.length);
    for (const v of plan.variables) {
      if (v.target !== FSW) expect(p.signalBindings!.find((b) => b.id === v.id)).toMatchObject({ device: v.lru, signalId: v.signal, path: v.path });
      else expect(v.id).toBe([v.target, v.lru, v.signal, v.subscription, v.frame, v.port].filter(Boolean).join('/'));
      expect(sim.signals.map((s) => s.id)).toContain(v.signal);
      if (v.access === 'write') expect(sim.subscriptions.find((s) => s.id === v.subscription)).toMatchObject({ lru: v.lru });
    }
    const fields = plan.frames.flatMap((f) => f.fields.map((x) => ({ ...x, frame: f })));
    for (const x of fields) {
      expect(frames.find((f) => f.id === x.frame.frame)).toMatchObject({ transmission: x.frame.transmission });
      expect(byId.get(x.variable!)).toMatchObject({ signal: x.signal, lru: x.frame.lru, frame: x.frame.frame, access: 'read' });
    }
    for (const d of plan.deliveries) for (const w of d.writes) expect(byId.get(w.variable)).toMatchObject({ signal: w.signal, lru: d.lru, subscription: d.subscription, frame: d.frame, port: d.port, access: 'write' });
    expect(plan.variables.filter((v) => !fields.some((x) => x.variable === v.id) && !plan.deliveries.some((d) => d.writes.some((w) => w.variable === v.id)))).toEqual([]);
  });

  it('does not change the file for simulation, and is no part of a release', () => {
    expect(simulationFiles(p)[0].make()).toBe(simulationFiles(airData({ mappings: p.mappings }))[0].make());
    expect(simulationOf(p).formatVersion).toBe(1);
  });

  it('calls an LRU that is gone by its last name, on the command line too', async () => {
    const gone = { ...whole((d) => {
      d.signalBindings!.push(bind(SIL, 'ICD-DEV-0009', CAS, 'lost'));
      d.configurations![0].lrus['ICD-DEV-0009'] = 'off';
    }), removedIds: { 'ICD-DEV-0009': 'ADAHRS-X' } };
    const said = (x: ConnectionPlan) => x.diagnostics.filter((d) => d.lru === 'ICD-DEV-0009').map((d) => [d.code, d.message.split(/[,:]/)[0], d.message.includes('ICD-DEV-0009')]);
    const expected = [['lru-gone', 'Desktop SIL names ADAHRS-X', false], ['set-aside', 'ADAHRS-X', false]];
    expect(said(connectionPlan(gone, DESKTOP).plan)).toEqual(expected);
    const out = join(scratch(), 'plan.json');
    await run(['connections', folderOf(gone), '--configuration', DESKTOP, '--out', out, '--fail-on', 'none']);
    expect(said(read(out))).toEqual(expected);
  });

  it('is not made of integration data that a newer version wrote, or without the configuration', () => {
    expect(() => connectionPlan({ ...p, integrationNewer: 2 }, BENCH)).toThrow(/newer version/);
    expect(() => connectionPlan(p, 'ICD-CFG-404')).toThrow(/no configuration/);
  });
});

describe('the plan of a baseline', () => {
  const out = released(whole());
  const baseline = out.baselines.at(-1)!;
  /** After the release the static air temp is gone, and nothing else. */
  const later: Project = { ...out, records: undefined, signals: out.signals.filter((s) => s.id !== SAT), messages: out.messages.map((m) => ({ ...m, signalIds: m.signalIds.filter((s) => s !== SAT) })) };

  it('is that of its design with the integration data of today', () => {
    const data = { ...later, signalBindings: later.signalBindings!.map((b) => (b.path === 'model.cas_mps' ? { ...b, path: 'renamed' } : b)) };
    const { plan } = connectionPlan(data, DESKTOP, baseline);
    expect(follows(plan)).toEqual([]);
    expect(plan.source).toEqual({ kind: 'baseline', label: '2.4', id: baseline.id, revision: baseline.revision, checksum: baseline.checksum });
    expect(plan.integration.sha256).toBe(integrationChecksum(data));
    expect(plan.variables.map((v) => v.path)).toEqual(['renamed', 'model.sat_k', 'calibratedAirspeed_mps', 'staticAirTemp']);
    expect(plan.variables.at(-1)!.subscription).toBe(sub(out));
    expect(plan.diagnostics).toEqual([]);
    expect(plan.ready).toBe(true);
  });
  it('sets aside in the working copy a value that is gone since', () => {
    const { plan } = connectionPlan(later, DESKTOP);
    expect(plan.variables.map((v) => v.signal)).not.toContain(SAT);
    expect(plan.diagnostics).toMatchObject([
      { code: 'set-aside', reason: 'signal-gone', signal: SAT, lru: ADL, target: SIL },
      // FCC-A runs its flight software here, so a variable of it counts too.
      { code: 'set-aside', reason: 'signal-gone', signal: SAT, lru: FCCA, target: FSW },
    ]);
  });
  it('sets aside a binding of what the baseline does not have yet', () => {
    const data = { ...out, signalBindings: [...out.signalBindings!, bind(SIL, FCCA, 'ICD-SIG-0999', 'new', { subscriptionId: sub(out) })] };
    expect(connectionPlan(data, DESKTOP, baseline).plan.diagnostics).toMatchObject([{ code: 'set-aside', reason: 'signal-gone', signal: 'ICD-SIG-0999' }]);
  });
  it('goes with the file for simulation that the release has', async () => {
    const folder = folderOf(out);
    const to = scratch();
    expect((await run(['simulation', folder, '--baseline', '2.4', '--out', to])).code).toBe(EXIT.ok);
    expect((await run(['connections', folder, '--configuration', DESKTOP, '--baseline', '2.4', '--out', join(to, 'plan.json')])).code).toBe(EXIT.ok);
    const plan = read(join(to, 'plan.json'));
    expect(plan.simulationFile.sha256).toBe(sha256(new Uint8Array(readFileSync(join(to, 'icd-simulation.json')))));
    expect(plan.variables).toHaveLength(4);
    expect(readFileSync(join(to, 'plan.json'), 'utf8')).toBe(connectionPlan(await reload(folder), DESKTOP, (await reload(folder)).baselines.at(-1)).text);
  });
});

describe('icd-workbench connections', () => {
  const folder = folderOf(whole());
  const ask = (...args: string[]) => run(['connections', folder, ...args]);

  it('writes the plan of a configuration, named or by its ID, as the page makes it', async () => {
    const to = scratch();
    const before = held(folder);
    const r = await ask('--configuration', 'Desktop SIL', '--out', join(to, 'a.json'));
    expect([r.code, r.stderr]).toEqual([EXIT.ok, '']);
    expect(r.stdout).toContain('the connections are ready');
    expect((await ask('--configuration', DESKTOP, '--out', join(to, 'b.json'))).code).toBe(EXIT.ok);
    expect(readFileSync(join(to, 'a.json'), 'utf8')).toBe(readFileSync(join(to, 'b.json'), 'utf8'));
    expect(readFileSync(join(to, 'a.json'), 'utf8')).toBe(connectionPlan(await reload(folder), DESKTOP).text);
    expect((await ask('--configuration', 'HIL bench 01', '--out', join(to, 'a.json'))).code).toBe(EXIT.fault);
    expect(read(join(to, 'a.json')).configuration.id).toBe(DESKTOP);
    expect(held(folder)).toEqual(before);
  });
  it('writes a plan that is not ready, says why, and fails by it', async () => {
    const out = join(scratch(), 'plan.json');
    const r = await ask('--configuration', 'HIL bench 01', '--out', out);
    expect(r.code).toBe(EXIT.failing);
    expect(r.stdout).toContain('unbound: ADAHRS-L sends [Static Air Temp] in ICD-PHY-0001-F1 on CAN-A, and Bench HIL has no name for it there. Enter one.');
    expect(r.stdout).toContain('not ready, 1 error');
    expect(read(out).ready).toBe(false);
    expect((await ask('--configuration', BENCH, '--out', out, '--fail-on', 'none')).code).toBe(EXIT.ok);
    const json = JSON.parse((await ask('--configuration', BENCH, '--out', out, '--json')).stdout);
    expect(json).toMatchObject({ ready: false, errors: [{ code: 'unbound', record: SAT }], files: [{ key: 'connections', state: 'unchanged' }] });
  });
  it('lists the names when the one asked for is unknown or meant twice', async () => {
    const out = join(scratch(), 'plan.json');
    const unknown = await ask('--configuration', 'Bench', '--out', out);
    expect(unknown.code).toBe(EXIT.usage);
    for (const c of configurations()) expect(unknown.stderr).toContain(`"${c.name}" (${c.id})`);
    const twice = folderOf(whole((d) => { d.configurations![2].name = 'Desktop SIL'; }));
    const r = await run(['connections', twice, '--configuration', 'Desktop SIL', '--out', out]);
    expect(r.code).toBe(EXIT.usage);
    expect(r.stderr).toContain(`Several configurations are called "Desktop SIL": "Desktop SIL" (${DESKTOP}), "Desktop SIL" (${AIRCRAFT})`);
    expect((await run(['connections', folderOf(airData()), '--configuration', 'x', '--out', out])).stderr).toContain('has none yet');
    expect(existsSync(out)).toBe(false);
  });
  it('needs a configuration, a file, and one outside the data folder', async () => {
    const out = join(scratch(), 'plan.json');
    expect((await ask('--out', out)).code).toBe(EXIT.usage);
    expect((await ask('--configuration', BENCH)).code).toBe(EXIT.usage);
    expect((await ask('--configuration', BENCH, '--out', join(folder, 'plan.json'))).code).toBe(EXIT.usage);
    expect((await ask('--configuration', BENCH, '--baseline', '9.9', '--out', out)).code).toBe(EXIT.usage);
    expect(existsSync(join(folder, 'plan.json'))).toBe(false);
  });
  it('refuses integration data of a newer version', async () => {
    const newer = folderOf(whole());
    writeFileSync(join(newer, 'integration/integration.json'), '{ "format": 99 }\n');
    const r = await run(['connections', newer, '--configuration', BENCH, '--out', join(scratch(), 'plan.json')]);
    expect(r.code).toBe(EXIT.invalid);
    expect(r.stderr).toContain('newer version');
  });
});
