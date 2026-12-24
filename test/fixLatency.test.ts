import { describe, expect, it } from 'vitest';
import { applyFix, contributors, decides, diagnose, impactOf, isChosen, newFix, optionsFor, problemsByStep, rebaseFix, reviewFix, standing, type FixDraft } from '../src/webview/lib/fixLatency';
import { busLoad } from '../src/webview/lib/busLoad';
import { receiverDelays } from '../src/webview/lib/endToEndDelay';
import { setFrame } from '../src/webview/lib/frames';
import { deliveriesOf } from '../src/webview/lib/shared';
import { timingPaths } from '../src/webview/lib/timing';
import { refKey, refOf } from '../src/webview/lib/timingSelection';
import { nextUnresolved, unresolvedOf } from '../src/webview/lib/unresolved';
import type { Device, Project } from '../src/webview/model/types';
import { CAS, fixture, overloaded, prioritised, REF, withSignal } from './timingFixture';

/* Issue #140: why one delivery is late, and what of the things the model knows could mend it. */

const ZOH = (rateHz?: number): Device['sampling'] => ({ method: 'zoh', ...(rateHz ? { rateHz } : {}) });
const LATE = { ...REF, receiver: 'RX-2' };
/** RX-1 is in time. RX-2 reads at 25 Hz, so it is late: 20 + 1.3 + 40 of 40 ms. */
const two = (limit = 40, rx2: Device['sampling'] = ZOH(25)) => withSignal(fixture({ 'RX-1': ZOH(200), 'RX-2': rx2 }), { latencyMs: 20, endToEndMs: limit });
const draft = (change: Partial<FixDraft>): FixDraft => ({ ...newFix(two(), { ref: LATE }), ...change });
const options = (p: Project, ref = LATE) => optionsFor(p, diagnose(p, ref).result!, ref);
const applied = (p: Project, d: FixDraft): Project => {
  const out = applyFix(true, p, d, reviewFix(p, d).evidence);
  if (!('project' in out)) throw new Error(JSON.stringify(out));
  return out.project;
};
const jitter = (p: Project, ms: number) => setFrame(p, 'R-1-F1', { jitterMs: ms });

describe('two receivers of which one is late', () => {
  it('names the late one, and what takes the most of its delay', () => {
    const p = two();
    expect(unresolvedOf(deliveriesOf(p)).refs.map((x) => [x.ref, x.state])).toEqual([[LATE, 'late']]);
    expect(contributors(diagnose(p, LATE).result!).slice(0, 2).map((x) => [x.part, x.ms])).toEqual([['receive', 40], ['specified', 20]]);
    expect(decides(diagnose(p, LATE).result!)).toBe('Receiver sampling wait, 40.00 ms');
    // Neither of two equal terms governs alone.
    expect(decides(diagnose(two(40, ZOH(50)), LATE).result!)).toBe('Specified delay and Receiver sampling wait, 20.00 ms each');
    expect(problemsByStep(p, draft({ ref: REF }))[1][0].text).toContain('within its limit by estimate, so there is nothing to correct');
  });

  it('is offered the slowest rate that is enough, and is told that a faster frame does not help', () => {
    const { options: found, notes, constraint } = options(two());
    expect(found.map((o) => [o.id, o.set?.receiverHz])).toEqual([['receiver', '100']]);
    expect(constraint).toBeUndefined();
    expect(notes.join(' ')).toContain('A faster frame does not shorten this delay');
    expect(notes.join(' ')).toContain('Another frame ID cannot be judged yet');
  });

  it('gives a preview that is what comes out, and leaves the other receiver, the limit and the project alone', () => {
    const p = two();
    const before = JSON.stringify(p);
    const d = draft({ receiverHz: '100' });
    const r = reviewFix(p, d);
    expect(r.blocking).toEqual([]);
    expect(r.changes).toEqual([{ record: 'RX-2', field: 'Sampling rate', before: '25 Hz', after: '100 Hz' }]);
    const after = applied(p, d);
    expect(JSON.stringify(p)).toBe(before);
    expect([after.signals, after.realizations]).toEqual([p.signals, p.realizations]);
    expect(after.devices.filter((x) => x.id !== 'RX-2')).toEqual(p.devices.filter((x) => x.id !== 'RX-2'));
    const fresh = new Map(receiverDelays(timingPaths(after)).map((x) => [refKey(refOf(x)), x]));
    const { paths, loads } = impactOf(p, d);
    expect(paths.map((x) => x.ref.receiver)).toEqual(['RX-1', 'RX-2']);
    for (const x of paths) { const y = fresh.get(refKey(x.ref))!; expect([y.status, y.knownMs, y.marginMs, y.late]).toEqual([x.after!.status, x.after!.knownMs, x.after!.marginMs, x.after!.late]); }
    expect(loads.map((l) => [l.bus.name, l.after.pct])).toEqual([['CAN-A', busLoad(after, after.buses[0]).pct]]);
    expect(unresolvedOf(deliveriesOf(after)).refs).toEqual([]);
  });

  it('does not call an estimate within the limit verified', () => {
    const said = standing(reviewFix(two(), draft({ receiverHz: '100' })).after);
    expect(said).toMatch(/^Estimated: /);
    expect(said).toContain('This is an estimate, not verified: ');
    expect(standing(reviewFix(prioritised(two()), draft({ receiverHz: '100' })).after)).toMatch(/^Verified: /);
  });

  it('keeps what stays late in sight, and says when a change does not help', () => {
    const p = two(24, ZOH(25));
    const r = reviewFix(p, draft({ receiverHz: '1000' }));
    expect(r.after!.late).toBe(false);
    expect(r.remaining.join(' ')).toContain('to RX-1 on CAN-A');
    expect(reviewFix(two(), draft({ address: '0x50' })).words[0]).toBe('The delay to RX-2 does not get shorter by this.');
  });
});

