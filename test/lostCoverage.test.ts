// @vitest-environment node
import { rmSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { baselineDesign } from '../src/core/baselines';
import { FINDING_RULES } from '../src/core/checks';
import { coverageOf, projectOf } from '../src/core/covered';
import { acceptWarning, isAboutCoverage, reportCsv, sortFindings, withdrawDecision } from '../src/core/dispositions';
import { formOf, replaceSignal } from '../src/core/editSignal';
import { COVERAGE_RULES, lossesBetween, lostCoverage, sortCoverage } from '../src/core/lostCoverage';
import { checksOf } from '../src/core/shared';
import type { LayoutField, Project, Realization } from '../src/core/model/types';
import { sampleProject } from '../src/webview/model/sample';
import { redundantExample } from '../src/webview/model/sampleRedundant';
import { open, versionOf } from '../src/cli/project';
import { fixture } from './cliFolder';
import { asBaseline, CAS, committed, MSG, RX1, RX2, signal, TX, twoRoutes } from './lostCoverageFixture';

/* Issue #402: a failure does not go away without a word because its limit, its receiver or its path did. */

const since = (p: Project, q: Project) => lostCoverage(baselineDesign(asBaseline(p), '1.0')!, q);
const ids = (p: Project, q: Project) => since(p, q).map((f) => f.id);
const realization = (p: Project, id: string, change: (r: Realization) => Realization): Project => ({ ...p, realizations: p.realizations.map((r) => (r.id === id ? change(r) : r)) });
const without = (p: Project, id: string): Project => ({ ...p, realizations: p.realizations.filter((r) => r.id !== id) });
const roles = (p: Project, row: Record<string, 'P' | 'S'>): Project => ({ ...p, roles: { ...p.roles, [MSG]: row } });
const p = twoRoutes();
const alone = twoRoutes({ alone: true });

describe('what is lost since a baseline', () => {
  it('finds nothing where nothing changed, and nothing where only names and order did', () => {
    expect(since(p, p)).toEqual([]);
    const q: Project = {
      ...p, signals: p.signals.map((s) => ({ ...s, name: 'Ground speed' })), messages: p.messages.map((m) => ({ ...m, name: `New_${m.name}` })).reverse(),
      buses: p.buses.map((b) => ({ ...b, name: `X-${b.name}` })).reverse(), realizations: p.realizations.map((r) => ({ ...r, bus: `X-${r.bus}` })).reverse(),
      devices: p.devices.map((d) => ({ ...d, id: `X-${d.id}`, ports: d.ports.map((x) => ({ ...x, bus: `X-${x.bus}` })) })).reverse(),
      roles: Object.fromEntries(Object.entries(p.roles).map(([m, row]) => [m, Object.fromEntries(Object.entries(row).map(([d, r]) => [`X-${d}`, r]))])),
      mappings: p.mappings.map((m) => ({ ...m, device: `X-${m.device}`, variable: `x_${m.variable}` })),
    };
    expect(coverageOf(q).deliveries.size).toBe(2);
    expect(since(p, q)).toEqual([]);
    // The same loss has the same ID and evidence, so that a decision goes on.
    const [a] = since(p, signal(p, { endToEndMs: undefined }));
    const [b] = since(p, signal(q, { endToEndMs: undefined }));
    expect([b.id, b.evidence]).toEqual([a.id, a.evidence]);
    expect(b.item).toBe('Ground speed');
  });

  it('says why the failure of 120 ms is gone when its limit is removed', () => {
    const q = signal(alone, { endToEndMs: undefined });
    expect(coverageOf(alone).deliveries.get(`${CAS}/${RX1}`)).toMatchObject({ verdict: 'Failed', delay: '120.0 ms' });
    expect(coverageOf(q).deliveries.get(`${CAS}/${RX1}`)).toMatchObject({ verdict: 'N/A' });
    expect(since(alone, q)).toMatchObject([{
      id: `coverage-limit-removed:${CAS}/delay`, kind: 'loss', level: 'Warning', before: '100 ms', after: 'no limit', lrus: [{ id: RX1, name: 'RX-1' }], targets: [{ screen: 'signals', param: CAS }],
      text: 'The 100 ms limit was removed. Before, the delivery to RX-1 took 120.0 ms and failed.',
    }]);
  });

  it('tells a limit that was raised from a delay that was mended', () => {
    expect(since(alone, signal(alone, { endToEndMs: 150 }))).toMatchObject([{ id: `coverage-limit-relaxed:${CAS}/delay`, kind: 'loss', before: '100 ms', after: '150 ms' }]);
    const mended = since(alone, signal(alone, { latencyMs: 60 }));
    expect(mended).toMatchObject([{ id: `coverage-mended:${CAS}/${RX1}`, kind: 'mended', level: 'Info', before: 'Failed, 120.0 ms', after: 'Verified, 66.3 ms' }]);
    expect(lossesBetween(committed(alone).committed, signal(alone, { latencyMs: 60 }))).toEqual([]);
    // Both at once: the delay is within the old limit too.
    expect(ids(alone, signal(alone, { latencyMs: 60, endToEndMs: 150 }))).toEqual([`coverage-limit-relaxed:${CAS}/delay`, `coverage-mended:${CAS}/${RX1}`]);
    expect(ids(alone, signal(alone, { endToEndMs: 80 }))).toEqual([]);
  });

  it('finds the other limits that are gone or easier, and leaves a signal without any alone', () => {
    const q = signal(p, { rateHz: 50, accuracy: 0.5, resolution: '0.1' });
    expect(ids(q, signal(q, { rateHz: 20, accuracy: undefined, resolution: '0.5' }))).toEqual([`coverage-limit-removed:${CAS}/accuracy`, `coverage-limit-relaxed:${CAS}/rate`, `coverage-limit-relaxed:${CAS}/resolution`]);
    expect(ids(q, signal(q, { rateHz: 100, accuracy: 0.1, resolution: '0.05' }))).toEqual([]);
    const bus = (pct?: number): Project => ({ ...p, buses: p.buses.map((b) => ({ ...b, loadLimitPct: pct })) });
    expect(ids(bus(40), bus(60))).toEqual(p.buses.map((b) => `coverage-limit-relaxed:${b.id}/load`).sort());
    const free = signal(p, { endToEndMs: undefined, accuracy: undefined, resolution: undefined, rateHz: undefined });
    expect(since(free, signal(free, { latencyMs: 200 }))).toEqual([]);
  });

  it('follows a signal to the one that replaced it', () => {
    const q = committed(p);
    const next = replaceSignal(q, CAS, { ...formOf(q.signals.find((x) => x.id === CAS)!), endToEndMs: '' });
    const fresh = next.signals.find((x) => x.replaces === CAS)!.id;
    expect(since(p, next)).toMatchObject([{ id: `coverage-limit-removed:${CAS}/delay`, targets: [{ param: fresh }] }]);
  });

  it('finds a receiver that is gone, also one that failed', () => {
    const [f, ...more] = since(p, roles(p, { TX: 'P', 'RX-2': 'S' }));
    expect(more).toEqual([]);
    expect(f).toMatchObject({ id: `coverage-receiver-lost:${MSG}/${RX1}`, kind: 'loss', before: 'Failed, 120.0 ms', after: 'not a receiver', text: 'RX-1 is no longer a receiver of GPS velocity. Before, this delivery took 120.0 ms and failed.' });
  });

  it('finds a receiver that still asks and gets nothing', () => {
    const q = { ...p, devices: p.devices.map((d) => (d.id === 'RX-2' ? { ...d, ports: [] } : d)) };
    expect(since(p, q)).toMatchObject([{ id: `coverage-receiver-lost:${MSG}/${RX2}`, after: 'does not arrive' }]);
  });

  it('finds one of two paths that is gone, while the other still delivers', () => {
    const [f, ...more] = since(p, without(p, 'R-CAS-B'));
    expect(more).toEqual([]);
    expect(f).toMatchObject({ id: `coverage-path-lost:${RX1}/R-CAS-B`, before: '2 paths', after: '1 path', signals: [{ id: CAS }], lrus: [{ id: RX1 }], text: 'The path by AirData on CAN-B is gone. GPS velocity came to RX-1 by 2 paths, and comes by 1 now, on CAN-A.' });
  });

  it('does not call a failure mended because the path that failed is gone', () => {
    const fast = twoRoutes({ alone: true, latencyMs: 60 });
    const slow = realization(fast, 'R-CAS-B', (r) => ({ ...r, frames: r.frames.map((x) => ({ ...x, rateHz: 5 })) }));
    const late = { ...slow, buses: slow.buses.map((b) => (b.name === 'CAN-B' ? { ...b, bitRate: 1000 } : b)) };
    expect(coverageOf(late).deliveries.get(`${CAS}/${RX1}`)!.verdict).toBe('Failed');
    const q = without(late, 'R-CAS-B');
    expect(coverageOf(q).deliveries.get(`${CAS}/${RX1}`)!.verdict).toBe('Verified');
    expect(ids(late, q)).toEqual([`coverage-path-lost:${RX1}/R-CAS-B`]);
  });

  it('takes another transmission in place of one that is gone, but not on the bus that is left', () => {
    const other = (bus: string) => { const r = p.realizations.find((x) => x.id === 'R-CAS-B')!; return { ...without(p, 'R-CAS-B'), realizations: [...without(p, 'R-CAS-B').realizations, { ...r, id: 'R-NEW', bus, frames: [{ ...r.frames[0], id: 'R-NEW-F1' }] }] }; };
    expect(ids(p, other('CAN-B'))).toEqual([]);
    expect(ids(p, other('CAN-A'))).toContain(`coverage-path-lost:${RX1}/R-CAS-B`);
  });

  it('finds a delay that was judged and is not any more, also one that failed', () => {
    const q = signal(p, { latencyMs: undefined });
    expect(since(p, q)).toMatchObject([RX1, RX2].map((r) => ({ id: `coverage-not-verified:${CAS}/${r}`, kind: 'loss', before: expect.stringMatching(/^Failed, 1/), after: expect.stringMatching(/^Unassessed/) })));
    const ok = twoRoutes({ latencyMs: 60 });
    const estimate: Project = { ...ok, realizations: ok.realizations.map((r) => ({ ...r, frames: r.frames.map((x) => { const { address: _a, ...rest } = x; return rest; }) })) };
    expect(since(ok, estimate)).toMatchObject([RX1, RX2].map((r) => ({ id: `coverage-not-verified:${CAS}/${r}`, before: expect.stringMatching(/^Verified/), after: expect.stringMatching(/^Estimated/) })));
    expect(ids(estimate, ok)).toEqual([]);
    // Without a limit there was nothing to judge.
    expect(ids(signal(p, { endToEndMs: undefined }), signal(q, { endToEndMs: undefined }))).toEqual([]);
  });
});

describe('what goes away on a side road', () => {
  const on = (q: Project, id: string, bus: string) => realization(q, id, (r) => ({ ...r, bus }));
  const texts = (a: Project, b: Project) => since(a, b).map((f) => f.text).join('\n');

  it('finds a path that was moved to the bus of the other one', () => {
    const [f, ...more] = since(p, on(p, 'R-CAS-B', 'CAN-A'));
    expect(more).toEqual([]);
    expect(f).toMatchObject({ id: `coverage-path-lost:${RX1}/R-CAS-B`, kind: 'loss', before: '2 paths on CAN-A and CAN-B', after: '2 paths on CAN-A' });
    expect(f.text).toBe('The path by AirData on CAN-B is not a path of its own any more. GPS velocity came to RX-1 by 2 paths on CAN-A and CAN-B, and comes by 2 paths on CAN-A now. What stops one of these stops the other too.');
    // To change places, or to go to a third bus, takes nothing away.
    expect(ids(p, on(on(p, 'R-CAS-B', 'CAN-A'), 'R-CAS', 'CAN-B')).filter((x) => x.startsWith('coverage-path-lost'))).toEqual([]);
  });

  it('names an LRU that only sent, and one that was taken out together with what it received', () => {
    const swapped: Project = {
      ...p, devices: p.devices.map((d) => (d.id === 'TX' ? { ...d, id: 'TX-9', uid: 'ICD-DEV-0077' } : d)), mappings: p.mappings.filter((m) => m.device !== 'TX'),
      roles: Object.fromEntries(Object.entries(p.roles).map(([m, row]) => [m, Object.fromEntries(Object.entries(row).map(([d, r]) => [d === 'TX' ? 'TX-9' : d, r]))])),
    };
    expect(since(p, swapped)).toMatchObject([{ id: `coverage-retired:${TX}`, kind: 'retired', limited: true, text: expect.stringMatching(/^TX was removed\. It sent AirData, /) }]);
    const both: Project = { ...p, signals: [], messages: p.messages.map((m) => ({ ...m, signalIds: [] })), devices: p.devices.filter((d) => d.id !== 'RX-1'), roles: roles(p, { TX: 'P', 'RX-2': 'S' }).roles, mappings: [] };
    expect(ids(p, both)).toEqual([`coverage-retired:${RX1}`, `coverage-retired:${CAS}`]);
  });

  it('holds an LRU that was exchanged under its name against the one before it', () => {
    const uid = 'ICD-DEV-0078';
    const anew = { ...p, devices: p.devices.map((d) => (d.id === 'RX-1' ? { ...d, uid } : d)) };
    expect(since(p, anew)).toEqual([]);
    expect(ids(p, { ...anew, mappings: anew.mappings.filter((m) => m.device !== 'RX-1') })).toEqual([`coverage-binding-lost:${CAS}/${RX1}/software`]);
    expect(ids(p, roles(anew, { TX: 'P', 'RX-2': 'S' }))).toEqual([`coverage-receiver-lost:${MSG}/${RX1}`]);
  });

  it('holds a signal that was deleted and made anew under its name against the one before it', () => {
    const id = 'ICD-SIG-0701';
    const anew = (change: object): Project => { const q = signal(p, change); return { ...q, signals: q.signals.map((s) => ({ ...s, id })), messages: q.messages.map((m) => ({ ...m, signalIds: m.signalIds.map(() => id) })), mappings: q.mappings.map((m) => ({ ...m, signalId: id })) }; };
    expect(since(p, anew({}))).toEqual([]);
    expect(since(p, anew({ endToEndMs: undefined }))).toMatchObject([{ id: `coverage-limit-removed:${CAS}/delay`, kind: 'loss', targets: [{ param: id }] }]);
    // Under another name nobody can tell. Its limits are named with it.
    const other = since(p, anew({ endToEndMs: undefined, name: 'Speed' }));
    expect(other).toMatchObject([{ id: `coverage-retired:${CAS}`, kind: 'retired' }]);
    expect(other[0].text).toContain('Its limits went with it: delay 100 ms');
  });

  it('names a signal with a limit that nobody received, and a bus with a load limit', () => {
    const silent = { ...roles(p, { TX: 'P' }), mappings: [] };
    const none: Project = { ...silent, signals: [], messages: silent.messages.map((m) => ({ ...m, signalIds: [] })) };
    expect(since(silent, none)).toMatchObject([{ id: `coverage-retired:${CAS}`, text: expect.stringContaining('It had no receiver. Its limits went with it: delay 100 ms') }]);
    const limited = { ...p, buses: p.buses.map((b) => ({ ...b, loadLimitPct: 40 })) };
    const b = limited.buses[1];
    const instead = (x: Partial<typeof b>): Project => { const name = x.name ?? b.name; return { ...on(limited, 'R-CAS-B', name), buses: [limited.buses[0], { ...b, id: 'ICD-BUS-0999', ...x, name }], devices: limited.devices.map((d) => ({ ...d, ports: d.ports.map((y) => (y.bus === b.name ? { ...y, bus: name } : y)) })) }; };
    expect(since(limited, instead({ name: 'CAN-C' }))).toMatchObject([{ id: `coverage-retired:${b.id}`, kind: 'retired', limited: true, text: 'The bus CAN-B was removed, and its load limit of 40% with it.' }]);
    expect(since(limited, instead({}))).toEqual([]);
    expect(ids(limited, instead({ loadLimitPct: undefined }))).toEqual([`coverage-limit-removed:${b.id}/load`]);
  });

  it('compares a limit in another unit', () => {
    const q = signal(p, { accuracy: 0.5, resolution: '0.5', unit: 'kt' });
    const to = (unit: string, accuracy?: number, resolution?: string) => ids(q, signal(q, { unit, accuracy, resolution }));
    expect(to('m/s')).toEqual([`coverage-limit-removed:${CAS}/accuracy`, `coverage-limit-removed:${CAS}/resolution`]);
    expect(to('m/s', 0.25, '0.25')).toEqual([]);
    expect(to('m/s', 0.5, '0.25')).toEqual([`coverage-limit-relaxed:${CAS}/accuracy`]);
    expect(to('kn', 0.5, '0.5')).toEqual([]);
    expect(to('', 0.5, '0.5')).toEqual([]);
    expect(texts(q, signal(q, { unit: 'furlong/h', accuracy: 0.5 }))).toContain('The required accuracy was ±0.5 kt and is ±0.5 furlong/h now. These units cannot be compared, so look whether it is easier.');
  });

  it('does not call a proven failure mended by an estimate', () => {
    const noIds = (q: Project): Project => ({ ...q, realizations: q.realizations.map((r) => ({ ...r, frames: r.frames.map(({ address: _a, ...x }) => x) })) });
    const quick = noIds(signal(alone, { latencyMs: 60 }));
    expect(since(alone, quick)).toMatchObject([{ id: `coverage-not-verified:${CAS}/${RX1}`, kind: 'loss', before: 'Failed, 120.0 ms', after: 'Estimated, 66.3 ms, by estimate' }]);
    expect(since(noIds(alone), quick)).toMatchObject([{ kind: 'mended' }]);
  });

  it('finds a discrete that is gone, and what it is called in software', () => {
    const wire = (x: object, to = 'RX-1'): Project => ({ ...p, discreteLinks: [{ bus: 'CAN-A', from: 'TX', to, discretes: [{ id: 'ICD-DIS-1', name: 'WOW', ...x }] }] as unknown as Project['discreteLinks'], mappings: [...p.mappings, { device: 'RX-1', signalId: '', discreteId: 'ICD-DIS-1', variable: 'wow', type: '', requirement: '' }] });
    const q = wire({});
    expect(since(q, p)).toMatchObject([{ id: `coverage-receiver-lost:ICD-DIS-1/${RX1}`, kind: 'loss', text: 'RX-1 no longer gets the discrete WOW.' }]);
    expect(ids(q, wire({}, 'RX-2'))).toEqual([`coverage-receiver-lost:ICD-DIS-1/${RX1}`]);
    expect(ids(q, wire({ name: 'Weight on wheels' }))).toEqual([]);
    expect(ids(q, { ...wire({ id: 'ICD-DIS-2' }), mappings: p.mappings })).toEqual([`coverage-binding-lost:ICD-DIS-1/${RX1}/software`]);
  });

  it('follows what an LRU needs by its own description to the message that brings the signal now', () => {
    const needs = (messageId: string, timeoutMs?: number): Project => {
      const move = <T extends { messageId: string }>(x: T): T => (x.messageId === MSG ? { ...x, messageId } : x);
      return {
        ...p, messages: p.messages.map((m) => (m.id === MSG ? { ...m, id: messageId } : m)), realizations: p.realizations.map(move),
        roles: Object.fromEntries(Object.entries(p.roles).map(([m, row]) => [m === MSG ? messageId : m, row])), devices: p.devices.map((d) => (d.id === 'RX-1' ? { ...d, interfaceRevision: 'REV-1' } : d)),
        records: { interfaces: [{ id: 'IF-1', revisions: [{ id: 'REV-1', inputs: [{ id: 'IN-1', ports: [], ...(timeoutMs === undefined ? {} : { timeoutMs }) }] }] }], subscriptions: [{ device: RX1, input: 'IN-1', messageId }], realizations: [], messages: [], definitions: [] } as unknown as Project['records'],
      };
    };
    const lost = (a: Project, b: Project) => lostCoverage(a, b).filter((f) => f.id.endsWith('/timeout')).map((f) => [f.id, f.before, f.after]);
    expect(lost(needs(MSG, 100), needs('M-NEW'))).toEqual([[`coverage-limit-removed:${MSG}/${RX1}/timeout`, '100 ms', 'none']]);
    expect(lost(needs(MSG, 100), needs('M-NEW', 200))).toEqual([[`coverage-limit-relaxed:${MSG}/${RX1}/timeout`, '100 ms', '200 ms']]);
    expect(lost(needs(MSG, 100), needs('M-NEW', 100))).toEqual([]);
  });
});

describe('what is no loss', () => {
  it('sets apart a signal and an LRU that were taken out, and says how they stood', () => {
    const q = committed(p);
    const gone: Project = { ...q, devices: q.devices.filter((d) => d.id !== 'RX-1'), roles: { ...q.roles, [MSG]: { TX: 'P', 'RX-2': 'S' } }, mappings: q.mappings.filter((m) => m.device !== 'RX-1') };
    expect(since(p, gone)).toMatchObject([{ id: `coverage-retired:${RX1}`, kind: 'retired', limited: true, before: 'Failed, 120.0 ms', text: 'RX-1 was removed. It received GPS velocity. Before, this delivery took 120.0 ms and failed.' }]);
    const history = [{ rev: 'r7', message: 'Take out the standby display.', changes: [{ path: ['devices', RX1], before: {} }] }];
    const [told] = lostCoverage(q.committed, { ...gone }, history);
    expect(told.text).toContain('was removed in r7: Take out the standby display. It received');
    // The commit is told, and nothing rests on it.
    const [plain] = lossesBetween(q.committed, gone);
    expect([told.id, told.evidence, told.kind]).toEqual([plain.id, plain.evidence, plain.kind]);

    const noSignal: Project = { ...q, signals: [], messages: q.messages.map((m) => ({ ...m, signalIds: [] })), mappings: [] };
    expect(since(p, noSignal)).toMatchObject([{ id: `coverage-retired:${CAS}`, lrus: [{ id: RX1 }, { id: RX2 }] }]);
  });

  it('finds nothing in the samples as they were committed', () => {
    for (const q of [sampleProject(), redundantExample()]) expect(lostCoverage(q.committed, projectOf(q.committed))).toEqual([]);
  });
});

describe('variables and steps', () => {
  it('finds a variable that is gone, and not one that has another name', () => {
    expect(since(p, { ...p, mappings: p.mappings.filter((m) => m.device !== 'RX-1') })).toMatchObject([{ id: `coverage-binding-lost:${CAS}/${RX1}/software`, before: 'gps_vel', after: 'none' }]);
    expect(since(p, { ...p, mappings: p.mappings.map((m) => ({ ...m, variable: `${m.variable}_2` })) })).toEqual([]);
    expect(ids(p, { ...p, mappings: p.mappings.map((m) => (m.device === 'TX' ? { ...m, variable: ' ' } : m)) })).toEqual([`coverage-binding-lost:${CAS}/${TX}/software`]);
  });

  it('finds the variable for one of two sources that is gone', () => {
    const q = redundantExample();
    const one = { ...q, mappings: q.mappings.filter((m) => m.device !== 'FCC-2' || m.variable !== 'air_1.cas_kt') };
    expect(lostCoverage(q.committed, one)).toMatchObject([{ rule: 'coverage-binding-lost', text: 'FCC-2 has no flight software variable any more for [Calibrated Airspeed] on CAN-A. It has one for another path.' }]);
  });

  it('finds a coarser step, for the receivers that get it there', () => {
    const s = committed(sampleProject());
    const codes = (y: LayoutField) => [y.code ?? []].flat();
    const received = (id: string) => Object.values(s.roles[id] ?? {}).includes('S');
    const r = s.realizations.find((x) => !x.example && received(x.messageId) && x.frames.some((f) => f.layout?.fields.some((y) => codes(y).some((c) => c.scale && (c.signalId ?? y.signalId)))))!;
    const scaled = (by?: number): Project => realization(s, r.id, (x) => ({ ...x, frames: x.frames.map((f) => (!f.layout ? f : { ...f, layout: { ...f.layout, fields: f.layout.fields.map((y) => (!y.code ? y : by === undefined ? { ...y, code: undefined } : { ...y, code: codes(y).map((c) => (c.scale ? { ...c, scale: c.scale * by } : c)) })) } })) }));
    const found = lostCoverage(s.committed, scaled(4)).filter((f) => f.rule === 'coverage-coarser');
    expect(found.length).toBeGreaterThan(0);
    expect(found.every((f) => f.id.endsWith(`/${r.id}`) && f.lrus.length > 0 && f.kind === 'loss')).toBe(true);
    expect(lostCoverage(s.committed, scaled(0.5)).filter((f) => f.rule === 'coverage-coarser')).toEqual([]);
    // Without its scale nothing says what a count stands for.
    const unknown = lostCoverage(s.committed, scaled()).filter((f) => f.rule === 'coverage-coarser');
    expect(unknown.every((f) => f.after === 'not known')).toBe(true);
    expect(unknown.map((f) => f.id)).toEqual(expect.arrayContaining(found.map((f) => f.id)));
  });
});

describe('decisions', () => {
  const was = committed(p).committed;
  const q = signal(p, { endToEndMs: undefined });
  const sorted = (x: Project) => sortCoverage(lostCoverage(was, x), x.dispositions);
  it('accepts a loss with a reason in the one list, and opens it again when a value on either side changes', () => {
    const [f] = sorted(q).open;
    const ok = acceptWarning(q, f, 'Not critical', 'Reviewer', '2026-01-02T00:00:00Z');
    expect(ok.dispositions).toMatchObject([{ finding: f.id, evidence: f.evidence, reason: 'Not critical' }]);
    expect(sorted(ok)).toMatchObject({ open: [], accepted: [{ finding: { id: f.id } }], stale: [] });
    expect(sorted(signal(ok, { latencyMs: 200 }))).toMatchObject({ open: [{ id: f.id }], accepted: [], stale: [{ finding: { id: f.id } }] });
    const earlier = committed(signal(p, { endToEndMs: 90 })).committed;
    expect(sortCoverage(lostCoverage(earlier, ok), ok.dispositions).open).toMatchObject([{ id: f.id }]);
    expect(sorted(withdrawDecision(ok, f.id)).open).toHaveLength(1);
  });

  it('is no matter of the checks, which cannot tell whether it still holds', () => {
    const ok = acceptWarning(q, sorted(q).open[0], 'Not critical', 'Reviewer', '2026-01-02T00:00:00Z');
    const report = checksOf(ok);
    expect(sortFindings(report, ok.dispositions)).toMatchObject({ accepted: [], resolved: [] });
    expect(reportCsv(report, sortFindings(report, ok.dispositions))).toBe(reportCsv(checksOf(q), sortFindings(checksOf(q), q.dispositions)));
    expect(COVERAGE_RULES.every(isAboutCoverage)).toBe(true);
    expect(FINDING_RULES.some(isAboutCoverage)).toBe(false);
  });
});

it('reads a baseline of an older form by the same IDs', async () => {
  const folder = fixture('format2-release/project');
  try {
    const o = await open(folder);
    const [b] = o.project.baselines.filter((x) => x.snapshot);
    expect(b.format ?? 1).toBeLessThan(4);
    const before = baselineDesign(o.project, b.label)!;
    expect(lostCoverage(before, versionOf(o, b.label).p)).toEqual([]);
    const limited = o.project.signals.filter((s) => s.endToEndMs !== undefined).map((s) => s.id);
    expect(limited.length).toBeGreaterThan(0);
    const renamed: Project = { ...versionOf(o, b.label).p };
    const now = { ...renamed, signals: renamed.signals.map((s) => { const { endToEndMs: _l, ...rest } = s; return { ...rest, name: `${s.name} x` }; }) };
    const found = lostCoverage(before, now);
    expect(new Set(found.map((f) => f.rule))).toEqual(new Set(['coverage-limit-removed']));
    expect(found.flatMap((f) => f.lrus).every((x) => /^ICD-DEV-/.test(x.id))).toBe(true);
  } finally { rmSync(folder, { recursive: true, force: true }); }
});
