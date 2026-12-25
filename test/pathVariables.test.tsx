import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { named, stored } from '../src/storage/names';
import { recordsBehind } from '../src/storage/records';
import { baselineProject, candidateOf, GENERATOR, release } from '../src/webview/lib/baselines';
import { commitChanges, pendingChanges } from '../src/webview/lib/changes';
import { changeId } from '../src/webview/lib/diff';
import { fixPaths } from '../src/webview/lib/bindings/fixPaths';
import { pathsByMessage, pathsOfProject } from '../src/webview/lib/bindings/paths';
import { leftOutOf } from '../src/webview/lib/bindings/pathVariables';
import { fixRequirementIds } from '../src/webview/lib/requirementIds';
import { aboutSignal, formulaFor, formulasOf, projectRequirements, repeatedIds, requirementsCsv, signalRequirements, templateOf, type SignalRequirement } from '../src/webview/lib/requirements';
import { checksum } from '../src/webview/lib/sha256';
import { simulationFile, simulationText } from '../src/webview/lib/simulation/build';
import type { Source } from '../src/webview/lib/simulation/file';
import { simulinkFiles } from '../src/webview/lib/simulink/files';
import { exampleProject, sampleProject } from '../src/webview/model/sample';
import { ProjectProvider } from '../src/webview/model/store';
import type { Project, SoftwareMapping } from '../src/webview/model/types';
import { Requirements } from '../src/webview/screens/Requirements';
import { ADL, airData, CAS, FCCA, FCCB, SAT, sub } from './bindingsResolverFixture';
import { releasable } from './releaseFixture';
import { fromFiles, toFiles } from './present';
import { edit, random } from './requirementEdits';
import { faults } from './simulationSchema';

/* Step 5 of section 15 of docs/design/signal-bindings.md: what the requirements and the exports say where paths have variables of their own. */

afterEach(cleanup);
const SOURCE: Source = { kind: 'working copy', checksum: '0'.repeat(64) };
const F = (n: number) => `ICD-PHY-000${n}-F1`;
const variable = (name: string, more: Partial<SoftwareMapping> = {}): SoftwareMapping => ({ device: 'FCC-A', signalId: CAS, variable: name, type: 'float32', requirement: '', ...more });
/** FCC-A has a second port on CAN-A. */
const twoPorts = (mappings: (p: Project) => SoftwareMapping[]): Project => {
  const p = airData();
  const q = { ...p, devices: p.devices.map((d) => (d.id === 'FCC-A' ? { ...d, ports: [...d.ports, { id: 'P2', name: 'CAN2', bus: 'CAN-A' }] } : d)) };
  return { ...q, mappings: mappings(q) };
};
const at = (p: Project, port: string) => ({ subscriptionId: sub(p), frameId: F(1), port });
const split = () => twoPorts((p) => [variable('one', { ...at(p, 'P1'), simulation: 'S1', requirement: 'SRS-1' }), variable('two', { ...at(p, 'P2'), unit: 'm/s' })]);
/** A project put together by hand, with the records that are behind it. */
const remade = (p: Project): Project => { const q = named(stored(p)); return { ...q, records: recordsBehind(q) }; };
/** ADAHRS-L sends the air data on a second bus as well, and FCC-A gets it from there. */
const twoBuses = (mappings: (p: Project) => SoftwareMapping[]): Project => {
  const p = airData();
  const { records: _r, ...rest } = p;
  const also = { ...p.realizations[0], id: 'ICD-PHY-0009', bus: 'CAN-B', frames: p.realizations[0].frames.map((f) => ({ ...f, id: 'ICD-PHY-0009-F1', code: { ...f.code!, name: 'Second' } })) };
  const q = remade({
    ...rest, buses: [...p.buses, { ...p.buses[0], id: 'ICD-BUS-0009', name: 'CAN-B', code: 'CAN-B' }], realizations: [...p.realizations, also],
    devices: p.devices.map((d) => (d.id === 'FCC-B' ? d : { ...d, ports: [...d.ports, { id: 'P2', name: 'CAN2', bus: 'CAN-B' }] })),
  } as Project);
  return { ...q, mappings: mappings(q) };
};
const committed = (p: Project) => commitChanges(p, pendingChanges(p).map(changeId), { message: 'why', author: 'reviewer', date: '2026-01-02T03:04:05Z' });
const old = (p: Project): Project => { const { requirementIds: _new, ...rest } = p; return rest; };
const fresh = (p: Project): Project => ({ ...p, requirementIds: { scheme: 2 } as Project['requirementIds'] });
const texts = (p: Project, signal = CAS) => new Map(signalRequirements(p, signal).map((r) => [r.id, r]));
const mine = (p: Project, part: string) => signalRequirements(p, CAS).filter((r) => r.id.includes(part));
const file = (p: Project, lru?: string) => simulationFile(p, SOURCE, lru);
const gap = (p: Project, code: string, lru?: string) => file(p, lru).notModelled.find((g) => g.code === code)?.items.map((x) => [x.id, x.detail]);
const matlab = (p: Project, key: string) => simulinkFiles(p).find((f) => f.key === key)!.make!();
const rowsOf = (text: string) => { const from = text.indexOf('icd.mappings = '); return text.slice(from, text.indexOf(');', from)); };

