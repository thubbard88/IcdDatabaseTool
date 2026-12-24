import { describe, expect, it } from 'vitest';
import { withDesign } from '../../src/storage/records';
import { runChecks } from '../../src/webview/lib/checks';
import { requiredDeliveries } from '../../src/webview/lib/deliveries';
import { healthOf } from '../../src/webview/lib/health';
import { setValue, wire } from '../../src/webview/lib/instances/installations';
import type { InstanceDesign } from '../../src/webview/lib/instances/types';
import { sampleProject } from '../../src/webview/model/sample';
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
