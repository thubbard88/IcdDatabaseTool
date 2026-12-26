import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { proposeAssignment } from '../src/webview/lib/autoAssign';
import { busBounds } from '../src/webview/lib/busBound';
import { setBusSetting, settingProblem } from '../src/webview/lib/busEdit';
import { busLoad, frameBits, loadAssumption } from '../src/webview/lib/busLoad';
import { assumptions, runChecks } from '../src/webview/lib/checks';
import { payloadLimit } from '../src/webview/lib/encoding';
import { reconcile } from '../src/webview/lib/report/reconcile';
import { timingPaths, untimed } from '../src/webview/lib/timing';
import { selectPath } from '../src/webview/lib/timingSelection';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { Connections } from '../src/webview/screens/Connections';
import { fixture, prioritised } from './timingFixture';

/** Settings that change how long a frame is, or how fast it is sent (#41). */

const LOAD_RULE = 'Every bus is under its load limit';
const LATENCY_RULE = 'Every signal with an end-to-end limit is proven to arrive in time';
const PAYLOAD_RULE = 'Every frame and field fits its payload';
const busOf = (p: Project, name: string) => p.buses.find((b) => b.name === name)!;
const loadOf = (p: Project, name: string) => busLoad(p, busOf(p, name));
const set = (p: Project, name: string, ...changes: [string, string][]) => changes.reduce((q, [label, value]) => setBusSetting(q, name, label, value), p);
const f = (payloadBytes?: number) => ({ id: 'f', rateHz: 1, payloadBytes });
/** The sample with a 32-byte, 100 Hz frame on its serial link. */
const serial = () => {
  const p = sampleProject();
  p.realizations.push({ id: 'SER', messageId: 'ICD-MSG-0143', bus: 'RS422-M1', title: '', frames: [{ id: 'SER-F1', rateHz: 100, payloadBytes: 32 }] });
  return p;
};
const notJudged = (p: Project, bus: string) => runChecks(p).unassessed.filter((u) => u.item === bus && /not judged/.test(u.text));

describe('RS-422 framing', () => {
  it('takes data bits, parity and stop bits from the settings', () => {
    expect(loadOf(serial(), 'RS422-M1').text).toBe('27.8%');
    const l = loadOf(set(serial(), 'RS422-M1', ['Parity', 'Even'], ['Stop bits', '2']), 'RS422-M1');
    expect(l.text).toBe('33.3%');
    expect(l.detail).toBe('of 9 600 bytes/s at 12 bit times per byte');
  });
  it.each([
    ['8', 'None', '1', 10], ['8', 'Odd', '1', 11], ['7', 'Even', '1', 10], ['8', 'None', '2', 11], ['8', 'none', '1.5', 10.5], ['8 bits', 'Mark', '2 bits', 12], ['9', 'Space', '1', 12],
  ])('%s data bits, parity %s, %s stop bits', (data, parity, stop, perByte) => {
    const p = set(serial(), 'RS422-M1', ['Data bits', data], ['Parity', parity], ['Stop bits', stop]);
    expect(frameBits(busOf(p, 'RS422-M1'), f(4))).toBe(4 * perByte);
  });
  it('states what it used', () => {
    expect(loadAssumption(busOf(serial(), 'RS422-M1'))).toBe('Assumes one start bit, 8 data bits and one stop bit, with no gap between bytes.');
    expect(loadAssumption(busOf(set(serial(), 'RS422-M1', ['Parity', 'Even'], ['Stop bits', '2']), 'RS422-M1')))
      .toBe('Assumes one start bit, 8 data bits, one parity bit and 2 stop bits, with no gap between bytes.');
  });
});

