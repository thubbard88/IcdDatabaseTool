import { describe, expect, it } from 'vitest';
import { applyRate, candidateOf, delayWords, impactOf, newRate, placesOf, problemsByStep, rateIsIn, rebaseRate, reviewRate, type RateDraft } from '../src/webview/lib/changeRate';
import { busLoad } from '../src/webview/lib/busLoad';
import { receiverDelays } from '../src/webview/lib/endToEndDelay';
import { runChecks } from '../src/webview/lib/checks';
import { timingPaths } from '../src/webview/lib/timing';
import { refKey, refOf } from '../src/webview/lib/timingSelection';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';
import { CAS, REF } from './timingFixture';
import { CAN, ETH, OTHER, shared } from './rateFixture';

/* Issue #139: the rate a signal needs and the rate a frame is sent at are two choices. */

const draft = (change: Partial<RateDraft>): RateDraft => ({ ...newRate(sampleProject(), { signal: CAS, ref: REF, rateHz: 100 }), ...change });
const rates = (p: Project) => Object.fromEntries(p.realizations.flatMap((r) => r.frames.map((f) => [f.id, f.rateHz])));
const applied = (p: Project, d: RateDraft): Project => {
  const accepted = reviewRate(p, d).evidence;
  const out = applyRate(true, p, d, accepted);
  if (!('project' in out)) throw new Error(JSON.stringify(out));
  return out.project;
};
/** Every figure the preview gives, against one worked out afresh from the project that was applied. */
function agrees(p: Project, d: RateDraft, after: Project, idNow = d.signalId) {
  const fresh = new Map(receiverDelays(timingPaths(after)).map((r) => [refKey(refOf(r)), r]));
  const { paths, loads } = impactOf(p, d);
  expect(paths.length).toBeGreaterThan(0);
  for (const x of paths) {
    const r = fresh.get(refKey({ ...x.ref, signal: x.ref.signal === d.signalId ? idNow : x.ref.signal }))!;
    expect([r.status, r.knownMs, r.marginMs, r.late, r.error?.worst]).toEqual([x.after!.status, x.after!.knownMs, x.after!.marginMs, x.after!.late, x.after!.error?.worst]);
  }
  for (const l of loads) expect(busLoad(after, after.buses.find((b) => b.name === l.bus.name)!).pct).toBe(l.after.pct);
}

describe('50 to 100 Hz', () => {
  it('on a shared frame changes that frame only, and the preview is what comes out', () => {
    const p = shared();
    const before = JSON.stringify(p);
    const d = draft({ frames: { [CAN]: null } });
    expect(placesOf(p, CAS).places.map((x) => [x.frame.id, x.others.map((s) => s.id), x.receivers])).toEqual([[CAN, [OTHER], ['RX-1', 'RX-2']], [ETH, [OTHER], ['RX-3']]]);
    const after = applied(p, d);
    expect(rates(after)).toEqual({ ...rates(p), [CAN]: 100 });
    expect(after.signals).toEqual(p.signals);
    agrees(p, d, after);
    // The other signal in the frame is in the comparison too.
    expect(impactOf(p, d).paths.filter((x) => x.ref.signal === OTHER).map((x) => x.ref.receiver)).toEqual(['RX-1', 'RX-2']);
    expect(impactOf(p, d).loads.map((l) => l.bus.name)).toEqual(['CAN-A']);
    expect(JSON.stringify(p)).toBe(before);
  });

  it('says that a faster frame does not shorten the delay, and names what would', () => {
    const p = shared();
    const d = draft({ frames: { [CAN]: null } });
    const own = impactOf(p, d).paths.filter((x) => x.ref.signal === CAS && x.ref.frame === CAN);
    for (const x of own) expect(x.after!.knownMs!.worst).toBeCloseTo(x.before!.knownMs!.worst, 9);
    const words = delayWords(impactOf(p, d), d).join(' ');
    expect(words).toContain('does not shorten the end-to-end delay to RX-1 on CAN-A and RX-2 on CAN-A');
    expect(words).toContain('What can shorten it is a receiver that reads more often.');
    expect(words).not.toContain('stays over it');
    const tight = shared({ endToEndMs: 20 });
    expect(delayWords(impactOf(tight, d), d).join(' ')).toContain('is over the end-to-end limit now, and stays over it');
    expect(words).toContain('The time between the values that RX-1 on CAN-A and RX-2 on CAN-A use changes');
  });

  it('takes the second realization on its own bus, at a rate of its own', () => {
    const p = shared();
    const d = draft({ frames: { [CAN]: null, [ETH]: '200' } });
    const after = applied(p, d);
    expect(rates(after)).toEqual({ ...rates(p), [CAN]: 100, [ETH]: 200 });
    expect(impactOf(p, d).loads.map((l) => l.bus.name)).toEqual(['CAN-A', 'ETH-AV1']);
    agrees(p, d, after);
    expect(rates(applied(p, draft({ frames: { [ETH]: null } })))).toEqual({ ...rates(p), [ETH]: 100 });
  });
});

describe('a schedule the bus cannot carry', () => {
  it.each([['over 100%', '4000', /would need [\d.]+% of its capacity/], ['over its load limit', '1700', /over its 50% load limit/]])('%s is refused', (_, rate, why) => {
    const p = shared();
    const d = draft({ rate, frames: { [CAN]: null } });
    const r = reviewRate(p, d);
    expect(r.blocking.map((b) => b.problem.text).join(' ')).toMatch(why);
    expect(problemsByStep(p, d)[3].length).toBeGreaterThan(0);
    expect('project' in applyRate(true, p, d, r.evidence)).toBe(false);
  });

  it('and so is a rate that another signal in the frame needs more of', () => {
    const p = shared({ latencyMs: 200, endToEndMs: 500 });
    const d = draft({ rate: '20', frames: { [CAN]: null } });
    expect(problemsByStep(p, d)[3].map((x) => x.text).join(' ')).toContain('[Static_Pressure] needs 25 Hz and would be sent at 20 Hz.');
  });
});

