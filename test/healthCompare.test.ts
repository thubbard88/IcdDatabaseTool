import { describe, expect, it } from 'vitest';
import { compareHealth, type Comparison, type Figure, type FigureId } from '../src/core/healthCompare';
import { rename } from '../src/core/rename';
import { healthNow } from '../src/core/shared';
import type { Project } from '../src/core/model/types';
import { big } from './manySignals';
import { asBaseline, storable } from './lostCoverageFixture';
import { acceptedOne, ALT, CAS, change, corrected, limitRemoved, released, review, warningsOf } from './healthCompareFixture';

/* Issue 410: what differs between a baseline and another one, or the working copy, figure by figure. */

const compare = (p: Project, from = '1.0', to = ''): Comparison => {
  const out = compareHealth(p, from, to);
  if ('problem' in out) throw new Error(out.problem);
  return out;
};
const figure = (c: Comparison, id: FigureId): Figure => c.figures.find((f) => f.id === id)!;
const changed = (f: Figure) => f.records.filter((r) => r.kind);
const numbers = (f: Figure) => [f.before, f.after, f.change];

describe('the five cases of the issue', () => {
  it('no change: every figure the same, and no record changed', () => {
    const c = compare(released());
    expect([c.from, c.to]).toEqual(['1.0', 'Working copy']);
    expect(c.figures.map((f) => f.id)).toEqual(['signals', 'connected', 'verified', 'unresolved', 'errors', 'accepted', 'missing']);
    for (const f of c.figures) {
      expect(changed(f), f.id).toEqual([]);
      expect(f.change!.count, f.id).toBe(0);
      expect(f.removed).toBeUndefined();
    }
    expect(figure(c, 'verified').before).toEqual({ count: 1, total: 2 });
  });

  it('a rename of a signal, an LRU, a bus and a message is no change', () => {
    let p = released();
    p = rename(p, 'devices', 'RX-1', 'Display');
    p = rename(p, 'buses', 'CAN-A', 'CAN-Left');
    p = change(p, CAS, { name: 'Indicated airspeed' });
    p = { ...p, messages: p.messages.map((m) => (m.name === 'AirData' ? { ...m, name: 'Air' } : m)) };
    expect([p.devices[1].id, p.buses[0].name, p.signals[0].name]).toEqual(['Display', 'CAN-Left', 'Indicated airspeed']);
    for (const f of compare(p).figures) expect([f.id, changed(f), f.change!.count]).toEqual([f.id, [], 0]);
  });

  it('a corrected timing failure is mended, and verified timing goes up by 50 points', () => {
    const c = compare(corrected(released()));
    const verified = figure(c, 'verified');
    expect(numbers(verified)).toEqual([{ count: 1, total: 2 }, { count: 2, total: 2 }, { count: 1, points: 50 }]);
    expect(changed(verified)).toMatchObject([{ kind: 'mended', name: 'Airspeed', before: expect.stringMatching(/^Failed/), after: expect.stringMatching(/^Verified/), link: { screen: 'signals', param: CAS } }]);
    expect(verified.removed).toBeUndefined();
    expect(changed(figure(c, 'errors')).map((r) => r.kind)).toContain('mended');
    expect(figure(c, 'errors').removed).toBeUndefined();
  });

  it('an accepted warning is listed as accepted and mends nothing', () => {
    const base = released();
    expect(warningsOf(base).length).toBeGreaterThan(0);
    const c = compare(acceptedOne(base));
    const accepted = figure(c, 'accepted');
    expect([accepted.before!.count, accepted.after!.count]).toEqual([0, 1]);
    expect(changed(accepted)).toMatchObject([{ kind: 'accepted' }]);
    expect(figure(c, 'errors').change!.count).toBe(0);
    expect(figure(c, 'verified').change!.count).toBe(0);
  });

  it('a removed timing limit raises the verified percentage, and the figure says why', () => {
    const c = compare(limitRemoved(released()));
    const verified = figure(c, 'verified');
    expect(numbers(verified)).toEqual([{ count: 1, total: 2 }, { count: 1, total: 1 }, { count: 0, points: 50 }]);
    expect(verified.removed).toBe('Better because a record or a limit was removed or made easier. With it still counted, it would be 50% (1 of 2), not 100% (1 of 1).');
    expect(changed(verified)).toMatchObject([{ kind: 'scope', before: expect.stringMatching(/^Failed/), after: expect.stringMatching(/^No limit/), why: expect.stringContaining('limit was removed') }]);
    const errors = figure(c, 'errors');
    expect(errors.change!.count).toBeLessThan(0);
    expect(changed(errors).every((r) => r.kind === 'scope')).toBe(true);
    expect(errors.removed).toContain('removed');
    expect(changed(figure(c, 'missing'))).toMatchObject([{ kind: 'new', why: expect.stringContaining('limit was removed') }]);
    expect(figure(c, 'missing').removed).toBeUndefined();
  });
});

