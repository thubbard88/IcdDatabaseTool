import { afterEach, describe, expect, it } from 'vitest';
import { proposeAssignment } from '../src/webview/lib/autoAssign';
import { busBounds } from '../src/webview/lib/busBound';
import { addBus, BUS_PROTOCOLS, kindOf, setBusSetting, settingProblem as oldSettingProblem, type BusProtocol } from '../src/webview/lib/busEdit';
import { busLoad, frameBits, loadAssumption } from '../src/webview/lib/busLoad';
import { boundsProblems, payloadLimit as oldPayloadLimit } from '../src/webview/lib/encoding';
import { conventionText as oldConvention, payloadText } from '../src/webview/lib/fieldDetails';
import { addressProblem as oldAddressProblem, frameAddress, frameLabel, labelDoubt, parseAddress } from '../src/webview/lib/frames';
import { arinc429, wordFields } from '../src/webview/lib/protocols/arinc429';
import { migrateCanFd } from '../src/webview/lib/protocols/migrateCanFd';
import * as registry from '../src/webview/lib/protocols';
import type { Answer, BusView } from '../src/webview/lib/protocols';
import { realizationsOn } from '../src/webview/lib/routing';
import { sampleProject } from '../src/webview/model/sample';
import type { Bus, Frame, Project } from '../src/webview/model/types';
import { fixture, overloaded, prioritised } from './timingFixture';

/** The registry against the functions in use today (#46, stage 1). Stage 2 replaces those functions by the registry. */

const value = <T>(a: Answer<T>): T => { if (a.status !== 'known') throw new Error(`${a.status}: ${a.reason}`); return a.value; };
const busOf = (p: Project, name: string) => p.buses.find((b) => b.name === name)!;
const framesOn = (p: Project, name: string) => realizationsOn(p, name).flatMap((r) => r.frames);
const set = (p: Project, name: string, ...changes: [string, string][]) => changes.reduce((q, [l, v]) => setBusSetting(q, name, l, v), p);
const frame = (payloadBytes?: number, address?: string): Frame => ({ id: 'f', rateHz: 1, payloadBytes, address });

const OLD = ['CAN', 'ARINC 429', 'Ethernet', 'RS-422', 'Discrete'];
const NAMES = ['CAN-A', 'A429-TX3', 'ETH-AV1', 'RS422-M1', 'DISC-J4'];
/** Every bus of the sample, and the settings today's rules react to. */
const buses = (): Bus[] => {
  const p = sampleProject();
  return [
    ...NAMES.map((n) => busOf(p, n)),
    busOf(set(p, 'CAN-A', ['Identifier length', '29-bit']), 'CAN-A'),
    busOf(set(p, 'CAN-A', ['Bit rate', '1 Mbit/s']), 'CAN-A'),
    busOf(set(p, 'A429-TX3', ['Speed', 'Low, 12.5 kbit/s']), 'A429-TX3'),
    busOf(set(p, 'ETH-AV1', ['MTU', '9 000 bytes']), 'ETH-AV1'),
    busOf(set(p, 'RS422-M1', ['Baud rate', '9600']), 'RS422-M1'),
  ];
};

