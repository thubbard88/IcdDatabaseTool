import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { beyondPath } from '../src/webview/lib/diff';
import { checksum } from '../src/model/keys';
import { recordsBehind } from '../src/storage/records';
import { bindingsToCsv, readCsv } from '../src/webview/lib/bindings/csv';
import { columnsOf } from '../src/webview/lib/bindings/columns';
import { written } from '../src/webview/lib/bindings/fill';
import { copyPlan, copied } from '../src/webview/lib/bindings/like';
import { resolve } from '../src/webview/lib/bindings/resolve';
import { valueRows } from '../src/webview/lib/bindings/rows';
import { suggestions } from '../src/webview/lib/bindings/suggest';
import { toCsv } from '../src/webview/lib/csv';
import { runChecks } from '../src/webview/lib/checks';
import { linesFor } from '../src/webview/lib/philosophy';
import { projectRequirements, requirementsCsv, signalRequirements } from '../src/webview/lib/requirements';
import { REQUIREMENT_FORMULAS, templateOf } from '../src/webview/lib/requirements';
import { simulationFile, simulationText } from '../src/webview/lib/simulation/build';
import type { Source } from '../src/webview/lib/simulation/file';
import { simulinkFiles } from '../src/webview/lib/simulink/files';
import { applyCsv, mappingsToCsv } from '../src/webview/lib/softwareCsv';
import { ownUnit } from '../src/webview/lib/softwareUnit';
import { fillMappings } from '../src/webview/lib/suggestMappings';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import { sampleProject } from '../src/webview/model/sample';
import { redundantExample } from '../src/webview/model/sampleRedundant';
import type { Project, SoftwareMapping } from '../src/webview/model/types';
import { Software } from '../src/webview/screens/Software';
import { ADL, airData, CAS, DESKTOP, FCCA, FSW, reference, SAT } from './bindingsResolverFixture';
import { complete } from './simulinkFixture';
import { faults } from './simulationSchema';

/** The unit of a flight software variable, wherever the variable is converted or named. Step 16 of docs/design/signal-bindings.md. */

const KNOT = 1852 / 3600;
const SOURCE: Source = { kind: 'working copy', checksum: '0'.repeat(64) };
/** A project with these fields set on the variables that `which` picks. Without a unit there is no field at all. */
const setTo = (p: Project, unit: string | undefined, which: (m: SoftwareMapping) => boolean = () => true): Project =>
  ({ ...p, mappings: p.mappings.map((m) => { if (!which(m)) return m; const { unit: _u, ...rest } = m; return unit === undefined ? rest : { ...rest, unit }; }) });
const cas = (m: SoftwareMapping) => m.signalId === CAS;

