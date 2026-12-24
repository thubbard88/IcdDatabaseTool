import { proposeAssignment } from '../src/webview/lib/autoAssign';
import { busBounds } from '../src/webview/lib/busBound';
import { addBus, setBusSetting, settingProblem } from '../src/webview/lib/busEdit';
import { busLoad, frameBits, loadAssumption } from '../src/webview/lib/busLoad';
import { boundsProblems } from '../src/webview/lib/encoding';
import { conventionText, payloadText } from '../src/webview/lib/fieldDetails';
import { addressProblem, frameAddress, frameLabel, frameName, labelDoubt, realizationTitle, setFrameAddress } from '../src/webview/lib/frames';
import { limitUnread, notAssessed, payloadLimit } from '../src/webview/lib/framing';
import { evaluateRoute } from '../src/webview/lib/interfaces';
import { timingPaths, untimed } from '../src/webview/lib/timing';
import { sampleProject } from '../src/webview/model/sample';
import type { Bus, Frame, Project } from '../src/webview/model/types';
import { fixture, overloaded, prioritised } from './timingFixture';

/**
 * What the program said about the protocols it had before the registry (#46). protocolAnswers.json was recorded from
 * that version by this same function, so it holds answers the registry had no part in.
 * One record was wrong and has been replaced: 'jitter and priority' let a stored priority overrule the ID (#180). It now
 * has the figures of test/reference/can.ts.
 */

const FRAMED = ['CAN', 'ARINC 429', 'Ethernet', 'RS-422'] as const;
const NAMES = ['CAN-A', 'A429-TX3', 'ETH-AV1', 'RS422-M1', 'DISC-J4'];
const busOf = (p: Project, name: string) => p.buses.find((b) => b.name === name)!;
const set = (p: Project, name: string, ...changes: [string, string][]) => changes.reduce((q, [l, v]) => setBusSetting(q, name, l, v), p);
/** 15 digits: enough to notice a change, and not the order in which numbers were added up. */
const round = (_k: string, v: unknown) => (typeof v === 'number' ? (Number.isFinite(v) ? Number(v.toPrecision(12)) : String(v)) : v);

const VARIATIONS: [bus: string, ...changes: [string, string][]][] = [
  ...NAMES.map((n): [string] => [n]),
  ['CAN-A', ['Identifier length', '29-bit']], ['CAN-A', ['Bit rate', '1 Mbit/s']], ['CAN-A', ['Bit rate', 'fast']], ['CAN-A', ['Identifier length', 'long']], ['CAN-A', ['Variant', 'other']], ['CAN-A', ['Load limit', 'none']],
  ['A429-TX3', ['Speed', 'Low, 12.5 kbit/s']], ['A429-TX3', ['Speed', 'High, 12.5 kbit/s']], ['A429-TX3', ['Minimum word gap', '8 bit times']], ['A429-TX3', ['Minimum word gap', '2']],
  ['ETH-AV1', ['MTU', '9 000 bytes']], ['ETH-AV1', ['Transport', 'UDP over IPv6'], ['VLAN', '802.1Q']], ['ETH-AV1', ['VLAN', '802.1ad']], ['ETH-AV1', ['Transport', 'TCP'], ['MTU', 'big']],
  ['RS422-M1', ['Baud rate', '9600']], ['RS422-M1', ['Data bits', '7'], ['Parity', 'Even'], ['Stop bits', '2']], ['RS422-M1', ['Stop bits', '3']],
];
const TEXTS = ['', '250 kbit/s', '1 Mbit/s', '9600', 'fast', 'Low', 'High', 'Low, 12.5 kbit/s', 'High, 12.5 kbit/s', '45%', '0', '101%', '11-bit', '29-bit', 'None', 'Even', '8', '1.5', '4 bit times', 'UDP over IPv4', 'UDP over IPv6', 'TCP', '802.1Q', '1500 bytes', 'Classic CAN 2.0'];
const ADDRESSES = [undefined, '', '0', '7', '8', '206', '0206', '134', '400', '0400', '0x18F', '0x7ff', '0x800', '0x1fffffff', '0x20000000', '0xffffffff', '0x100000000', '399', 'abc'];
const frame = (more: Partial<Frame>): Frame => ({ id: 'f', rateHz: 1, ...more });

function busAnswers([name, ...changes]: (typeof VARIATIONS)[number]) {
  const p = set(sampleProject(), name, ...changes);
  const bus = busOf(p, name);
  const l = busLoad(p, bus);
  const layouts = p.realizations.filter((r) => r.bus === name).flatMap((r) => r.frames.flatMap((f) => (f.layout ? [f.layout] : [])));
  return {
    bus: [name, ...changes], kind: bus.kind, bitRate: bus.bitRate, loadLimitPct: bus.loadLimitPct, notAssessed: notAssessed(bus), limitUnread: limitUnread(bus), limit: payloadLimit(bus), assumption: loadAssumption(bus),
    load: { ...l, rows: l.rows.map((r) => [r.message.name, r.publisher, r.rate, r.wire, r.bitsPerSecond, r.pct]) },
    bounds: [...busBounds(p, bus)],
    bits: name === 'DISC-J4' ? undefined : [undefined, 0, 1, 4, 8, 17, 18, 19, 64, 1472].map((n) => [n, frameBits(bus, frame({ payloadBytes: n })), frameBits(bus, frame({ payloadBytes: n, address: '0x800' }))]),
    sizes: [undefined, -1, 1.5, 3, 4, 8, 9, 64, 1472, 1473, 9000].map((n) => [n, boundsProblems(bus, frame({ payloadBytes: n })), payloadText(p, name, frame({ payloadBytes: n }))]),
    addresses: changes.length && changes[0][0] !== 'Identifier length' ? undefined : ADDRESSES.map((address) => [address, addressProblem(bus, address), ...[undefined, '206', '999', 'Frame 2'].map((label) => { const f = frame({ address, label }); return [frameAddress(bus, f), frameLabel(bus, f), frameName(bus, f), labelDoubt(bus, f)]; })]),
    conventions: layouts.map((x) => conventionText(bus, x)), titles: p.realizations.filter((r) => r.bus === name).map((r) => realizationTitle(p, r)),
  };
}

