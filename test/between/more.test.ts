import { describe, expect, it } from 'vitest';
import { keptDesign } from '../../src/storage/records';
import { busesFor, firstBus, moreBuses } from '../../src/webview/lib/between/choices';
import { betweenEdit, packingFor, planBetween, type Between } from '../../src/webview/lib/between/plan';
import { editRecords } from '../../src/webview/lib/editRecords';
import { runChecks } from '../../src/webview/lib/checks';
import { restoreDrafts } from '../../src/webview/lib/guided';
import type { InstanceDesign } from '../../src/webview/lib/instances/types';
import { carrierBuses } from '../../src/webview/lib/routing';
import type { Project } from '../../src/webview/model/types';
import { assertStorable } from '../../src/storage/checked';
import { RA, trial, type Trial } from './fixture';

/* One message on several buses, and what an edit must not do unsaid (issue 370). */

const change = (p: Project, make: (d: InstanceDesign) => InstanceDesign): Project => {
  const { project, result } = editRecords(p, (d) => ({ design: make(structuredClone(d)), problems: [], notes: [] }));
  expect(result.problems).toEqual([]);
  return project;
};
const errors = (p: Project) => runChecks(p).findings.filter((f) => f.level === 'Error').map((f) => `${f.rule} ${f.item}`);
/** Applies it, and holds the result against the plan that was shown. */
function apply(p: Project, x: Between, brings: string[] = []) {
  const plan = planBetween(p, keptDesign(p), x);
  expect(plan.problems).toEqual([]);
  const was = structuredClone(keptDesign(p));
  const { project, result } = editRecords(p, betweenEdit(p, x));
  expect(result.problems).toEqual([]);
  expect(keptDesign(p)).toEqual(was);
  expect(errors(project).filter((e) => !errors(p).includes(e))).toEqual(brings);
  return { plan, project, after: keptDesign(project) };
}
const ask = (t: Trial, from: string, to: string[], bus: string, definition: string, more: string[] = []): Between => ({ from: t.id(from), to: to.map(t.id), bus: t.bus(bus), more: more.map(t.bus), what: { definition } });

describe('one message on CAN and on ARINC 429', () => {
  it('is one message with two transmissions, and each receiver takes it on the buses it is on', () => {
    const t = trial({ both: true });
    const p = change(t.p, (d) => { d.devices.find((x) => x.name === 'FCC-A')!.ports[1].bus = t.bus('A429-RA'); return d; });
    const { plan, project, after } = apply(p, ask(t, 'RA-1', ['FCC-A', 'FCC-B', 'GPWC-1'], 'CAN-B', t.height, ['A429-RA']));
    expect(plan.does).toEqual([
      'RA-1 sends RA_Height 1.0 on CAN-B, through CAN1.', 'RA-1 sends RA_Height 1.0 on A429-RA, through A429 TX1.',
      'FCC-A receives it at CAN2 and A429 RX1.', 'FCC-B receives it at CAN2.', 'GPWC-1 receives it at A429 RX1.',
    ]);
    expect(plan.also).toEqual(['Radio altimeter 1.0 sends RA_Height 1.0 through A429 TX1.', 'Ground proximity warning computer 1.0 needs RA_Height 1.0 at A429 RX1.']);
    const mine = after.messages.filter((m) => m.publisher === t.id('RA-1'));
    expect(mine).toHaveLength(1);
    const r = after.definitions[0].revisions[0];
    expect(after.realizations.map((x) => [x.bus, x.encodingId])).toEqual([[t.bus('CAN-B'), r.encodings[0].id], [t.bus('A429-RA'), r.encodings[1].id]]);
    expect(['FCC-A', 'FCC-B', 'GPWC-1'].map((n) => carrierBuses(project, mine[0].id, n))).toEqual([['CAN-B', 'A429-RA'], ['CAN-B'], ['A429-RA']]);
    expect(after.subscriptions).toHaveLength(3);
  });
  it('puts a message that is received already on the second bus', () => {
    const t = trial({ both: true });
    const first = apply(t.p, ask(t, 'RA-1', ['FCC-A'], 'CAN-B', t.height));
    const { plan, after } = apply(first.project, ask(t, 'RA-1', ['FCC-A'], 'CAN-B', t.height, ['A429-RA']));
    expect(plan.does).toEqual(['RA-1 sends RA_Height 1.0 on CAN-B already.', 'RA-1 sends RA_Height 1.0 on A429-RA, through A429 TX1.', 'FCC-A receives it at CAN2.']);
    expect(after.subscriptions).toEqual(first.after.subscriptions);
    expect(after.realizations).toHaveLength(2);
  });
  it('offers only the buses that it has a packing for, and says which have a transmitter', () => {
    const t = trial({ both: true });
    const d = keptDesign(t.p);
    const all = (from: string) => { const buses = busesFor(t.p, d, t.id(from), []); return moreBuses(t.p, d, t.height, t.p.buses[0], buses).map((x) => [x.id, x.why]); };
    expect(all('RA-1')).toEqual([[t.bus('A429-RA'), undefined]]);
    expect(all('FCC-A')).toEqual([[t.bus('A429-RA'), 'A429-RA already has a transmitter, RA-1 A429 TX1. An ARINC 429 bus takes one.']]);
    expect(moreBuses(t.p, d, t.command, t.p.buses[0], busesFor(t.p, d, t.id('RA-1'), []))).toEqual([]);
    expect(planBetween(t.p, d, ask(t, 'FCC-A', [], 'CAN-B', t.height, ['A429-RA'])).problems).toHaveLength(1);
  });
});