describe('only the rate that the signal needs', () => {
  it('leaves every frame as it is, and shows the paths that are now too slow', () => {
    const p = shared();
    const d = draft({ requirement: true });
    const r = reviewRate(p, d);
    expect(r.blocking).toEqual([]);
    expect(r.impact.loads).toEqual([]);
    expect(r.added.filter((x) => x.finding.rule === 'rate').map((x) => x.finding.text).join(' ')).toContain('slower than the 100 Hz it needs');
    const after = applied(p, d);
    expect(after.realizations).toEqual(p.realizations);
    expect(after.signals.find((s) => s.id === CAS)!.rateHz).toBe(100);
    expect(after.signals.find((s) => s.id === OTHER)).toEqual(p.signals.find((s) => s.id === OTHER));
    expect(rateIsIn(after, d)).toBe(true);
    expect(rateIsIn(p, d)).toBe(false);
  });

  it('gives a signal in a baseline a new ID, and says which, with the same figures', () => {
    const p = sampleProject();
    const own = placesOf(p, CAS).places;
    const d = draft({ requirement: true, ref: undefined, frames: { [own[0].frame.id]: null } });
    const r = reviewRate(p, d);
    expect(r.newId).toBeTruthy();
    const after = applied(p, d);
    expect(rates(after)).toEqual({ ...rates(p), [own[0].frame.id]: 100 });
    expect(after.signals.find((s) => s.id === CAS)).toMatchObject({ rateHz: 50, retiredBy: r.newId });
    expect(after.signals.find((s) => s.id === r.newId)!.rateHz).toBe(100);
    expect(rateIsIn(after, d)).toBe(true);
    agrees(p, d, after, r.newId);
    // What the review adds and resolves is what Checks says afterwards, but for the ID.
    const texts = (q: Project) => runChecks(q).findings.filter((f) => f.rule === 'rate').length;
    expect(texts(after) - texts(p)).toBe(r.added.filter((x) => x.finding.rule === 'rate').length - r.resolved.filter((f) => f.rule === 'rate').length);
  });

  it('has nothing to change on a signal that is sent on change', () => {
    const p = shared({ onChange: true, rateHz: undefined });
    expect(problemsByStep(p, draft({ requirement: true }))[1].map((x) => x.text).join(' ')).toContain('sent on change');
    expect(problemsByStep(p, draft({ frames: { [CAN]: null } }))[1]).toEqual([]);
  });
});

describe('what is missing', () => {
  it('asks for a signal, a rate and something to change, one step at a time', () => {
    const p = shared();
    expect(problemsByStep(p, newRate(p))[1].map((x) => x.field)).toEqual(['signal', 'rate']);
    for (const rate of ['0', '-5', 'fast', '']) expect(problemsByStep(p, draft({ rate }))[1].map((x) => x.field)).toEqual(['rate']);
    expect(problemsByStep(p, draft({}))[2][0].text).toContain('Nothing changes yet');
    expect(problemsByStep(p, draft({ frames: { [CAN]: '50' } }))[2][0].text).toContain('sent at 50 Hz already');
    expect(problemsByStep(p, draft({ rate: '50', requirement: true }))[1][0].text).toContain('needs 50 Hz already');
  });

  it('says that a delay without a receiver rate is not known, and does not call it zero', () => {
    const p = shared();
    const bare = { ...p, devices: p.devices.map((d) => (d.id === 'RX-2' ? { ...d, sampling: undefined } : d)) };
    const { cautions } = impactOf(bare, draft({ frames: { [CAN]: null } }));
    expect(cautions.join(' ')).toContain('Analysis incomplete');
  });

  it('calls a delay from an estimated bus time not proven', () => {
    expect(impactOf(shared(), draft({ frames: { [CAN]: null } })).cautions.join(' ')).toContain('not proven');
  });

  it('works with a signal in no frame', () => {
    const p = shared();
    const alone = { ...p, messages: p.messages.map((m) => ({ ...m, signalIds: [] })) };
    expect(placesOf(alone, CAS)).toEqual({ places: [], unclear: [] });
    expect(candidateOf(alone, draft({ requirement: true })).signals.find((s) => s.id === CAS)!.rateHz).toBe(100);
    expect(reviewRate(alone, draft({ requirement: true })).blocking).toEqual([]);
  });
});

describe('a project that changed meanwhile', () => {
  it('leaves out a frame that is gone, follows a signal that was replaced, and will not apply to the old one', () => {
    const p = shared();
    const d = draft({ frames: { [CAN]: null, [ETH]: null } });
    const less = { ...p, realizations: p.realizations.filter((r) => r.id !== 'R-CAS-ETH') };
    const { draft: moved, notes } = rebaseRate(less, d);
    expect(moved.frames).toEqual({ [CAN]: null });
    expect(notes[0]).toContain(ETH);
    expect('project' in applyRate(false, p, d, reviewRate(p, d).evidence)).toBe(false);

    const s = sampleProject();
    const after = applied(s, draft({ requirement: true, ref: undefined }));
    const follow = rebaseRate(after, draft({}));
    expect(follow.draft.signalId).toBe(after.signals.find((x) => x.id === CAS)!.retiredBy);
    expect(follow.draft.ref!.signal).toBe(follow.draft.signalId);
  });
});