describe('ARINC 429 word gap and speed', () => {
  it('takes the gap from the settings, in load, timing and text', () => {
    const p = set(sampleProject(), 'A429-TX3', ['Minimum word gap', '40 bit times']);
    const l = loadOf(p, 'A429-TX3');
    expect(l.text).toBe('9.4%');
    expect(l.detail).toBe('130 words/s × 72 bit times of 100 kbit/s');
    expect(loadAssumption(busOf(p, 'A429-TX3'))).toMatch(/gap of 40 bit times/);
    const path = timingPaths(p).find((x) => x.bus.name === 'A429-TX3')!;
    expect(path.frameBits).toBe(72);
    expect(path.frameMs).toBeCloseTo(0.72);
  });
  it.each([['Low', 12_500, 'low'], ['low speed', 12_500, 'low'], ['High', 100_000, 'high'], ['Low, 12.5 kbit/s', 12_500, 'low'], ['100 kbit/s', 100_000, 'high'], ['12.5 kbit/s', 12_500, 'low']])('reads the speed %s', (text, rate, word) => {
    const p = set(sampleProject(), 'A429-TX3', ['Speed', text]);
    expect(busOf(p, 'A429-TX3')).toMatchObject({ bitRate: rate, kind: `ARINC 429, ${word} speed` });
    expect(settingProblem(busOf(p, 'A429-TX3'), 'Speed', text)).toBeUndefined();
  });
  it('a low speed bus carries eight times the load', () => {
    expect(loadOf(set(sampleProject(), 'A429-TX3', ['Speed', 'Low']), 'A429-TX3').pct).toBeCloseTo(4.68 * 8);
  });
  it.each(['Low, 100 kbit/s', 'High, 12.5 kbit/s', 'slow', ''])('does not guess at %s, nor describe a speed it does not use', (text) => {
    const p = set(sampleProject(), 'A429-TX3', ['Speed', text]);
    expect(busOf(p, 'A429-TX3').kind).toBe('ARINC 429');
    expect(loadOf(p, 'A429-TX3').text).toBe('Unassessed');
  });
  it('does not trust a rate stored before Low was understood', () => {
    const p = sampleProject();
    busOf(p, 'A429-TX3').settings[0] = ['Speed', 'Low'];
    expect(busOf(p, 'A429-TX3').bitRate).toBe(100_000);
    expect(loadOf(p, 'A429-TX3').text).toBe('Unassessed');
    expect(timingPaths(p).some((x) => x.bus.name === 'A429-TX3')).toBe(false);
    expect(loadAssumption(busOf(p, 'A429-TX3'))).toBeUndefined();
    expect(settingProblem(busOf(p, 'A429-TX3'), 'Speed', 'Low')).toMatch(/does not match/);
    // Typing it again puts it right.
    expect(loadOf(set(p, 'A429-TX3', ['Speed', 'Low']), 'A429-TX3').text).toBe('37.4%');
  });
});

describe('Ethernet headers', () => {
  const eth = (...changes: [string, string][]) => busOf(set(sampleProject(), 'ETH-AV1', ...changes), 'ETH-AV1');
  it('adds the VLAN tag and the IPv6 header', () => {
    expect(frameBits(eth(), f(64)) / 8).toBe(130);
    expect(frameBits(eth(['VLAN', '802.1Q']), f(64)) / 8).toBe(134);
    expect(frameBits(eth(['Transport', 'UDP over IPv6']), f(64)) / 8).toBe(150);
    expect(frameBits(eth(['VLAN', '802.1ad']), f(64)) / 8).toBe(138);
    const p = set(sampleProject(), 'ETH-AV1', ['VLAN', '802.1Q'], ['Transport', 'UDP over IPv6']);
    expect(loadOf(p, 'ETH-AV1').bitsPerSecond).toBe(154 * 8 * 10);
    expect(loadOf(p, 'ETH-AV1').rows[0].wire).toBe('64-byte payload, 154 on wire');
  });
  it('pads short frames, and a tag still adds its 4 bytes', () => {
    expect(frameBits(eth(), f(1)) / 8).toBe(84);
    expect(frameBits(eth(), f(18)) / 8).toBe(84);
    expect(frameBits(eth(), f(19)) / 8).toBe(85);
    expect(frameBits(eth(['VLAN', '802.1Q']), f(1)) / 8).toBe(88);
    expect(frameBits(eth(['Transport', 'UDP over IPv6']), f(1)) / 8).toBe(87);
  });
  it('takes the IPv6 header out of the payload limit, but not the tag', () => {
    expect(payloadLimit(eth())?.bytes).toBe(1472);
    expect(payloadLimit(eth(['Transport', 'UDP over IPv6']))?.bytes).toBe(1452);
    expect(payloadLimit(eth(['VLAN', '802.1Q']))?.bytes).toBe(1472);
    expect(payloadLimit(eth(['MTU', '9 000 bytes'], ['Transport', 'UDP/IPv6']))?.bytes).toBe(8952);
  });
  it.each(['802.1Q', '802.1Q, ID 100', 'VLAN 100', 'Tagged'])('reads VLAN %s as one tag', (text) => expect(frameBits(eth(['VLAN', text]), f(64)) / 8).toBe(134));
  it.each(['None', 'none', 'Untagged', 'Not used'])('reads VLAN %s as no tag', (text) => expect(frameBits(eth(['VLAN', text]), f(64)) / 8).toBe(130));
  it('states what it used', () => {
    expect(loadAssumption(eth())).toBe('Assumes untagged, unfragmented IPv4/UDP packets. Payloads under 18 bytes are padded to the 64-byte minimum frame.');
    const both = loadAssumption(eth(['VLAN', '802.1Q'], ['Transport', 'UDP over IPv6']));
    expect(both).toMatch(/IPv6\/UDP/);
    expect(both).toMatch(/4-byte VLAN tag/);
    expect(both).not.toMatch(/untagged/);
  });
  it('auto-assign warns at the limit of the bus it is putting the message on', () => {
    const p = sampleProject();
    p.signals.forEach((s) => delete s.latencyMs);
    const m = p.messages.find((x) => x.id === 'ICD-MSG-0170')!;
    p.roles[m.id] = { EICAS: 'P', DCU: 'S' };
    p.devices.find((d) => d.id === 'DCU')!.ports.push({ name: 'ETH9', bus: 'ETH-AV1' });
    // 365 values of 4 bytes are 1460 bytes: within 1472, but not within 1452.
    p.signals.push(...Array.from({ length: 365 }, (_, i) => ({ ...p.signals[0], id: `X${i}`, name: `[X${i}]`, retiredBy: undefined })));
    m.signalIds = Array.from({ length: 365 }, (_, i) => `X${i}`);
    const warned = (q: Project) => proposeAssignment(q, m.id, { replace: true, buses: ['ETH-AV1'] }).warnings.filter((w) => /datagram/.test(w));
    expect(warned(p)).toEqual([]);
    expect(warned(set(p, 'ETH-AV1', ['Transport', 'UDP over IPv6']))).toEqual(['ETH-AV1: the datagram needs 1460 bytes, more than 1452 fit in one UDP payload.']);
  });
});

