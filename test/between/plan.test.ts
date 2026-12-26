import { runChecks } from '../../src/webview/lib/checks';
import { calledNow, effectOf, outcomeOf } from '../../src/webview/lib/guided/review';
import { install, publishDefinition, transmit } from '../../src/webview/lib/instances/installations';
import type { InstanceDesign, NewId } from '../../src/webview/lib/instances/types';
import { done } from '../instances/fixtures';
import { describe, expect, it } from 'vitest';
import { keptDesign } from '../../src/storage/records';
import { busesFor, firstBus, firstMessage, lrusFor, messagesFor, NEW_MESSAGE } from '../../src/webview/lib/between/choices';
import { betweenEdit, planBetween, portFor, type Between } from '../../src/webview/lib/between/plan';
import { editRecords } from '../../src/webview/lib/editRecords';
import { interfaceRevision } from '../../src/webview/lib/instances/values';
import { carrierBuses } from '../../src/webview/lib/routing';
import type { Project } from '../../src/webview/model/types';
import { FCC, RA, trial, type Options, type Trial } from './fixture';

/* One message between LRUs: which edits follow, in words and as one edit (issue 370, J1 and J3). */

const ask = (t: Trial, from: string, to: string[], bus: string, definition: string): Between => ({ from: t.id(from), to: to.map(t.id), bus: t.bus(bus), what: { definition } });
const design = (p: Project) => keptDesign(p);
/** The plan, and the project once it is applied. What was shown is what is there. */
function made(options: Options, from: string, to: string[], bus: string, what: (t: Trial) => string) {
  const t = trial(options);
  const x = ask(t, from, to, bus, what(t));
  const plan = planBetween(t.p, design(t.p), x);
  expect(plan.problems).toEqual([]);
  const { project, result } = editRecords(t.p, betweenEdit(t.p, x));
  expect(result.problems).toEqual([]);
  const d = design(project);
  const message = d.messages.find((m) => m.publisher === x.from && m.definition === plan.definition)!;
  for (const name of to) expect(carrierBuses(project, message.id, name)).toEqual([bus]);
  return { ...t, plan, project, after: d, message };
}
const refusedFor = (t: Trial, x: Between) => { const plan = planBetween(t.p, design(t.p), x); expect(plan.project).toBe(t.p); return plan.problems; };
const direction = (d: ReturnType<typeof design>, type: string, port: string) => d.deviceTypes!.find((x) => x.id === type)!.ports.find((x) => x.id === port)?.direction;

describe('the job that took 45 clicks', () => {
  it('turns both ports, adds the need and assigns the source', () => {
    const { plan, after, id } = made({}, 'FCC-A', ['RA-1'], 'CAN-B', (t) => t.command);
    expect(plan.does).toEqual(['FCC-A sends FCC_RA_Cmd 1.0 on CAN-B, through CAN2.', 'RA-1 receives it at CAN1.']);
    expect(plan.also).toEqual([
      'Port CAN2 of Flight control computer: from Receive to Bidirectional. FCC-B is of this hardware too.',
      'Port CAN1 of Radio altimeter: from Transmit to Bidirectional.',
      'Radio altimeter 1.0 needs FCC_RA_Cmd 1.0 at CAN1.',
    ]);
    expect([direction(after, FCC, 'CAN2'), direction(after, RA, 'CAN1')]).toEqual(['Bidirectional', 'Bidirectional']);
    const own = interfaceRevision(after, after.devices.find((x) => x.id === id('RA-1'))!.interfaceRevision)!;
    expect(own.inputs).toMatchObject([{ name: 'FCC_RA_Cmd', required: true, ports: ['CAN1'] }]);
    expect(after.subscriptions).toMatchObject([{ device: id('RA-1'), input: own.inputs[0].id }]);
  });
  it('names the other LRUs of shared hardware, and asks nothing new of them', () => {
    const { plan, after, id } = made({ altimeters: 2 }, 'FCC-A', ['RA-1'], 'CAN-B', (t) => t.command);
    expect(plan.also).toContain('Port CAN1 of Radio altimeter: from Transmit to Bidirectional. RA-2 is of this hardware too.');
    expect(plan.also).toContain('Radio altimeter 1.0 needs FCC_RA_Cmd 1.0 at CAN1. It is optional, as RA-2 has this specification too.');
    expect(after.subscriptions.map((s) => s.device)).toEqual([id('RA-1')]);
  });
  it('serves two receivers of one specification with one need', () => {
    const { plan, after } = made({ altimeters: 2 }, 'FCC-A', ['RA-1', 'RA-2'], 'CAN-B', (t) => t.command);
    expect(plan.also.filter((x) => x.startsWith('Radio altimeter 1.0 needs'))).toHaveLength(1);
    expect(after.interfaces[0].revisions[0].inputs).toHaveLength(1);
    expect(after.subscriptions).toHaveLength(2);
  });
});

