import { describe, expect, it } from 'vitest';
import { analogChains, analogChecks } from '../src/webview/lib/analogChecks';
import { runChecks } from '../src/webview/lib/checks';
import { missingParts } from '../src/webview/lib/targets';
import { sampleProject } from '../src/webview/model/sample';
import type { AnalogChannel, AnalogReceiverEnd, AnalogSourceEnd, Project, Stated, StatedSpan } from '../src/webview/model/types';
import { A, analogProject, B, editChannel, editReceiver, editSignal, editSource, surfaceSignal, trimSignal } from './analogFixture';

const k = (value: number): Stated => ({ value, basis: 'datasheet' });
const ms = (worst: number): StatedSpan => ({ worst, basis: 'datasheet' });
const base = analogProject();
const src = (id: string, x: Partial<AnalogSourceEnd>) => editSource(base, id, x);
const rcv = (id: string, x: Partial<AnalogReceiverEnd>) => editReceiver(base, id, x);
const chan = (id: string, x: Partial<AnalogChannel>) => editChannel(base, id, (c) => ({ ...c, ...x }));
const sig = (id: string, x: object) => editSignal(base, id, x);
const S = surfaceSignal.id;
const T = trimSignal.id;
const role = (message: string, device: string, r: 'P' | 'S' | '') => ({ ...base, roles: { ...base.roles, [message]: { ...base.roles[message], [device]: r } } });
const errorsA = base.realizations.find((r) => r.id === 'ICD-PHY-0308')!.channels![0].receivers[0].errors!;
const filterA = base.realizations.find((r) => r.id === 'ICD-PHY-0308')!.channels![0].receivers[0].filter!;
const loop = (complianceV?: Stated, sense: Stated | undefined = k(250)) => editChannel(base, B, (c) => ({
  ...c, quantity: 'current', scaling: { engLow: -2, engHigh: 2, elecLow: 4, elecHigh: 20 }, cable: { resistanceOhm: k(20) },
  source: { ...c.source, range: { low: 0, high: 24 }, ...(complianceV ? { complianceV } : {}) },
  receivers: [{ device: 'PTA', kind: 'direct', wiring: 'differential', range: { low: 0, high: 24 }, ...(sense ? { senseOhm: sense } : {}) }],
}));
const pinned = (x: Partial<AnalogSourceEnd> = {}) => src(B, x);

/** Rule, ID of the finding, level, a project that fails, one that passes, one with a figure missing, and what is then said. */
const cases: [rule: string, about: string, level: string, fails: Project, passes: Project, missing: Project | undefined, says?: RegExp][] = [
  ['analog-shape', 'ICD-PHY-0308/frames', 'Error', { ...base, realizations: base.realizations.map((r) => (r.id === 'ICD-PHY-0308' ? { ...r, frames: [{ id: 'X', rateHz: 1 }] } : r)) }, base, undefined],
  ['analog-type', A, 'Error', sig(S, { type: 'bool' }), base, undefined],
  ['analog-ends', A, 'Error', role('ICD-MSG-0163', 'SPT-L', ''), base, role('ICD-MSG-0163', 'DCU', 'S')],
  ['analog-quantity', A, 'Warning', rcv(A, { wiring: 'single-ended' }), base, undefined],
  ['analog-scaling', A, 'Error', sig(S, { max: 31 }), base, chan(A, { scaling: undefined }), /scaling is not stated/],
  ['analog-saturation', `${A}/receiver/DCU`, 'Error', rcv(A, { range: { low: 0, high: 4 } }), base, rcv(A, { range: undefined }), /range of DCU is not stated/],
  ['analog-resolution', `${A}/receiver/DCU`, 'Error', rcv(A, { converter: { bits: 10, coding: 'unsigned' } }), base, sig(S, { resolution: undefined }), /no required resolution/],
  ['analog-noise', `${A}/receiver/DCU`, 'Warning', base, rcv(A, { errors: { ...errorsA, noise: { ...errorsA.noise!, value: 0.1 } } }), rcv(A, { errors: { ...errorsA, noise: undefined } }), /noise of DCU is not stated/],
  ['analog-dnl', `${A}/receiver/DCU`, 'Warning', rcv(A, { errors: { ...errorsA, dnl: { ...errorsA.dnl!, value: 1 } } }), base, rcv(A, { errors: { ...errorsA, dnl: undefined } }), /non-linearity of DCU is not stated, so missing codes/],
  ['analog-accuracy', `${A}/DCU`, 'Warning', base, sig(S, { accuracy: 1 }), sig(S, { accuracy: undefined }), /no accuracy/],
  ['analog-accuracy', `${A}/DCU`, 'Error', sig(S, { accuracy: 0.2 }), sig(S, { accuracy: 1 }), editSignal(rcv(A, { errors: { ...errorsA, gain: undefined } }), S, { accuracy: 1 }), /budget to DCU is incomplete: gain of DCU/],
  ['analog-compliance', B, 'Error', loop(k(5)), loop(k(5.4)), loop(), /compliance voltage of FCC-A/],
  ['analog-rate', `${A}/receiver/DCU`, 'Error', rcv(A, { sampleRateHz: 50 }), base, rcv(A, { sampleRateHz: undefined }), /How often DCU samples it is not stated/],
  ['analog-rate', `${B}/source/FCC-A`, 'Error', src(B, { updateRateHz: 40 }), base, src(B, { updateRateHz: undefined }), /How often FCC-A updates it is not stated/],
  ['analog-nyquist', `${A}/DCU`, 'Error', sig(S, { bandwidthHz: 500 }), base, sig(S, { bandwidthHz: undefined }), /no bandwidth/],
  ['analog-filter', `${A}/DCU/rejection`, 'Error', rcv(A, { filter: { ...filterA, requiredRejectionDb: k(40) } }), rcv(A, { filter: { ...filterA, requiredRejectionDb: k(20) } }), rcv(A, { filter: undefined }), /anti-alias filter of DCU is not stated/],
  ['analog-filter', `${A}/DCU/setting`, 'Warning', rcv(A, { filter: { response: 'none' } }), base, rcv(A, { filter: { response: 'other', delayMs: ms(1) } }), /does not model/],
  ['analog-schedule', `${A}/receiver/DCU`, 'Error', rcv(A, { channelsInScan: 50 }), base, rcv(A, { acquireMs: undefined }), /can keep its scan is not checked/],
  ['analog-schedule', `${B}/source/FCC-A`, 'Error', src(B, { convertMs: ms(11) }), base, src(B, { convertMs: undefined }), /conversion of FCC-A is not stated/],
  ['analog-settling', B, 'Warning', src(B, { settleMs: ms(11) }), base, src(B, { settleMs: undefined }), /settling of FCC-A is not stated/],
  ['latency', A, 'Error', sig(S, { endToEndMs: 25 }), base, rcv(A, { transferMs: undefined }), /delay is incomplete: transfer to software of DCU/],
  ['specified-delay', A, 'Error', sig(S, { latencyMs: 1 }), base, src(A, { responseMs: undefined }), undefined],
  ['analog-fault', `${A}/DCU`, 'Warning', rcv(A, { openInput: 'floating' }), base, rcv(A, { openInput: undefined }), /wire open is not stated/],
  ['analog-pins', `${B}/source/FCC-A`, 'Warning', pinned({ pins: { connector: 'J4', high: '4' } }), base, undefined],
];

