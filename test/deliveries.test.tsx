import { render, screen } from '@testing-library/react';
import { beforeAll, describe, expect, it } from 'vitest';
import { DeliveriesPanel } from '../src/webview/components/review/DeliveriesPanel';
import { runChecks } from '../src/webview/lib/checks';
import { countText, limitedOf, requiredDeliveries, unevenOf, unlimitedText } from '../src/webview/lib/deliveries';
import { sampleProject } from '../src/webview/model/sample';
import type { Project, Realization } from '../src/webview/model/types';
import { A, analogProject, editChannel, editSignal } from './analogFixture';
import { largeProject } from './largeProject';
import { fixture, overloaded, prioritised, REF, withSignal } from './timingFixture';

/** Issue #112: a required delivery that has no path must not vanish from what Checks says about all of them. */

const PROVEN = 'Every signal with an end-to-end limit is proven to arrive in time';
const FAST = 'Every periodic signal is sent at least as fast as it needs';

const complete = () => structuredClone(withSignal(prioritised(fixture()), { latencyMs: 20, endToEndMs: 40 }));
const states = (p: Project) => requiredDeliveries(p).signals.map((x) => `${x.signal.name} ${x.receiver} ${x.state}`);
const NAME = complete().signals[0].name;

function uncarried(): Project {
  const p = complete();
  p.signals.push({ ...p.signals[0], name: 'Missing', id: 'MISSING', rateHz: 100, latencyMs: 2, endToEndMs: 10 });
  p.messages[0].signalIds.push('MISSING');
  p.realizations[0].frames[0].signalIds = [REF.signal];
  return p;
}
function unreached(): Project {
  const p = complete();
  p.devices.push({ id: 'Other', title: 'Other', diagram: { x: 0, y: 0 }, ports: [] });
  p.roles['M-CAS'].Other = 'S';
  return p;
}
const mixed = () => withSignal(fixture({ 'RX-1': { method: 'zoh', rateHz: 200 }, 'RX-2': { method: 'zoh', rateHz: 25 } }), { latencyMs: 20, endToEndMs: 40 });

/** The same message on a second bus, which only the publisher and the given receivers are on. */
function secondRoute(p: Project, receivers: string[], frame: Partial<Realization['frames'][number]> = {}): Project {
  p.buses.push({ ...p.buses[0], name: 'CAN-X', id: 'ICD-BUS-X' });
  for (const d of p.devices) if (d.id === 'TX' || receivers.includes(d.id)) d.ports.push({ name: 'CAN2', bus: 'CAN-X' });
  p.realizations.push({ id: 'R-ALT', messageId: 'M-CAS', bus: 'CAN-X', title: '', frames: [{ id: 'R-ALT-F1', address: '0x100', payloadBytes: 8, rateHz: 50, ...frame }] });
  return p;
}

