import { describe, expect, it } from 'vitest';
import { inOrder } from '../src/storage/order';
import { designOf } from '../src/storage/migrate';
import { stored } from '../src/storage/names';
import { commitChanges, designAt, pendingChanges } from '../src/webview/lib/changes';
import { historyProblems, identityOf } from '../src/webview/lib/commits';
import { changeId } from '../src/webview/lib/diff';
import { sampleProject } from '../src/webview/model/sample';
import type { Project, Revision } from '../src/webview/model/types';

/** Numbers that look random and are the same every time. */
const dice = (seed: number) => () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const FIELDS = [0, 1, 2];
const wordsOf = (d: { signals: { description?: string }[] }) => FIELDS.map((i) => d.signals[i].description);
const small = (() => {
  const p = sampleProject();
  // Few records, so that many histories can be tried.
  const q = { ...p, signals: p.signals.slice(0, 3), messages: [], realizations: [], mappings: [], roles: {}, discreteLinks: [], connectors: [], devices: [], buses: [], baselines: [], commitDraft: '' } as Project;
  return { ...q, committed: designOf(stored(q)) };
})();

describe('commits made on Git branches that were merged, again and again', () => {
  it.each(Array.from({ length: 40 }, (_, i) => i + 1))('every version is what its committer left, however the merges were settled (%i)', (seed) => {
    const roll = dice(seed);
    const pick = <T,>(xs: T[]) => xs[Math.floor(roll() * xs.length)];
    const left = new Map<string, (string | undefined)[]>();
    /** Which commit wrote a text. */
    const by = new Map<string, string>();
    let n = 0;
    const commit = (p: Project): Project => {
      const [field, text] = [pick(FIELDS), `text ${++n}`];
      const next = { ...p, signals: p.signals.map((s, i) => (i === field ? { ...s, description: text } : s)) };
      const done = commitChanges(next, pendingChanges(next).map(changeId), { author: 'x', message: 'm', date: new Date(Date.UTC(2026, 0, 1 + Math.floor(roll() * 20))).toISOString() });
      left.set(identityOf(done.history[0]), wordsOf(done.committed as never));
      by.set(text, identityOf(done.history[0]));
      return done;
    };
    const merge = (a: Project, b: Project): Project => {
      const history = inOrder([...new Map([...a.history, ...b.history].map((r) => [identityOf(r), r])).values()].sort((x, y) => Number(!!y.id) - Number(!!x.id)));
      // The value of whoever has seen the other's, as Git does it. Where neither has, or both, whoever settles it may take either.
      const seen = (p: Project, text = '') => !by.has(text) || p.history.some((r) => identityOf(r) === by.get(text));
      const signals = a.signals.map((s, i) => {
        const [bHasA, aHasB] = [seen(b, s.description), seen(a, b.signals[i].description)];
        return (bHasA === aHasB ? roll() < 0.5 : aHasB) ? s : b.signals[i];
      });
      return { ...a, signals, committed: { ...a.committed, signals }, history };
    };
    const branches = [small, small, small];
    for (let i = 0; i < 22; i++) {
      const at = Math.floor(roll() * 3);
      branches[at] = roll() < 0.65 ? commit(branches[at]) : merge(branches[at], pick(branches));
    }
    for (const p of branches) {
      for (const r of p.history.filter((h) => left.has(identityOf(h)))) expect([r.rev, wordsOf(designAt(p, identityOf(r)) as never)]).toEqual([r.rev, left.get(identityOf(r))]);
      const at = new Map(p.history.map((r, i) => [identityOf(r), i]));
      p.history.forEach((r, i) => r.parents?.forEach((x) => expect(at.get(x)).toBeGreaterThan(i)));
      const own = p.history.filter((r) => r.parents);
      expect(inOrder([...own].reverse().concat(p.history.slice(own.length)))).toEqual(p.history);
      expect(historyProblems(p).filter((x) => !x.about.startsWith('settled/'))).toEqual([]);
    }
  });
});

describe('the order of commits', () => {
  const r = (id: string, parents: string[], date: string): Revision => ({ id: id.repeat(24), parents: parents.map((x) => x.repeat(24)), rev: 'r1', date } as Revision);
  it('is by what each was made on, then by date, then by ID, whatever order they come in', () => {
    const [a, b, c, d] = [r('a', [], '2026-01-05'), r('b', ['a'], '2026-01-01'), r('c', ['a'], '2026-01-02'), r('d', ['a'], '2026-01-02')];
    for (const mixed of [[a, b, c, d], [d, c, b, a], [b, d, a, c]]) expect(inOrder(mixed)).toEqual([d, c, b, a]);
  });
  it('leaves one line as it is, and what damage made impossible', () => {
    const line = [r('b', ['a'], '1'), r('a', [], '2')];
    expect(inOrder(line)).toBe(line);
    const circle = [r('a', ['b'], '1'), r('b', ['a'], '2')];
    expect(inOrder(circle)).toBe(circle);
  });
});