it('sends a message that nobody receives yet', () => {
  const { plan, after } = made({}, 'FCC-A', [], 'CAN-B', (t) => t.command);
  expect(plan.does).toEqual(['FCC-A sends FCC_RA_Cmd 1.0 on CAN-B, through CAN2.', 'Nobody receives it yet.']);
  expect(after.subscriptions).toEqual([]);
});

describe('a released specification', () => {
  it('of the receiver stays, and only this LRU moves to a new revision', () => {
    const { plan, after, id, d } = made({ released: true, altimeters: 2 }, 'FCC-A', ['RA-1'], 'CAN-B', (t) => t.command);
    expect(plan.also).toContain('Radio altimeter 1.0 is released and stays. Revision 1.1 is made from it, and RA-1 moves to it.');
    expect(plan.also.find((x) => x.startsWith('Port CAN1 of Radio altimeter'))).toMatch(/Radio altimeter 1\.0 is released for it\.$/);
    const [first, second] = after.interfaces[0].revisions;
    expect(first).toEqual(d.interfaces[0].revisions[0]);
    expect(second).toMatchObject({ label: '1.1', state: 'working', basedOn: first.id });
    expect(['RA-1', 'RA-2'].map((n) => after.devices.find((x) => x.id === id(n))!.interfaceRevision)).toEqual([second.id, first.id]);
  });
  it('of the sender stays too, and what it sends keeps its records', () => {
    const { plan, after, id, d, message } = made({ released: true }, 'RA-1', ['GPWC-1'], 'A429-RA', (t) => t.expected);
    expect(plan.also).toEqual([
      'Radio altimeter 1.0 is released and stays. Revision 1.1 is made from it, and RA-1 moves to it.',
      'Radio altimeter 1.1 sends GPWC_RadioHeightIn 1.0 through A429 TX1.',
    ]);
    expect(after.interfaces[0].revisions[0]).toEqual(d.interfaces[0].revisions[0]);
    expect(after.messages.filter((m) => m.publisher === id('RA-1')).map((m) => m.id)).toEqual([d.messages[0].id, message.id]);
    expect(after.realizations[0]).toEqual(d.realizations[0]);
  });
});

describe('an LRU that is installed without a specification', () => {
  it('is put on the one of its hardware where all it has fits', () => {
    const { plan, after, id } = made({ fccDescribed: true }, 'FCC-A', ['RA-1'], 'CAN-B', (t) => t.command);
    expect(plan.also).toContain('FCC-A is put on Flight control computer 1.0, the specification of its hardware.');
    const own = after.interfaces.find((x) => x.revisions[0].name === 'Flight control computer')!.revisions[0];
    expect(after.devices.map((x) => [x.name, x.interfaceRevision === own.id]).filter(([, on]) => on)).toEqual([['FCC-A', true]]);
    expect(after.messages.filter((m) => m.publisher === id('FCC-A'))).toMatchObject([{ output: own.outputs[0].id }]);
  });
  it('stays without where its other messages would fall outside, and still sends', () => {
    const { plan, after, id } = made({ fccDescribed: true, fccSends: true }, 'FCC-A', ['RA-1'], 'CAN-B', (t) => t.command);
    expect(plan.also).toContain('FCC-A stays without a specification: 1 of the messages it has does not fit Flight control computer 1.0.');
    expect(after.devices.find((x) => x.id === id('FCC-A'))!.interfaceRevision).toBeUndefined();
  });
});

