import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { withDesign } from '../../src/storage/records';
import { SignalInspector } from '../../src/webview/components/inspector/SignalInspector';
import { coverage } from '../../src/webview/lib/coverage';
import { deviceRows } from '../../src/webview/lib/deviceCatalogue';
import { requiredDeliveries } from '../../src/webview/lib/deliveries';
import { receiverDelays } from '../../src/webview/lib/endToEndDelay';
import { FixLatency } from '../../src/webview/components/fixLatency/FixLatency';
import { diagnose } from '../../src/webview/lib/fixLatency';
import { healthOf } from '../../src/webview/lib/health';
import { wire } from '../../src/webview/lib/instances/installations';
import type { InstanceDesign } from '../../src/webview/lib/instances/types';
import { checksOf, deliveriesOf, pathsOf } from '../../src/webview/lib/shared';
import { arrange, catalogueRows, DEFAULT_VIEW, matches, signalTrace } from '../../src/webview/lib/signalCatalogue';
import { delayRows, arrange as arrangeDelays, DEFAULT_VIEW as DELAYS } from '../../src/webview/lib/delayView';
import { pathLabel } from '../../src/webview/lib/timingCandidate';
import { refKey, refOf, selectPath } from '../../src/webview/lib/timingSelection';
import { valueRows } from '../../src/webview/lib/bindings/rows';
import { unresolvedOf } from '../../src/webview/lib/unresolved';
import { sampleProject } from '../../src/webview/model/sample';
import { ProjectProvider, useProject } from '../../src/webview/model/store';
import type { Project, SoftwareMapping } from '../../src/webview/model/types';
import { Signals } from '../../src/webview/screens/Signals';
import { Software } from '../../src/webview/screens/Software';
import { Timing } from '../../src/webview/screens/Timing';
import { done, threeAdcs } from './fixtures';

const s = threeAdcs();
const open = (d: InstanceDesign): Project => withDesign(sampleProject(), d);
const base = open(s.d);
const cut = open(done(wire(s.d, s.adcs[1], 'P1', '')));
const signal = base.signals.find((x) => x.name === '[Calibrated Airspeed]')!;
const cas = signal.id;
const map = (variable: string): SoftwareMapping => ({ device: 'FCC-2', signalId: cas, variable, type: 'float32', requirement: '' });
let now: Project;
const Spy = () => { now = useProject().project; return null; };
const show = (p: Project, what: React.ReactNode) => render(<ProjectProvider initial={p}><Spy />{what}</ProjectProvider>);
const sources = () => within(screen.getByRole('table', { name: `Sources of ${signal.name}` })).getAllByRole('row').slice(1).map((r) => r.textContent);
afterEach(cleanup);