describe('settings that cannot be read', () => {
  const CASES: [string, string, string][] = [
    ['RS422-M1', 'Baud rate', 'fast'], ['RS422-M1', 'Data bits', 'eight or so'], ['RS422-M1', 'Data bits', '80'], ['RS422-M1', 'Parity', 'maybe'], ['RS422-M1', 'Stop bits', ''], ['RS422-M1', 'Stop bits', '3'],
    ['A429-TX3', 'Speed', 'slow'], ['A429-TX3', 'Minimum word gap', 'four'], ['A429-TX3', 'Minimum word gap', '40 µs'], ['A429-TX3', 'Minimum word gap', '2'], ['A429-TX3', 'Minimum word gap', ''],
    ['ETH-AV1', 'Speed', 'fast'], ['ETH-AV1', 'VLAN', 'perhaps'], ['ETH-AV1', 'VLAN', 'No 802.1Q'], ['ETH-AV1', 'Transport', 'TCP over IPv4'], ['ETH-AV1', 'Transport', 'UDP over IPv4 or IPv6'], ['ETH-AV1', 'MTU', 'large'], ['ETH-AV1', 'MTU', '20'],
    ['CAN-A', 'Bit rate', 'fast'], ['CAN-A', 'Identifier length', 'long'], ['CAN-A', 'Variant', 'CAN XL'],
  ];
  it.each(CASES)('%s, %s "%s": load and timing say so', (bus, label, value) => {
    const p = set(serial(), bus, [label, value]);
    const l = loadOf(p, bus);
    expect(l).toMatchObject({ text: 'Unassessed', over: false });
    expect(l.unassessed).toBe(`${label} of ${bus} cannot be read`);
    expect(l.detail).toContain(label);
    expect(settingProblem(busOf(p, bus), label, value)).toBeTruthy();
    const open = notJudged(p, bus);
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ where: 'buses', param: bus, text: `${label} of ${bus} cannot be read, so its load is not judged.` });
    expect(runChecks(p).passing).not.toContain(LOAD_RULE);
    expect(timingPaths(p).some((x) => x.bus.name === bus)).toBe(false);
    expect([...busBounds(p, busOf(p, bus)).values()].every((b) => b.status === 'unknown')).toBe(true);
    expect(loadAssumption(busOf(p, bus))).toBeUndefined();
  });
  it('timing names the setting wherever it explains a missing result', () => {
    const p = set(sampleProject(), 'A429-TX3', ['Minimum word gap', 'four']);
    const reason = 'Minimum word gap of A429-TX3 cannot be read';
    expect(untimed(p).map((x) => x.reason)).toContain(reason);
    const r = runChecks(p);
    expect(r.unassessed.some((u) => u.text.startsWith(`${reason}, so the delay of`))).toBe(true);
    expect(r.passing).not.toContain(LATENCY_RULE);
    const picked = selectPath(p, timingPaths(p), undefined, { realization: 'ICD-PHY-0302' });
    expect(picked && 'problem' in picked && picked.problem).toContain(reason);
    expect(reconcile(p, []).some((s) => s.reasons.includes(reason))).toBe(true);
  });
  it('an unreadable MTU keeps the payload rule from passing', () => {
    const p = sampleProject();
    expect(runChecks(p).passing).toContain(PAYLOAD_RULE);
    const q = set(p, 'ETH-AV1', ['MTU', 'large']);
    expect(payloadLimit(busOf(q, 'ETH-AV1'))).toBeUndefined();
    expect(runChecks(q).passing).not.toContain(PAYLOAD_RULE);
    const xl = set(p, 'CAN-A', ['Variant', 'CAN XL']);
    expect(payloadLimit(busOf(xl, 'CAN-A'))).toBeUndefined();
    expect(runChecks(xl).passing).not.toContain(PAYLOAD_RULE);
  });
  it('an unreadable load limit is no limit, not the last one', () => {
    const p = set(sampleProject(), 'CAN-A', ['Load limit', 'half']);
    expect(notJudged(p, 'CAN-A').map((u) => u.text)).toEqual(['CAN-A has no load limit, so its load of 9.8% is not judged.']);
  });
  it('a setting that is not there keeps the usual framing, which is stated', () => {
    const p = sampleProject();
    p.buses.forEach((b) => { b.settings = []; });
    expect(p.buses.map((b) => busLoad(p, b).text)).toEqual(sampleProject().buses.map((b) => busLoad(sampleProject(), b).text));
    expect(assumptions(p)).toEqual(assumptions(sampleProject()));
  });
  it('is mended by typing something readable', () => {
    const p = set(sampleProject(), 'CAN-A', ['Bit rate', 'fast'], ['Bit rate', '500 kbit/s']);
    expect(p).toEqual(sampleProject());
  });
});