it('takes the packing that the description of the sender offers, where a message has two for a bus', () => {
  const t = trial({ both: true });
  const other = { ...structuredClone(t.d.definitions[0].revisions[0].encodings[0]), id: 'ICD-ENC-0099' };
  const p = change(t.p, (d) => { d.definitions[0].revisions[0].encodings.unshift(other); return d; });
  const { plan, after } = apply(p, ask(t, 'RA-1', [], 'CAN-B', t.height));
  expect(plan.also).toEqual([]);
  expect(after.realizations[0].encodingId).toBe(t.d.definitions[0].revisions[0].encodings[0].id);
});

it('puts a classic CAN frame on a CAN FD bus', () => {
  const t = trial();
  expect(packingFor(t.p, keptDesign(t.p), t.command, { ...t.p.buses[0], protocol: 'CAN FD' })).toBeTruthy();
});

it('gives two receivers of one hardware the same new port, and not one each', () => {
  const t = trial({ alone: true });
  const line = { ...structuredClone(t.d.buses[1]), id: 'ICD-BUS-0009', name: 'A429-X', code: 'A429-X' };
  const p = change(t.p, (d) => ({ ...d, buses: [...d.buses, line], devices: d.devices.map((x) => (x.name!.startsWith('FCC') ? { ...x, ports: x.ports.map((y) => (y.name === 'A429 RX1' ? { ...y, bus: line.id } : y)) } : x)) }));
  const { plan, after } = apply(p, ask(t, 'RA-1', ['FCC-A', 'FCC-B'], 'A429-RA', t.expected));
  expect(after.deviceTypes!.find((x) => x.name === 'Flight control computer')!.ports.map((x) => x.id)).toEqual(['CAN2', 'A429 RX1', 'A429 RX2']);
  expect(plan.also.filter((x) => /new port/.test(x))).toHaveLength(1);
  expect(plan.also).toContain('Port A429 RX2 of FCC-B is wired to A429-RA.');
});

it('says that a specification brings other messages', () => {
  const t = trial({ fccDescribed: true });
  // The description of the flight control computer has the command. Another message is sent, so the command comes with it.
  const p = change(t.p, (d) => { d.definitions[0].revisions[0].name = 'Shared'; return d; });
  const { plan, after } = apply(p, ask(t, 'FCC-A', ['RA-1'], 'CAN-B', t.height), ['routing-publisher-off-bus FCC_RA_Cmd', 'address-reused Shared from FCC-A on CAN-B']);
  expect(after.messages.filter((m) => m.publisher === t.id('FCC-A'))).toHaveLength(2);
  expect(plan.also).toContain('FCC-A.FCC_RA_Cmd is a new message too, as the specification of FCC-A requires it. It is on no bus yet.');
});

it('leaves a sender that sends it on the bus already as it is', () => {
  const t = trial({ released: true });
  const type = t.d.deviceTypes!.find((x) => x.id === RA)!;
  const p = change(t.p, (d) => {
    // A second CAN port on the same bus, listed first.
    d.deviceTypes!.find((x) => x.id === RA)!.ports.unshift({ ...type.ports[0], id: 'CAN0' });
    d.devices.find((x) => x.name === 'RA-1')!.ports.unshift({ id: 'P9', name: 'CAN0', portId: 'CAN0', bus: t.bus('CAN-B') });
    return d;
  });
  const { plan, after } = apply(p, ask(t, 'RA-1', ['FCC-A'], 'CAN-B', t.height));
  expect(plan.also).toEqual([]);
  expect(after.interfaces).toEqual(keptDesign(p).interfaces);
});

it('begins with a bus that both are on when they share several', () => {
  const t = trial();
  expect(firstBus(busesFor(t.p, keptDesign(t.p), t.id('RA-1'), [t.id('FCC-A')]), [t.id('FCC-A')])).toBe(t.bus('CAN-B'));
});

it('keeps the project storable', () => {
  const t = trial({ released: true });
  const { project } = apply(t.p, ask(t, 'FCC-A', ['RA-1'], 'CAN-B', t.command));
  expect(() => assertStorable(project)).not.toThrow();
});

it('names a draft of the old workflow in plain words', () => {
  const t = trial();
  expect(restoreDrafts(JSON.stringify({ drafts: { 'send-definition': { draft: {} } } }), t.p, { opening: {} })).toEqual(['message']);
});

it('says at once that a port on the bus cannot be used', () => {
  const t = trial();
  const p = change(t.p, (d) => { d.deviceTypes!.find((x) => x.id === RA)!.ports[0].rates = [250_000]; return d; });
  const buses = busesFor(p, keptDesign(p), t.id('FCC-A'), [t.id('RA-1')]);
  expect(buses.find((x) => x.id === t.bus('CAN-B'))!.why).toBe('CAN-B runs at 500 kbit/s, but RA-1 CAN1 supports only 250 kbit/s.');
  expect(firstBus(buses, [t.id('RA-1')])).toBe('');
});