describe('the sample', () => {
  /** Made by the program as it was before paths had variables of their own (6f300977): requirements, the file for simulation, and those of each LRU and for Simulink together. */
  const WAS = [["206e7d9991773533", "8e9e254282c3759d", 21, "1855c84c577b7cb2"], ["5d6f9b5f0cccf97d", "8e9e254282c3759d", 21, "1855c84c577b7cb2"]];
  it('has the same requirements and exports to the byte, but for the version that made them', () => {
    const sum = (text: string) => checksum(text.replaceAll(GENERATOR, 'G')).slice(0, 16);
    expect([sampleProject(), exampleProject()].map((p) => {
      const simulation = (lru?: string) => simulationText(simulationFile(p, { kind: 'working copy', checksum: 'x' }, lru));
      const all = [requirementsCsv(p, projectRequirements(p)), simulation(), ...p.devices.map((d) => simulation(d.id)), ...simulinkFiles(p).map((x) => x.make?.() ?? '')].map(sum);
      return [all[0], all[1], all.length, sum(all.slice(2).join())];
    })).toEqual(WAS);
  });
});

describe('requirements of paths with variables of their own', () => {
  const received = ['LLR-0611-CAN-A_P0001-F1_FCC-A_P1-', 'LLR-0611-CAN-A_P0001-F1_FCC-A_P2-'];
  it.each([['made of permanent IDs', fresh, 'LLR-0611-FCC-A_M0001'], ['numbered by order', old, 'LLR-0611-FCC-A']] as const)('have the IDs of the design, beside those that were there, in IDs %s', (_what, scheme, above) => {
    const p = scheme(split());
    const was = [...texts({ ...p, mappings: [] }).keys()];
    const now = [...texts(p).keys()];
    expect(now.filter((id) => !was.includes(id))).toEqual(received.flatMap((x) => ['020', '040', '050'].map((n) => x + n)));
    expect(was.filter((id) => !now.includes(id))).toEqual([]);
    expect(repeatedIds(projectRequirements(p))).toEqual([]);
    const all = texts(p);
    expect(all.get(`${above}-020`)!.text).toBe('FCC-A software shall store the value of [Calibrated Airspeed] received from ADAHRS-L in a software variable of its own for each path.');
    expect(all.get(`${above}-040`)!.text).toMatch(/ to the software variable of each path\.$/);
    expect(all.get(`${received[0]}020`)!.text).toBe('FCC-A software shall store the value of [Calibrated Airspeed] received in frame ICD-PHY-0001-F1 on CAN-A at port CAN1 in software variable one of type float32.');
    expect(all.get(`${received[1]}020`)!.text).toMatch(/at port CAN2 in software variable two of type float32 in m\/s\.$/);
    expect(all.get(`${received[1]}050`)).toMatchObject({ allocatedTo: 'Simulation', tbd: true });
  });

  it('trace to the one above them, which keeps its trace to the HLRs, and with the requirement of the variable', () => {
    for (const p of [fresh(split()), old(split())]) {
      const all = texts(p);
      const up = all.get(`${received[0]}020`)!.traces;
      expect(up).toEqual([[...all.keys()].find((id) => /LRU?.*FCC-A(_M0001)?-020$/.test(id) && !id.includes('_P')), 'SRS-1']);
      expect(all.get(up[0])!.traces.length).toBeGreaterThan(0);
      expect(all.get(up[0])!.traces.every((id) => all.get(id)?.level === 'HLR')).toBe(true);
      for (const r of all.values()) for (const t of r.traces) if (/^(HLR|LLR)-/.test(t)) expect(all.has(t), `${r.id} to ${t}`).toBe(true);
    }
  });

  it('are written for a sender by its frames, and are one text where every frame has the same variable', () => {
    const sent = (p: Project, name: string, frame: string) => variable(name, { device: 'ADAHRS-L', frameId: frame });
    const p = fresh(twoBuses((q) => [sent(q, 'a', F(1)), sent(q, 'b', 'ICD-PHY-0009-F1')]));
    expect(mine(p, '_ADAHRS-L-').map((r) => r.id)).toEqual(['210', '250'].map((n) => `LLR-0611-CAN-A_P0001-F1_ADAHRS-L-${n}`).concat(['210', '250'].map((n) => `LLR-0611-CAN-B_P0009-F1_ADAHRS-L-${n}`)));
    expect(texts(p).get('LLR-0611-CAN-B_P0009-F1_ADAHRS-L-210')!.text).toBe('ADAHRS-L software shall source the value of [Calibrated Airspeed] sent in frame ICD-PHY-0009-F1 on CAN-B from software variable b of type float32.');
    expect(texts(p).get('LLR-0611-ADAHRS-L_M0001-010')!.text).toBe('ADAHRS-L software shall source the transmitted value of [Calibrated Airspeed] from a software variable of its own for each path.');
    const same = fresh(twoBuses((q) => [sent(q, 'a', F(1)), sent(q, 'a', 'ICD-PHY-0009-F1')]));
    const before = fresh(twoBuses(() => [variable('a', { device: 'ADAHRS-L' })]));
    expect(requirementsCsv(same, projectRequirements(same))).toBe(requirementsCsv(before, projectRequirements(before)));
  });

  it('change no text when a name only gets its path, or is marked as not assigned', () => {
    for (const scheme of [fresh, old]) {
      const one = scheme({ ...airData(), mappings: [variable('v', { simulation: 'S' })] });
      const csv = (p: Project) => requirementsCsv(p, projectRequirements(p));
      expect(csv(one)).toContain('software variable v of type');
      expect(csv({ ...one, mappings: [variable('v', { simulation: 'S', ...at(one, 'P1') })] })).toBe(csv(one));
      const several = scheme(twoPorts(() => [variable('v', { simulation: 'S' })]));
      expect(csv({ ...several, mappings: [variable('v', { simulation: 'S', unassigned: true })] })).toBe(csv(several));
      // Nor when an edit marks it: the second port goes, so that one path is left.
      const after = fixPaths({ ...several, devices: one.devices }, several);
      expect(after.mappings[0].unassigned).toBe(true);
      expect(csv(after)).toBe(csv(one));
    }
  });

  it('say [TBD] for a name whose path is gone, and for the path beside one that has a variable', () => {
    const gone = fresh({ ...airData(), mappings: [variable('v', { ...at(airData(), 'P7') })] });
    expect(texts(gone).get('LLR-0611-FCC-A_M0001-020')).toMatchObject({ tbd: true });
    const half = fresh(twoPorts((p) => [variable('one', at(p, 'P1')), variable('w', { subscriptionId: sub(p), unassigned: true })]));
    const all = texts(half);
    expect(all.get(`${received[0]}020`)!.text).toContain('software variable one');
    expect(all.get(`${received[1]}020`)!.text).toContain('software variable [TBD]');
    expect([...all.values()].some((r) => /variable w\b/.test(r.text))).toBe(false);
  });

  it('have the ID that the port is stored under, also before the first save', () => {
    const p = fresh(twoPorts((q) => [variable('one', at(q, 'P1'))]));
    const unsaved = { ...p, devices: p.devices.map((d) => ({ ...d, ports: d.ports.map(({ id, ...x }) => (id === 'P2' ? x : { id, ...x })) })) };
    expect(mine(unsaved, '_FCC-A_P').map((r) => r.id)).toEqual(mine(p, '_FCC-A_P').map((r) => r.id));
  });

  it('are the same for one signal alone, follow a formula of the screen, and match across both ways of making IDs', () => {
    const p = fresh(split());
    expect(signalRequirements(aboutSignal(p, CAS), CAS)).toEqual(signalRequirements(p, CAS));
    const follows = (r: SignalRequirement) => {
      const f = formulaFor(r)!;
      expect(formulasOf(p), r.id).toContain(f);
      expect(f.verification).toBe(r.verification);
      const words = (t: string) => t.split(/<[^>]+>/).map((x) => x.replace(/^ of type $|^ in $/, '').trim()).filter(Boolean);
      return templateOf(f, p).split(' | ').some((t) => { let i = 0; return words(t).every((w) => { const j = r.text.indexOf(w.replace(/\.$/, ''), i); i = j; return j >= 0; }); });
    };
    for (const r of signalRequirements(p, CAS).filter((x) => / software shall |^The simulation /.test(x.text) && x.text.includes('FCC-A'))) expect(follows(r), `${r.id}: ${r.text}`).toBe(true);
    expect(formulasOf(airData())).toHaveLength(formulasOf(p).length - 5);
    const before = signalRequirements(old(p), CAS).filter((r) => r.of?.path);
    expect(before.map((r) => [r.id, r.about])).toEqual(signalRequirements(p, CAS).filter((r) => r.of?.path).map((r) => [r.id, r.about]));
  });

  it('keep their IDs when a project changes to permanent ones, with two LRUs whose names give one code', () => {
    const odd = split();
    const { records: _r, mappings: _m, ...rest } = odd;
    const both = old(remade({ ...rest, mappings: [], devices: odd.devices.map((d) => (d.id === 'FCC-B' ? { ...d, id: 'FCC_A', code: 'FCC_A', ports: [...d.ports, { id: 'P2', name: 'CAN2', bus: 'CAN-A' }] } : d.id === 'FCC-A' ? { ...d, code: 'FCC-A' } : d)),
      roles: { 'ICD-MSG-0001': { 'ADAHRS-L': 'P', 'FCC-A': 'S', FCC_A: 'S' } } } as Project));
    const p: Project = { ...both, mappings: ['FCC-A', 'FCC_A'].flatMap((device) => ['P1', 'P2'].map((port) => variable(`${device}${port}`, { device, ...at(both, port), subscriptionId: sub(both, device) }))) };
    const ids = (q: Project) => projectRequirements(q).filter((r) => r.of?.path).map((r) => r.id);
    expect(ids(p)).toHaveLength(12);
    expect(repeatedIds(projectRequirements(p))).toEqual([]);
    const next = fixRequirementIds(committed(p));
    expect(next.requirementIds).toBeDefined();
    expect(ids(next)).toEqual(ids(p));
  });

  it('are the same from a released baseline, also after the names were changed, and so are the exports', () => {
    // As a folder that is opened: with its records.
    const start = named(fromFiles(toFiles(releasable())));
    const two = pathsOfProject(start).find((x) => x.paths.length > 1)!;
    const p = committed({ ...start, mappings: [...start.mappings.filter((m) => m.device !== two.value.device.id || m.signalId !== two.value.signal.id), ...two.paths.map((x, i): SoftwareMapping => ({
      device: two.value.device.id, signalId: x.signalId, frameId: x.frameId, ...(x.subscriptionId === undefined ? {} : { subscriptionId: x.subscriptionId, port: x.port }), variable: `own_${i}`, type: 'float', requirement: '' }))] });
    const { project, error } = release({ ...p, approvals: [] }, candidateOf(p), '9.1', 'reviewer', '2026-01-03T03:04:05Z');
    expect(error).toBeUndefined();
    const all = (q: Project) => [requirementsCsv(q, projectRequirements(q)), simulationText(file(q)), ...simulinkFiles(q).map((x) => rowsOf(x.make?.() ?? 'icd.mappings = );'))];
    const later = { ...project, mappings: [] };
    const frozen = all(baselineProject(later, later.baselines.find((b) => b.label === '9.1')!)!);
    expect(frozen).toEqual(all(p));
    for (const text of frozen.slice(0, 2)) for (const x of ['own_0', 'own_1']) expect(text).toContain(x);
  });

  it('are given out once and keep their meaning over many random edits', () => {
    let seen = 0;
    for (const start of [exampleProject(), sampleProject()]) for (let seed = 300; seed < 308; seed++) {
      const r = random(seed);
      const meant = new Map<string, string>();
      let p = start;
      for (let i = 0; i < 40; i++) {
        p = edit(p, r);
        // A variable of its own for each path of some values.
        if (i % 4 === 0) p = { ...p, mappings: p.messages.flatMap((m) => m.signalIds.flatMap((s) => p.devices.flatMap((d) => pathsByMessage(p, d.id, s, m.id).filter((x) => x.messageId === m.id)
          .map((x, n): SoftwareMapping => ({ device: d.id, signalId: s, ...(x.subscriptionId === undefined ? {} : { subscriptionId: x.subscriptionId, port: x.port }), frameId: x.frameId, variable: `v${n}`, type: '', requirement: '' }))))) };
        const now = projectRequirements(p);
        if (p.requirementIds) expect(repeatedIds(now), `seed ${seed}, edit ${i}`).toEqual([]);
        for (const x of now.filter((y) => y.of?.path)) {
          expect(meant.get(x.id) ?? x.about.join(), x.id).toBe(x.about.join());
          meant.set(x.id, x.about.join());
        }
        expect(repeatedIds(now.filter((y) => y.of?.path))).toEqual([]);
      }
      seen += meant.size;
    }
    expect(seen).toBeGreaterThan(200);
  }, 60_000);

  it('show beside the text, and not in it, that a name is not assigned, with the way there', () => {
    const p = fresh(twoPorts((q) => [variable('v', { subscriptionId: sub(q), unassigned: true })]));
    render(<ProjectProvider initial={p}><Requirements param={CAS} /></ProjectProvider>);
    const row = screen.getByText('LLR-0611-FCC-A_M0001-020').closest('tr')!;
    expect(row.textContent).toContain('v is not assigned to a path.');
    expect(within(row).getByRole('link', { name: 'Signal bindings' }).getAttribute('href')).toContain('software');
    expect(requirementsCsv(p, projectRequirements(p))).not.toContain('not assigned');
  });
});