describe('ARINC 429', () => {
  it('sends what the receiver waits for, and changes nothing of the receiver', () => {
    const { plan, after, d } = made({}, 'RA-1', ['GPWC-1'], 'A429-RA', (t) => t.expected);
    expect(plan.does).toEqual(['RA-1 sends GPWC_RadioHeightIn 1.0 on A429-RA, through A429 TX1.', 'GPWC-1 receives it at A429 RX1, for Radio height.']);
    expect(plan.also).toEqual(['Radio altimeter 1.0 sends GPWC_RadioHeightIn 1.0 through A429 TX1.']);
    expect(after.interfaces[1]).toEqual(d.interfaces[1]);
    expect(after.deviceTypes).toEqual(d.deviceTypes);
  });
  it('wires the free port of a receiver that is not on the bus', () => {
    const { plan } = made({ alone: true }, 'RA-1', ['GPWC-1'], 'A429-RA', (t) => t.expected);
    expect(plan.also).toContain('Port A429 RX1 of GPWC-1 is wired to A429-RA.');
  });
  it('adds a port where none is free, and never turns one', () => {
    const t = trial({ alone: true });
    // Its only port is on another line.
    const other = { ...structuredClone(t.d.buses[1]), id: 'ICD-BUS-0009', name: 'A429-X', code: 'A429-X' };
    const { project: p } = editRecords(t.p, (d) => ({ design: { ...d, buses: [...d.buses, other], devices: d.devices.map((x) => (x.name === 'GPWC-1' ? { ...x, ports: x.ports.map((y) => ({ ...y, bus: other.id })) } : x)) }, problems: [], notes: [] }));
    const plan = planBetween(p, design(p), ask(t, 'RA-1', ['GPWC-1'], 'A429-RA', t.expected));
    expect(plan.problems).toEqual([]);
    expect(plan.also).toEqual([
      'Radio altimeter 1.0 sends GPWC_RadioHeightIn 1.0 through A429 TX1.',
      'Ground proximity warning computer gets a new port A429 RX2, as GPWC-1 has none free for A429-RA. Check that the hardware has it.',
      'Port A429 RX2 of GPWC-1 is wired to A429-RA.',
      'Input Radio height of Ground proximity warning computer 1.0 takes GPWC_RadioHeightIn 1.0 at A429 RX2.',
    ]);
    const type = design(plan.project).deviceTypes![2];
    expect(type.ports.map((x) => [x.id, x.direction])).toEqual([['A429 RX1', 'Receive'], ['A429 RX2', 'Receive']]);
  });
  it('refuses a second transmitter on a line', () => {
    const t = trial();
    expect(refusedFor(t, ask(t, 'FCC-A', ['GPWC-1'], 'A429-RA', t.expected))).toEqual(['A429-RA already has a transmitter, RA-1 A429 TX1. An ARINC 429 bus takes one.']);
  });
});