describe('the universal summaries', () => {
  it('are given when everything required arrives', () => {
    const p = complete();
    expect(states(p)).toEqual([`${NAME} RX-1 proven`]);
    expect(runChecks(p).passing).toEqual(expect.arrayContaining([PROVEN, FAST]));
  });

  it('A: neither is given while no frame carries a signal, and the finding is there once', () => {
    const p = uncarried();
    expect(states(p)).toEqual([`${NAME} RX-1 proven`, 'Missing RX-1 not carried']);
    expect(countText(limitedOf(requiredDeliveries(p)))).toBe('1 of 2 required deliveries proven, 1 not carried');
    const r = runChecks(p);
    expect(r.passing).not.toContain(PROVEN);
    expect(r.passing).not.toContain(FAST);
    expect(r.findings.filter((f) => /Missing/.test(f.text) && f.rule !== 'subscription-unavailable').map((f) => f.rule)).toEqual(['not-carried']);
    expect(r.unassessed.filter((u) => /Missing/.test(u.text))).toEqual([]);
  });
  it('A: both come back once a frame carries it in time', () => {
    const p = uncarried();
    p.realizations[0].frames[0].signalIds!.push('MISSING');
    Object.assign(p.signals[1], { rateHz: 50, latencyMs: 20, endToEndMs: 40 });
    expect(runChecks(p).passing).toEqual(expect.arrayContaining([PROVEN, FAST]));
  });
  it('A: a signal that nobody subscribes to still has to be sent', () => {
    const p = uncarried();
    p.roles['M-CAS'] = { TX: 'P' };
    expect(requiredDeliveries(p).signals).toEqual([]);
    expect(runChecks(p).passing).not.toContain(FAST);
    expect(runChecks(p).passing).not.toContain(PROVEN);
  });
  it('A: a signal sent on change has no rate to miss', () => {
    const p = uncarried();
    p.signals[1].onChange = true;
    expect(runChecks(p).passing).toContain(FAST);
    expect(runChecks(p).passing).not.toContain(PROVEN);
  });

  it('B: there is no latency pass while a subscriber is disconnected, and the finding is there once', () => {
    const p = unreached();
    expect(states(p)).toEqual([`${NAME} RX-1 proven`, `${NAME} Other disconnected`]);
    expect(countText(limitedOf(requiredDeliveries(p)))).toBe('1 of 2 required deliveries proven, 1 disconnected');
    const r = runChecks(p);
    expect(r.passing).not.toContain(PROVEN);
    // It is sent as often as it should be.
    expect(r.passing).toContain(FAST);
    expect(r.findings.filter((f) => f.devices.includes('Other') && f.rule !== 'subscription-unavailable').map((f) => f.rule)).toEqual(['routing-undelivered']);
  });
  it('B: it comes back once the subscriber is wired', () => {
    const p = unreached();
    Object.assign(p.devices.find((d) => d.id === 'Other')!, { ports: [{ name: 'CAN', bus: 'CAN-A' }], sampling: { method: 'zoh', rateHz: 200 } });
    expect(states(p)).toEqual([`${NAME} RX-1 proven`, `${NAME} Other proven`]);
    expect(runChecks(p).passing).toContain(PROVEN);
  });

  it('C: names the receiver of each result', () => {
    const p = mixed();
    expect(states(p)).toEqual([`${NAME} RX-1 estimated`, `${NAME} RX-2 late`]);
    const r = runChecks(p);
    expect(r.passing).not.toContain(PROVEN);
    expect(r.unassessed.find((u) => u.where === 'timing')!.text).toMatch(/^1 signal to RX-1 is within the end-to-end limit by estimate, not proven/);
    expect(r.findings.find((f) => f.rule === 'latency')!.text).toMatch(/^1 signal to RX-2 can arrive 21\.3 ms past/);
    expect(unevenOf(requiredDeliveries(p)).map((x) => x.groups)).toEqual([[{ state: 'late', receivers: ['RX-2'] }, { state: 'estimated', receivers: ['RX-1'] }]]);
  });
});

describe('the state of a delivery', () => {
  it('follows its delay', () => {
    expect(states(withSignal(complete(), { endToEndMs: 21 }))).toEqual([`${NAME} RX-1 late`]);
    expect(states(withSignal(complete(), { latencyMs: undefined }))).toEqual([`${NAME} RX-1 incomplete`]);
    expect(states(withSignal(complete(), { endToEndMs: undefined }))).toEqual([`${NAME} RX-1 no limit`]);
    expect(states(overloaded(complete()))).toEqual([`${NAME} RX-1 overloaded`]);
  });
  it('is incomplete, with the reason, where a number is wrong or missing', () => {
    expect(requiredDeliveries(withSignal(complete(), { endToEndMs: -1 })).signals[0]).toMatchObject({ state: 'incomplete', reasons: [expect.stringMatching(/^Invalid input: the end-to-end limit/)] });
    const p = complete();
    p.realizations[0].frames[0].jitterMs = -10;
    expect(requiredDeliveries(p).signals[0]).toMatchObject({ state: 'incomplete', reasons: [expect.stringMatching(/jitter/)] });
  });
  it('is incomplete where no frame says what it carries', () => {
    const p = complete();
    p.realizations[0].frames.push({ id: 'R-CAS-F2', address: '0x200', payloadBytes: 8, rateHz: 50 });
    expect(requiredDeliveries(p).signals[0]).toMatchObject({ state: 'incomplete', reasons: ['No frame is known to carry it'] });
    expect(runChecks(p).passing).not.toContain(FAST);
  });
  it('is disconnected without a publisher or without any bus', () => {
    const p = complete();
    p.roles['M-CAS'].TX = '';
    expect(states(p)).toEqual([`${NAME} RX-1 disconnected`]);
    const q = complete();
    q.realizations.shift();
    expect(states(q)).toEqual([`${NAME} RX-1 disconnected`]);
  });
  it('is not taken from an example', () => {
    const p = complete();
    p.realizations[0].example = true;
    expect(states(p)).toEqual([`${NAME} RX-1 disconnected`]);
  });
});

