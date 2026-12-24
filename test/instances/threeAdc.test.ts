import { describe, expect, it } from 'vitest';
import { requiredDeliveries } from '../../src/webview/lib/deliveries';
import { generateHeader } from '../../src/webview/lib/codegen';
import { runChecks } from '../../src/webview/lib/checks';
import { instanceFindings } from '../../src/webview/lib/instances/findings';
import { install, removeDevice, renameDevice, setValue, transmit, upgrade, wire } from '../../src/webview/lib/instances/installations';
import { previewOf, reachOf } from '../../src/webview/lib/instances/preview';
import { editDefinition, editInterface, release, reviseFrom } from '../../src/webview/lib/instances/revisions';
import { workingRevisionsInUse } from '../../src/webview/lib/instances/decisions';
import { effective, messageLabel } from '../../src/webview/lib/instances/values';
import { done, threeAdcs, view, type Scenario } from './fixtures';

const rates = (d: Scenario['d']) => d.realizations.map((r) => effective(d, r, r.frames[0], 'rateHz').value);
const clashes = (d: Scenario['d']) => { const p = view(d); return runChecks(p, requiredDeliveries(p)).findings.filter((f) => f.level === 'Error' && /0x18F/i.test(f.text)); };

describe('three air data computers of one kind', () => {
  const s = threeAdcs();
  it('share one definition and one interface, and publish one message each', () => {
    expect(s.d.definitions).toHaveLength(1);
    expect(s.d.interfaces).toHaveLength(1);
    expect(s.d.messages.map((m) => messageLabel(s.d, m))).toEqual(['ADC-L.AirData_Status', 'ADC-C.AirData_Status', 'ADC-R.AirData_Status']);
    expect(instanceFindings(s.d)).toEqual([]);
    expect(workingRevisionsInUse(s.d)).toEqual({ level: 'Warning', revisions: [] });
  });
  it('deliver to six receivers, each from its own source', () => {
    const { signals } = requiredDeliveries(view(s.d));
    expect(new Set(signals.map((x) => `${x.publishers.join()}>${x.receiver}`))).toEqual(new Set(['ADC-L>FCC-1', 'ADC-L>FCC-2', 'ADC-C>FCC-2', 'ADC-C>FCC-3', 'ADC-R>FCC-3', 'ADC-R>FCC-4']));
    expect(signals.filter((x) => x.state === 'disconnected')).toEqual([]);
  });
  it('may use one address on three buses', () => {
    expect(clashes(s.d)).toEqual([]);
  });
  it('lose only what one of them sent when it is cut off', () => {
    const { signals } = requiredDeliveries(view(done(wire(s.d, s.adcs[1], 'P1', ''))));
    expect(new Set(signals.filter((x) => x.state === 'disconnected').map((x) => x.publishers.join()))).toEqual(new Set(['ADC-C']));
  });
  it('are reached together by an edit of the definition: 3 installations, 3 transmissions, 6 subscriptions', () => {
    const { installations, transmissions, subscriptions } = reachOf(s.d, s.definition);
    expect([installations.length, transmissions.length, subscriptions.length]).toEqual([3, 3, 6]);
  });
  it('follow a working definition together', () => {
    const w = threeAdcs({ released: false });
    const after = editDefinition(w.d, w.definition, (c) => { c.encodings[0].frames[0].rateHz = 25; return c; }, w.newId);
    expect(rates(done(after))).toEqual([25, 25, 25]);
    expect(previewOf(w.d, after.design, w.definition)).toMatchObject({ installations: w.adcs, comes: [], goes: [] });
  });
  it('are upgraded one at a time', () => {
    let d = done(reviseFrom(s.d, s.definition, '1.3', s.newId));
    const next = d.definitions[0].revisions[1].id;
    d = done(editDefinition(d, next, (c) => { c.encodings[0].frames[0].rateHz = 100; return c; }, s.newId));
    d = done(reviseFrom(d, s.interface, '1.3', s.newId));
    const own = d.interfaces[0].revisions[1].id;
    d = done(editInterface(d, own, (c) => { c.outputs[0].definition = next; return c; }, s.newId));
    expect(rates(d)).toEqual([50, 50, 50]);
    const up = upgrade(d, [s.adcs[1]], own, s.newId);
    expect(rates(done(up))).toEqual([50, 100, 50]);
    expect(up.design.messages.map((m) => m.id)).toEqual(s.messages);
    expect(up.design.realizations.map((r) => [r.id, r.frames[0].id])).toEqual(d.realizations.map((r) => [r.id, r.frames[0].id]));
    // FCC-2 and FCC-3 now read two revisions, and have no interface to say whether they can.
    expect(instanceFindings(up.design).map((f) => [f.rule, f.item])).toEqual([['sources', s.fccs[1]], ['sources', s.fccs[2]], ['group', s.adcs[0]]]);
    expect(workingRevisionsInUse(up.design).revisions).toEqual([next, own]);
    expect(done(release(done(release(up.design, next, 'A', '2026-12-24')), own, 'A', '2026-12-24')).interfaces[0].revisions[1].state).toBe('released');
  });
  it('take a fourth, which nobody hears yet', () => {
    const d = done(install(s.d, { name: 'ADC-X', title: '', typeId: 'ICD-LRU-0500', interfaceRevision: s.interface, diagram: { x: 0, y: 0 } }, s.newId));
    expect(d.messages.at(-1)).toMatchObject({ publisher: d.devices.at(-1)!.id, code: 'ADC_X' });
    expect(d.subscriptions).toEqual(s.d.subscriptions);
    expect(instanceFindings(d).map((f) => [f.level, f.rule])).toEqual([['Warning', 'realization']]);
  });
  it('do not change when one is renamed or taken out', () => {
    const renamed = done(renameDevice(s.d, s.adcs[0], 'ADC-LEFT'));
    expect({ ...renamed, devices: [] }).toEqual({ ...s.d, devices: [] });
    const out = removeDevice(s.d, s.adcs[1]);
    expect(out.notes.map((n) => n.device)).toEqual([s.fccs[1], s.fccs[2]]);
    expect(out.design.messages).toEqual(s.d.messages.filter((m) => m.id !== s.messages[1]));
    expect(out.design.subscriptions).toEqual(s.d.subscriptions.filter((x) => x.messageId !== s.messages[1]));
  });
});