it('takes the port that the description names for the message, before another one on the bus', () => {
  const t = trial({ fccDescribed: true });
  const type = t.d.deviceTypes!.find((x) => x.id === FCC)!;
  type.ports = ['CAN1', 'CAN2'].map((id) => ({ ...type.ports[0], id, direction: 'Bidirectional' as const }));
  const device = t.d.devices.find((x) => x.name === 'FCC-A')!;
  device.ports = ['CAN1', 'CAN2'].map((name, i) => ({ id: `P${i + 1}`, name, portId: name, bus: t.bus('CAN-B') }));
  const bus = t.p.buses.find((b) => b.name === 'CAN-B')!;
  expect(portFor(t.p, t.d, device, bus, 'send')).toMatchObject({ name: 'CAN1' });
  expect(portFor(t.p, t.d, device, bus, 'send', ['CAN2'])).toMatchObject({ name: 'CAN2', turn: false, wire: false });
});

describe('what cannot be done says why, and changes nothing', () => {
  it('for a message without a packing for the bus', () => {
    const t = trial();
    expect(refusedFor(t, ask(t, 'RA-1', ['GPWC-1'], 'A429-RA', t.height))).toEqual(['RA_Height 1.0 has no ARINC 429 packing, so it cannot go on A429-RA. Add one under Descriptions, or choose another bus.']);
  });
  it('for a receiver that has it, and for an input with another source', () => {
    const t = trial();
    const x = ask(t, 'FCC-A', ['RA-1'], 'CAN-B', t.command);
    const { project: p } = editRecords(t.p, betweenEdit(t.p, x));
    expect(planBetween(p, design(p), x).problems).toEqual(['RA-1 receives FCC-A.FCC_RA_Cmd already.']);
    expect(planBetween(p, design(p), { ...x, from: t.id('FCC-B') }).problems).toEqual(['FCC_RA_Cmd of RA-1 has a source already, FCC-A.FCC_RA_Cmd. Change the source under Receives of RA-1.']);
  });
  it('for an LRU that is both', () => {
    const t = trial();
    expect(refusedFor(t, ask(t, 'RA-1', ['RA-1'], 'CAN-B', t.command))).toEqual(['RA-1 cannot receive what it sends itself.']);
  });
});

describe('what the form begins with', () => {
  const at = (t: Trial, from: string, to: string[]) => {
    const d = design(t.p);
    const buses = busesFor(t.p, d, t.id(from), to.map(t.id));
    const bus = t.p.buses.find((b) => b.id === firstBus(buses, to))!;
    const groups = messagesFor(t.p, d, t.id(from), to.map(t.id), bus);
    return { bus: bus.name, groups, message: firstMessage(d, groups, t.id(from), to.map(t.id), bus) };
  };
  it('is the bus that both are on, and a new message where nothing is waited for', () => {
    expect(at(trial(), 'FCC-A', ['RA-1'])).toMatchObject({ bus: 'CAN-B', message: NEW_MESSAGE });
  });
  it('is the message that the receiver waits for', () => {
    const t = trial();
    const x = at(t, 'RA-1', ['GPWC-1']);
    expect(x).toMatchObject({ bus: 'A429-RA', message: t.expected });
    expect(x.groups).toEqual([{ title: 'GPWC-1 expects', offers: [{ id: t.expected, label: 'GPWC_RadioHeightIn 1.0, for Radio height' }] }]);
  });
  it('is left to a person where the receiver expects nothing and the sender describes a message', () => {
    const t = trial({ fccDescribed: true });
    expect(at(t, 'FCC-A', ['RA-1'])).toMatchObject({ bus: 'CAN-B', message: '' });
  });
  it('lists the other messages of the subsystem of the sender before the rest', () => {
    const t = trial();
    const d = design(t.p);
    const other = (x: typeof d): typeof d => ({ ...x, subsystems: [...x.subsystems, { id: 'other', name: 'Other' }],
      definitions: x.definitions.map((y) => (y.revisions[0].id === t.command ? { ...y, revisions: y.revisions.map((r) => ({ ...r, subsystemId: 'other' })) } : y)),
      devices: x.devices.map((y) => (y.id === t.id('FCC-A') ? { ...y, subsystemId: 'nav' } : y)) });
    const groups = messagesFor(t.p, other(d), t.id('FCC-A'), [], t.p.buses[0]);
    expect(groups.map((g) => [g.title, g.offers.map((x) => x.id)])).toEqual([['Others in Navigation', [t.height]], ['The rest of the project', [t.command]]]);
  });
  it('says beside each LRU what it lacks', () => {
    const t = trial({ altimeters: 2 });
    const [on, off] = lrusFor(t.p, design(t.p), 'receive', [t.id('FCC-A')], t.p.buses[0], t.command);
    expect(on.offers.map((x) => x.label)).toEqual(['RA-1: CAN1 only transmits, no input accepts it yet', 'RA-2: CAN1 only transmits, no input accepts it yet', 'FCC-B']);
    expect(off).toMatchObject({ title: 'Not on CAN-B', offers: [{ label: 'GPWC-1: needs a new port, no input accepts it yet' }] });
  });
});

