// @vitest-environment node
import { expect, it } from 'vitest';
import { mergeProjects } from '../../src/core/commits';
import type { Project } from '../../src/core/model/types';
import { together } from '../../src/core/together';
import { flat, judge, placesOf, wrongIn } from './mergeJudge';
import { dice, edited, randomModel } from './mergePairs';

/** Issue #462, by the reviewer: a model that nobody meant never comes without a question. The judge is written from the page alone. */

/** Set PAIRS to look at more of them. 10,000 take about two minutes. */
const PAIRS = Number(process.env.PAIRS ?? 300);
const FROM = Number(process.env.FROM ?? 0);

it(`${PAIRS} pairs and sessions of three, each with up to four edits`, () => {
  const wrong: string[] = [];
  let [through, asked, order] = [0, 0, 0];
  for (let seed = FROM; seed < FROM + PAIRS; seed++) {
    const d = dice(seed + 1);
    const base = randomModel(d);
    expect([...wrongIn(base)]).toEqual([]);
    const most = d.pick([1, 1, 2, 4]);
    const [first, ...later] = Array.from({ length: d.chance(4) ? 3 : 2 }, () => edited(base, d, most, d.chance(6)));
    let on: Project = first.project;
    for (const { project: mine, did } of later) {
      const say = (what: string, x: unknown) => wrong.push(`#${seed} ${what}: ${JSON.stringify([did, x])}`);
      const r = together(base, mine, on);
      if ('asks' in r) {
        asked++;
        const { both, faults, orders } = judge(base, mine, on, mergeProjects(base, mine, on).merged);
        const aboutOrder = r.why.filter((x) => x.includes('an order now that neither of you had')).length;
        order += aboutOrder;
        if (aboutOrder && !orders.length) say('a question about an order that one of them had', r.why);
        if (!both.length && r.asks.length) say('a choice, and nobody touched the same', r.asks.map((c) => c.path));
        if (!r.asks.length && faults.length && !r.why.length) say('a fault that is not named', faults);
        continue;
      }
      through++;
      const { both, faults, orders, union } = judge(base, mine, on, r.project);
      if (both.length) say('both touched it, and nobody was asked', both);
      if (!both.length) { const got = flat(r.project); const other = [...new Set([...got.keys(), ...union.keys()])].filter((k) => got.get(k) !== union.get(k)); if (other.length) say('not what the two did', other); }
      if (faults.length) say('wrong, and nobody was asked', faults);
      if (orders.length) say('an order that neither had, and nobody was asked', orders);
      const [was, ours, theirs, now] = [base, mine, on, r.project].map(placesOf);
      for (const [k, at] of now) if (at !== theirs.get(k) && !(at === ours.get(k) && theirs.get(k) === was.get(k))) say('a place that is not the stored one', k);
      on = r.project;
    }
  }
  if (process.env.PAIRS) process.stderr.write(`${through} went through, ${asked} asked, ${order} questions about an order\n`);
  expect(wrong).toEqual([]);
  expect(through).toBeGreaterThan(PAIRS / 2);
  expect(asked).toBeGreaterThan(PAIRS / 50);
}, 600_000);