describe('the conversion', () => {
  const { project, data } = reference(airData());
  const at = (p: Project, lru: string, signal = CAS) => resolve(p, data, DESKTOP).variables.find((v) => v.lru === lru && v.signal === signal)!;

  it('of FCC-A in m/s gives the write of the Desktop SIL row in issue #276', () => {
    const r = resolve(setTo(project, 'm/s', (m) => m.device === 'FCC-A' && m.signalId === CAS), data, DESKTOP);
    const v = r.variables.find((x) => x.lru === FCCA && x.signal === CAS)!;
    expect(v).toMatchObject({ target: FSW, access: 'write', path: 'calibratedAirspeed_mps', type: 'float32', unit: 'm/s', icdUnit: 'kt', basis: 'units' });
    // The ICD value in knots, times 1852 m in 3600 s.
    expect(v.fromIcd!.scale).toBeCloseTo(KNOT, 12);
    expect(v.fromIcd!.offset).toBe(0);
    // The model of ADAHRS-L holds m/s as well, so 100 m/s arrives as 100 m/s.
    const sent = r.variables.find((x) => x.lru === ADL && x.signal === CAS)!;
    expect((100 * sent.toIcd!.scale + sent.toIcd!.offset) * v.fromIcd!.scale + v.fromIcd!.offset).toBeCloseTo(100, 9);
    expect(r.ready).toBe(true);
  });

  it('is as before without a unit, and with that of the ICD', () => {
    const was = JSON.stringify(resolve(project, data, DESKTOP));
    expect(at(project, FCCA)).toMatchObject({ basis: 'units', fromIcd: { scale: 1, offset: 0 } });
    for (const unit of ['kt', ' kt ', '']) expect(JSON.stringify(resolve(setTo(project, unit, cas), data, DESKTOP)), unit).toBe(was);
    // A unit that nothing is known of is one to one with itself.
    const odd = { ...project, signals: project.signals.map((s) => (s.id === CAS ? { ...s, unit: 'furlong' } : s)) };
    expect(at(setTo(odd, 'furlong', cas), FCCA).fromIcd).toEqual({ scale: 1, offset: 0 });
  });

  it('refuses a unit of another quantity and one that is unknown, and does not send anyone to a stated conversion', () => {
    for (const [unit, code] of [['kg', 'unit-incompatible'], ['furlong', 'unit-unknown']]) {
      const r = resolve(setTo(project, unit, (m) => m.device === 'FCC-A' && m.signalId === CAS), data, DESKTOP);
      const said = r.diagnostics.find((d) => d.code === code)!;
      expect(said).toMatchObject({ level: 'error', lru: FCCA, signal: CAS });
      expect(said.message).not.toContain('state a conversion');
      expect(r.ready).toBe(false);
    }
  });
});

describe('without a unit, or with that of the ICD, nothing changes', () => {
  const base = redundantExample();
  const all = (p: Project): string => JSON.stringify([
    requirementsCsv(p, projectRequirements(p)), REQUIREMENT_FORMULAS.map((f) => templateOf(f, p)), simulationText(simulationFile(p, SOURCE)),
    ...p.devices.map((d) => simulationText(simulationFile(p, SOURCE, d.id))), ...simulinkFiles(p).map((f) => f.make?.()),
    ...p.signals.map((s) => linesFor(p, s.id)), runChecks(p).findings,
  ]);
  it.each([['the redundant example', base], ['the sample', sampleProject()], ['one that is fit for Simulink', complete()]])('in texts, files and checks of %s', (_name, p) => {
    const unitOf = new Map(p.signals.map((s) => [s.id, s.unit]));
    const stated = { ...p, mappings: p.mappings.map((m) => ({ ...m, unit: unitOf.get(m.signalId) || 'm/s' })) };
    expect(p.mappings.length).toBeGreaterThan(0);
    expect(stated.mappings.every((m) => !ownUnit(p.signals.find((s) => s.id === m.signalId)!, m))).toBe(true);
    expect(all(stated)).toBe(all(p));
    expect(all(p)).not.toContain('of type <type> in <unit>');
  });
});