it('does not call an old finding new because a second sender put a name into its text', () => {
  const t = trial();
  // Sent at 20 Hz, so this finding names the message: "in RA_Height on CAN-B", and later "in RA_Height from RA-1 on CAN-B".
  const base = { ...t.p, signals: t.p.signals.map((s) => ({ ...s, rateHz: 50 })) };
  const slow = (p: Project) => runChecks(p).findings.filter((f) => f.text.startsWith('Sent at 20 Hz'));
  const next = editRecords(base, (d, newId) => install(d, { name: 'RA-2', title: 'Second', typeId: RA, interfaceRevision: t.d.interfaces[0].revisions[0].id, diagram: { x: 0, y: 0 } }, newId)).project;
  expect(slow(base).map((f) => f.text)[0]).toContain('in RA_Height on CAN-B');
  expect(slow(next).map((f) => f.text)[0]).toContain('in RA_Height from RA-1 on CAN-B');
  expect(effectOf(base, next, () => undefined).added.map((x) => x.finding.id)).not.toContain(slow(next)[0].id);
  expect(outcomeOf(runChecks(base), runChecks(next), calledNow(base, next)).comes.map((f) => f.id)).not.toContain(slow(next)[0].id);
});

it('calls a new clash new beside an old one of the same rule', () => {
  const t = trial({ altimeters: 2 });
  // Both computers send FCC_RA_Cmd, and it has the ID of RA_Height: an old clash for FCC-A, and a new one for RA-2.
  const command = (d: InstanceDesign, name: string, newId: NewId) => { const x = done(publishDefinition(d, t.id(name), t.command, newId)); const m = x.messages.at(-1)!; return done(transmit(x, m.id, { bus: t.bus('CAN-B'), port: 'P1' }, newId)); };
  const own = { ...t.p, deviceTypes: t.p.deviceTypes!.map((x) => (x.id === FCC ? { ...x, ports: x.ports.map((y) => ({ ...y, direction: 'Bidirectional' as const })) } : x)) };
  const base = editRecords(own, (d, newId) => {
    const same = { ...d, definitions: d.definitions.map((x) => ({ ...x, revisions: x.revisions.map((r) => (r.id === t.command ? { ...r, encodings: r.encodings.map((e) => ({ ...e, frames: e.frames.map((f) => ({ ...f, address: '0x320' })) })) } : r)) })) };
    return { design: command(same, 'FCC-A', newId), problems: [], notes: [] };
  }).project;
  const next = editRecords(base, (d, newId) => transmit(d, d.messages.find((m) => m.publisher === t.id('RA-2'))!.id, { bus: t.bus('CAN-B'), port: 'P1' }, newId)).project;
  const clashes = (p: Project) => runChecks(p).findings.filter((f) => f.rule === 'address-reused');
  const old = new Set(clashes(base).map((f) => f.id));
  expect([old.size, clashes(next).length]).toEqual([1, 2]);
  expect(effectOf(base, next, () => undefined).added.filter((x) => x.finding.rule === 'address-reused').map((x) => old.has(x.finding.id))).toEqual([false]);
});