describe('the file for simulation', () => {
  it('has the variables of paths in a list of their own, with frame and port, and nothing in the old one', () => {
    const p = split();
    for (const f of [file(p), file(p, 'FCC-A')]) {
      const s = f.subscriptions.find((x) => x.id === sub(p))!;
      expect(s.variables).toEqual([]);
      expect(s.variablesByPath).toEqual([
        { signal: CAS, variable: 'one', type: 'float32', simulation: 'S1', frame: F(1), port: 'P1' },
        { signal: CAS, variable: 'two', type: 'float32', unit: 'm/s', frame: F(1), port: 'P2' },
      ]);
      expect(faults(JSON.parse(simulationText(f)))).toEqual([]);
      expect(f.formatVersion).toBe(1);
    }
    const sent = twoBuses(() => [variable('a', { device: 'ADAHRS-L', frameId: F(1) }), variable('b', { device: 'ADAHRS-L', frameId: 'ICD-PHY-0009-F1' })]);
    expect(file(sent).messages[0]).toMatchObject({ variables: [], variablesByPath: [{ variable: 'a', frame: F(1) }, { variable: 'b', frame: 'ICD-PHY-0009-F1' }] });
    expect(file(sent).messages[0].variablesByPath!.some((x) => 'port' in x)).toBe(false);
  });

  it('is the same to the byte when a name only gets its path', () => {
    const p = { ...airData(), mappings: [variable('v')] };
    expect(simulationText(file({ ...p, mappings: [variable('v', at(p, 'P1'))] }))).toBe(simulationText(file(p)));
  });

  it('lists what it leaves out: a name that is not assigned or set aside, and a path without one', () => {
    const p = twoPorts((q) => [variable('one', at(q, 'P1')), variable('w', { subscriptionId: sub(q), unassigned: true }), variable('g', { ...at(q, 'P7') }), variable('t', { signalId: SAT })]);
    for (const lru of [undefined, 'FCC-A', 'ADAHRS-L']) {
      expect(gap(p, 'variable-path', lru)).toEqual([[FCCA, 'g, for [Calibrated Airspeed] (ICD-SIG-0611).'], [FCCA, 'w, for [Calibrated Airspeed] (ICD-SIG-0611).']]);
      expect(gap(p, 'path-variable', lru)).toEqual([[FCCA, '[Calibrated Airspeed] (ICD-SIG-0611), ICD-PHY-0001-F1 on CAN-A at port CAN2.']]);
    }
    expect(gap(p, 'variable-path', 'FCC-B')).toBeUndefined();
    const text = simulationText(file(p));
    expect(text).not.toMatch(/"variable": "[wg]"/);
    // One from before, with two paths and no mark, is where it was, and nothing says which path it is for.
    expect(file(p).subscriptions.find((x) => x.id === sub(p))!.variables).toEqual([{ signal: SAT, variable: 't', type: 'float32' }]);
    expect(leftOutOf(p).some((x) => x.signalId === SAT)).toBe(false);
    expect([ADL, FCCB].some((id) => leftOutOf(p).some((x) => x.device === id))).toBe(false);
  });
});