describe('the protocols in use today keep their answers', () => {
  it('are all there, and the same ones can be created', () => {
    expect(registry.protocolNames()).toEqual(expect.arrayContaining(OLD));
    expect(registry.busProtocols()).toEqual(expect.arrayContaining(Object.keys(BUS_PROTOCOLS)));
    expect(registry.busProtocols()).not.toContain('Discrete');
    expect(value(registry.screenOf('Discrete'))).toBe('discretes');
  });
  it.each(Object.keys(BUS_PROTOCOLS) as BusProtocol[])('%s: defaults, settings and description', (name) => {
    const { singleTransmitter, settings, ...rest } = BUS_PROTOCOLS[name];
    const d = value(registry.defaultsOf(name));
    expect({ ...d, settings: d.settings.map((s) => [s.label, s.initial]) }).toEqual({ ...rest, settings });
    expect(value(registry.singleTransmitter(name))).toBe(!!singleTransmitter);
    const p = addBus(sampleProject(), 'NEW-1', name);
    const bus = busOf(p, 'NEW-1');
    for (const label of [...settings.map(([l]) => l), 'No such setting']) {
      for (const text of ['250 kbit/s', 'Low, 12.5 kbit/s', '9600', 'fast', '', '45%', '0', '101%', '1 Mbit/s']) {
        expect(registry.settingProblem(bus, label, text)).toBe(oldSettingProblem(bus, label, text));
        expect(registry.withSetting(bus, label, text)).toEqual(busOf(setBusSetting(p, 'NEW-1', label, text), 'NEW-1'));
      }
    }
    expect(registry.kindText({ ...bus, bitRate: undefined })).toBe(kindOf(name, undefined, bus.settings));
  });
  it('length of a frame', () => {
    for (const bus of buses().filter((b) => b.protocol !== 'Discrete')) {
      for (const f of [undefined, 0, 1, 4, 8, 17, 18, 19, 64, 1472].flatMap((n) => [frame(n), frame(n, '0x7FF'), frame(n, '0x800')])) {
        const t = value(registry.wireTime(bus, f));
        expect(t.bits).toBe(frameBits(bus, f));
        expect(t.ms).toBeCloseTo((frameBits(bus, f) / bus.bitRate!) * 1000, 12);
        expect(t.parts.reduce((n, x) => n + x.bits, 0)).toBe(t.bits);
      }
    }
  });
  it('load, its texts and its assumption', () => {
    const p = sampleProject();
    for (const bus of buses().filter((b) => b.protocol !== 'Discrete')) {
      const q = { ...p, buses: p.buses.map((b) => (b.name === bus.name ? bus : b)) };
      const was = busLoad(q, bus);
      const now = value(registry.loadOf(bus, framesOn(q, bus.name)));
      const text = value(registry.loadText(bus.protocol));
      expect(now.pct).toBeCloseTo(was.pct, 9);
      expect(now.bitsPerSecond).toBeCloseTo(was.bitsPerSecond, 6);
      expect(text.total(bus, now)).toBe(was.detail);
      expect(realizationsOn(q, bus.name).filter((r) => r.frames.length).map((r) => text.row(r.frames, value(registry.wireTime(bus, r.frames[0])).bits))).toEqual(was.rows.map((r) => r.wire));
      expect(value(registry.assumption(bus))).toBe(loadAssumption(bus));
    }
  });
  it('payload limits and problems', () => {
    for (const bus of buses().filter((b) => b.protocol !== 'Discrete')) {
      const was = oldPayloadLimit(bus);
      const now = registry.payloadLimit(bus);
      if (was) expect(value(now)).toEqual(was);
      else expect(now.status).toBe('none');
      for (const n of [undefined, -1, 0, 1.5, 3, 4, 8, 9, 64, 1472, 1473, 9000]) {
        const problem = value(registry.payloadProblem(bus, n));
        expect(problem ? [problem] : []).toEqual(boundsProblems(bus, frame(n)));
      }
      const shown = value(registry.payloadRule(bus.protocol)).text(undefined);
      expect(shown).toBe(payloadText(sampleProject(), bus.name, frame()));
    }
  });
  it('addresses, labels and doubts', () => {
    const texts = [undefined, '', ' ', '0', '7', '8', '206', '0206', '134', '377', '0377', '400', '0400', '0x18F', '0x7ff', '0x800', '0x1fffffff', '0x20000000', '0xffffffff', '0x100000000', '399', 'abc', '[ID]'];
    for (const bus of buses().filter((b) => b.protocol !== 'Discrete')) {
      for (const t of texts) {
        expect(value(registry.addressProblem(bus, t))).toBe(oldAddressProblem(bus, t));
        for (const label of [undefined, '206', '0206', '999', 'Frame 2']) {
          const f = { ...frame(4, t), label };
          expect(registry.frameId(bus, f)).toEqual({ text: frameAddress(bus, f), name: frameLabel(bus, f), doubt: labelDoubt(bus, f) });
        }
        for (const u of texts) {
          const same = !!t && !!u && parseAddress(t) !== undefined && parseAddress(t) === parseAddress(u);
          if (bus.protocol !== 'ARINC 429') expect(value(registry.addressesClash(bus, t ?? '', u ?? ''))).toBe(same);
        }
      }
    }
    expect(value(registry.addressesClash(busOf(sampleProject(), 'A429-TX3'), '0206', '206'))).toBe(true);
    expect(value(registry.addressRule('ARINC 429')).code('0206')).toBe(0o206);
  });
  it('delay bounds', () => {
    const projects = [sampleProject(), fixture(), prioritised(fixture()), overloaded(prioritised(fixture())), set(prioritised(fixture()), 'CAN-A', ['Identifier length', '29-bit'])];
    const change = (f: (frames: Frame[]) => void) => { const p = prioritised(fixture()); f(framesOn(p, 'CAN-A')); projects.push(p); };
    change((x) => { x[0].address = undefined; });
    change((x) => { x[0].address = x[1].address; });
    change((x) => { x[0].address = '0x18FF0010'; });
    change((x) => { x[0].rateHz = 0; });
    change((x) => { x[0].jitterMs = 3; x[1].priority = 1; });
    const alone = prioritised(fixture());
    projects.push({ ...alone, realizations: alone.realizations.slice(0, 1) });
    const words = sampleProject();
    words.realizations.filter((r) => r.bus === 'A429-TX3').forEach((r) => { r.frames = r.frames.slice(0, 1); });
    projects.push(words, { ...sampleProject(), buses: sampleProject().buses.map((b) => ({ ...b, bitRate: undefined })) });
    const seen = new Set<string>();
    for (const p of projects) for (const bus of p.buses) {
      const was = busBounds(p, bus);
      expect(registry.delayBounds(bus, framesOn(p, bus.name))).toEqual(was);
      was.forEach((b) => seen.add(b.status));
    }
    expect([...seen].sort()).toEqual(['bounded', 'overload', 'unknown']);
  });
  it('a discrete link has nothing to say, which is not the same as unknown', () => {
    const bus = busOf(sampleProject(), 'DISC-J4');
    for (const a of [registry.wireTime(bus, frame(5)), registry.loadOf(bus, []), registry.payloadLimit(bus), registry.addressProblem(bus, '1'), registry.packing(bus), registry.emptyLayout(bus, 1), registry.assumption(bus), registry.defaultsOf('Discrete')]) {
      expect(a.status).toBe('none');
    }
  });
  it('a CAN bus set to FD is not sized as classic CAN any more', () => {
    const bus = busOf(set(sampleProject(), 'CAN-A', ['Variant', 'CAN FD']), 'CAN-A');
    for (const a of [registry.wireTime(bus, frame(8)), registry.payloadLimit(bus), registry.loadOf(bus, []), registry.packing(bus)]) expect(a).toMatchObject({ status: 'unassessed', reason: expect.stringMatching(/protocol of its own/) });
  });
});

