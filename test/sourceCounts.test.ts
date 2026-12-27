// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { judge } from '../src/core/checks';
import { analyse } from '../src/core/checks/analysis';
import { sources } from '../src/core/checks/sources';
import type { Project } from '../src/core/model/types';
import { sourceLoss, type LossResult, type NeedResult } from '../src/core/sourceLoss';
import { setSourceNeed, type SourceNeedFields } from '../src/core/sourceNeeds';
import { leftText, nominalText } from '../src/core/sourceWords';
import { project, type Sent } from './sourcesFixture';

/* The number that a text names is the one that the state was judged by (issue #406). */

const put = (p: Project, f: Partial<SourceNeedFields>): Project => { const r = setSourceNeed(p, { signalId: 'SIG', receiver: 'FCC-1', nominal: 2, minimum: 1, ...f }); if (r.refused !== undefined) throw new Error(r.refused); return r.project; };
const said = (p: Project) => judge(analyse(p), [sources]).findings.map((f) => f.text);
const resultOf = (p: Project) => sourceLoss(p, p.sourceNeeds!)[0];
const lostBy = (r: NeedResult, id: string) => r.losses.find((x) => x.loss.kind !== 'connection' && x.loss.id === id)!;

/** Two LRUs that read ADC-1 and send the same signal on. */
const passedOn: Sent[] = [{ from: 'ADC-1', to: ['RDC-1', 'RDC-2'], on: ['A'] }, { from: 'RDC-1', to: ['FCC-1'], on: ['B'] }, { from: 'RDC-2', to: ['FCC-1'], on: ['C'] }];

describe('the number of sources in words', () => {
  it('says of LRUs that pass the value on that not all of them have to be independent, with nothing lost', () => {
    const p = put(project(passedOn), { nominal: 3, losses: [] });
    expect(resultOf(p).nominal).toMatchObject({ state: 'not met', sure: 1, possible: 2 });
    expect(said(p)[0]).toMatch(/^FCC-1 needs 3 independent sources\. With nothing lost, 2 LRUs bring it, and 1 to 2 of them are independent, as modelled\./);
    expect(nominalText(resultOf(p))).toBe('With nothing lost, 2 LRUs bring it, and 1 to 2 of them are independent, as modelled: RDC-1 and RDC-2.');
  });
  it('says the same after a loss, and names the loss that leaves the fewest sure ones', () => {
    const p = put(project([...passedOn, { from: 'ADC-9', to: ['FCC-1'], on: ['D'] }]), { nominal: 3, minimum: 3, losses: ['lru'] });
    const r = resultOf(p);
    // Each leaves two that can be independent. Without RDC-1 both are sure, and without ADC-9 only one.
    expect(['RDC-1', 'ADC-9'].map((x) => [lostBy(r, x).sure, lostBy(r, x).possible])).toEqual([[2, 2], [1, 2]]);
    expect(leftText(r, lostBy(r, 'ADC-9'))).toBe('After the loss of ADC-9, 2 LRUs bring it, and 1 to 2 of them are independent, as modelled');
    expect(said(p)[0]).toMatch(/After the loss of ADC-9, 2 LRUs bring it, and 1 to 2 of them are independent, as modelled\. FCC-1 needs 3\. Too few are left after 2 other losses too\./);
  });
  it('does not count two sources on one bus as two that each have their own', () => {
    const p = put(project([{ from: 'ADC-1', to: ['FCC-1'], on: ['A'] }, { from: 'ADC-2', to: ['FCC-1'], on: ['A'] }]), { separateBuses: true, losses: [] });
    expect(said(p)[0]).toMatch(/^FCC-1 needs 2 independent sources, each by a bus of its own\. With nothing lost, 2 LRUs bring it, and at most 1 of them by a bus of its own, as modelled\./);
    // Fewer LRUs than are needed, and they share a bus as well.
    const three = put(p, { nominal: 3, separateBuses: true, losses: [] });
    expect(said(three)[0]).toMatch(/With nothing lost, 2 LRUs bring it, and at most 1 of them by a bus of its own, as modelled\./);
    expect(nominalText(resultOf(three))).toBe('With nothing lost, 2 LRUs bring it, and at most 1 of them by a bus of its own, as modelled: ADC-1 and ADC-2.');
  });
  it('stays short where every LRU counts', () => {
    const p = put(project([{ from: 'ADC-1', to: ['FCC-1'], on: ['A'] }, { from: 'ADC-2', to: ['FCC-1'], on: ['B'] }]), { minimum: 2, losses: ['bus'] });
    const r = resultOf(p);
    expect(nominalText(r)).toBe('With nothing lost: 2 sources, as modelled: ADC-1 and ADC-2.');
    expect(leftText(r, lostBy(r, 'A'))).toBe('1 of 2 sources left after the loss of A, as modelled');
    expect(said(p)[0]).toMatch(/^1 of 2 sources left after the loss of A or B, as modelled\. FCC-1 needs 2\./);
  });
});

