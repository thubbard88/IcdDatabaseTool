// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { changeSetOf, setFromText, setToText, withChangeSet, type ChangeSet } from '../src/core/changeSet';
import { contentSum } from '../src/core/contentSum';
import { commitChanges, pendingChanges } from '../src/core/changes';
import { changeId } from '../src/core/diff';
import { kept } from '../src/core/stored/records';
import type { StoredProject } from '../src/core/stored/storedProject';
import { sameObjects } from '../src/storage/sameObjects';
import { sampleProject } from '../src/webview/model/sample';
import { releasable } from './releaseFixture';

/* Issue #388: what the page sends in the place of the whole project, and that it is never put on another one than it was made from. */

type Obj = Record<string, any>;
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
/** Numbers that are the same each time for the same seed. */
function dice(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const [SAMPLE, SMALL] = [sampleProject(), releasable()].map((p) => clone(kept(p)));
const COMMITTED = clone(kept(((p) => commitChanges(p, pendingChanges(p).map(changeId), { message: 'one', author: 'me', date: '2026-01-01T00:00:00Z' }))({ ...releasable(), signals: releasable().signals.map((s, i) => (i ? s : { ...s, description: 'other' })) })));

/** Some changes anywhere in a project: words, new, removed and moved records, values that come and go, in the committed design too. */
function changed(p: StoredProject, next: () => number): StoredProject {
  const out = clone(p) as Obj;
  const one = <T,>(xs: T[]): T => xs[Math.floor(next() * xs.length)];
  for (let n = 1 + Math.floor(next() * 5); n > 0; n--) {
    const design: Obj = next() < 0.3 ? out.committed : out;
    const lists = Object.keys(design).filter((k) => Array.isArray(design[k]) && design[k].length && typeof design[k][0] === 'object');
    const k = one(lists);
    const list = design[k] as Obj[];
    const i = Math.floor(next() * list.length);
    const what = next();
    if (what < 0.35) list[i] = { ...list[i], note: `n${next()}`, deep: [{ id: 'a', x: next() }, next()] };
    else if (what < 0.45) list.splice(i, 1);
    else if (what < 0.6) list.splice(i, 0, { ...clone(list[i]), id: `new ${next()}`, name: `new ${next()}` });
    else if (what < 0.7) list.splice(Math.floor(next() * list.length), 0, ...list.splice(i, 1));
    else if (what < 0.75) design[k] = [];
    else if (what < 0.8) list.reverse();
    else if (what < 0.85) out.commitDraft = { message: `m${next()}` };
    else if (what < 0.9) delete out.commitDraft;
    else if (what < 0.95) list.push(clone(list[i]));
    else { const key = Object.keys(list[i]).pop()!; delete list[i][key]; }
  }
  return out as StoredProject;
}
const sent = (a: object, b: object, base = 'r1'): ChangeSet | undefined => { const set = changeSetOf(a, b, base); return set && setFromText(setToText(set)); };
const made = <P extends object>(a: P, set: ChangeSet, base = 'r1') => { const got = withChangeSet(a, base, set); if ('misfit' in got) throw new Error(got.misfit); return got.made; };
const plain = (p: object) => { const { lastChanged: _marks, ...rest } = clone(p) as Obj; return rest; };

describe('a change set', () => {
  it('gives the project back exactly, the order of the lists too, whatever was changed', () => {
    let sets = 0;
    for (let seed = 1; seed <= 600; seed++) {
      const next = dice(seed);
      const before = [SAMPLE, SMALL, COMMITTED][seed % 3];
      const after = changed(before, next);
      const set = sent(before, after);
      if (!set) continue;
      sets += 1;
      const was = JSON.stringify(before);
      expect(plain(made(clone(before), set)), `seed ${seed}`).toEqual(plain(after));
      expect(JSON.stringify(before)).toBe(was);
    }
    expect(sets).toBeGreaterThan(500);
  });

  it('is small, names the field, and leaves every other object as it is', () => {
    const after = { ...SAMPLE, signals: SAMPLE.signals.map((s, i) => (i === 3 ? { ...s, description: 'mine' } : s)) };
    const set = sent(SAMPLE, after)!;
    expect(set).toMatchObject({ v: 1, base: 'r1', records: [{ at: ['signals', SAMPLE.signals[3].id], d: { o: { description: { v: 'mine' } } } }] });
    expect(set.order).toBeUndefined();
    const got = made(SAMPLE, set);
    expect(got.signals.filter((s, i) => s !== SAMPLE.signals[i]).map((s) => s.description)).toEqual(['mine']);
    expect([got.messages, got.definitions, got.committed, got.history].map((x, i) => x === [SAMPLE.messages, SAMPLE.definitions, SAMPLE.committed, SAMPLE.history][i])).toEqual([true, true, true, true]);
  });

  it('says of a record that is taken out only that, and where new ones stand', () => {
    const [a, b, ...rest] = SAMPLE.signals;
    const set = sent(SAMPLE, { ...SAMPLE, signals: [b, { ...a, id: 'ICD-SIG-9999' }, ...rest] })!;
    expect(set.records.map((r) => [r.at[1], 'gone' in r, 'v' in r])).toEqual([['ICD-SIG-9999', false, true], [a.id, true, false]]);
    expect(set.order).toEqual({ signals: { l: [[1, 1], { v: 'ICD-SIG-9999' }, [2, rest.length]] } });
  });

  it('holds nothing when nothing differs, and says nothing of who changed what', () => {
    expect(sent(SAMPLE, SAMPLE)).toMatchObject({ records: [] });
    expect(sent(SAMPLE, { ...SAMPLE, lastChanged: { 'signals/x': { by: 'Somebody Else', at: 'now' } } })).toMatchObject({ records: [] });
    expect(made<StoredProject>({ ...SAMPLE, lastChanged: { x: { by: 'me', at: 'then' } } }, sent(SAMPLE, SAMPLE)!).lastChanged).toEqual({ x: { by: 'me', at: 'then' } });
  });

  it('keeps a number that JSON does not know', () => {
    const after = { ...SAMPLE, signals: SAMPLE.signals.map((s, i) => (i ? s : { ...s, max: Number.NaN })) };
    expect(made(SAMPLE, sent(SAMPLE, after)!).signals[0].max).toBeNaN();
  });

  it('is not made for an import, nor of a project in another form', () => {
    const many = { ...SAMPLE, signals: Array.from({ length: 5000 }, (_, i) => ({ ...SAMPLE.signals[0], id: `ICD-SIG-${10000 + i}` })) };
    expect(changeSetOf(SAMPLE, many, 'r1')).toBeUndefined();
    const { definitions: _d, ...other } = SAMPLE;
    expect(changeSetOf(SAMPLE, other, 'r1')).toBeUndefined();
  });
});

describe('a set that does not fit', () => {
  const after = { ...SAMPLE, signals: SAMPLE.signals.slice(1).map((s, i) => (i ? s : { ...s, description: 'mine' })) };
  const set = sent(SAMPLE, after)!;
  const wrong = (before: object, s: ChangeSet = set, base = 'r1') => { const got = withChangeSet(before, base, s); return 'misfit' in got ? got.misfit : 'it was used'; };

  it('is found out by its version, its base, a record that is another one, and the sum of the whole', () => {
    expect(wrong(SAMPLE)).toBe('it was used');
    expect(wrong(SAMPLE, { ...set, v: 2 as 1 })).toMatch('version');
    expect(wrong(SAMPLE, set, 'r2')).toMatch('revision');
    expect(wrong({ ...SAMPLE, signals: SAMPLE.signals.map((s, i) => (i === 1 ? { ...s, description: 'theirs' } : s)) })).toMatch('is another one');
    // A record that the set says nothing of.
    expect(wrong({ ...SAMPLE, signals: SAMPLE.signals.map((s, i) => (i === 4 ? { ...s, description: 'theirs' } : s)) })).toMatch('sum of the whole');
    expect(wrong({ ...SAMPLE, signals: [...SAMPLE.signals].reverse() })).not.toBe('it was used');
    expect(wrong(SAMPLE, { ...set, whole: set.whole + 1 })).toMatch('sum of the whole');
    expect(wrong(after)).not.toBe('it was used');
    expect(wrong({})).not.toBe('it was used');
  });

  it('is found out whatever is wrong in it, by dice', () => {
    for (let seed = 1; seed <= 400; seed++) {
      const next = dice(seed);
      const [before, to] = [SMALL, changed(SMALL, next)];
      const other = changed(before, next);
      const s = sent(before, to);
      if (!s || JSON.stringify(plain(other)) === JSON.stringify(plain(before))) continue;
      const got = withChangeSet(other, 'r1', s);
      // On another project it may only give what was meant, as when both made the same edit.
      if ('made' in got) expect(plain(got.made), `seed ${seed}`).toEqual(plain(to));
      const bad = clone(s) as Obj;
      if (bad.records.length) { bad.records.splice(Math.floor(next() * bad.records.length), 1); const less = withChangeSet(before, 'r1', bad as ChangeSet); if ('made' in less) expect(plain(less.made)).toEqual(plain(to)); }
    }
  });

  it('is no set when it is not the text of one', () => {
    expect([setFromText(''), setFromText('{"v":1}'), setFromText('[1')]).toEqual([undefined, undefined, undefined]);
  });
});

describe('the sum of a project', () => {
  it('goes by what it holds, and not by the order of keys', () => {
    expect(contentSum(clone(SAMPLE))).toBe(contentSum(SAMPLE));
    expect(contentSum({ a: 1, b: [1, 2], c: undefined })).toBe(contentSum({ b: [1, 2], a: 1 }));
    const all = [{ a: 1 }, { a: '1' }, { a: null }, { a: true }, { b: 1 }, { a: [1] }, { a: [1, 1] }, { a: [[1], 1] }, { a: [] }, { a: {} }, {}, { a: 1, b: 2 }, { a: 2, b: 1 }, { a: '' }, [1, 2], [2, 1], Number.NaN, 0, '', 'ab', 'ba'];
    expect(new Set(all.map(contentSum)).size).toBe(all.length);
  });
});

describe('what is read again', () => {
  it('has the objects of before for all that is the same', () => {
    const { open, close } = sameObjects();
    const first = open(clone(SAMPLE));
    const next = open(clone({ ...SAMPLE, signals: SAMPLE.signals.map((s, i) => (i ? s : { ...s, description: 'theirs' })) }));
    expect(next.signals.map((s, i) => s === first.signals[i])).toEqual(SAMPLE.signals.map((_, i) => i !== 0));
    expect([next.signals[0].description, next.committed === first.committed || next.committed.signals === first.committed.signals]).toEqual(['theirs', true]);
    const mine = { ...next, signals: next.signals.slice(1) };
    close(mine);
    expect(open(clone(kept(mine))).signals[0]).toBe(mine.signals[0]);
  });
});
