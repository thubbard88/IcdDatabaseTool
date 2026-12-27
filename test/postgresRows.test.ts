// @vitest-environment node
import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { fromRows, partChanges, plain, positions, revisionOf, rowChanges, toParts, toRows, unstorable } from '../src/storage/postgresRows';
import type { Content } from '../src/core/stored/storedProject';
import { STEPS } from '../src/storage/postgresTables';
import { sampleProject } from '../src/webview/model/sample';

const there = (content: Content) => { const c = plain(content); return fromRows(toParts(c), toRows(c, {})); };

it('gives back what went in, whatever it is', () => {
  const p = sampleProject();
  expect(there({ ...p })).toEqual(plain(p));
  // An absent list and an empty one are different, and so is a collection of a wrong shape.
  for (const odd of [{}, { signals: [] }, { signals: 'x', roles: [1], buses: null }, { signals: [1, 'x', null, {}] }, { roles: { a: {} } }, { constructor: [1], people: [{ id: 'a' }] }]) expect(there(odd)).toEqual(odd);
  expect(there({ signals: [{ id: 'a', n: 1 }, { id: 'a', n: 2 }, { id: 'b' }, { id: 'a', n: 3 }] })).toEqual({ signals: [{ id: 'a', n: 1 }, { id: 'a', n: 2 }, { id: 'b' }, { id: 'a', n: 3 }] });
});

it('has one revision for one content, whichever part comes first', () => {
  expect(revisionOf({ a: 1, b: [2] })).toBe(revisionOf({ b: [2], a: 1 }));
  expect(new Set([{ a: 1 }, { a: '1' }, { b: 1 }, { a: [1] }, { a: 1, b: null }].map(revisionOf)).size).toBe(5);
});

it('keeps positions where it can, and always gives them in order', () => {
  expect(positions([undefined, undefined])).toEqual([0, 1]);
  expect(positions([undefined, 0, 1, 2])).toEqual([-1, 0, 1, 2]);
  expect(positions([0, undefined, undefined, 1])).toEqual([0, 1 / 3, 2 / 3, 1]);
  expect(positions([0, 1, undefined])).toEqual([0, 1, 2]);
  const many: (number | undefined)[][] = [[3, 2, 1], [5, 0, 1, 2], [0, undefined, 5e-324], [undefined, 4, undefined, 3, undefined], [1, 1, 1], []];
  for (const old of many) {
    const got = positions(old);
    expect(got).toHaveLength(old.length);
    got.forEach((x, i) => expect(Number.isFinite(x) && (i === 0 || x > got[i - 1])).toBe(true));
  }
  // The same gap, over and over.
  let row = [0, 1];
  for (let i = 0; i < 3000; i++) row = [row[0], ...positions([row[0], undefined, row[1]]).slice(1)].slice(0, 2);
  expect(row[1]).toBeGreaterThan(row[0]);
});

it('writes one row for a commit put in front, and none for what stays', () => {
  const p = plain(sampleProject());
  const before = toRows(p, {});
  const after = toRows({ ...p, history: [{ rev: 'r999', message: 'new' }, ...(p.history as unknown[])] }, before);
  const changes = Object.keys(after).map((t) => [t, rowChanges(before[t], after[t])] as const).filter(([, c]) => c.gone.length || c.put.length);
  expect(changes.map(([t, c]) => [t, c.gone.length, c.put.length])).toEqual([['history', 0, 1]]);
  expect(partChanges(toParts(p), toParts(p))).toEqual({ gone: [], put: [] });
});

it('finds text that the database cannot hold, and only that', () => {
  const name = (s: string) => unstorable(...(([c]) => [toParts(c), toRows(c, {})] as const)([{ signals: [{ id: 'S-1', name: s }] }] as Content[]));
  for (const bad of ['\0', 'a\\\0', '\ud800', 'x\udc00y']) expect(name(bad)).toBe('signals S-1');
  for (const good of ['°C ü 漢 😀', '\\u0000', '\\ud800', '\\\\u0000', '\n\t"\'']) expect(name(good)).toBeUndefined();
  expect(unstorable(toParts({ commitDraft: '\0' }), {})).toBe('commitDraft');
});

it('does not change a form of the tables that databases already have', () => {
  // When this fails, put the step back as it was, and add another one after it.
  expect(STEPS.map((s) => createHash('sha256').update(s).digest('hex').slice(0, 16))).toEqual(['d5db80bf2f3a179b', '23e766b1b403ecba', 'f8d226864e243aea', '69862c46549f8014']);
});