describe('several routes to one subscriber', () => {
  it('another route connects a subscriber that is not on the first bus', () => {
    const p = secondRoute(unreached(), ['Other']);
    p.devices.find((d) => d.id === 'Other')!.sampling = { method: 'zoh', rateHz: 200 };
    expect(states(p)).toEqual([`${NAME} RX-1 proven`, `${NAME} Other proven`]);
    expect(runChecks(p).passing).toContain(PROVEN);
  });
  it('another route carries a signal that the first leaves out', () => {
    const p = secondRoute(complete(), ['RX-1']);
    p.realizations[0].frames[0].signalIds = [];
    const [d] = requiredDeliveries(p).signals;
    expect(d.state).toBe('proven');
    expect(d.routes.map((r) => r.bus.name)).toEqual(['CAN-X']);
    expect(runChecks(p).passing).toEqual(expect.arrayContaining([PROVEN, FAST]));
  });
  it('of two routes that carry it the worst counts', () => {
    const p = secondRoute(complete(), ['RX-1'], { address: undefined });
    p.buses.at(-1)!.bitRate = 5_000;
    const [d] = requiredDeliveries(p).signals;
    expect(d.routes.map((r) => [r.bus.name, r.state])).toEqual([['CAN-A', 'proven'], ['CAN-X', d.state]]);
    expect(d.state).not.toBe('proven');
    expect(runChecks(p).passing).not.toContain(PROVEN);
  });
});

describe('analog and discrete links', () => {
  const SIGNAL = analogProject().realizations.flatMap((r) => r.channels ?? []).find((c) => c.id === A)!.signalId;
  const at = (p: Project) => requiredDeliveries(p).signals.filter((x) => x.signal.id === SIGNAL);
  const limited = editSignal(analogProject(), SIGNAL, { endToEndMs: 500 });
  it('a channel delivers to the inputs it has', () => {
    expect(at(limited).map((x) => [x.receiver, x.routes[0].channel!.id])).toEqual([['DCU', A]]);
    expect(['proven', 'estimated']).toContain(at(limited)[0].state);
    expect(at(editSignal(limited, SIGNAL, { endToEndMs: 0.001 }))[0].state).toBe('late');
    expect(at(editChannel(limited, A, (c) => ({ ...c, receivers: [] })))[0].state).toBe('disconnected');
  });
  it('a signal without a channel is not carried', () => {
    const p = { ...limited, realizations: limited.realizations.map((r) => (r.channels ? { ...r, channels: r.channels.filter((c) => c.id !== A) } : r)) };
    expect(at(p)[0].state).toBe('not carried');
    expect(runChecks(p).passing).not.toContain(PROVEN);
  });
  it('a discrete is delivered where its link joins both ends', () => {
    const p = sampleProject();
    expect(requiredDeliveries(p).discretes.map((x) => [x.discrete.id, x.publishers, x.receiver, x.state])).toEqual([['ICD-DSC-0001', ['FCC-A'], 'FCC-B', 'no limit'], ['ICD-DSC-0002', ['FCC-A'], 'FCC-B', 'no limit']]);
    const q = { ...p, devices: p.devices.map((d) => (d.id === 'FCC-B' ? { ...d, ports: d.ports.filter((x) => x.bus !== 'DISC-J4') } : d)) };
    expect(requiredDeliveries(q).discretes.map((x) => x.state)).toEqual(['disconnected', 'disconnected']);
    expect(unlimitedText(requiredDeliveries(q).discretes)).toBe('2 required deliveries without an end-to-end limit, 2 disconnected');
  });
});

describe('the panel on Checks', () => {
  it('keeps what passes in view, with counts, and names the receivers', () => {
    render(<DeliveriesPanel project={unreached()} deliveries={requiredDeliveries(unreached())} />);
    expect(screen.getByText('1 of 2 required deliveries proven, 1 disconnected')).toBeTruthy();
    expect(screen.getByText(/in AirData: Other disconnected; RX-1 proven$/)).toBeTruthy();
  });
});

describe('a large project', () => {
  let p: Project;
  beforeAll(() => { p = largeProject(60); });
  it('has one delivery for each signal and subscriber, and changes nothing in place', () => {
    const before = JSON.stringify(p);
    const d = requiredDeliveries(p);
    expect(d.signals).toHaveLength(p.messages.reduce((n, m) => n + m.signalIds.length * Object.values(p.roles[m.id] ?? {}).filter((r) => r === 'S').length, 0));
    expect(JSON.stringify(p)).toBe(before);
  });
});