describe('what is missing', () => {
  it('names a receiver rate that is not set, with where to set it, before anything is tried', () => {
    const p = two(40, ZOH());
    const x = diagnose(p, LATE);
    expect(x.missing).toMatchObject([{ text: 'Receiver sample rate: Not configured.', edit: { to: 'devices', param: 'RX-2' } }]);
    expect(problemsByStep(p, draft({}))[1][0].text).toContain('Set it first');
    expect(standing(x.result)).toMatch(/^Unassessed, incomplete/);
    expect(unresolvedOf(deliveriesOf(p)).refs.map((y) => y.state)).toEqual(['incomplete']);
  });

  it('leads an invalid jitter to the frame that has it, also another one on the bus', () => {
    const p = jitter(two(), -5);
    const x = diagnose(p, LATE);
    expect(x.result).toBeUndefined();
    expect(x.missing).toHaveLength(1);
    expect(x.missing[0].text).toMatch(/^Invalid input: .*jitter/);
    expect(x.missing[0].edit).toMatchObject({ to: 'messages', target: { realization: 'R-1', frame: 'R-1-F1' } });
    expect(problemsByStep(p, draft({ receiverHz: '100' }))[1]).toHaveLength(1);
    expect('project' in applyFix(true, p, draft({ receiverHz: '100' }), undefined)).toBe(false);
    // Both receivers wait for it.
    expect(unresolvedOf(deliveriesOf(p)).refs).toHaveLength(2);
  });

  it('says so when the path is gone or has no limit', () => {
    const p = two();
    expect(diagnose({ ...p, realizations: p.realizations.slice(1) }, LATE).problem).toContain('not in the project any more');
    expect(diagnose(withSignal(p, { endToEndMs: undefined }), LATE).problem).toContain('no end-to-end limit');
  });
});

describe('the limit', () => {
  it('is kept by a delay that is exactly at it', () => {
    // 20 + 1.3 + 10 ms
    const p = two(31.3, ZOH(100));
    expect(diagnose(p, LATE).result!.late).toBe(false);
    expect(standing(diagnose(p, LATE).result)).toContain('31.3 ms of 31.3 ms, exactly at the limit.');
    expect(problemsByStep(p, draft({}))[1][0].text).toContain('nothing to correct');
    const { options: found } = options(two(31.3));
    expect(found[0].set!.receiverHz).toBe('100');
    expect(found[0].after.marginMs).toBe(0);
  });

  it('that nothing can keep is explained by the part that is in the way, and never raised', () => {
    const x = options(two(20));
    expect(x.options).toEqual([]);
    expect(x.constraint).toContain('The specified delay of [Calibrated Airspeed], 20 ms, and the transmission, 0.27 ms, take more than the limit of 20 ms.');
    expect(x.constraint).toContain('TX would have to be ready sooner');
    expect(options(two(21)).constraint).toContain('take 21.3 ms by estimate, more than the limit of 21 ms');
    expect(options(two(22)).constraint).toContain('leaves 0.7 ms for RX-2');
  });
});