describe('the files for Simulink', () => {
  it('have the variable of each path, with frame and port, only where a signal has several', () => {
    const text = matlab(split(), 'simulink-lru:FCC-A');
    expect(rowsOf(text)).toContain("'signal_id', 'frame', 'port', 'variable'");
    expect(rowsOf(text).match(/'ICD-PHY-0001-F1', '(P\d)', '(\w+)'/g)).toEqual(["'ICD-PHY-0001-F1', 'P1', 'one'", "'ICD-PHY-0001-F1', 'P2', 'two'"]);
    const plain = { ...airData(), mappings: [variable('v')] };
    expect(rowsOf(matlab(plain, 'simulink-lru:FCC-A'))).not.toContain("'frame'");
    expect(matlab({ ...plain, mappings: [variable('v', at(plain, 'P1'))] }, 'simulink-lru:FCC-A')).toBe(matlab(plain, 'simulink-lru:FCC-A'));
  });

  it('give each frame its own variable, in the files of the buses as well', () => {
    const p = twoBuses((q) => [variable('a', at(q, 'P1')), variable('b', { ...at(q, 'P2'), frameId: 'ICD-PHY-0009-F1' })]);
    const names = (key: string) => [...rowsOf(matlab(p, key)).matchAll(/'(CAN_[AB]_\w+)', .*'(ICD-PHY-\d+-F1)', 'P\d', '(\w)'/g)].map((m) => m.slice(1).join(' '));
    const lru = names('simulink-lru:FCC-A');
    expect(lru).toHaveLength(2);
    expect(lru[0]).toMatch(/^CAN_A_\S+ ICD-PHY-0001-F1 a$/);
    expect(lru[1]).toMatch(/^CAN_B_\S+ ICD-PHY-0009-F1 b$/);
    expect([names('simulink-bus:CAN-A'), names('simulink-bus:CAN-B')]).toEqual([[lru[0]], [lru[1]]]);
  });

  it('name in a comment what is left out', () => {
    const p = twoPorts((q) => [variable('one', at(q, 'P1')), variable('w', { subscriptionId: sub(q), unassigned: true }), variable('g', at(q, 'P7'))]);
    for (const key of ['simulink-lru:FCC-A', 'simulink-bus:CAN-A']) {
      const text = matlab(p, key);
      expect(text).toContain('% Not listed, not assigned to a path: FCC-A, w, for [Calibrated Airspeed] (ICD-SIG-0611).');
      expect(text).toContain('% Not listed, its path is gone: FCC-A, g, for');
      expect(text).toContain('% Not listed, no variable is stated for this path: FCC-A, [Calibrated Airspeed] (ICD-SIG-0611), ICD-PHY-0001-F1 on CAN-A at port CAN2.');
    }
    expect(matlab(p, 'simulink-lru:FCC-B')).not.toContain('Not listed');
  });
});
