// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { AnalogDelay } from '../src/core/analogDelay';
import type { ReceiverDelay } from '../src/core/endToEndDelay';
import type { BusType, Project } from '../src/core/model/types';
import { leavesPolicy, wayToLimit, withoutOrder } from '../src/core/provable';
import { evaluateRelease, type Reason } from '../src/core/releaseEvaluation';
import { effectivePolicy, presetPolicy } from '../src/core/releasePolicy';
import { analogOf, deliveriesOf } from '../src/core/shared';
import { designOf } from '../src/core/stored/migrate';
import { stored } from '../src/core/stored/names';
import { analogProject, B, editReceiver } from './analogFixture';
import { fixture, prioritised, withSignal } from './timingFixture';

/* Issue #403: where the policy blocks an estimate, it says what can be entered to settle it, or that nothing can. */

const CAN = (): Project => withSignal(fixture(), { endToEndMs: 1000 });
const committed = (p: Project): Project => ({ ...p, committed: designOf(stored(p)) });
const judged = (p: Project, rule: Reason['rule']) => evaluateRelease(committed(p), committed(p), { number: 1, effective: effectivePolicy(presetPolicy('controlled', 1), { approvals: [] })! }).reasons.filter((r) => r.rule === rule && r.key.includes(':path:'));
const only = (p: Project, rule: Reason['rule'] = 'estimated') => { const found = judged(p, rule); expect(found).toHaveLength(1); return found[0]; };
const frames = (p: Project, change: (i: number, f: Project['realizations'][number]['frames'][number]) => object): Project => ({ ...p, realizations: p.realizations.map((r, i) => ({ ...r, frames: r.frames.map((f) => ({ ...f, ...change(i, f) })) })) });
const box = (r: Reason) => [r.place?.screen, r.place?.target?.frame, r.place?.target?.box];
const on = (protocol: string, busTypes?: BusType[]): Project => { const p = CAN(); return { ...p, ...(busTypes ? { busTypes } : {}), buses: p.buses.map((b) => ({ ...b, protocol })) }; };

describe('a bus where frame IDs set the order', () => {
  it('asks for the frame ID that is missing, at its field, also of another frame than that of the path', () => {
    const r = only(CAN());
    expect(r.mend).toBe('Enter the frame ID of frame R-CAS-F1 of AirData. 6 frames on CAN-A have none, and each of them needs one.');
    expect([r.effect, ...box(r)]).toEqual(['blocks', 'messages', 'R-CAS-F1', 'address']);
    const last = only(frames(prioritised(CAN()), (i) => (i === 3 ? { address: undefined } : {})));
    expect([last.mend, ...box(last)]).toEqual(['Enter the frame ID of frame R-3-F1 of Other_M-3.', 'messages', 'R-3-F1', 'address']);
    expect(leavesPolicy(last.mend)).toBe(false);
  });
  it('is an estimate no more once each has one', () => {
    expect(judged(prioritised(CAN()), 'estimated')).toEqual([]);
  });
  it('names the frame ID that is used twice, and a payload that is not known or too large', () => {
    const p = prioritised(CAN());
    const twice = only(frames(p, (i) => (i === 2 ? { address: '0x104' } : {})));
    expect([twice.mend, ...box(twice)]).toEqual(['Give frame R-2-F1 of Other_M-2 another frame ID. Another frame on CAN-A has the same.', 'messages', 'R-2-F1', 'address']);
    const large = only(frames(p, (i) => (i === 1 ? { payloadBytes: 20 } : {})));
    expect([large.mend, ...box(large)]).toEqual(['Make the payload of frame R-1-F1 of Other_M-1 fit into 8 bytes.', 'messages', 'R-1-F1', 'payload']);
  });
});

describe('a bus where the order cannot be recorded', () => {
  it.each(withoutOrder())('says so for %s in one sentence, with what is left', (protocol) => {
    const p = on(protocol);
    const path = deliveriesOf(committed(p)).signals[0].routes[0].result as ReceiverDelay;
    const way = wayToLimit(p, path)!;
    expect(way).toEqual({ text: `The order in which CAN-A sends its frames cannot be recorded for ${protocol}, so this stays an estimate whatever is entered.` });
    const r = only(p);
    expect(r.mend).toBe(`${way.text} What is left is another connection (a CAN bus, where frame IDs set the order, or a bus that carries only this frame), or the rule for estimates under Own rules of the release policy.`);
    expect([r.place?.screen, leavesPolicy(r.mend)]).toEqual(['timing', true]);
  });
  it('says so at once where something else is missing first, and only where an estimate blocks', () => {
    const p = { ...on('Ethernet'), devices: on('Ethernet').devices.map((d) => ({ ...d, sampling: undefined })) };
    expect(only(p, 'unassessed').mend).toMatch(/^Fill in what is missing\. The order in which CAN-A sends its frames cannot be recorded for Ethernet, .+ or the rule for estimates under Own rules/);
    const lighter = evaluateRelease(committed(p), committed(p), { number: 1, effective: effectivePolicy(presetPolicy('integration', 1), { approvals: [] })! }).reasons.find((r) => r.key.startsWith('unassessed:path:'))!;
    expect(lighter.mend).toBe('Fill in what is missing.');
    expect(only({ ...CAN(), devices: p.devices }, 'unassessed').mend).toBe('Fill in what is missing.');
  });
  it('knows which protocols these are', () => {
    expect(withoutOrder()).toEqual(['ARINC 429', 'Ethernet', 'RS-422']);
  });
  it('says for a bus type that gives no delay at all that nothing can be entered', () => {
    const r = only(on('Slots', [{ name: 'Slots', base: 'time-triggered', overheadBits: 20, bitsPerByte: 8, maxPayloadBytes: 64, settings: [] } as unknown as BusType]), 'unassessed');
    expect(r.mend).toContain('Nothing that can be entered for Slots gives a delay on CAN-A. What is left is another connection');
    expect(r.mend).toContain('the rule for critical paths without a result under Own rules');
    expect(leavesPolicy(r.mend)).toBe(true);
  });
});

describe('an analog link', () => {
  it('asks for the datasheet limit at its field, and says that a measured figure is not enough', () => {
    const p = editReceiver(analogProject(), B, { responseMs: { nominal: 1, worst: 2, basis: 'measured' } });
    const r = analogOf(p).flatMap((x) => x.results).find((x: AnalogDelay) => x.channel.id === B && x.byEstimate)!;
    const way = wayToLimit(p, r)!;
    expect(way.text).toBe(`Give the response of PTA as a datasheet limit; it is measured now. A measured figure is not enough, as it shows what one unit did.`);
    expect(way.place).toMatchObject({ screen: 'analog', target: { channel: B, receiver: r.receiver, field: 'receiver:PTA/responseMs' } });
  });
});