describe('the order on the bus', () => {
  it('can mend a path where the frame ID decides it, with the smallest move that is enough', () => {
    const p = prioritised(two(41.3, ZOH(50)));
    const spread = { ...p, realizations: p.realizations.map((r, i) => ({ ...r, frames: r.frames.map((f) => ({ ...f, address: `0x${(0x200 - 0x10 * i).toString(16).toUpperCase()}` })) })) };
    const late = diagnose(spread, LATE).result!;
    const tight = withSignal(spread, { endToEndMs: late.knownMs!.worst - 0.01 });
    const order = options(tight).options.find((o) => o.id === 'order')!;
    // One place ahead changes nothing: the frame that is passed can still be under way.
    expect([order.set!.address, order.label]).toEqual(['0x1DF', 'The frame gets the ID 0x1DF, ahead of 2 more frames']);
    const d = draft({ ...order.set! });
    const after = applied(tight, d);
    expect(after.realizations[0].frames[0].address).toBe('0x1DF');
    expect(diagnose(after, LATE).result!.late).toBe(false);
    expect(diagnose(after, LATE).result!.knownMs).toEqual(order.after.knownMs);
  });

  it('refuses an ID that another frame has, or that the bus does not allow', () => {
    const p = prioritised(two());
    const at = (address: string) => problemsByStep(p, draft({ address }))[2].map((x) => x.text).join(' ');
    expect(at('0x104')).toContain('has this ID already');
    expect(at('0x105')).toContain('The frame has this ID already');
    expect(at('0xFFFF')).not.toBe('');
    expect(at('0x50')).toBe('');
  });
});

describe('an overloaded bus', () => {
  it('is what is in the way, and no receiver rate is offered', () => {
    const p = overloaded(two());
    const x = options(p);
    expect(x.options.some((o) => o.id === 'receiver')).toBe(false);
    expect(x.notes.join(' ')).toContain('does not matter while the bus holds the frame up');
    expect(x.constraint).toContain('of its capacity');
  });

  it('that a candidate would cause keeps that candidate from being used', () => {
    // Interpolation waits for one more frame, so a faster frame does help here, but the bus has no room for it.
    const base = two(60, { method: 'interp', rateHz: 200 });
    const p = { ...base, buses: base.buses.map((b) => ({ ...b, loadLimitPct: 9.9 })) };
    const now = diagnose(p, LATE).result!;
    const tight = withSignal(p, { endToEndMs: now.knownMs!.worst - 8 });
    const frame = options(tight).options.find((o) => o.id === 'frame')!;
    expect(frame.frameHz).toBe(100);
    expect(frame.blocking.join(' ')).toContain('over its 9.9% load limit');
  });
});

describe('the draft', () => {
  it('is reviewed once for each version of the project', () => {
    const [p, d] = [two(), draft({ receiverHz: '100' })];
    expect(reviewFix(p, d)).toBe(reviewFix(p, d));
    const later = withSignal(p, { endToEndMs: 30 });
    expect(reviewFix(later, d).after!.limitMs).toBe(30);
    expect(reviewFix(later, { ...d, receiverHz: '200' }).changes[0].after).toBe('200 Hz');
  });

  it('asks for a delivery, for a change, and for one that is a change', () => {
    const p = two();
    expect(problemsByStep(p, newFix(p))[1][0].text).toBe('Choose a delivery.');
    expect(problemsByStep(p, draft({}))[2][0].text).toContain('Nothing changes yet');
    for (const receiverHz of ['0', '-1', 'x']) expect(problemsByStep(p, draft({ receiverHz }))[2][0].text).toBe('Enter a rate above zero, in Hz.');
    expect(problemsByStep(p, draft({ receiverHz: '25' }))[2][0].text).toContain('reads at 25 Hz already');
    expect(problemsByStep(p, draft({ method: 'zoh' }))[2][0].text).toContain('uses this method already');
    expect(isChosen(draft({}))).toBe(false);
  });

  it('follows a signal that was replaced, and is not applied to another version', () => {
    const p = two();
    const q = { ...p, signals: [{ ...p.signals[0], retiredBy: 'ICD-SIG-9000' }, { ...p.signals[0], id: 'ICD-SIG-9000' }] };
    expect(rebaseFix(q, draft({})).draft.ref!.signal).toBe('ICD-SIG-9000');
    expect('project' in applyFix(false, p, draft({ receiverHz: '100' }))).toBe(false);
  });

  it('goes on to the next open delivery, round to the first', () => {
    const p = two(24);
    const all = deliveriesOf(p);
    expect(unresolvedOf(all).refs).toHaveLength(2);
    expect(nextUnresolved(all, REF)!.ref).toEqual(LATE);
    expect(nextUnresolved(all, LATE)!.ref).toEqual(REF);
    expect(nextUnresolved(deliveriesOf(two()), LATE)).toBeUndefined();
    expect(CAS).toBe(LATE.signal);
  });
});
