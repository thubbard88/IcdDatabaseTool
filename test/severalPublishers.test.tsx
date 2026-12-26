import { render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { MessageStep } from '../src/webview/components/addSignal/MessageStep';
import { draftPublishers, messageProblems, publisherOf } from '../src/webview/lib/addSignal';
import { applyDraft, newDraft, problemsByStep, reviewOf } from '../src/webview/lib/addSignalReview';
import { addAnalogLink, addChannel, channelProblem } from '../src/webview/lib/analogEdit';
import { busBounds } from '../src/webview/lib/busBound';
import { busLoad } from '../src/webview/lib/busLoad';
import { runChecks } from '../src/webview/lib/checks';
import { formulaFor, projectRequirements, requirementsCsv, signalRequirements } from '../src/webview/lib/requirements';
import { reportCsv } from '../src/webview/lib/report/reportCsv';
import { buildReport } from '../src/webview/lib/report/reportModel';
import { reportPdf } from '../src/webview/lib/report/reportPdf';
import { signalTrace } from '../src/webview/lib/signalCatalogue';
import { fillMappings, heldBack, missingMappings, suggestFor } from '../src/webview/lib/suggestMappings';
import { ProjectProvider } from '../src/webview/model/store';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';
import { Analog } from '../src/webview/screens/Analog';
import { Connections } from '../src/webview/screens/Connections';
import { Signals } from '../src/webview/screens/Signals';
import { SPEC } from './addSignalFixture';
import { readPdf } from './pdfReader';
import { inputFor } from './reportFixture';

const AIR = 'ICD-MSG-0142';
const CAS = 'ICD-SIG-0611';
const publishing = (p: Project, messageId: string, ...devices: string[]): Project =>
  ({ ...p, roles: { ...p.roles, [messageId]: { ...p.roles[messageId], ...Object.fromEntries(devices.map((d) => [d, 'P' as const])) } } });
/** AirData_Status is published by ADC-1 and by DCU. Both are on CAN-A, and only ADC-1 is on A429-TX3. */
const two = () => publishing(sampleProject(), AIR, 'DCU');
const NEEDS_ONE = 'AirData_Status has 2 publishers, ADC-1 and DCU. Keep exactly one in Routing first.';

describe('requirements of a message with several publishers', () => {
  const reqs = signalRequirements(two(), CAS);
  const byId = (id: string) => reqs.find((r) => r.id === id)!;

  it('name each of them, in the text and in what they are allocated to', () => {
    expect(byId('HLR-0611-010')).toMatchObject({ allocatedTo: 'ADC-1 and DCU', text: 'Each of ADC-1 and DCU shall provide [Calibrated Airspeed] to FCC-A, FCC-B and EICAS in logical message AirData_Status.' });
    expect(byId('HLR-0611-060').text).toBe('Each of ADC-1 and DCU shall have each new value of [Calibrated Airspeed] ready to transmit not later than 20 ms after it determines that value.');
    expect(byId('LLR-0611-CAN-A-010')).toMatchObject({ allocatedTo: 'ADC-1 and DCU', text: expect.stringMatching(/^Each of ADC-1 and DCU shall transmit /) });
  });

  it('never leave one out: whatever named the first in every signal of the message now names both', () => {
    const own = (p: Project) => new Map(p.messages.find((m) => m.id === AIR)!.signalIds.flatMap((id) => signalRequirements(p, id)).map((r) => [r.id, r]));
    const after = own(two());
    let [compared, onlyHere] = [0, 0];
    for (const [id, r] of own(sampleProject())) {
      // One LRU's own software and simulation have a requirement each for DCU.
      if (/ software shall |^The simulation shall /.test(r.text)) continue;
      const now = after.get(id)!;
      // DCU is not on this bus, so it sends nothing there.
      if (id.includes('A429_TX3') || id.includes('A429-TX3')) { expect(now, id).toEqual(r); onlyHere += 1; continue; }
      expect(now.text.includes('DCU'), id).toBe(r.text.includes('ADC-1'));
      expect(now.allocatedTo, id).toBe(r.allocatedTo === 'ADC-1' ? 'ADC-1 and DCU' : r.allocatedTo);
      if (r.allocatedTo === 'ADC-1') compared += 1;
    }
    expect(compared).toBeGreaterThan(40);
    expect(onlyHere).toBeGreaterThan(10);
    expect(after.get('LLR-0611-DCU-010')!.text).toContain('DCU software shall source');
  });

  it('keep one shall and their formula, and are the same in the CSV', () => {
    const all = projectRequirements(two());
    for (const r of all) { expect(r.text.match(/\bshall\b/g), r.id).toHaveLength(1); expect(formulaFor(r)?.verification, r.id).toBe(r.verification); }
    expect(requirementsCsv(two(), reqs)).toContain('ADC-1 and DCU,Each of ADC-1 and DCU shall update [Calibrated Airspeed]');
  });

  it('name everyone when another message of the signal has several', () => {
    const p = sampleProject();
    const also = publishing({ ...p, messages: p.messages.map((m) => (m.id === 'ICD-MSG-0150' ? { ...m, signalIds: [...m.signalIds, CAS] } : m)) }, 'ICD-MSG-0150', 'EICAS');
    expect(signalRequirements(also, CAS).find((r) => r.id === 'HLR-0611-050')!.text).toMatch(/^Each of ADC-1, FCC-A and EICAS shall update /);
  });
});

describe('the pages and the report', () => {
  afterEach(() => { window.location.hash = ''; });

  it('a signal page names every publisher with its port, and says that one is needed', () => {
    expect(signalTrace(two(), CAS)!.implementations[0].publishers.map((e) => [e.device, e.port])).toEqual([['ADC-1', 'CAN1'], ['DCU', 'CAN2']]);
    window.location.hash = `#/signals/${CAS}`;
    render(<ProjectProvider initial={two()}><Signals param={CAS} /></ProjectProvider>);
    const card = screen.getByRole('heading', { name: 'CAN-A' }).closest('article')!;
    const node = within(card).getByText('Publishers').parentElement!;
    expect(node.textContent).toMatch(/ADC-1.*DCU.*It needs exactly one/);
    expect(within(card).getByText('Connector of DCU')).toBeTruthy();
  });

  it('the delay report names both, in the PDF and the CSV', () => {
    const built = buildReport(inputFor(two(), { breakdown: 'every' }));
    if ('problem' in built) throw new Error(built.problem);
    expect(built.report.rows.find((r) => r.signalId === CAS && r.bus === 'CAN-A')!.publisher).toBe('ADC-1 and DCU');
    expect(reportCsv(built.report)).toContain('ADC-1 and DCU');
    const pdf = readPdf(reportPdf(built.report)).texts.map((t) => t.text).join(' ');
    expect(pdf).toContain('ADC-1 and DCU to FCC-A');
    expect(pdf).toContain('AirData_Status is sent by ADC-1 and DCU, each with the same');
  });
});

describe('the load of a message with several publishers', () => {
  const of = (p: Project, bus = 'CAN-A') => busLoad(p, p.buses.find((b) => b.name === bus)!);

  it('counts it for each of them, and leaves nothing out', () => {
    // 135 bits, 50 times a second, at 500 kbit/s.
    expect(of(two()).pct).toBeCloseTo(of(sampleProject()).pct + (135 * 50) / 5000, 9);
    expect(of(two()).understated).toBeUndefined();
  });

  it('counts it once on a bus where only one of them can send', () => {
    expect(of(two(), 'A429-TX3').pct).toBe(of(sampleProject(), 'A429-TX3').pct);
  });

  it('is a failure in Checks, and proves no delay on that bus', () => {
    render(<ProjectProvider initial={two()}><Connections param="CAN-A" /></ProjectProvider>);
    expect(screen.getAllByText('ADC-1 and DCU').length).toBeGreaterThan(0);
    expect(runChecks(two()).findings.some((f) => f.level === 'Error' && /2 LRUs publish this message/.test(f.text))).toBe(true);
    const bounds = [...busBounds(two(), two().buses.find((b) => b.name === 'CAN-A')!).values()];
    expect(bounds.every((b) => b.status === 'unknown' && /is sent by ADC-1 and DCU/.test(b.reason))).toBe(true);
  });
});

describe('proposed software names', () => {
  it('are left blank where they would be made from one of several publishers', () => {
    const at = Object.fromEntries(suggestFor(two(), 'ICD-SIG-0613').map((s) => [s.device, [s.variable, s.simulation]]));
    expect(at).toEqual({ 'ADC-1': ['adc_out.mach', ''], DCU: ['dcu_out.mach', ''], 'FCC-A': ['', ''], 'FCC-B': ['', ''], EICAS: ['', ''] });
    // A simulation signal already in use does not come from the publisher.
    expect(suggestFor(two(), CAS).every((s) => s.simulation === 'sim/adc1/cas_kt')).toBe(true);
  });

  it('are filled as far as they go, with no empty entries, and completed once there is one publisher', () => {
    const q = fillMappings(two());
    expect(q.mappings.every((m) => m.variable || m.type || m.requirement || m.simulation)).toBe(true);
    expect(q.mappings.some((m) => m.simulation === '')).toBe(false);
    expect(fillMappings(q)).toBe(q);
    expect(missingMappings(q)).toBeGreaterThan(0);
    expect(heldBack(q)).toBe('Names made from the publisher are left blank for AirData_Status, which has more than one. Keep exactly one in Routing first.');
    const settled = fillMappings({ ...q, roles: sampleProject().roles });
    expect(missingMappings(settled)).toBe(0);
    expect(heldBack(settled)).toBeUndefined();
  });

  it('say why on the catalogue', () => {
    render(<ProjectProvider initial={two()}><Signals /></ProjectProvider>);
    expect(screen.getByText(/^Names made from the publisher are left blank for AirData_Status/)).toBeTruthy();
  });
});

describe('an analog channel', () => {
  const SENSE = 'ICD-MSG-0163';
  const SIGNAL = 'ICD-SIG-0670';
  /** A link whose message has lost its only channel. */
  const bare = (p: Project): Project => ({ ...p, realizations: p.realizations.map((r) => (r.messageId === SENSE ? { ...r, channels: [] } : r)) });
  const real = (p: Project) => p.realizations.find((r) => r.messageId === SENSE)!;

  it('is not given the first of several publishers as its source', () => {
    const one = bare(sampleProject());
    expect(real(addChannel(one, real(one).id, SIGNAL)).channels![0].source.device).toBe('SPT-L');
    const p = publishing(one, SENSE, 'ADC-1');
    expect(channelProblem(p, real(p))).toBe('SurfaceSense_Left has 2 publishers, ADC-1 and SPT-L. Keep exactly one in Routing first.');
    expect(addChannel(p, real(p).id, SIGNAL)).toBe(p);
    render(<ProjectProvider initial={p}><Analog param="ANA-SPL" /></ProjectProvider>);
    expect(screen.getByText(/SurfaceSense_Left has 2 publishers/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Add a channel for/ })).toBeNull();
  });

  it('is not made with a new link either', () => {
    const p = two();
    expect(addAnalogLink(p, { name: 'ANA-X', messageId: AIR, quantity: 'voltage', wiring: 'differential', source: 'converter', receivers: [{ device: 'FCC-A', kind: 'converter' }] })).toBe(p);
  });
});