describe('auto-assign and drawing keep their answers', () => {
  /** The proposal for one message sent by one device on one bus. */
  const propose = (bus: string, count: number, signal: Partial<Project['signals'][number]>) => {
    const p = sampleProject();
    const m = p.messages[0];
    const signals = Array.from({ length: count }, (_, i) => ({ id: `X${i}`, name: `[X${i}]`, type: 'uint' as const, rateHz: 10, ...signal }));
    const at = (id: string, role: 'Transmitter' | 'Receiver') => ({ ...p.devices[0], id, title: id, typeId: undefined, ports: [{ name: 'P', bus, role }] });
    const q: Project = { ...p, signals, messages: [{ ...m, signalIds: signals.map((s) => s.id) }], devices: [at('TX', 'Transmitter'), at('RX', 'Receiver')], realizations: [], roles: { [m.id]: { TX: 'P', RX: 'S' } } };
    const out = proposeAssignment(q, m.id);
    expect(out.realizations).toHaveLength(1);
    return { frames: out.realizations[0].frames, warnings: out.warnings, bus: busOf(q, bus) };
  };
  it.each(['CAN-A', 'RS422-M1'])('%s: fills frames up to the same size', (name) => {
    // 16-bit values fill a frame exactly.
    const { frames, bus } = propose(name, 64, {});
    const packing = value(registry.packing(bus));
    expect(packing.style).toBe('bits');
    expect(Math.max(...frames.map((f) => f.bitsUsed))).toBe(packing.capacityBits);
    for (const f of frames) {
      expect(packing.payloadFor(Math.ceil(f.bitsUsed / 8))).toBe(f.frame.payloadBytes);
      expect({ ...f.layout, fields: [] }).toEqual(value(registry.emptyLayout(bus, f.frame.payloadBytes!)));
      expect(oldConvention(bus, f.layout)).toBe(registry.conventionText(bus.protocol, f.layout));
    }
  });
  it('Ethernet: one datagram up to the same size', () => {
    const { frames, bus, warnings } = propose('ETH-AV1', 368, {});
    const packing = value(registry.packing(bus));
    expect(packing).toMatchObject({ style: 'bytes', capacityBits: 1472 * 8 });
    expect(frames).toHaveLength(1);
    expect(frames[0].frame.payloadBytes).toBe(1472);
    expect(warnings.filter((w) => /datagram/.test(w))).toEqual([]);
    expect(propose('ETH-AV1', 369, {}).warnings.filter((w) => /datagram/.test(w))).toHaveLength(1);
    expect([packing.payloadFor(1472), packing.payloadFor(1476)]).toEqual([1472, undefined]);
    expect({ ...frames[0].layout, fields: [] }).toEqual(value(registry.emptyLayout(bus, 1472)));
    expect(oldConvention(bus, frames[0].layout)).toBe(registry.conventionText('Ethernet', frames[0].layout));
  });
  it('ARINC 429: flags share the same 19 bits, around the same fields', () => {
    const { frames, bus } = propose('A429-TX3', 20, { type: 'bool' });
    const packing = value(registry.packing(bus));
    expect(packing.style).toBe('words');
    expect(frames.map((f) => f.bitsUsed)).toEqual([packing.capacityBits, 1]);
    for (const f of frames) {
      const own = f.layout.fields.filter((x) => !x.signalId);
      expect(own).toEqual(wordFields(f.frame.label!, '00 = normal operation'));
      const drawn = value(registry.emptyLayout(bus, 4, f.frame.address));
      expect({ ...f.layout, fields: [] }).toEqual({ ...drawn, fields: [] });
      expect(drawn.fields.map((x) => [x.tag, x.start, x.len])).toEqual(own.map((x) => [x.tag, x.start, x.len]));
      expect(oldConvention(bus, f.layout)).toBe(registry.conventionText('ARINC 429', f.layout));
    }
  });
  it('ARINC 429 rates have names', () => {
    expect(arinc429.ports.namedRates).toEqual({ high: 100_000, low: 12_500 });
    expect(arinc429.ports.rateSetting!(12_500)).toBe('Low, 12.5 kbit/s');
  });
});