describe('Signals', () => {
  it('shows one signal, its sources, and the receivers of each', () => {
    show(base, <Signals param={cas} />);
    expect(screen.getByText('Carried by 1 message from 3 sources on 3 buses.')).toBeTruthy();
    expect(sources()).toEqual(s.messages.map((m, i) => `${['ADC-L', 'ADC-C', 'ADC-R'][i]}AirData_Status${m}on CAN-${'ABC'[i]}FCC-${i + 1}FCC-${i + 2}`));
  });
  it('keeps a source that is cut off, with whom it does not reach', () => {
    show(cut, <Signals param={cas} />);
    expect(sources()[1]).toContain('FCC-2 not deliveredFCC-3 not delivered');
    expect(sources()[0]).not.toContain('not delivered');
    expect(signalTrace(cut, cas)!.problems).toContain('Not delivered to FCC-2 and FCC-3 from ADC-C.');
  });
  it('is one row in the catalogue, found by each source and receiver', () => {
    const rows = catalogueRows(base).filter((r) => r.signal.id === cas);
    expect(rows.map((r) => r.usedBy)).toEqual([['AirData_Status from ADC-L, ADC-C and ADC-R']]);
    for (const search of ['adc-c', 'adc-r', 'fcc-4', s.messages[2]]) expect(matches(rows[0], { search, status: 'all' })).toBe(true);
    expect(arrange(rows, { ...DEFAULT_VIEW, group: 'publisher' }).map((g) => g.title)).toEqual(['ADC-C', 'ADC-L', 'ADC-R']);
  });
  it('names each source in the properties, and links a requirement of the definition once', () => {
    show(cut, <SignalInspector id={cas} path={{}} />);
    for (const x of ['ADC-L', 'ADC-C', 'ADC-R']) expect(screen.getByRole('link', { name: `AirData_Status from ${x}` })).toBeTruthy();
    expect(screen.getByText(/Not delivered to FCC-2 and FCC-3/)).toBeTruthy();
    const linked = within(screen.getByRole('list', { name: 'Linked requirements' })).getAllByRole('listitem').map((x) => x.textContent);
    expect(new Set(linked).size).toBe(linked.length);
  });
  it('shows nothing of sources where there is one', () => {
    show(sampleProject(), <Signals param="ICD-SIG-0611" />);
    expect(screen.queryByText('Sources')).toBeNull();
    expect(catalogueRows(sampleProject()).every((r) => r.receivers.length === 0 && r.usedBy.join() === r.messages.map((m) => m.name).join())).toBe(true);
  });
  it('maps a variable for each source, and leaves the first as it is', () => {
    show({ ...base, mappings: [map('adc_in.cas')] }, <Signals param={cas} />);
    fireEvent.click(screen.getByRole('button', { name: 'Map variables' }));
    const box = (from: string) => screen.getByLabelText(`Software variable for ${signal.name} in FCC-2 from ${from}`) as HTMLInputElement;
    expect([box('ADC-L').value, box('ADC-C').value]).toEqual(['adc_in.cas', '']);
    fireEvent.change(box('ADC-C'), { target: { value: 'second' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(now.mappings.map((m) => [m.variable, m.subscriptionId])).toEqual([['adc_in.cas', subscription(0)], ['second', subscription(1)]]);
  });
  it('keeps a variable whose source is gone', () => {
    const lone = { ...map('lone'), subscriptionId: 'ICD-SUB-GONE' };
    show({ ...base, mappings: [lone] }, <Signals param={cas} />);
    fireEvent.click(screen.getByRole('button', { name: 'Map variables' }));
    fireEvent.change(screen.getByLabelText(`Software variable for ${signal.name} in FCC-2 from ADC-L`), { target: { value: 'l' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(now.mappings.map((m) => [m.variable, m.subscriptionId])).toEqual([['lone', 'ICD-SUB-GONE'], ['l', subscription(0)]]);
  });
});
const subscription = (i: number) => s.d.subscriptions.find((x) => x.messageId === s.messages[i] && x.device === s.fccs[1])!.id;

describe('Signal bindings', () => {
  const cell = (from: string) => screen.getByLabelText((l) => l.startsWith(`Flight software for ${signal.name} from ${from}: `));
  const words = (from: string) => cell(from).getAttribute('aria-label')!.split(': ')[1];
  const bind = (from: string, value: string) => {
    fireEvent.keyDown(cell(from), { key: 'Enter' });
    const box = screen.getByLabelText(`Software variable for ${signal.name} from ${from}`);
    fireEvent.change(box, { target: { value } });
    fireEvent.keyDown(box, { key: 'Enter' });
  };
  it('has a row for each source, and the second one is missing', () => {
    show({ ...base, mappings: [map('v')] }, <Software param="FCC-2" />);
    expect([words('ADC-L'), words('ADC-C')]).toEqual(['v, does not say which source', 'not bound']);
    expect(document.querySelector('[data-head="fsw"] .bd-count')!.textContent).toBe(`${valueRows(now, 'FCC-2').length - 1} unbound`);
  });
  it('edits the variable of one source only', () => {
    show({ ...base, mappings: [map('v')] }, <Software param="FCC-2" />);
    bind('ADC-C', 'c');
    expect([words('ADC-L'), words('ADC-C')]).toEqual(['v, does not say which source', 'c, type not stated']);
    bind('ADC-L', '');
    const type = screen.getByLabelText(`Software type of ${signal.name} from ADC-L`);
    fireEvent.change(type, { target: { value: '' } });
    fireEvent.blur(type);
    expect(now.mappings.map((m) => [m.variable, m.subscriptionId])).toEqual([['c', subscription(1)]]);
    expect([words('ADC-L'), words('ADC-C')]).toEqual(['not bound', 'c, type not stated']);
  });
  it('arrives at the row of the source that a link names', () => {
    show(base, <Software param={`FCC-2~${cas}`} target={{ message: s.messages[1] }} />);
    expect([...document.querySelectorAll('tr.selected')].map((x) => x.getAttribute('data-message'))).toEqual([s.messages[1]]);
  });
});

describe('Timing', () => {
  const to2 = (p: Project) => receiverDelays(pathsOf(p)).filter((r) => r.path.signal.id === cas && r.receiver === 'FCC-2');
  it('has a path for each source, each with a result of its own', () => {
    const own = to2(base);
    expect(own.map((r) => pathLabel(r))).toEqual(['[Calibrated Airspeed] from ADC-L to FCC-2 on CAN-A', '[Calibrated Airspeed] from ADC-C to FCC-2 on CAN-B'].map((x) => expect.stringContaining(x)));
    expect(new Set(own.map((r) => refKey(refOf(r)))).size).toBe(2);
  });
  it('names the source in the list and in the groups by message', () => {
    const rows = delayRows(base, receiverDelays(pathsOf(base)));
    expect(new Set(rows.map((r) => r.source))).toEqual(new Set(['ADC-L', 'ADC-C', 'ADC-R']));
    expect(arrangeDelays(rows, { ...DELAYS, group: 'message' }).map((g) => g.title)).toEqual(expect.arrayContaining([`AirData_Status from ADC-C (${s.messages[1]})`]));
  });
  it('never takes the path of another source for one that is gone', () => {
    const ref = refOf(to2(base)[1]);
    const got = selectPath(cut, pathsOf(cut), undefined, ref);
    expect(got).toMatchObject({ problem: expect.stringContaining('AirData_Status from ADC-C') });
  });
  it('switches between the sources of one receiver, and says what is not delivered', () => {
    show(base, <Timing param={cas} target={refOf(to2(base)[0])} />);
    expect(screen.getByRole('heading', { name: '[Calibrated Airspeed] from ADC-L to FCC-2' })).toBeTruthy();
    fireEvent.click(within(screen.getByRole('group', { name: 'Source' })).getByRole('button', { name: 'ADC-C' }));
    expect(screen.getByRole('heading', { name: '[Calibrated Airspeed] from ADC-C to FCC-2' })).toBeTruthy();
    expect(screen.queryByText(/Not delivered, so there is no delay/)).toBeNull();
    cleanup();
    show(cut, <Timing param={cas} target={refOf(to2(base)[0])} />);
    expect(screen.getByText(/Not delivered, so there is no delay/).textContent).toBe('Not delivered, so there is no delay: AirData_Status from ADC-C to FCC-2 and FCC-3.');
    expect(screen.queryByRole('group', { name: 'Source' })).toBeNull();
  });
  it('names the source in Fix latency', () => {
    const r = to2(base)[1];
    expect(diagnose(base, refOf(r)).label).toBe('[Calibrated Airspeed] from ADC-C to FCC-2 on CAN-B');
    expect(unresolvedOf(deliveriesOf(base)).refs.find((x) => refKey(x.ref) === refKey(refOf(r)))?.name).toBe('[Calibrated Airspeed] from ADC-C');
    show(base, <FixLatency target={refOf(r)} />);
    expect(screen.getByRole('heading', { name: '[Calibrated Airspeed] from ADC-C to FCC-2 on CAN-B' })).toBeTruthy();
  });
});

describe('Health', () => {
  it('has a line for each source, and only that of the cut one fails', () => {
    const of = (p: Project) => healthOf(p, checksOf(p), deliveriesOf(p)).rows.find((r) => r.id === 'latency')!.items.filter((x) => x.name === signal.name && x.detail!.endsWith('to FCC-2'));
    expect(of(base).map((x) => x.detail)).toEqual(['in AirData_Status from ADC-L, to FCC-2', 'in AirData_Status from ADC-C, to FCC-2']);
    expect(of(cut).map((x) => x.evidence === 'No route')).toEqual([false, true]);
  });
  it('gets the source with each delivery', () => {
    expect(requiredDeliveries(sampleProject()).signals.every((d) => !('source' in d))).toBe(true);
  });
});

describe('variables that do not say which source they are for', () => {
  const ids = base.messages.find((m) => m.id === s.messages[0])!.signalIds.slice(0, 2);
  const two = { ...base, mappings: ids.map((signalId, i) => ({ ...map(`air.x${i}`), signalId })) };
  const asked = () => checksOf(now).findings.filter((f) => f.rule === 'instance-mapping').length;
  const of = () => now.mappings.map((m) => [m.variable, m.subscriptionId]);
  const [left, centre] = s.messages.slice(0, 2).map((id) => s.d.subscriptions.find((x) => x.messageId === id && base.devices.find((y) => (y.uid ?? y.id) === x.device)!.id === 'FCC-2')!.id);
  /** The fix is in the properties of the cell. */
  const choose = (variable: string) => fireEvent.click(screen.getByLabelText((l) => l.endsWith(`: ${variable}, does not say which source`)));
  it('are given one in their row, as one edit', () => {
    show(two, <Software param="FCC-2" />);
    expect(asked()).toBe(2);
    choose('air.x0');
    fireEvent.click(screen.getByRole('button', { name: 'It is from ADC-C: air.x0' }));
    expect(of()).toEqual([['air.x0', centre], ['air.x1', undefined]]);
    expect(asked()).toBe(1);
    expect(screen.queryByRole('button', { name: /^It is from .*: air\.x0$/ })).toBeNull();
  });
  it('are given one all at once', () => {
    show(two, <Software param="FCC-2" />);
    fireEvent.click(screen.getByRole('button', { name: 'All are from ADC-L' }));
    expect(of()).toEqual([['air.x0', left], ['air.x1', left]]);
    expect(asked()).toBe(0);
    expect(screen.queryByRole('region', { name: 'Variables without a source' })).toBeNull();
  });
  it('are not offered a source that has a variable of its own', () => {
    show({ ...two, mappings: [two.mappings[0], { ...two.mappings[0], variable: 'own', subscriptionId: centre }] }, <Software param="FCC-2" />);
    choose('air.x0');
    expect(screen.getAllByRole('button', { name: /^It is from/ }).map((x) => x.textContent)).toEqual(['It is from ADC-L']);
  });
  it('are not asked about where there is one source', () => {
    show({ ...two, mappings: two.mappings.map((m) => ({ ...m, device: 'FCC-1' })) }, <Software param="FCC-1" />);
    expect(screen.queryByRole('button', { name: /is from|are from/ })).toBeNull();
  });
  it('are counted in the catalogue of LRUs by message', () => {
    const p = { ...two, mappings: two.mappings.map((m) => ({ ...m, subscriptionId: left })) };
    expect(deviceRows(p, []).map((r) => [r.device.id, r.mapped, r.signals])).toEqual(p.devices.map((d) => { const c = coverage(p, d.id); return [d.id, c.mapped, c.total]; }));
    expect(coverage(p, 'FCC-2').mapped).toBe(2);
  });
});
