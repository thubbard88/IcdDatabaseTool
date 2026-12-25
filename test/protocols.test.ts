import { afterEach, describe, expect, it } from 'vitest';
import { proposeAssignment } from '../src/webview/lib/autoAssign';
import { setBusSetting } from '../src/webview/lib/busEdit';
import * as registry from '../src/webview/lib/protocols';
import type { Answer, BusView } from '../src/webview/lib/protocols';
import { migrateCanFd } from '../src/webview/lib/protocols/migrateCanFd';
import { sampleProject } from '../src/webview/model/sample';
import type { Frame, Project } from '../src/webview/model/types';
import { inWords } from './formatAnswers';
import { inWordsOfToday } from './oneWord';
import { protocolAnswers } from './protocolAnswers';
import recorded from './protocolAnswers.json';

const before = inWordsOfToday(recorded);

/** The registry of protocols (#46). CAN FD and FlexRay have their figures checked in protocolTiming.test.ts. */

const value = <T>(a: Answer<T>): T => { if (a.status !== 'known') throw new Error(`${a.status}: ${a.reason}`); return a.value; };
const busOf = (p: Project, name: string) => p.buses.find((b) => b.name === name)!;
const set = (p: Project, name: string, ...changes: [string, string][]) => changes.reduce((q, [l, v]) => setBusSetting(q, name, l, v), p);
const frame = (payloadBytes?: number, address?: string): Frame => ({ id: 'f', rateHz: 1, payloadBytes, address });

describe('the protocols there were before the registry', () => {
  // Two answers changed on purpose: what to do about CAN FD, which was a variant of CAN, and that a new bus has a code.
  const HINT = 'Enter Classic CAN 2.0. CAN FD is a protocol of its own, so add a CAN FD bus for it.';
  const now = JSON.parse(JSON.stringify(protocolAnswers()).replaceAll(HINT, 'Enter Classic CAN 2.0 or CAN FD.').replaceAll('"code":"NEW-1",', '').replaceAll(',"code":"NEW-1"', '')) as Record<string, unknown>;
  it('are asked everything that was recorded', () => { expect(Object.keys(now).sort()).toEqual(Object.keys(before).sort()); });
  it.each(Object.keys(before))('give the same answers: %s', (part) => { expect([now[part]].flat()).toEqual((JSON.parse(inWords(JSON.stringify(before))) as Record<string, unknown>)[part]); });
  it('a discrete link has nothing to say, which is not the same as unknown', () => {
    const bus = busOf(sampleProject(), 'DISC-J4');
    for (const a of [registry.wireParts(bus, frame(5)), registry.loadOf(bus, []), registry.payloadLimit(bus), registry.addressProblem(bus, '1'), registry.packing(bus), registry.emptyLayout(bus, 1), registry.assumption(bus), registry.delayRule('Discrete')]) {
      expect(a.status).toBe('none');
    }
  });
});

describe('one payload limit', () => {
  it.each(['CAN FD', 'CAN', 'FlexRay'])('%s: checks, auto-assign and load use the same number', (protocol) => {
    const d = value(registry.defaultsOf(protocol));
    const p = sampleProject();
    const bus = { ...busOf(p, 'CAN-A'), protocol, bitRate: d.bitRate, settings: d.settings.map((s): [string, string] => [s.label, s.initial]) };
    const m = p.messages[0];
    const signals = Array.from({ length: 80 }, (_, i) => ({ id: `X${i}`, name: `[X${i}]`, type: 'uint' as const, rateHz: 10 }));
    const at = (id: string, role: 'Transmitter' | 'Receiver') => ({ ...p.devices[0], id, title: id, typeId: undefined, ports: [{ name: 'P', bus: bus.name, role }] });
    const q: Project = { ...p, buses: [bus], signals, messages: [{ ...m, signalIds: signals.map((s) => s.id) }], devices: [at('TX', 'Transmitter'), at('RX', 'Receiver')], realizations: [], roles: { [m.id]: { TX: 'P', RX: 'S' } } };
    const limit = value(registry.payloadLimit(bus)).bytes;
    expect(limit).toBe({ 'CAN FD': 64, CAN: 8, FlexRay: 32 }[protocol]);
    const [r] = proposeAssignment(q, m.id).realizations;
    // 16-bit values fill a frame exactly.
    expect(Math.max(...r.frames.map((f) => f.frame.payloadBytes!))).toBe(limit);
    expect(r.frames).toHaveLength(160 / limit === 2.5 ? 3 : 160 / limit);
    const step = protocol === 'FlexRay' ? 2 : 1;
    expect(registry.payloadProblem(bus, limit)).toBeUndefined();
    expect(registry.payloadProblem(bus, limit + step)).toMatch(new RegExp(`carries at most ${limit}`));
    expect(registry.wireBits(bus, frame(limit, '1, 0/1, A'))).toBeGreaterThan(8 * limit);
  });
});

