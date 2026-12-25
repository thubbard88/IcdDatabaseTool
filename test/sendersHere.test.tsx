import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { stored } from '../src/storage/names';
import { designOf } from '../src/storage/migrate';
import { Shell } from '../src/webview/App';
import { approvalStates, approve } from '../src/webview/lib/approvals';
import { candidateOf, release } from '../src/webview/lib/baselines';
import { runChecks } from '../src/webview/lib/checks';
import { busBounds } from '../src/webview/lib/busBound';
import { busLoad } from '../src/webview/lib/busLoad';
import { timingPaths } from '../src/webview/lib/timing';
import { optionsFor } from '../src/webview/lib/fixLatency';
import { previewOf } from '../src/webview/lib/timingCandidate';
import { exportDbc } from '../src/webview/lib/dbc/export';
import { signalRequirements } from '../src/webview/lib/requirements';
import { navigate } from '../src/webview/lib/router';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider } from '../src/webview/model/store';
import { releasable } from './releaseFixture';
import type { Project } from '../src/webview/model/types';

/* A frame is sent by those who can send it on its bus. Who publishes the same message on another bus sends nothing here. */

const NOW = '2026-07-22T10:00:00.000Z';
const AIR = 'ICD-MSG-0142';
/** AirData_Status comes from ADC-1, and from DCU as well. Both are on CAN-A, and only ADC-1 is on A429-TX3. */
const two = (): Project => { const p = sampleProject(); return { ...p, roles: { ...p.roles, [AIR]: { ...p.roles[AIR], DCU: 'P' } } }; };
const bus = (p: Project, name: string) => p.buses.find((b) => b.name === name)!;
const at = (p: Project, name: string) => busLoad(p, bus(p, name));
const row = (p: Project, name: string) => at(p, name).rows.find((r) => r.message.id === AIR)!;
const show = (p: Project, ...to: Parameters<typeof navigate>) => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); act(() => navigate(...to)); render(<ProjectProvider initial={p}><Shell /></ProjectProvider>); };
afterEach(cleanup);