describe('where the unit differs', () => {
  const p = setTo(reference(airData()).project, 'm/s', cas);
  const was = reference(airData()).project;

  it('the two requirements that name the variable say so, and no other changes', () => {
    const [now, before] = [p, was].map((x) => signalRequirements(x, CAS));
    expect(now.map((r) => r.id)).toEqual(before.map((r) => r.id));
    const changed = now.flatMap((r, i) => (r.text === before[i].text ? [] : [r]));
    expect(changed.map((r) => r.text)).toEqual([
      expect.stringMatching(/shall source .* from software variable .*air\.cas.* of type .*float32.* in m\/s\.$/),
      expect.stringMatching(/shall store .* in software variable .*calibratedAirspeed_mps.* of type .*float32.* in m\/s\.$/),
    ]);
    for (const r of changed) expect(before.map((x) => x.text)).toContain(r.text.replace(' in m/s.', '.'));
    expect(signalRequirements(p, SAT).map((r) => r.text)).toEqual(signalRequirements(was, SAT).map((r) => r.text));
    expect(REQUIREMENT_FORMULAS.filter((f) => templateOf(f, p) !== templateOf(f, was)).map((f) => f.kind)).toEqual(['Source variable', 'Destination variable']);
  });

  it('the checksum of the design changes, and only then', () => {
    expect(checksum(p.mappings)).not.toBe(checksum(was.mappings));
  });

  it('the file for simulation has it at the variable, fits its schema, and has no other difference', () => {
    const [now, before] = [p, was].map((x) => simulationFile(x, SOURCE));
    expect(faults(now)).toEqual([]);
    const units = [...now.messages, ...now.subscriptions].flatMap((x) => x.variables).map((v) => [v.signal, v.unit]);
    expect(units).toEqual(expect.arrayContaining([[CAS, 'm/s'], [SAT, undefined]]));
    const less = { ...now, ...Object.fromEntries((['messages', 'subscriptions'] as const).map((k) => [k, now[k].map((x) => ({ ...x, variables: x.variables.map(({ unit: _u, ...v }) => v) }))])) } as typeof now;
    expect(simulationText(less)).toBe(simulationText(before));
  });

  it('the Simulink file has a column for it, and only the file that needs one', () => {
    const start = complete();
    const [m] = start.mappings;
    const s = start.signals.find((x) => x.id === m.signalId)!;
    const own = s.unit === 'm/s' ? 'kt' : 'm/s';
    const x = { ...start, mappings: start.mappings.map((y) => (y === m ? { ...y, unit: own } : y)) };
    const text = (q: Project) => simulinkFiles(q).map((f) => [f.name, f.make?.() ?? ''] as const);
    const [now, before] = [text(x), text(start)];
    const changed = now.filter(([, t], i) => t !== before[i][1]);
    expect(changed.length).toBeGreaterThan(0);
    for (const [, t] of changed) {
      expect(t).toContain("'variable', 'type', 'unit', 'requirement', 'simulation'");
      expect(t).toContain('% A variable with a unit here is in that unit');
      expect(t).toContain(`'${m.variable}', '${m.type}', '${own}'`);
    }
    for (const [name, t] of now.filter(([, t], i) => t === before[i][1])) expect(t, name).not.toContain("'type', 'unit', 'requirement'");
  });
});

describe('the CSV', () => {
  const p = setTo(reference(airData()).project, 'm/s', (m) => m.device === 'FCC-A' && m.signalId === CAS);
  const csv = (unit: string, signal = CAS) => toCsv([['lru', 'signal_id', 'target', 'path', 'unit'], ['FCC-A', signal, 'fsw', signal === CAS ? 'calibratedAirspeed_mps' : 'staticAirTemp', unit]]);
  const unitOf = (q: Project) => q.mappings.find((m) => m.device === 'FCC-A' && m.signalId === CAS)!.unit;

  it('has the unit, comes back the same, sets it and clears it', () => {
    const text = bindingsToCsv(p, 'FCC-A');
    expect(text).toMatch(/calibratedAirspeed_mps,float32,m\/s,/);
    expect(readCsv(p, 'FCC-A', text)).toMatchObject({ changes: [], refused: [] });
    expect(unitOf(readCsv(p, 'FCC-A', csv('ft/s')).project)).toBe('ft/s');
    const cleared = readCsv(p, 'FCC-A', csv('')).project;
    expect('unit' in cleared.mappings.find((m) => m.device === 'FCC-A' && m.signalId === CAS)!).toBe(false);
    // That of the ICD is what a variable without one is in.
    expect(readCsv(cleared, 'FCC-A', csv('kt'))).toMatchObject({ changes: [], refused: [] });
  });

  it('refuses a unit that is unknown, or of another quantity', () => {
    for (const unit of ['furlongs', 'kg']) {
      const read = readCsv(p, 'FCC-A', csv(unit));
      expect(read.refused, unit).toEqual([{ row: 2, why: expect.stringContaining(unit) }]);
      expect(read.project).toBe(p);
    }
  });

  it('of an earlier version has no unit, and clears none', () => {
    expect(applyCsv(p, 'FCC-A', mappingsToCsv(p, 'FCC-A')).mappings.find((m) => m.device === 'FCC-A' && m.signalId === CAS)!.unit).toBe('m/s');
  });
});