describe('a protocol the registry does not know, or knows only by name', () => {
  let undo = () => {};
  afterEach(() => undo());
  const bus: BusView & { kind: string } = { name: 'X-1', protocol: 'Made up', settings: [['Load limit', '50%'], ['Speed', '9600']], bitRate: 1000, loadLimitPct: 50, kind: '' };
  const f = frame(8, '0x1');
  /** Every question that has an answer to give. */
  const ASK: Record<string, () => Answer<unknown>> = {
    screenOf: () => registry.screenOf(bus.protocol), defaultsOf: () => registry.defaultsOf(bus.protocol), singleTransmitter: () => registry.singleTransmitter(bus.protocol),
    addressRule: () => registry.addressRule(bus.protocol), addressProblem: () => registry.addressProblem(bus, '0x1'), addressesClash: () => registry.addressesClash(bus, '1', '1'),
    payloadRule: () => registry.payloadRule(bus.protocol), payloadLimit: () => registry.payloadLimit(bus), payloadProblem: () => registry.payloadProblem(bus, 8),
    wireTime: () => registry.wireTime(bus, f), loadOf: () => registry.loadOf(bus, [f]), loadText: () => registry.loadText(bus.protocol), assumption: () => registry.assumption(bus),
    packing: () => registry.packing(bus), emptyLayout: () => registry.emptyLayout(bus, 8), portRule: () => registry.portRule(bus.protocol), portFits: () => registry.portFits(bus.protocol, { protocol: 'CAN' }),
  };
  /** Those that answer with text, a bus or a delay. Each is checked by name below. */
  const OTHER = ['protocolNames', 'busProtocols', 'registerProtocol', 'unreadableSettings', 'kindText', 'settingProblem', 'withSetting', 'frameId', 'delayBounds', 'conventionText'];
  const HELPERS = ['known', 'none', 'unassessed'];

  it('covers every function the registry offers', () => {
    expect(Object.keys(registry).sort()).toEqual([...Object.keys(ASK), ...OTHER, ...HELPERS].sort());
  });
  it.each([['no entry', undefined], ['a name and nothing else', { name: 'Made up' }]])('%s: every question is answered with unassessed and a reason', (_what, entry) => {
    if (entry) undo = registry.registerProtocol(entry);
    for (const [name, ask] of Object.entries(ASK)) expect({ name, ...ask() }).toEqual({ name, status: 'unassessed', reason: expect.stringMatching(/Made up .*not assessed\.$/) });
    expect(registry.delayBounds(bus, [f])).toEqual(new Map([['f', { status: 'unknown', reason: expect.stringMatching(/not assessed/) }]]));
    expect(registry.unreadableSettings(bus)).toBeUndefined();
    expect(registry.kindText(bus)).toBe('Made up');
    expect(registry.frameId(bus, f)).toEqual({ text: '0x1', name: undefined });
    expect(registry.settingProblem(bus, 'Load limit', 'x')).toBeTruthy();
    expect(registry.settingProblem(bus, 'Speed', 'x')).toBeUndefined();
    expect(registry.withSetting(bus, 'Load limit', '40%')).toMatchObject({ loadLimitPct: 40, bitRate: 1000, kind: 'Made up' });
    expect(registry.conventionText('Made up', { unit: 'byte', origin: 0 } as never)).toMatch(/Unknown/);
    expect(registry.busProtocols()).not.toContain('Made up');
    expect(registry.protocolNames().includes('Made up')).toBe(!!entry);
  });
  it('answers what its entry says, and nothing it does not', () => {
    undo = registry.registerProtocol({
      name: 'Made up', defaults: { prefix: 'M-', bitRate: 1000, loadLimitPct: 50, color: '', fill: '', rateLabel: 'Speed', settings: [{ label: 'Speed', initial: '1000' }] },
      wire: (b, x) => registry.known({ bits: x.payloadBytes! * 8, ms: (x.payloadBytes! * 8 * 1000) / b.bitRate!, parts: [] }),
    });
    expect(registry.busProtocols()).toContain('Made up');
    expect(value(registry.loadOf(bus, [f, { ...f, rateHz: 2 }]))).toMatchObject({ pct: 19.2, framesPerSecond: 3 });
    expect(registry.withSetting(bus, 'Speed', '2000').bitRate).toBe(2000);
    // A length is not a delay, not even for a frame alone.
    expect(registry.delayBounds(bus, [f]).get('f')!.status).toBe('unknown');
    expect(registry.payloadLimit(bus).status).toBe('unassessed');
    undo();
    expect(registry.protocolNames()).not.toContain('Made up');
    expect(registry.loadOf(bus, [f]).status).toBe('unassessed');
  });
  it('one frame that cannot be sized leaves the load open', () => {
    const p = sampleProject();
    const fd = { ...busOf(p, 'CAN-A'), protocol: 'CAN FD', settings: value(registry.defaultsOf('CAN FD')).settings.map((s): [string, string] => [s.label, s.initial]) };
    expect(registry.loadOf(fd, [frame(8), frame()]).status).toBe('unassessed');
    expect(registry.loadOf({ ...busOf(p, 'CAN-A'), bitRate: undefined }, [frame(8)])).toEqual({ status: 'unassessed', reason: 'CAN-A has no bit rate.' });
  });
});