describe('a protocol the registry does not know, or knows only by name', () => {
  let undo = () => {};
  afterEach(() => undo());
  const bus: BusView & { kind: string } = { name: 'X-1', protocol: 'Made up', settings: [['Load limit', '50%'], ['Speed', '9600']], bitRate: 1000, loadLimitPct: 50, kind: '' };
  const f = frame(8, '0x1');
  /** Every question that says when nobody knows. */
  const ASK: Record<string, () => Answer<unknown>> = {
    defaultsOf: () => registry.defaultsOf(bus.protocol), addressProblem: () => registry.addressProblem(bus, '0x1'), payloadRule: () => registry.payloadRule(bus.protocol), payloadLimit: () => registry.payloadLimit(bus),
    wireParts: () => registry.wireParts(bus, f), loadOf: () => registry.loadOf(bus, [f]), assumption: () => registry.assumption(bus), delayRule: () => registry.delayRule(bus.protocol),
    packing: () => registry.packing(bus), emptyLayout: () => registry.emptyLayout(bus, 8), portRule: () => registry.portRule(bus.protocol),
  };
  /** Those with a plain answer, which is one that claims nothing. */
  const PLAIN: [name: string, ask: () => unknown, answer: unknown][] = [
    ['orderOpen', () => registry.orderOpen(bus), true], ['screenOf', () => registry.screenOf('Made up'), 'buses'], ['singleTransmitter', () => registry.singleTransmitter('Made up'), false], ['hasFraming', () => registry.hasFraming('Made up'), false],
    ['carriesFrames', () => registry.carriesFrames(bus), true], ['carriesChannels', () => registry.carriesChannels(bus), false], ['carriesLevels', () => registry.carriesLevels(bus), false],
    ['kindText', () => registry.kindText(bus), 'Made up'], ['settingHelp', () => registry.settingHelp('Made up', 'Speed'), undefined], ['settingProblem', () => registry.settingProblem(bus, 'Speed', 'x'), undefined], ['withSetting', () => registry.withSetting(bus, 'Load limit', '40%').loadLimitPct, 40],
    ['notAssessed', () => registry.notAssessed(bus), expect.stringMatching(/Made up/)], ['limitUnread', () => registry.limitUnread(bus), []],
    ['addressWords', () => registry.addressWords(bus).noun, 'frame ID'], ['frameId', () => registry.frameId(bus, f), { text: '0x1', name: undefined }], ['addressChange', () => registry.addressChange(bus, f, ' 7 '), { address: '7' }],
    ['addressesClash', () => [registry.addressesClash(bus, 'a', 'a'), registry.addressesClash(bus, 'a', 'b')], [true, false]], ['addressCode', () => registry.addressCode(bus, '7'), '7'], ['addressNormal', () => registry.addressNormal(bus, ' 7 '), '7'],
    ['payloadProblem', () => registry.payloadProblem(bus, 9000), undefined], ['wireBits', () => registry.wireBits(bus, f), NaN], ['sendMs', () => registry.sendMs(bus, [f]), NaN], ['loadText', () => registry.loadText('Made up'), undefined],
    ['packingStyle', () => registry.packingStyle(bus), undefined], ['wholeWords', () => registry.wholeWords(bus), false], ['scheduleRule', () => registry.valueOf(registry.scheduleRule('Made up')), undefined], ['ownConvention', () => registry.ownConvention(bus, {} as never), undefined],
    ['portFits', () => [registry.portFits('Made up', { protocol: 'Made up' }), registry.portFits('Made up', { protocol: 'CAN' })], [true, false]],
    ['busProtocols', () => registry.busProtocols().includes('Made up'), false],
  ];

  it('covers every function the registry offers', () => {
    const others = ['protocolNames', 'registerProtocol', 'builtInProtocols', 'isKnownProtocol', 'setBusTypes', 'busTypesInUse', 'withBusTypes', 'valueOf', 'known', 'none', 'unassessed'];
    expect(Object.keys(registry).sort()).toEqual([...Object.keys(ASK), ...PLAIN.map(([n]) => n), ...others].sort());
  });
  it.each([['no entry', undefined], ['a name and nothing else', { name: 'Made up' }]])('%s: every question is answered with unassessed and a reason, or claims nothing', (_what, entry) => {
    if (entry) undo = registry.registerProtocol(entry);
    for (const [name, ask] of Object.entries(ASK)) expect({ name, ...ask() }).toEqual({ name, status: 'unassessed', reason: expect.stringMatching(/Made up.*\.$/) });
    for (const [name, ask, answer] of PLAIN) expect({ name, is: ask() }).toEqual({ name, is: answer });
    expect(registry.protocolNames().includes('Made up')).toBe(!!entry);
    expect(registry.isKnownProtocol('Made up')).toBe(!!entry);
  });
  it('one frame that cannot be sized leaves the load open', () => {
    const p = sampleProject();
    const fd = { ...busOf(p, 'CAN-A'), protocol: 'CAN FD', settings: value(registry.defaultsOf('CAN FD')).settings.map((s): [string, string] => [s.label, s.initial]) };
    expect(registry.loadOf(fd, [frame(8), frame(65)]).status).toBe('unassessed');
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
    expect(registry.notAssessed(registry.withSetting(migrateCanFd(can(['Variant', 'Non-ISO CAN FD'])), 'Data bit rate', '2 Mbit/s'))).toMatch(/Frame format/);
  });
  it('leave every other bus alone', () => { for (const b of sampleProject().buses) expect(migrateCanFd(b)).toBe(b); });
  it('still take the ports that were wired to them', () => {
    expect(registry.portFits('CAN FD', { protocol: 'CAN', variant: 'CAN 2.0B, CAN FD' })).toBe(true);
    expect(registry.portFits('CAN FD', { protocol: 'CAN', variant: 'CAN 2.0B' })).toBe(false);
    expect(registry.portFits('CAN', { protocol: 'CAN FD' })).toBe(true);
    expect(registry.portFits('FlexRay', { protocol: 'CAN' })).toBe(false);
  });
});