describe('what fills variables in', () => {
  const base = redundantExample();
  const fsw = (p: Project) => columnsOf(p).find((c) => c.key === 'fsw')!;
  /** One value that ADC-L sends has a variable in m/s, and no other LRU has any. */
  const start = (() => {
    const row = valueRows({ ...base, mappings: [] }, 'ADC-L').find((r) => r.role === 'Sends' && r.signal.type === 'float')!;
    return { row, p: { ...base, mappings: [{ device: 'ADC-L', signalId: row.signal.id, variable: 'adc_L_out.one', type: 'float32', unit: 'm/s', requirement: '' }] } as Project };
  })();
  const unitAt = (p: Project, device: string) => p.mappings.find((m) => m.device === device && m.signalId === start.row.signal.id)?.unit;

  it('copies the unit from a like LRU, and suggests it', () => {
    const asked = { device: 'ADC-C', like: 'ADC-L', find: '_L_', replace: '_C_', otherSource: false };
    expect(copyPlan(start.p, fsw(start.p), asked).made.map((x) => [x.path, x.unit])).toEqual([['adc_C_out.one', 'm/s']]);
    expect(unitAt(copied(start.p, fsw(start.p), asked).project, 'ADC-C')).toBe('m/s');
    const offered = suggestions(start.p, fsw(start.p), 'ADC-C');
    const one = offered.rows.find((r) => r.row.signal.id === start.row.signal.id)!.candidates.find((c) => c.unit === 'm/s')!;
    expect(unitAt(written(start.p, fsw(start.p), [one]).project, 'ADC-C')).toBe('m/s');
  });

  it('keeps the unit that is there when the rest is suggested', () => {
    const bare = { ...start.p, mappings: start.p.mappings.map((m) => ({ ...m, variable: '', type: '' })) };
    expect(unitAt(fillMappings(bare), 'ADC-L')).toBe('m/s');
  });
});

describe('the page', () => {
  let now: Project;
  const Spy = () => { now = useProject().project; return null; };
  afterEach(cleanup);

  it('takes a unit in the box beside the grid and shows the conversion, and one step back takes it away without a trace', () => {
    const { project } = reference(airData());
    const p = { ...project, records: recordsBehind(project) };
    render(<ProjectProvider initial={p}><Spy /><Software param="FCC-A" target={undefined} /></ProjectProvider>);
    fireEvent.click(screen.getByLabelText(/^Flight software for \[Calibrated Airspeed\]/));
    const box = screen.getByLabelText(/^Software unit of /) as HTMLInputElement;
    expect(box.value).toBe('');
    expect(document.querySelector('.bd-worked')).toBeNull();
    const at = () => now.mappings.find((m) => m.device === 'FCC-A' && m.signalId === CAS)!;
    box.focus();
    fireEvent.change(box, { target: { value: 'm/s' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(at().unit).toBe('m/s');
    expect(document.querySelector('.bd-worked')!.textContent).toMatch(/kt.*m\/s.*from the units/);
    fireEvent.change(screen.getByLabelText(/^Software unit of /), { target: { value: '' } });
    fireEvent.keyDown(screen.getByLabelText(/^Software unit of /), { key: 'Enter' });
    expect('unit' in at()).toBe(false);
    // The edit wrote the path of the variable, which stays. Undo of both leaves no trace at all.
    expect(now.mappings.map(beyondPath)).toEqual(p.mappings);
    expect(at().frameId).toBe('ICD-PHY-0001-F1');
  });
});