describe('CAN buses whose Variant says FD', () => {
  const can = (...changes: [string, string][]) => busOf(set(sampleProject(), 'CAN-A', ...changes), 'CAN-A');
  it('become CAN FD buses, keep the rest, and say what is missing', () => {
    const was = can(['Variant', 'ISO CAN FD']);
    const now = migrateCanFd(was);
    expect(now).toMatchObject({ name: was.name, id: was.id, protocol: 'CAN FD', bitRate: 500_000, loadLimitPct: was.loadLimitPct, color: was.color, diagram: was.diagram });
    expect(now.settings.filter(([l]) => !['Data bit rate', 'Frame format'].includes(l))).toEqual(was.settings.filter(([l]) => l !== 'Variant'));
    expect(registry.loadOf(now, [frame(8)])).toEqual({ status: 'unassessed', reason: 'Data bit rate of CAN-A is not set.' });
    const filled = registry.withSetting(now, 'Data bit rate', '2 Mbit/s');
    expect(filled.kind).toBe('CAN FD, 500 kbit/s, data at 2 Mbit/s');
    expect(registry.loadOf(filled, [frame(64)]).status).toBe('known');
    expect(migrateCanFd(now)).toBe(now);
  });
  it.each([['CAN FD, 2 Mbit/s', '2 Mbit/s'], ['CAN FD 500 kbit/s / 5 Mbit/s', '5 Mbit/s'], ['CAN FD, 2 or 5 Mbit/s and 8 Mbit/s', 'Not set'], ['CAN FD', 'Not set']])('take the data bit rate from "%s" only when it is clear', (variant, rate) => {
    expect(migrateCanFd(can(['Variant', variant])).settings).toContainEqual(['Data bit rate', rate]);
  });
  it('keep a non-ISO format, which is not modelled', () => {
    const now = registry.withSetting(migrateCanFd(can(['Variant', 'Non-ISO CAN FD'])), 'Data bit rate', '2 Mbit/s');
    expect(registry.wireTime(now, frame(8))).toMatchObject({ status: 'unassessed', reason: expect.stringMatching(/not ISO/) });
  });
  it('leave every other bus alone', () => { for (const b of buses()) expect(migrateCanFd(b)).toBe(b); });
  it('still take the ports that were wired to them', () => {
    expect(value(registry.portFits('CAN FD', { protocol: 'CAN', variant: 'CAN 2.0B, CAN FD' }))).toBe(true);
    expect(value(registry.portFits('CAN FD', { protocol: 'CAN', variant: 'CAN 2.0B' }))).toBe(false);
    expect(value(registry.portFits('CAN', { protocol: 'CAN FD' }))).toBe(true);
    expect(value(registry.portFits('FlexRay', { protocol: 'CAN' }))).toBe(false);
  });
});
