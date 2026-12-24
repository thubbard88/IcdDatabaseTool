import { describe, expect, it } from 'vitest';
import { withDesign } from '../../src/storage/records';
import { runChecks } from '../../src/webview/lib/checks';
import { pathsTo } from '../../src/webview/lib/connections';
import { requiredDeliveries } from '../../src/webview/lib/deliveries';
import { healthOf } from '../../src/webview/lib/health';
import { setValue, wire } from '../../src/webview/lib/instances/installations';
import { effectOf } from '../../src/webview/lib/frameSettings';
import { evaluateRoute } from '../../src/webview/lib/interfaces';
import { flowsOf, isOpen, whyOpen } from '../../src/webview/lib/flows';
import { consequences } from '../../src/webview/lib/roleEdit';
import type { InstanceDesign } from '../../src/webview/lib/instances/types';
import { sampleProject } from '../../src/webview/model/sample';
import type { Project } from '../../src/webview/model/types';
import { copy, done, threeAdcs } from './fixtures';

const s = threeAdcs();
const report = (d: InstanceDesign) => { const p = withDesign(sampleProject(), d); const deliveries = requiredDeliveries(p); const r = runChecks(p, deliveries); return { p, deliveries, r, own: r.findings.filter((f) => f.rule.startsWith('instance-')), health: healthOf(p, r, deliveries) }; };
const [r0] = s.d.realizations;

describe('a value that an installation sets', () => {
  it('is no finding where the interface permits it', () => {
    expect(report(done(setValue(s.d, r0.frames[0].id, 'address', { address: '0x190' }))).own).toEqual([]);
  });
  it('is an error where it does not, and counts all the same', () => {
    const d = copy(s.d);
    d.realizations[0].frames[0].rateHz = 10;
    const { p, own, health } = report(d);
    expect(own).toHaveLength(1);
    expect(own[0]).toMatchObject({
      id: `instance-value:${r0.frames[0].id}/rate`, level: 'Error', item: r0.id, text: `${r0.frames[0].id} sets its own rate, which is not permitted.`, devices: ['ADC-L'],
      targets: [{ action: 'Open frame', screen: 'messages', param: s.messages[0], target: { realization: r0.id, frame: r0.frames[0].id } }],
    });
    expect(p.realizations.map((r) => r.frames[0].rateHz)).toEqual([10, 50, 50]);
    const about = (m: string) => health.rows.find((r) => r.id === 'assignment')!.items.filter((x) => x.key.startsWith(`${m}/`)).flatMap((x) => x.reasons.map((y) => y.text)).filter((t) => t.includes('not permitted'));
    expect(about(s.messages[0]).length).toBeGreaterThan(0);
    expect(about(s.messages[1])).toEqual([]);
  });
});

describe('the port a message leaves by', () => {
  const second = (d: InstanceDesign, bus: string) => d.devices.find((x) => x.id === s.adcs[0])!.ports.push({ id: 'P2', name: 'CAN2', bus, portId: 'CAN1' });
  it('is the only one that counts, also when another is wired to the bus', () => {
    const d = copy(s.d);
    second(d, s.buses[0]);
    const cut = done(wire(d, s.adcs[0], 'P1', ''));
    const { deliveries, r, own } = report(cut);
    expect(new Set(deliveries.signals.filter((x) => x.state === 'disconnected').map((x) => x.publishers.join()))).toEqual(new Set(['ADC-L']));
    expect(own.map((f) => f.id)).toEqual([`instance-sending-port:${r0.id}/wiring`]);
    expect(r.findings.find((f) => f.rule === 'routing-publisher-off-bus')!.text).toBe('ADC-L publishes but cannot send it by the port chosen for it.');
    delete cut.realizations[0].port;
    expect(report(cut).deliveries.signals.filter((x) => x.state === 'disconnected')).toEqual([]);
  });
  it('has to be there, and to be one that the interface uses', () => {
    const gone = copy(s.d);
    gone.realizations[0].port = 'P9';
    expect(report(gone).own.map((f) => f.id)).toEqual([`instance-sending-port:${r0.id}/missing`]);
    const wrong = copy(s.d);
    wrong.deviceTypes![0].ports.push({ id: 'CAN2', protocol: 'CAN', direction: 'Bidirectional' });
    wrong.devices.find((x) => x.id === s.adcs[0])!.ports[0].portId = 'CAN2';
    expect(report(wrong).own.map((f) => f.id)).toEqual([`instance-sending-port:${r0.id}/not offered`]);
  });
});

