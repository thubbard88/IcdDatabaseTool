// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { FINDING_RULES, judge, RULES, runChecks } from '../src/core/checks';
import { analyse } from '../src/core/checks/analysis';
import { AS_MODELLED, sources } from '../src/core/checks/sources';
import { compareHealth } from '../src/core/healthCompare';
import { lossesBetween, lostCoverage } from '../src/core/lostCoverage';
import type { Project, SourceNeed } from '../src/core/model/types';
import { removeSourceNeed, setSourceNeed, type SourceNeedFields } from '../src/core/sourceNeeds';
import { missingParts } from '../src/core/targets';
import { sampleProject } from '../src/webview/model/sample';
import { asBaseline } from './lostCoverageFixture';
import { project, type Sent } from './sourcesFixture';

/* The rule on independent sources, and what is lost when a need goes or gets easier (issue #406). */

const FCCS = ['FCC-1', 'FCC-2'];
const adcs = (buses: string[], more: Sent[] = []) => project([...['ADC-1', 'ADC-2', 'ADC-3'].map((from, i) => ({ from, to: FCCS, on: [buses[i]] })), ...more]);
const put = (p: Project, more: Partial<SourceNeedFields> = {}): Project => { const r = setSourceNeed(p, { signalId: 'SIG', receiver: 'FCC-1', nominal: 3, minimum: 2, ...more }); if (r.refused !== undefined) throw new Error(r.refused); return r.project; };
const raw = (p: Project, ...needs: Partial<SourceNeed>[]): Project => ({ ...p, sourceNeeds: needs.map((n) => ({ id: 'ICD-SRC-1-2', signalId: 'SIG', receiver: 'ICD-DEV-2', nominal: 3, minimum: 2, ...n })) });
const ask = (p: Project) => judge(analyse(p), [sources]);
const FORBIDDEN = /fault.tolerant|\bsafe\b|fail.operational/i;
const renamed = (p: Project): Project => {
  const x = <T extends string>(s: T) => `X-${s}` as T;
  return {
    ...p, signals: p.signals.map((s) => ({ ...s, name: x(s.name) })), buses: p.buses.map((b) => ({ ...b, name: x(b.name) })).reverse(), realizations: p.realizations.map((r) => ({ ...r, bus: x(r.bus) })).reverse(),
    devices: p.devices.map((d) => ({ ...d, id: x(d.id), ports: d.ports.map((y) => ({ ...y, bus: x(y.bus) })) })).reverse(),
    roles: Object.fromEntries(Object.entries(p.roles).map(([m, row]) => [m, Object.fromEntries(Object.entries(row).map(([d, r]) => [x(d), r]))])),
  };
};