function newBusAnswers(protocol: (typeof FRAMED)[number]) {
  const p = addBus(sampleProject(), 'NEW-1', protocol);
  const bus = busOf(p, 'NEW-1');
  return {
    bus,
    settings: [...bus.settings.map(([l]) => l), 'No such setting'].map((label) => [label, ...TEXTS.map((text) => {
      const b: Bus = busOf(set(p, 'NEW-1', [label, text]), 'NEW-1');
      return [text, settingProblem(bus, label, text), b.kind, b.bitRate, b.loadLimitPct, notAssessed(b)];
    })]),
  };
}

function boundAnswers() {
  const out: [string, Project][] = [
    ['fixture', fixture()], ['priorities', prioritised(fixture())], ['overloaded', overloaded(prioritised(fixture()))], ['29-bit', set(prioritised(fixture()), 'CAN-A', ['Identifier length', '29-bit'])],
  ];
  const change = (name: string, f: (frames: Frame[]) => void) => { const p = prioritised(fixture()); f(p.realizations.filter((r) => r.bus === 'CAN-A' && !r.example).flatMap((r) => r.frames)); out.push([name, p]); };
  change('no ID', (x) => { x[0].address = undefined; });
  change('same ID', (x) => { x[0].address = x[1].address; });
  change('29-bit ID', (x) => { x[0].address = '0x18FF0010'; });
  change('no rate', (x) => { x[0].rateHz = 0; });
  change('no size', (x) => { x[0].payloadBytes = undefined; });
  change('jitter and priority', (x) => { x[0].jitterMs = 3; x[1].priority = 1; });
  const alone = prioritised(fixture());
  out.push(['alone', { ...alone, realizations: alone.realizations.slice(0, 1) }]);
  return out.map(([name, p]) => ({
    name, bounds: p.buses.map((b) => [b.name, ...busBounds(p, b)]),
    paths: timingPaths(p).map((t) => [t.frame.id, t.signal.id, t.busMs, t.frameBits, t.frameMs, t.status, t.marginMs]), untimed: untimed(p).map((u) => [u.signal.id, u.realization.id, u.reason]),
  }));
}

function assignAnswers(bus: string, count: number, signal: Partial<Project['signals'][number]>) {
  const p = sampleProject();
  const m = p.messages[0];
  const signals = Array.from({ length: count }, (_, i) => ({ id: `X${i}`, name: `[X${i}]`, type: 'uint' as const, rateHz: 10, ...signal }));
  const at = (id: string, role: 'Transmitter' | 'Receiver') => ({ ...p.devices[0], id, title: id, typeId: undefined, ports: [{ name: 'P', bus, role }] });
  const q: Project = { ...p, signals, messages: [{ ...m, signalIds: signals.map((s) => s.id) }], devices: [at('TX', 'Transmitter'), at('RX', 'Receiver')], realizations: [], roles: { [m.id]: { TX: 'P', RX: 'S' } } };
  return proposeAssignment(q, m.id);
}

function routeAnswers() {
  const p = sampleProject();
  return p.messages.flatMap((m) => p.devices.map((d) => {
    const e = evaluateRoute(p, m.id, d.id);
    return [m.id, d.id, e.status, e.missing, e.unknown, e.rejected.map(({ option, reason }) => ({ option, reason })), e.connections.map((c) => [c.bus, c.newBus, c.steps])];
  }));
}

export const protocolAnswers = (): unknown => JSON.parse(JSON.stringify({
  buses: VARIATIONS.map(busAnswers), created: FRAMED.map(newBusAnswers), bounds: boundAnswers(),
  assigned: [
    ...['CAN-A', 'RS422-M1', 'A429-TX3', 'ETH-AV1'].map((b) => assignAnswers(b, 5, {})), assignAnswers('A429-TX3', 20, { type: 'bool' }),
    assignAnswers('CAN-A', 3, { type: 'float', min: 0, max: 100, resolution: '0.1', latencyMs: 20 }), assignAnswers('ETH-AV1', 5, { type: 'bool' }),
  ],
  biggest: { packed: assignAnswers('RS422-M1', 33, {}).realizations[0].frames.map((f) => [f.bitsUsed, f.frame.payloadBytes]), datagram: [368, 369].map((n) => assignAnswers('ETH-AV1', n, {}).warnings.filter((w) => /datagram/.test(w))) },
  labels: ['0210', '17', 'abc', ''].map((t) => { const p = sampleProject(); const r = p.realizations.find((x) => x.bus === 'A429-TX3')!; return setFrameAddress(p, r.frames[0].id, t).realizations.find((x) => x.id === r.id)!.frames[0]; }),
  routes: routeAnswers(),
}, round));