describe('a signal added to a message with several publishers', () => {
  const draftFor = (p: Project) => { const d = newDraft(p, AIR); return { ...d, signal: { ...d.signal, mode: 'new' as const, ...SPEC } }; };

  it('names them all, takes none as the publisher and is refused', () => {
    const p = two();
    const d = draftFor(p);
    expect(draftPublishers(p, d)).toEqual(['ADC-1', 'DCU']);
    expect([publisherOf(p, d), d.message.publisher]).toEqual(['', '']);
    expect(messageProblems(p, d).map((x) => x.text)).toEqual([NEEDS_ONE]);
    expect(problemsByStep(p, d)[3][0].text).toContain(NEEDS_ONE);
    expect(reviewOf(p, d).unmapped).toEqual(expect.arrayContaining(['ADC-1', 'DCU']));
    expect(applyDraft(p, p, d)).toMatchObject({ ok: false, why: 'blocked' });
  });

  it('shows them as publishers in step 2, and never as LRUs to choose as receivers', () => {
    const p = two();
    const { container } = render(<MessageStep base={p} draft={draftFor(p)} edit={() => {}} problems={[]} />);
    expect(container.querySelector('.readonly')!.textContent).toBe('ADC-1 and DCU');
    const roles = within(screen.getByRole('table', { name: 'Who sends and who receives' })).getAllByRole('row').slice(1).map((r) => r.textContent);
    expect(roles.slice(0, 3)).toEqual(['ADC-1P, publishes', 'DCUP, publishes', expect.stringMatching(/S, receiver$/)]);
    expect(screen.queryByRole('checkbox', { name: /^DCU/ })).toBeNull();
  });
});
