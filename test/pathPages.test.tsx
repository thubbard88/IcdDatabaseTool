import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { runChecks } from '../src/webview/lib/checks';
import { compareDesigns } from '../src/webview/lib/changes';
import { impactOf } from '../src/webview/lib/impact';
import { coverage, pathCover } from '../src/webview/lib/coverage';
import { pathsByMessage } from '../src/webview/lib/bindings/paths';
import { softwareByPath, signalTrace } from '../src/webview/lib/signalCatalogue';
import { mappingFor } from '../src/webview/lib/sources';
import { fillMappings, missingMappings } from '../src/webview/lib/suggestMappings';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import { Shell } from '../src/webview/App';
import type { Project, SoftwareMapping } from '../src/webview/model/types';

/* Step 8 of docs/design/signal-bindings.md: coverage, the checks and the Signals page, by path. */

const FCC = 'FCC-A', CAS = 'ICD-SIG-0611', SUB = 'ICD-SUB-0142-0004', MSG = 'ICD-MSG-0142';
/** FCC-A gets the airspeed by two paths. */
const sample = (): Project => {
  const p = sampleProject();
  return { ...p, devices: p.devices.map((d) => (d.id === FCC ? { ...d, ports: [...d.ports, { id: 'P2', name: 'CAN2', bus: 'CAN-A' }] } : d)) };
};
const one = { subscriptionId: SUB, frameId: 'ICD-PHY-0301-F1', port: 'CAN1' };
const two = { ...one, port: 'P2' };
const variable = (more: Partial<SoftwareMapping>): SoftwareMapping => ({ device: FCC, signalId: CAS, variable: '', type: 'float32', requirement: '', ...more });
const withCas = (...of: SoftwareMapping[]): Project => {
  const p = sample();
  return { ...p, mappings: [...p.mappings.filter((m) => !(m.device === FCC && m.signalId === CAS)), ...of] };
};
const paths = (p: Project) => pathsByMessage(p, FCC, CAS, MSG);
const lines = (p: Project) => pathCover(p, FCC).filter((x) => x.signalId === CAS).map((x) => x.mapping?.variable);
const findings = (p: Project, rule: string) => runChecks(p).findings.filter((f) => f.id === `${rule}:${FCC}`);

afterEach(cleanup);

describe('coverage and the checks', () => {
  it('has a line for each path once names say their paths, and counts paths', () => {
    const p = withCas(variable({ ...one, variable: 'a' }));
    expect(lines(p)).toEqual(['a', undefined]);
    const c = coverage(p, FCC);
    expect(c.total).toBe(pathCover(p, FCC).length);
    // More paths than the signals that were counted before any name said a path.
    expect(c.total).toBeGreaterThan(coverage(sample(), FCC).total);
    const [unmapped] = findings(p, 'unmapped');
    expect(unmapped.text).toBe(`${c.total - c.mapped} of ${c.total} paths are not mapped to software.`);
  });

  it('counts a name from before for both paths, as the exports do, and warns that it is not assigned', () => {
    const p = withCas(variable({ variable: 'old' }));
    expect(coverage(p, FCC).total).toBe(coverage(sample(), FCC).total);
    const warned = (x: Project) => findings(x, 'names-not-assigned')[0];
    expect(warned(p).level).toBe('Warning');
    expect(warned(p).text).toMatch(/names? (is|are) not assigned to a path\.$/);
    expect(warned(p).evidence).toContain(`${CAS} old`);
    expect(warned(withCas(variable({ ...one, variable: 'a' }))).evidence).not.toContain(CAS);
  });
});

describe('the variables of a signal', () => {
  const p = withCas(variable({ ...one, variable: 'adc_in.cas_can' }), variable({ ...two, variable: 'adc_in.cas_429' }));

  it('has a use for each path where each has a variable of its own', () => {
    const uses = softwareByPath(p, CAS).filter((u) => u.device === FCC);
    expect(uses.map((u) => u.mapping?.variable)).toEqual(['adc_in.cas_can', 'adc_in.cas_429']);
    expect(signalTrace(p, CAS)!.problems.join()).not.toContain('Not mapped to software in FCC-A');
    const half = withCas(variable({ ...one, variable: 'a' }));
    expect(signalTrace(half, CAS)!.problems).toContain('Not mapped to software in FCC-A by CAN-A at CAN2.');
  });

  it('fills the missing name of one path at that path', () => {
    const half = withCas(variable({ ...one, variable: 'a', simulation: 'S' }));
    const filled = fillMappings(half, [CAS]);
    const [first, second] = paths(filled).map((x) => mappingFor(filled, x)!);
    expect([first.variable, second.frameId, second.port]).toEqual(['a', two.frameId, two.port]);
    expect(second.variable).not.toBe('a');
    expect(second.variable).not.toBe('');
    expect(filled.mappings.filter((m) => m.device === FCC && m.signalId === CAS).every((m) => m.frameId !== undefined)).toBe(true);
    expect(missingMappings(filled)).toBeLessThan(missingMappings(half));
  });
});

describe('the Signals page', () => {
  it('shows the variable of each path, and writes a box to its path', () => {
    location.hash = `#/signals/${CAS}`;
    let now!: Project;
    const Spy = () => { now = useProject().project; return null; };
    const start = withCas(variable({ ...one, variable: 'adc_in.cas_can' }), variable({ ...two, variable: 'adc_in.cas_429' }));
    render(<ProjectProvider initial={start}><Spy /><Shell /></ProjectProvider>);
    const panel = screen.getByRole('heading', { name: 'Software variables' }).closest('section')!;
    expect(within(panel).getByText('adc_in.cas_can')).toBeTruthy();
    expect(within(panel).getByText('adc_in.cas_429')).toBeTruthy();
    expect(within(panel).getByText('by CAN-A at CAN2')).toBeTruthy();
    fireEvent.click(within(panel).getByRole('button', { name: 'Map variables' }));
    fireEvent.change(within(panel).getByLabelText(/^Software variable for .* in FCC-A by CAN-A at CAN2$/), { target: { value: 'adc_in.other' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Apply' }));
    expect(paths(now).map((x) => mappingFor(now, x)?.variable)).toEqual(['adc_in.cas_can', 'adc_in.other']);
    expect(now.mappings.filter((m) => m.device === FCC && m.signalId === CAS).length).toBe(2);
  });
});

describe('what an edit touches', () => {
  it('names the variable of each path', () => {
    const base = withCas(variable({ ...one, variable: 'adc_in.cas_can', requirement: 'SRS-1' }), variable({ ...two, variable: 'adc_in.cas_429', requirement: 'SRS-2' }));
    const now: Project = { ...base, signals: base.signals.map((s) => (s.id === CAS ? { ...s, rateHz: 1 } : s)) };
    const impact = impactOf(now, compareDesigns(base, now), base, now);
    const row = impact.rows.find((r) => r.device === FCC && r.signalId === CAS)!;
    expect(row.variable).toBe('adc_in.cas_can by CAN-A at CAN1, adc_in.cas_429 by CAN-A at CAN2');
    expect(impact.requirements).toEqual(expect.arrayContaining(['SRS-1', 'SRS-2']));
  });
});