describe('assumptions', () => {
  it('names the buses when two of one protocol differ', () => {
    const p = sampleProject();
    p.buses.push({ ...busOf(sampleProject(), 'A429-TX3'), name: 'A429-B', id: 'B' });
    expect(assumptions(p).filter((x) => x.startsWith('ARINC'))).toEqual(['ARINC 429: Assumes the minimum gap of 4 bit times between words.']);
    const lines = assumptions(set(p, 'A429-B', ['Minimum word gap', '8 bit times'])).filter((x) => x.startsWith('ARINC'));
    expect(lines).toEqual(['ARINC 429 on A429-TX3: Assumes the minimum gap of 4 bit times between words.', 'ARINC 429 on A429-B: Assumes the minimum gap of 8 bit times between words.']);
  });
});

describe('frames that are not fully described', () => {
  it.each([undefined, 0])('payload size %s is never bounded, alone or with others', (size) => {
    const p = prioritised(fixture());
    expect(timingPaths(p)[0].bound.status).toBe('bounded');
    // The frame that carries the airspeed, so a size of 0 is one that nobody has set.
    p.realizations[0].frames[0].payloadBytes = size;
    const reasons = (q: Project) => [...busBounds(q, busOf(q, 'CAN-A')).values()];
    expect(reasons(p).every((b) => b.status === 'unknown' && /no payload size/.test(b.reason))).toBe(true);
    p.realizations = [p.realizations[0]];
    expect(reasons(p)).toHaveLength(1);
    expect(reasons(p)[0].status).toBe('unknown');
    expect(runChecks(p).passing).not.toContain(LATENCY_RULE);
    expect(runChecks(p).passing).not.toContain(LOAD_RULE);
  });
  it('a CAN frame with no data and no signals is a whole frame', () => {
    const p = prioritised(fixture());
    p.realizations = p.realizations.slice(4, 5);
    expect(p.realizations[0].frames[0].payloadBytes).toBe(0);
    expect([...busBounds(p, busOf(p, 'CAN-A')).values()]).toEqual([{ status: 'bounded', ms: expect.closeTo(0.11) }]);
    delete p.realizations[0].frames[0].payloadBytes;
    expect([...busBounds(p, busOf(p, 'CAN-A')).values()][0].status).toBe('unknown');
  });
  it('an ARINC 429 word needs no payload size', () => {
    const p = sampleProject();
    const r = p.realizations.find((x) => x.bus === 'A429-TX3')!;
    r.frames = r.frames.slice(0, 1);
    expect([...busBounds(p, busOf(p, 'A429-TX3')).values()]).toEqual([{ status: 'bounded', ms: expect.closeTo(0.36) }]);
  });
  it('known frames that already overload the bus still say so', () => {
    const p = prioritised(fixture());
    p.realizations[0].frames[0].rateHz = 5000;
    delete p.realizations[1].frames[0].payloadBytes;
    expect([...busBounds(p, busOf(p, 'CAN-A')).values()].every((b) => b.status === 'overload')).toBe(true);
  });
  it.each([0, -50, NaN])('a rate of %s keeps the load rule from passing', (rateHz) => {
    const p = sampleProject();
    expect(runChecks(p).passing).toContain(LOAD_RULE);
    p.realizations.find((r) => r.id === 'ICD-PHY-0304')!.frames[0].rateHz = rateHz;
    const r = runChecks(p);
    expect(r.passing).not.toContain(LOAD_RULE);
    expect(r.unassessed.some((u) => u.item === 'CAN-A' && /ICD-PHY-0304/.test(u.text) && /no valid rate/.test(u.text) && /understated/.test(u.text))).toBe(true);
    expect(loadOf(p, 'CAN-A').bitsPerSecond).toBe(49150 - 95 * 20);
  });
  it('a negative rate does not lower the word count', () => {
    const p = sampleProject();
    p.realizations.find((r) => r.bus === 'A429-TX3')!.frames[0].rateHz = -50;
    expect(loadOf(p, 'A429-TX3').detail).toBe('80 words/s × 36 bit times of 100 kbit/s');
  });
  it('a part that is already over the limit is still an error', () => {
    const p = sampleProject();
    busOf(p, 'CAN-A').loadLimitPct = 5;
    p.realizations.find((r) => r.id === 'ICD-PHY-0304')!.frames[0].rateHz = 0;
    expect(runChecks(p).findings.some((x) => x.rule === 'bus-load' && x.item === 'CAN-A')).toBe(true);
  });
});