describe.each(cases)('%s %s', (rule, about, level, fails, passes, missing, says) => {
  const id = `${rule}:${about}`;
  const find = (p: Project) => runChecks(p).findings.find((f) => f.id === id);
  it(`fails as ${level}, passes, and does not judge without the figures`, () => {
    const f = find(fails)!;
    expect(f).toMatchObject({ rule, level });
    expect(f.evidence).not.toBe('');
    // The target opens something that exists.
    expect(f.targets.length).toBeGreaterThan(0);
    for (const t of f.targets) expect(missingParts(fails, t).filter((x) => x.deleted)).toEqual([]);
    expect(find(passes)?.level).not.toBe(level);
    if (!missing) return;
    expect(find(missing)).toBeUndefined();
    if (says) expect(analogChecks(missing).unassessed.map((x) => x.text).join('\n')).toMatch(says);
  });
});

describe('analog findings', () => {
  const evidence = (p: Project, id: string) => runChecks(p).findings.find((f) => f.id === id)!.evidence;
  it('keep their ID and change their evidence when a figure moves', () => {
    const pairs: [string, Project, Project][] = [
      [`analog-accuracy:${A}/DCU`, base, src(A, { impedanceOhm: k(5000) })],
      [`analog-noise:${A}/receiver/DCU`, base, rcv(A, { errors: { ...errorsA, noise: { ...errorsA.noise!, value: 0.6 } } })],
      [`analog-schedule:${A}/receiver/DCU`, rcv(A, { channelsInScan: 50 }), rcv(A, { channelsInScan: 60 })],
      [`latency:${A}`, sig(S, { endToEndMs: 25 }), editReceiver(sig(S, { endToEndMs: 25 }), A, { transferMs: ms(0.06) })],
      [`analog-fault:${A}/DCU`, rcv(A, { openInput: 'floating' }), rcv(A, { invalidBelow: undefined, invalidAbove: undefined, openInput: 'high', range: { low: 0, high: 4.5 } })],
      [`analog-scaling:${A}`, sig(S, { max: 31 }), sig(S, { max: 32 })],
      [`analog-saturation:${A}/receiver/DCU`, rcv(A, { range: { low: 0, high: 4 } }), rcv(A, { range: { low: 0, high: 3.9 } })],
      [`analog-resolution:${A}/receiver/DCU`, rcv(A, { converter: { bits: 10, coding: 'unsigned' } }), rcv(A, { converter: { bits: 9, coding: 'unsigned' } })],
      [`analog-dnl:${A}/receiver/DCU`, rcv(A, { errors: { ...errorsA, dnl: { ...errorsA.dnl!, value: 1 } } }), rcv(A, { errors: { ...errorsA, dnl: { ...errorsA.dnl!, value: 2 } } })],
      [`analog-compliance:${B}`, loop(k(5)), loop(k(4))],
      [`analog-rate:${A}/receiver/DCU`, rcv(A, { sampleRateHz: 50 }), rcv(A, { sampleRateHz: 40 })],
      [`analog-nyquist:${A}/DCU`, sig(S, { bandwidthHz: 500 }), sig(S, { bandwidthHz: 600 })],
      [`analog-filter:${A}/DCU/rejection`, rcv(A, { filter: { ...filterA, requiredRejectionDb: k(40) } }), rcv(A, { filter: { ...filterA, requiredRejectionDb: k(50) } })],
      [`analog-settling:${B}`, src(B, { settleMs: ms(11) }), src(B, { settleMs: ms(12) })],
    ];
    for (const [id, a, b] of pairs) expect(evidence(a, id)).not.toBe(evidence(b, id));
  });
  it('an overloaded channel is not also called late by some number of ms', () => {
    const r = runChecks(rcv(A, { channelsInScan: 50 }));
    expect(r.findings.some((f) => f.id === `latency:${A}`)).toBe(false);
  });
  it('an estimated path is never a proven pass', () => {
    const PROVEN = 'Every signal with an end-to-end limit is proven to arrive in time';
    const only = (p: Project): Project => {
      const realizations = p.realizations.filter((r) => r.channels);
      return { ...p, realizations, messages: p.messages.filter((m) => realizations.some((r) => r.messageId === m.id)) };
    };
    expect(runChecks(only(base)).passing).not.toContain(PROVEN);
    expect(analogChecks(base).unassessed.map((x) => x.text)).toContain('Within its end-to-end limit by estimate, not proven: response of PTA (assumed).');
    const proven = editReceiver(base, B, { responseMs: ms(1) });
    expect(runChecks(only(proven)).passing).toContain(PROVEN);
  });
  it('a stated rejection is the only one used', () => {
    const text = JSON.stringify(runChecks(base).findings.filter((f) => f.rule === 'analog-filter'));
    expect(text).toBe('[]');
  });
  it('a signal with no channel is not carried', () => {
    const p = { ...base, messages: base.messages.map((m) => (m.id === 'ICD-MSG-0163' ? { ...m, signalIds: [...m.signalIds, 'ICD-SIG-0660'] } : m)) };
    expect(runChecks(p).findings.find((f) => f.id === 'not-carried:ICD-PHY-0308')!.text).toContain('[Left Surface Position]');
  });
  it('channels on another bus, twice for one signal, or for a signal not in the message are errors', () => {
    const real = (change: (cs: AnalogChannel[]) => AnalogChannel[], bus = 'ANA-SPL') => ({ ...base, realizations: base.realizations.map((r) => (r.id === 'ICD-PHY-0308' ? { ...r, bus, channels: change(r.channels!) } : r)) });
    const ids = (p: Project) => runChecks(p).findings.filter((f) => f.rule === 'analog-shape').map((f) => f.id);
    expect(ids(real((c) => c, 'CAN-A'))).toEqual(['analog-shape:ICD-PHY-0308/channels']);
    expect(ids(real((c) => [...c, { ...c[0], id: 'NEW' }]))).toEqual(['analog-shape:ICD-PHY-0308/NEW']);
    expect(ids(real((c) => c.map((x) => ({ ...x, signalId: T }))))).toEqual([`analog-shape:ICD-PHY-0308/${A}`]);
  });
  it('says that the hops of a chain through an LRU are timed separately', () => {
    expect(analogChains(base)).toEqual([]);
    const p = { ...base, messages: base.messages.map((m) => (m.id === 'ICD-MSG-0161' ? { ...m, signalIds: [...m.signalIds, S] } : m)) };
    expect(runChecks(p).findings.filter((f) => f.rule === 'analog-chain')).toMatchObject([{ id: `analog-chain:${A}/DCU`, level: 'Info', evidence: 'ICD-MSG-0161' }]);
  });
  it('an analog link causes no finding of the rules for frames', () => {
    const r = runChecks(base);
    const about = [...r.findings, ...r.unassessed].filter((x) => /ANA-|ICD-PHY-030[89]/.test(x.item) && x.where !== 'analog');
    expect(about).toEqual([]);
  });
  it('the sample shows an estimated path and an incomplete budget', () => {
    const text = analogChecks(sampleProject()).unassessed.map((x) => x.text).join('\n');
    expect(text).toMatch(/by estimate, not proven/);
    expect(text).toMatch(/budget to DCU is incomplete: gain drift of SPT-L/);
  });
});