/** The highest number of sources that count, in a sentence of a finding or of the command. */
const counted = (text: string): number => Number((/(\d+) of them /.exec(text) ?? /(\d+) of \d+ sources? left/.exec(text) ?? /lost: (no|\d+) source/.exec(text))?.[1].replace('no', '0'));

it('names no count that is as high as the need in any finding, on made-up networks', () => {
  let seed = 11;
  const next = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
  const buses = ['A', 'B', 'C', 'D'];
  const seen = { nominal: 0, loss: 0, passedOn: 0, apart: 0 };
  for (let run = 0; run < 400; run++) {
    const on = () => [...new Set([buses[next(4)], ...buses.filter(() => next(5) === 0)])];
    const sent: Sent[] = [...Array.from({ length: 1 + next(3) }, (_, i): Sent => ({ from: `ADC-${i + 1}`, to: ['FCC-1', ...['RDC-1', 'RDC-2'].filter(() => next(2) === 0)], on: on() })), ...['RDC-1', 'RDC-2'].filter(() => next(2) === 0).map((from): Sent => ({ from, to: ['FCC-1'], on: on() }))];
    const nominal = 1 + next(4);
    const minimum = 1 + next(nominal);
    const p = put(project(sent), { nominal, minimum, separateBuses: next(2) === 0 });
    const r = resultOf(p);
    const texts = said(p);
    expect(texts).toHaveLength(r.state === 'not met' ? 1 : 0);
    const failed = r.losses.filter((x) => x.state === 'not met');
    const at = `${run}: ${texts[0]}`;
    // The command says it with the same function.
    const nominalOf = counted(nominalText(r));
    expect(nominalOf, nominalText(r)).toBe(r.nominal.possible);
    for (const x of failed) expect(counted(leftText(r, x)), leftText(r, x)).toBe(x.possible);
    if (r.nominal.state === 'not met') {
      const sentence = /With nothing lost.*?as modelled/.exec(texts[0])![0];
      expect(counted(sentence), at).toBe(r.nominal.possible);
      expect(counted(sentence), at).toBeLessThan(nominal);
      seen.nominal++;
      if (r.nominal.possible < r.nominal.surviving.length + r.nominal.doubtful.length) seen.apart++;
    }
    if (failed.length) {
      const sentence = /(?:After the loss of|\d+ of \d+ sources? left).*?as modelled/.exec(texts[0])![0];
      const fewest = [...failed].sort((a: LossResult, b: LossResult) => a.possible - b.possible || a.sure - b.sure)[0];
      expect(counted(sentence), at).toBe(fewest.possible);
      expect(counted(sentence), at).toBeLessThan(minimum);
      seen.loss++;
      if (fewest.sure < fewest.possible) { seen.passedOn++; expect(sentence, at).toMatch(/of them (is|are) independent/); }
    }
  }
  // Each kind of case was there.
  for (const [what, n] of Object.entries(seen)) expect(n, what).toBeGreaterThan(5);
});