describe('a publisher on another bus', () => {
  it('is not named as the transmitter', () => {
    expect(row(two(), 'A429-TX3').publisher).toBe('ADC-1');
    expect(row(two(), 'CAN-A').publisher).toBe('ADC-1 and DCU');
  });
  it('adds nothing to the load', () => {
    const [was, p] = [sampleProject(), two()];
    expect(at(p, 'A429-TX3').pct).toBe(at(was, 'A429-TX3').pct);
    expect(at(p, 'A429-TX3').pct).toBeCloseTo(4.68, 10);
    // Where both can send, both do, and the bus carries it twice.
    expect(row(p, 'CAN-A').pct).toBeCloseTo(2 * row(was, 'CAN-A').pct, 10);
    expect([...busBounds(p, bus(p, 'A429-TX3')).values()]).toEqual([...busBounds(was, bus(was, 'A429-TX3')).values()]);
  });
  it.each(['CAN-A', 'ETH-AV1'])('is left out on %s as well', (name) => {
    const p = sampleProject();
    const m = at(p, name).rows[0].message.id;
    const outsider = p.devices.find((d) => !d.ports.some((x) => x.bus === name))!.id;
    const q: Project = { ...p, roles: { ...p.roles, [m]: { ...p.roles[m], [outsider]: 'P' } } };
    expect(at(q, name).rows[0].publisher).toBe(at(p, name).rows[0].publisher);
    expect([at(q, name).pct, at(q, name).basis]).toEqual([at(p, name).pct, at(p, name).basis]);
  });
  it('is said to be there where nobody can send', () => {
    const p = sampleProject();
    const q: Project = { ...p, roles: { ...p.roles, [AIR]: { DCU: 'P', EICAS: 'S' } } };
    expect(row(q, 'A429-TX3').publisher).toBe('None: DCU cannot send here');
    // It is still counted once, for whoever is going to send it.
    expect(at(q, 'A429-TX3').pct).toBeCloseTo(4.68, 10);
  });
  it('is not named on Buses, in the panel of the bus, on Topology or at a field', () => {
    show(two(), 'buses', 'A429-TX3');
    const loading = within(screen.getByRole('heading', { name: 'Bus loading' }).closest('section')!);
    expect(loading.getByText(/^ADC-1/).textContent).toContain('EICAS');
    fireEvent.click(loading.getByRole('button', { name: 'By message' }));
    expect(loading.getByRole('row', { name: /AirData_Status/ }).textContent).toMatch(/ADC-1/);
    expect(loading.queryByText(/DCU/)).toBeNull();
    cleanup();
    // Nobody receives it there, so the flows do not say who sends it.
    const p = two();
    show({ ...p, roles: { ...p.roles, [AIR]: { 'ADC-1': 'P', DCU: 'P' } } }, 'topology', 'A429-TX3');
    const on = () => within(screen.getByRole('main')).getAllByRole('row').find((r) => within(r).queryByRole('rowheader', { name: 'A429-TX3' }))!.textContent;
    expect(on()).toContain('AirData_Status from ADC-1');
    expect(on()).not.toContain('DCU');
    cleanup();
    show({ ...p, roles: { ...p.roles, [AIR]: { DCU: 'P' } } }, 'topology', 'A429-TX3');
    expect(on()).toContain('AirData_Status, which DCU cannot send here');
  });
  it('is not named as a sender in a DBC file, where its port cannot send', () => {
    const p = two();
    const q: Project = { ...p, devices: p.devices.map((d) => (d.id === 'DCU' ? { ...d, ports: d.ports.map((x) => (x.bus === 'CAN-A' ? { ...x, role: 'Receiver' as const } : x)) } : d)) };
    const file = JSON.stringify(exportDbc(q, bus(q, 'CAN-A'), '1'));
    expect(file).toContain('DCU publishes it and cannot send it on CAN-A, so it is not named as a sender.');
    expect(file).not.toContain('It has 2 publishers');
  });
  it('is not among those that a change of the frame concerns, nor asked to be ready sooner', () => {
    const p = two();
    const ref = { realization: 'ICD-PHY-0302', frame: 'ICD-PHY-0302-F1', signal: 'ICD-SIG-0611', receiver: 'EICAS' };
    expect(previewOf(p, ref, { frameHz: 100 })!.lrus).toEqual(['ADC-1', 'EICAS']);
    const late: Project = { ...p, signals: p.signals.map((s) => (s.id === ref.signal ? { ...s, endToEndMs: s.latencyMs } : s)) };
    const r = timingPaths(late).flatMap((x) => x.results).find((x) => x.path.realization.id === ref.realization && x.path.signal.id === ref.signal)!;
    expect(optionsFor(late, r, ref).constraint).toContain('ADC-1 would have to be ready sooner');
  });
  it('is not named at a field of the frame', () => {
    show(two(), 'messages', AIR, { realization: 'ICD-PHY-0302' });
    fireEvent.click(screen.getAllByRole('button', { name: /Calibrated Airspeed/ }).at(-1)!);
    expect(screen.getByText('Affected receivers').parentElement!.textContent).toContain('ADC-1 → A429-TX3 → EICAS');
  });
  const about = (p: Project) => signalRequirements(p, 'ICD-SIG-0611');
  const sent = (p: Project) => about(p).filter((r) => / shall transmit .* on A429-TX3 /.test(r.text)).map((r) => ({ to: r.allocatedTo, who: r.text.split(' shall ')[0], tbd: r.tbd }));
  it('is not required to transmit there', () => {
    expect(sent(two())).toEqual([{ to: 'ADC-1', who: 'ADC-1', tbd: false }]);
    // IDs and links are those there were with one publisher.
    const known = new Map(about(sampleProject()).map((r) => [r.id, r]));
    const now = about(two()).filter((r) => known.has(r.id));
    expect(now).toHaveLength(known.size);
    for (const r of now) expect(r.traces, r.id).toEqual(known.get(r.id)!.traces);
    expect(now.filter((r) => r.id.includes('A429-TX3'))).toEqual([...known.values()].filter((r) => r.id.includes('A429-TX3')));
  });
  it('leaves the requirement with whoever publishes the message while nobody can send it there', () => {
    const p = sampleProject();
    const by = (...pubs: string[]): Project => ({ ...p, roles: { ...p.roles, [AIR]: { ...Object.fromEntries(pubs.map((d) => [d, 'P' as const])), EICAS: 'S' } } });
    expect(sent(by('DCU'))).toEqual([{ to: 'DCU', who: 'DCU', tbd: false }]);
    expect(sent(by('DCU', 'FCC-A'))).toEqual([{ to: 'FCC-A and DCU', who: 'Each of FCC-A and DCU', tbd: false }]);
    expect(sent(by())).toEqual([{ to: '[TBD]', who: '[TBD]', tbd: true }]);
    // Checks says why it cannot be met.
    expect(runChecks(by('DCU')).findings.map((x) => x.text)).toContain('ICD-PHY-0302 puts it on A429-TX3, where DCU cannot transmit.');
  });
  it('is in no release, so the texts of a release stay: several publishers are an error, and one is named as before', () => {
    const q = releasable();
    expect(release(q, candidateOf(q), '9.1', 'A', NOW).error).toBeUndefined();
    const other: Project = { ...q, roles: { ...q.roles, [AIR]: { ...q.roles[AIR], DCU: 'P' } } };
    const p: Project = { ...other, committed: designOf(stored(other)) };
    expect(release(p, candidateOf(p), '9.1', 'A', NOW).error).toMatch(/^Not released: \d+ errors?/);
    expect(runChecks(p).findings.filter((x) => x.level === 'Error').map((x) => x.text).join(' ')).toContain('2 devices publish this message. It needs exactly one.');
  });
  it('leaves an approval as it is, which is for the design and not for a text made from it', () => {
    const was = two();
    const p: Project = { ...was, committed: designOf(stored(was)), approvals: ['Systems'] };
    const seen = approve(p, candidateOf(p), 'Systems', 'A', NOW).project;
    expect(approvalStates(seen)[0].current).toBeTruthy();
    // Mending the message is a change of the design, and the approval is then for the content before it.
    const { DCU: _dcu, ...roles } = seen.roles[AIR];
    const [then] = approvalStates({ ...seen, roles: { ...seen.roles, [AIR]: roles } });
    expect(then.current).toBeUndefined();
    expect(then.earlier).toHaveLength(1);
  });
});