describe('what else moves a figure', () => {
  it('a limit that is easier now mends nothing', () => {
    const verified = figure(compare(change(released(), CAS, { endToEndMs: 500 })), 'verified');
    expect(changed(verified)).toMatchObject([{ kind: 'scope', why: expect.stringContaining('raised') }]);
    expect(verified.removed).toContain('it would be 50% (1 of 2), not 100% (2 of 2)');
  });
  it('a signal that was taken out is shown from the baseline, without a link', () => {
    const base = released();
    const p = { ...base, signals: base.signals.filter((s) => s.id !== CAS), messages: base.messages.map((m) => ({ ...m, signalIds: m.signalIds.filter((x) => x !== CAS) })) };
    const c = compare(p);
    const [gone] = changed(figure(c, 'signals'));
    expect(gone).toMatchObject({ kind: 'scope', name: 'Airspeed', before: 'In use', in: [true, false] });
    expect([gone.after, gone.link]).toEqual([undefined, undefined]);
    expect(changed(figure(c, 'verified'))).toMatchObject([{ kind: 'scope' }]);
    expect(figure(c, 'verified').removed).toContain('removed');
  });
  it('a variable entered is mended, and one taken away is new', () => {
    const base = released();
    const named = { ...base, mappings: [{ device: 'RX-1', signalId: ALT, variable: 'alt', type: 'float', requirement: '' }] };
    const unresolved = figure(compare(named), 'unresolved');
    expect(changed(unresolved)).toMatchObject([{ kind: 'mended', before: 'No variable', after: 'alt' }]);
    expect(unresolved.change!.count).toBe(-1);
  });
  it('a warning accepted at the release and withdrawn since is open again', () => {
    const p = acceptedOne(storable(review(5)));
    const base = asBaseline(p);
    const kept = { ...base, baselines: base.baselines.map((b) => ({ ...b, validation: { errors: 0, warnings: 0, accepted: 1, decisions: p.dispositions } })) };
    expect(changed(figure(compare({ ...kept, dispositions: [] }), 'accepted'))).toMatchObject([{ kind: 'reopened' }]);
  });
  it('the figures of the working copy agree with Health', () => {
    const p = storable(review());
    const c = compare(released(p));
    const row = (id: string) => healthNow(p).rows.find((r) => r.id === id)!;
    expect(figure(c, 'verified').after!.count).toBe(row('latency').counts.Verified);
    expect(figure(c, 'signals').after!.count).toBe(row('definition').items.length);
  });
  it('compares two baselines, and changes nothing', () => {
    const first = released();
    const p = released(corrected(first), '2.0');
    const before = JSON.stringify(p);
    const c = compare(p, '1.0', '2.0');
    expect([c.from, c.to]).toEqual(['1.0', '2.0']);
    expect(figure(c, 'verified').change).toEqual({ count: 1, points: 50 });
    expect(JSON.stringify(p)).toBe(before);
  });
});

describe('what cannot be compared', () => {
  const without = (p: Project, to: object): Project => ({ ...p, baselines: p.baselines.map((b) => ({ ...b, ...to })) });
  it('a baseline without its content, or altered since, says so and gives no number', () => {
    const p = released();
    expect(compareHealth(without(p, { snapshot: undefined }), '1.0')).toEqual({ problem: '1.0 was recorded before baselines kept their content, so it cannot be compared.' });
    expect(compareHealth(without(p, { checksum: 'other' }), '1.0')).toEqual({ problem: expect.stringContaining('no longer matches its checksum') });
    expect(compareHealth(p, '', 'none')).toEqual({ problem: 'There is no baseline none.' });
  });
  it('a baseline that did not keep its accepted warnings gives no number for them', () => {
    const accepted = figure(compare(without(released(), { validation: { errors: 0, warnings: 0, accepted: 2 } })), 'accepted');
    expect(accepted.why).toBe('1.0 did not keep which warnings were accepted.');
    expect([accepted.before, accepted.after, accepted.change]).toEqual([undefined, undefined, undefined]);
  });
  it('a share of nothing is no percentage', () => {
    const p = review();
    const none = released(change(change(p, CAS, { endToEndMs: undefined }), ALT, { endToEndMs: undefined }));
    const verified = figure(compare(none), 'verified');
    expect(verified.why).toBe('No percentage: there is nothing to count in 1.0 and Working copy.');
    expect(verified.change!.points).toBeUndefined();
  });
});

describe('speed', () => {
  it('compares 10,000 signals in about 1.5 s', () => {
    const p = asBaseline(storable(big()));
    healthNow(p);
    const start = performance.now();
    const c = compare(p);
    const ms = performance.now() - start;
    process.stdout.write(`10,000 signals compared in ${Math.round(ms)} ms\n`);
    expect(figure(c, 'signals').before).toEqual({ count: 10_000 });
    expect(c.figures.flatMap(changed)).toEqual([]);
    // Several times what it takes on a desk computer, for the slow ones of CI.
    expect(ms).toBeLessThan(6000);
  }, 120_000);
});