describe('the status of a route', () => {
  const second = (d: InstanceDesign, bus: string) => {
    d.deviceTypes![0].ports.push({ id: 'CAN2', protocol: 'CAN', direction: 'Bidirectional' });
    d.devices.find((x) => x.id === s.adcs[0])!.ports.push({ id: 'P2', name: 'CAN2', bus, portId: 'CAN2' });
    return d;
  };
  /** One answer: a route is realized exactly when something delivers it. */
  const routes = (d: InstanceDesign) => {
    const p = withDesign(sampleProject(), d);
    return p.messages.flatMap((m) => Object.entries(p.roles[m.id]).filter(([, role]) => role === 'S').map(([to]) => {
      const e = evaluateRoute(p, m.id, to);
      expect(e.status === 'Realized', `${m.id} to ${to}`).toBe(pathsTo(p, m.id, to).length > 0);
      expect(new Set(e.paths.flatMap((x) => x.realizationIds))).toEqual(new Set(pathsTo(p, m.id, to).map((x) => x.realization.id)));
      return e;
    }));
  };
  it('goes by the port that is named, and not by another that is wired to the bus', () => {
    expect(new Set(routes(second(copy(s.d), s.buses[0])).map((e) => e.status))).toEqual(new Set(['Realized']));
    const d = done(wire(second(copy(s.d), s.buses[0]), s.adcs[0], 'P1', s.buses[2]));
    const [e] = routes(d);
    expect(e.status).toBe('Unrealized');
    expect(e.rejected.map((x) => x.reason)).toContain('ADC-L sends it on CAN-A by CAN1 only.');
    expect(e.connections).toEqual([]);
    const p = withDesign(sampleProject(), d);
    const open = flowsOf(p).filter(isOpen);
    expect(open.map((f) => f.publisher)).toEqual(['ADC-L', 'ADC-L']);
    expect(open.map((f) => whyOpen(p, f).status)).toEqual(['Unrealized', 'Unrealized']);
  });
  it('goes by the paths that are named for the receiver', () => {
    const d = copy(s.d);
    d.subscriptions[0].bindings = [{ realizationId: r0.id, port: 'P1' }];
    expect(routes(d)[0].status).toBe('Realized');
    d.subscriptions[0].bindings = [{ realizationId: r0.id, port: 'P9' }];
    const [e, other] = routes(d);
    expect([e.status, other.status]).toEqual(['Unrealized', 'Realized']);
    expect(e.missing).toEqual(['FCC-1 takes it only by the paths chosen for it. Choose one that works.']);
  });
  it('is the same in a copy made to calculate with', () => {
    const wired = withDesign(sampleProject(), second(copy(s.d), s.buses[0]));
    const cut = withDesign(sampleProject(), done(wire(second(copy(s.d), s.buses[0]), s.adcs[0], 'P1', s.buses[2])));
    // The second port is on the bus in both, but it is not the one that is named.
    const lost = (p: Project) => consequences(p, { messageId: r0.messageId, device: 'ADC-L' }, '').filter((x) => x.includes('no longer publishes'));
    expect(lost(wired)).toEqual([expect.stringContaining('on CAN-A')]);
    expect(lost(cut)).toEqual([expect.not.stringContaining('on CAN-A')]);
    // The same for the delays when that bus is overloaded.
    const late = (p: Project) => {
      const at = (rateHz: number): Project => ({
        ...p, signals: p.signals.map((x) => ({ ...x, latencyMs: 5, endToEndMs: 200 })),
        realizations: p.realizations.map((r) => (r.id === r0.id ? { ...r, frames: r.frames.map((x) => ({ ...x, rateHz })) } : r)),
      });
      return effectOf(at(50), at(100000), at(50).realizations.find((r) => r.id === r0.id)!, r0.frames[0].id)!.late.length;
    };
    expect(late(wired)).toBeGreaterThan(0);
    expect(late(cut)).toBe(0);
  });
  it('is what counts when a role is about to change', () => {
    // ADC-L is off the bus. Were FCC-2 to publish instead, FCC-1 would have the message, unless the path chosen for it is another.
    const also = (port?: string) => {
      const d = done(wire(copy(s.d), s.adcs[0], 'P1', ''));
      if (port) d.subscriptions.find((x) => x.messageId === r0.messageId && x.device === s.fccs[0])!.bindings = [{ realizationId: r0.id, port }];
      return consequences(withDesign(sampleProject(), d), { messageId: r0.messageId, device: 'FCC-2' }, 'P').filter((x) => x.startsWith('FCC-1'));
    };
    expect(also()).toEqual(['FCC-1 also receives it on CAN-A.']);
    expect(also('P9')).toEqual([]);
  });
});