describe('Buses screen', () => {
  afterEach(cleanup);
  const show = (p: Project, param: string) => render(<ProjectProvider initial={p}><Connections param={param} /></ProjectProvider>);
  it('lists and opens a bus with no bit rate, so its link works', () => {
    const p = sampleProject();
    delete busOf(p, 'ETH-AV1').bitRate;
    expect(notJudged(p, 'ETH-AV1')[0]).toMatchObject({ where: 'buses', param: 'ETH-AV1' });
    show(p, 'ETH-AV1');
    expect(screen.getByRole('heading', { name: 'ETH-AV1 · settings' })).toBeTruthy();
    const row = within(screen.getByRole('group', { name: 'Buses' })).getByRole('button', { name: /^ETH-AV1/ });
    expect(row.textContent).toContain('Unassessed');
    expect(within(screen.getByRole('group', { name: 'Buses' })).queryByRole('button', { name: /DISC-J4/ })).toBeNull();
  });
  it('says at the box and at the load which setting cannot be read, and gives no figure', () => {
    show(set(sampleProject(), 'A429-TX3', ['Minimum word gap', 'four']), 'A429-TX3');
    expect(screen.getByRole('alert').textContent).toMatch(/bit times/);
    expect(screen.getByText(/Minimum word gap of A429-TX3 cannot be read/)).toBeTruthy();
    expect(screen.queryByText(/\d%$/, { selector: 'td' })).toBeNull();
    expect(screen.getByRole('img', { name: /Bus load Unassessed/ })).toBeTruthy();
  });
  it('says when the load leaves a frame out', () => {
    const p = sampleProject();
    p.realizations.find((r) => r.id === 'ICD-PHY-0304')!.frames[0].rateHz = 0;
    show(p, 'CAN-A');
    expect(screen.getByText(/ICD-PHY-0304 has a frame with no valid rate, so the load is understated/)).toBeTruthy();
  });
});