describe('the rule', () => {
  it('says nothing in a project without a need, and is one of the rules', () => {
    expect(ask(adcs(['A', 'B', 'C']))).toEqual({ findings: [], unassessed: [], passing: [] });
    expect(runChecks(sampleProject()).passing.join()).not.toMatch(/independent sources/);
    expect([RULES.includes(sources), FINDING_RULES.includes('sources')]).toEqual([true, true]);
  });
  it('holds where each LRU has enough, as modelled', () => {
    expect(ask(put(adcs(['A', 'B', 'C'])))).toEqual({ findings: [], unassessed: [], passing: ['Every LRU has the independent sources that it needs, as modelled'] });
  });
  it('is an error where too few are left after the loss of a bus, with a way to each LRU and bus', () => {
    const p = put(adcs(['A', 'A', 'B']));
    const { findings: [f, ...rest], unassessed, passing } = ask(p);
    expect([rest, unassessed, passing]).toEqual([[], [], []]);
    expect(f).toMatchObject({ id: `sources:${p.sourceNeeds![0].id}`, rule: 'sources', level: 'Error', item: 'SIG at FCC-1', where: 'signals', devices: ['FCC-1'] });
    expect(f.text).toBe(`1 of 3 sources left after the loss of A or the connection of FCC-1 CAN1 to A, as modelled. FCC-1 needs 2. Add another source, or change the need on FCC-1. ${AS_MODELLED}`);
    expect(f.targets.map((t) => [t.screen, t.param])).toEqual([['devices', 'FCC-1'], ['signals', 'SIG'], ['buses', 'A']]);
    // The way out is said once, with its link before the other places (review point 29).
    expect(f.targets[0]).toMatchObject({ way: 'Change the need on FCC-1', target: { show: 'receives' } });
    for (const t of f.targets) expect(missingParts(p, t)).toEqual([]);
  });
  it('is one where there are too few with nothing lost, and names what does not arrive', () => {
    const p = adcs(['A', 'B', 'C']);
    const cut = put({ ...p, devices: p.devices.map((d) => (d.id === 'ADC-2' ? { ...d, ports: [{ ...d.ports[0], bus: '' }] } : d)) }, { minimum: 1 });
    const [f] = ask(cut).findings;
    expect(f.text).toBe(`FCC-1 needs 3 independent sources. With nothing lost: 2 sources, as modelled. Nothing brings it from ADC-2. Add another source, or change the need on FCC-1. ${AS_MODELLED}`);
    expect(f.targets.map((t) => t.param)).toContain('ADC-2');
    const [apart] = ask(put(adcs(['A', 'A', 'B']), { minimum: 1, losses: [], separateBuses: true })).findings;
    expect(apart.text).toMatch(/^FCC-1 needs 3 independent sources, each by a bus of its own\. With nothing lost, 3 LRUs bring it, and at most 2 of them by a bus of their own, as modelled\./);
  });
  it('is no pass and no finding where the project does not show it, and says why', () => {
    const p = project([{ from: 'ADC-1', to: ['DCU-1', 'DCU-2'], on: ['A'] }, { from: 'DCU-1', to: FCCS, on: ['B'] }, { from: 'DCU-2', to: FCCS, on: ['C'] }]);
    const asked = put(p, { nominal: 2, minimum: 1 });
    const got = ask(asked);
    expect([got.findings, got.passing]).toEqual([[], []]);
    expect(got.unassessed).toMatchObject([{ item: 'SIG at FCC-1', about: asked.sourceNeeds![0].id, where: 'signals', param: 'SIG' }]);
    expect(got.unassessed[0].text).toMatch(/DCU-1 receives SIG from ADC-1 as well, so it may only pass it on\. If it makes the value itself, say so with a reason in the need\./);
    expect(ask(put(p, { nominal: 2, minimum: 1, own: ['DCU-1', 'DCU-2'].map((device) => ({ device, reason: 'Own probe.' })) })).passing).toHaveLength(1);
  });
  it('names a need that cannot be read, once for each', () => {
    const p = adcs(['A', 'B', 'C']);
    const text = (...n: Partial<SourceNeed>[]) => ask(raw(p, ...n)).findings.map((f) => f.text);
    expect(text({ signalId: 'GONE' })).toEqual(['The need for independent sources cannot be judged. The signal GONE does not exist.']);
    expect(text({ receiver: 'ICD-DEV-99' })).toEqual(['The need for independent sources cannot be judged. The LRU ICD-DEV-99 does not exist.']);
    expect(text({ minimum: 4 })).toEqual([expect.stringMatching(/3 sources, and 4 left after a loss, make no sense together/)]);
    expect(text({}, {})).toEqual([expect.stringMatching(/more than one need for this signal/)]);
    expect(text({ own: [{ device: 'ICD-DEV-99', reason: 'x' }] })).toEqual(['The need says that ICD-DEV-99 makes the value itself, and no such LRU exists.']);
    for (const f of ask(raw(p, { signalId: 'GONE', receiver: 'ICD-DEV-99' })).findings) expect([f.level, f.targets.length > 0]).toEqual(['Error', true]);
  });
  it('points to the one that took the place of a retired signal', () => {
    const p = put(adcs(['A', 'B', 'C']));
    expect(ask({ ...p, signals: p.signals.map((s) => ({ ...s, retiredBy: 'NEW' })), messages: p.messages.map((m) => ({ ...m, signalIds: [] })) }).findings[0].text).toMatch(/^SIG \(SIG\) is retired\. Enter the need for NEW\. FCC-1 needs 3/);
  });
  it('keeps its ID and evidence with new names and another order, and never uses the words that say too much', () => {
    const p = put(adcs(['A', 'A', 'B']));
    const [a, b] = [p, renamed(p)].map((q) => ask(q).findings[0]);
    expect([b.id, b.evidence]).toEqual([a.id, a.evidence]);
    expect(b.item).toBe('X-SIG at X-FCC-1');
    expect(`${a.text} ${b.text}`).not.toMatch(FORBIDDEN);
  });
});