describe('the same on one bus', () => {
  const s = threeAdcs({ shared: true });
  it('cannot be told apart until each has an address of its own', () => {
    expect(clashes(s.d).length).toBeGreaterThan(0);
    let d = s.d;
    s.d.realizations.forEach((r, i) => { d = done(setValue(d, r.frames[0].id, 'address', { address: `0x19${i}` })); });
    expect(clashes(d)).toEqual([]);
    const h = generateHeader(view(d), 'CAN-A', 'c', 'values');
    expect(h.ready).toBe(true);
    expect(h.context.messages.map((m) => m.name)).toEqual(['AirData_Status_ADC_L', 'AirData_Status_ADC_C', 'AirData_Status_ADC_R']);
  });
  it('need a new revision when the interface does not let them set it', () => {
    const fixed = threeAdcs({ shared: true, configurable: [] });
    expect(setValue(fixed.d, fixed.d.realizations[0].frames[0].id, 'address', { address: '0x190' }).problems).toHaveLength(1);
    let d = done(reviseFrom(fixed.d, fixed.interface, '1.3', fixed.newId));
    const own = d.interfaces[0].revisions[1].id;
    d = done(editInterface(d, own, (c) => { c.outputs[0].configurable = ['address']; return c; }, fixed.newId));
    d = done(upgrade(d, fixed.adcs, own, fixed.newId));
    expect(setValue(d, d.realizations[0].frames[0].id, 'address', { address: '0x190' }).problems).toEqual([]);
  });
});

it('an LRU is not kept by another whose longer ID begins like its own', () => {
  const s = threeAdcs();
  const d = structuredClone(s.d);
  d.buses[0].settings.push(['Controller', `${s.adcs[0]}56`]);
  expect(removeDevice(d, s.adcs[0]).problems).toEqual([]);
  d.buses[0].settings.push(['Controller', s.adcs[0]]);
  expect(removeDevice(d, s.adcs[0]).problems).toHaveLength(1);
});

it('one of them on two buses is one source with two transmissions, and both headers are valid', () => {
  const s = threeAdcs();
  const d = structuredClone(s.d);
  d.devices.find((x) => x.id === s.adcs[0])!.ports.push({ id: 'P2', name: 'CAN2', bus: s.buses[1], portId: 'CAN1' });
  let two = done(transmit(d, s.messages[0], { bus: s.buses[1], port: 'P2' }, s.newId));
  two = done(setValue(two, two.realizations.at(-1)!.frames[0].id, 'address', { address: '0x190' }));
  const p = view(two);
  expect(new Set(requiredDeliveries(p).signals.filter((x) => x.receiver === 'FCC-2').map((x) => x.publishers.join()))).toEqual(new Set(['ADC-L', 'ADC-C']));
  expect(p.buses.map((b) => generateHeader(p, b.name, 'c', 'values').ready)).toEqual([true, true, true]);
});
