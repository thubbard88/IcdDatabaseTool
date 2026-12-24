import { describe, expect, it } from 'vitest';
import { withDesign } from '../../src/storage/records';
import { busLoad } from '../../src/webview/lib/busLoad';
import { runChecks } from '../../src/webview/lib/checks';
import { coverage } from '../../src/webview/lib/coverage';
import { requiredDeliveries } from '../../src/webview/lib/deliveries';
import { healthOf } from '../../src/webview/lib/health';
import { toInstances } from '../../src/webview/lib/instances/form';
import { publishDefinition, removeDevice, renameDevice, setValue, transmit, wire } from '../../src/webview/lib/instances/installations';
import { subscribe } from '../../src/webview/lib/instances/subscriptions';
import type { InstanceDesign } from '../../src/webview/lib/instances/types';
import { fillMappings } from '../../src/webview/lib/suggestMappings';
import { sampleProject } from '../../src/webview/model/sample';
import type { Project } from '../../src/webview/model/types';
import { copy, done, giver, sampleDesign, threeAdcs } from './fixtures';

const open = (d: InstanceDesign): Project => withDesign(sampleProject(), d);
const s = threeAdcs();
const mapped = (() => { const p = fillMappings(open(s.d)); const id = new Map(p.devices.map((x) => [x.id, x.uid!])); return { ...copy(s.d), mappings: p.mappings.map((m) => ({ ...m, device: id.get(m.device)! })) }; })();

/** Everything that is said of one message: deliveries with their delays, findings and health, by IDs and in words. */
function about(p: Project, message: string) {
  const deliveries = requiredDeliveries(p);
  const report = runChecks(p, deliveries);
  const mine = new Set([message, ...p.realizations.filter((r) => r.messageId === message).flatMap((r) => [r.id, ...r.frames.map((f) => f.id)])]);
  return {
    deliveries: deliveries.signals.filter((x) => x.message.id === message).map((x) => [x.signal.id, x.publishers, x.receiver, x.state, x.routes.map((r) => [r.realization.id, r.bus.name, r.result && 'totalMs' in r.result ? r.result.totalMs : undefined])]),
    findings: report.findings.filter((f) => [...mine].some((id) => f.id.includes(id))).map((f) => [f.id, f.item, f.text]),
    health: healthOf(p, report, deliveries).rows.flatMap((r) => r.items.filter((x) => [...mine].some((id) => x.key.includes(id))).map((x) => [r.id, x.key, x.detail, x.verdict, x.reasons])),
    mappings: p.mappings.filter((m) => m.subscriptionId?.includes(message.replace('ICD-MSG-', ''))),
  };
}

describe('three ADCs of one kind', () => {
  const before = open(mapped);
  it('have a variable for each source', () => {
    expect(coverage(before, 'FCC-2')).toEqual({ mapped: 12, total: 12 });
  });
  it.each<[string, InstanceDesign]>([
    ['is renamed', done(renameDevice(mapped, s.adcs[1], 'ADC-CENTRE'))], ['is removed', done(removeDevice(mapped, s.adcs[1]))],
    ['is cut off', done(wire(mapped, s.adcs[1], 'P1', ''))],
  ])('say the same of the others when one %s', (_what, after) => {
    for (const m of [s.messages[0], s.messages[2]]) {
      expect(about(before, m).deliveries.length).toBeGreaterThan(0);
      expect(about(open(after), m)).toEqual(about(before, m));
    }
  });
  it('show the one that is cut off at each of its receivers', () => {
    const p = open(done(wire(s.d, s.adcs[1], 'P1', '')));
    const { signals } = requiredDeliveries(p);
    const state = (from: string, to: string) => new Set(signals.filter((x) => x.publishers.join() === from && x.receiver === to).map((x) => x.state));
    expect(state('ADC-C', 'FCC-2')).toEqual(new Set(['disconnected']));
    expect(state('ADC-C', 'FCC-3')).toEqual(new Set(['disconnected']));
    expect(state('ADC-L', 'FCC-2').has('disconnected')).toBe(false);
    expect(runChecks(p).findings.filter((f) => f.rule === 'routing-undelivered').map((f) => [f.id, f.item])).toEqual(['FCC-2', 'FCC-3'].map((x) => [`routing-undelivered:${s.messages[1]}/${x}`, 'AirData_Status from ADC-C']));
    const verdicts = (m: string) => new Set(healthOf(p, runChecks(p), requiredDeliveries(p)).rows.find((r) => r.id === 'assignment')!.items.filter((x) => x.key.startsWith(m)).map((x) => x.verdict));
    expect(verdicts(s.messages[1])).toEqual(new Set(['Failed']));
    expect(verdicts(s.messages[0]).has('Failed')).toBe(false);
  });
});

describe('one source on two buses', () => {
  const d = threeAdcs({ released: false }).d;
  d.interfaces[0].revisions[0].outputs[0].ports.push('CAN2');
  d.deviceTypes![0].ports.push({ id: 'CAN2', protocol: 'CAN', direction: 'Bidirectional' });
  d.devices.find((x) => x.id === s.adcs[0])!.ports.push({ id: 'P2', name: 'CAN2', bus: s.buses[1], portId: 'CAN2' });
  const two = done(transmit(d, s.messages[0], { bus: s.buses[1], port: 'P2' }, giver(9000)));
  it('is one delivery with two paths, beside that of the other source', () => {
    const p = open(done(setValue(two, two.realizations.at(-1)!.frames[0].id, 'address', { address: '0x190' })));
    const mine = requiredDeliveries(p).signals.filter((x) => x.receiver === 'FCC-2' && x.signal.id === s.d.signals[0].id);
    expect(mine.map((x) => [x.publishers.join(), x.routes.map((r) => r.bus.name)])).toEqual([['ADC-L', ['CAN-A', 'CAN-B']], ['ADC-C', ['CAN-B']]]);
  });
  it('is refused with the address of the other', () => {
    expect(runChecks(open(two)).findings.filter((f) => f.rule === 'address-reused').map((f) => f.text)).toEqual([expect.stringContaining('0x18F is already used')]);
  });
  it('adds no load when one more LRU listens', () => {
    const load = (x: InstanceDesign) => { const p = open(x); return busLoad(p, p.buses[0]).text; };
    const more = copy(s.d);
    more.devices.find((x) => x.id === s.fccs[3])!.ports.push({ id: 'P2', name: 'CAN2', bus: s.buses[0] });
    expect(load(done(subscribe(more, { messageId: s.messages[0], device: s.fccs[3] })))).toBe(load(s.d));
  });
});

describe('0x18F', () => {
  const reused = (d: InstanceDesign) => runChecks(open(d)).findings.filter((f) => f.rule === 'address-reused');
  it('is accepted on three networks, and refused twice on one', () => {
    expect(reused(s.d)).toEqual([]);
    expect(reused(threeAdcs({ shared: true }).d)).toHaveLength(2);
  });
});

it('a second LRU for a message of the sample changes nothing that is said of the first', () => {
  const old = toInstances(sampleDesign());
  const id = 'ICD-MSG-0142';
  const d = done(publishDefinition(old, 'ICD-DEV-0004', old.messages.find((m) => m.id === id)!.definition, giver()));
  const own = (x: InstanceDesign) => { const { findings, deliveries } = about(open(x), id); return { deliveries, findings: findings.map(([key, , text]) => [key, text]) }; };
  expect(own(d)).toEqual(own(old));
});