describe('lost coverage', () => {
  const p = put(adcs(['A', 'A', 'B']), { separateBuses: true });
  const need = p.sourceNeeds![0];
  const again = (more: Partial<SourceNeedFields>) => put(p, { separateBuses: true, ...more });
  const since = (q: Project, from = p) => lostCoverage(from, q);
  it('is a need that was removed, with what it was', () => {
    const q = removeSourceNeed(p, need.id).project!;
    expect(since(q)).toMatchObject([{ id: `coverage-limit-removed:SIG/${need.receiver}/sources`, kind: 'loss', level: 'Warning', after: 'no need', lrus: [{ name: 'FCC-1' }], signals: [{ id: 'SIG' }] }]);
    expect(since(q)[0].text).toBe('FCC-1 has no need for independent sources of SIG any more. It was 3 sources, each by a bus of its own, and 2 left after the loss of one LRU, bus or connection. Before, it was not met, as modelled.');
    expect(lossesBetween(p, q)).toHaveLength(1);
    // It goes by permanent IDs.
    const [a, b] = [since(q)[0], since(renamed(q))[0]];
    expect([b.id, b.evidence]).toEqual([a.id, a.evidence]);
  });
  it.each<[string, Partial<SourceNeedFields>]>([
    ['fewer sources', { nominal: 2 }], ['fewer left', { minimum: 1 }], ['no buses of their own', { separateBuses: false }], ['fewer kinds of loss', { losses: ['lru'] }], ['an LRU said to make the value itself', { own: [{ device: 'FCC-2', reason: 'x' }] }],
  ])('is a need with %s', (_what, more) => {
    expect(since(again(more)).map((f) => f.id)).toEqual([`coverage-limit-relaxed:SIG/${need.receiver}/sources`]);
    // The other way round it is harder, which is no loss.
    expect(since(p, again(more))).toEqual([]);
  });
  it('is nothing where nothing changed, a need came, or one cannot be read', () => {
    expect(since(p)).toEqual([]);
    expect(since(put(p, { separateBuses: true, receiver: 'FCC-2' }))).toEqual([]);
    expect(since({ ...p, sourceNeeds: [{ ...need, minimum: 9 }] })).toEqual([]);
  });
  it('is told with the LRU or the signal that was taken out', () => {
    const out = (q: Project) => since(q).map((f) => [f.kind, f.limited, f.text]);
    const lru: Project = { ...removeSourceNeed(p, need.id).project!, devices: p.devices.filter((d) => d.id !== 'FCC-1'), roles: Object.fromEntries(Object.entries(p.roles).map(([m, { 'FCC-1': _gone, ...row }]) => [m, row])) };
    expect(out(lru)).toEqual([['retired', true, expect.stringMatching(/What it needed of independent sources went with it: SIG\./)]]);
    const signal: Project = { ...removeSourceNeed(p, need.id).project!, signals: [], messages: p.messages.map((m) => ({ ...m, signalIds: [] })) };
    expect(out(signal)).toEqual([['retired', true, expect.stringMatching(/What FCC-1 needed of independent sources went with it\./)]]);
  });
  it('is why an error is gone in a comparison of Health', () => {
    const q = { ...removeSourceNeed(p, need.id).project!, baselines: asBaseline(p).baselines };
    const got = compareHealth(q, '1.0');
    if ('problem' in got) throw new Error(got.problem);
    const [gone] = got.figures.find((f) => f.id === 'errors')!.records.filter((r) => /SIG at FCC-1/.test(r.name));
    expect(gone).toMatchObject({ kind: 'scope', why: expect.stringMatching(/^FCC-1 has no need for independent sources of SIG any more\./) });
  });
  it('says nothing that claims too much', () => expect(since(removeSourceNeed(p, need.id).project!)[0].text).not.toMatch(FORBIDDEN));
});
