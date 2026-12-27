// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { approve } from '../src/core/approvals';
import { blockersOf, candidateOf, release } from '../src/core/baselines';
import { commitChanges, pendingChanges } from '../src/core/changes';
import { changeId } from '../src/core/diff';
import { editDefinition, editEncoding, stopTransmitting, unsubscribe } from '../src/core/designEdits';
import { acceptWarning } from '../src/core/dispositions';
import { emptyProject } from '../src/core/model/empty';
import type { Project } from '../src/core/model/types';
import {
  evaluateRelease, evaluation, judgeContent, judgeStanding, subjectOf, unreadablePolicy, type LossesBetween, type Numbered, type Reason,
} from '../src/core/releaseEvaluation';
import { effectivePolicy, policyChecksum, presetPolicy, PRESETS, type PresetName, type ReleasePolicy, type Rules } from '../src/core/releasePolicy';
import { rename } from '../src/core/rename';
import { checksOf, deliveriesOf } from '../src/core/shared';
import { designOf } from '../src/core/stored/migrate';
import { named, stored } from '../src/core/stored/names';
import { sampleProject } from '../src/webview/model/sample';
import { validate } from '../src/cli/assess';
import { workingCopy } from '../src/cli/project';
import { fromFiles, toFiles } from './present';
import { releasable } from './releaseFixture';

/* Issue #403: one function judges a candidate for release, and only by what is released. */

const NOW = '2026-05-06T07:08:09Z';
const ROLE = 'Systems approval';
const numbered = (policy: ReleasePolicy, p: Project = releasable()): Numbered => ({ number: policy.number, effective: effectivePolicy(policy, { approvals: p.approvals })! });
const preset = (name: PresetName) => numbered(presetPolicy(name, 1));
const own = (rules: Partial<Rules>, files: ReleasePolicy['files'] = []) => numbered({ ...presetPolicy('development', 1), preset: 'own', rules: { ...PRESETS.development.rules, ...rules }, files });
const committed = (p: Project): Project => ({ ...p, committed: designOf(stored(p)) });
/** The sample with a given delay of each signal: some critical paths are then within their limit by estimate, and headers are left out. */
const candidate = (): Project => { const p = releasable(); return committed({ ...p, signals: p.signals.map((s) => (s.endToEndMs === undefined ? s : { ...s, latencyMs: 1000, endToEndMs: 100_000 })) }); };
const judged = (p: Project, policy: Numbered, losses?: LossesBetween) => judgeContent({ ...subjectOf(p), policy: policy.effective }, losses);
const of = (reasons: Reason[], start: string) => reasons.filter((r) => r.key.startsWith(start));
const effects = (reasons: Reason[], start: string) => [...new Set(of(reasons, start).map((r) => r.effect))];
const accept = (p: Project, id: string) => acceptWarning(p, checksOf(p).findings.find((f) => f.id === id)!, 'Known', 'someone', NOW);

describe('one candidate against the three presets', () => {
  const p = candidate();
  const results = Object.fromEntries((['development', 'integration', 'controlled'] as const).map((n) => [n, evaluateRelease(p, p, preset(n))])) as Record<PresetName, ReturnType<typeof evaluateRelease>>;
  const table = (start: string) => Object.values(results).map((e) => effects(e.reasons, start).join());

  it('takes an estimate and an omitted header as each of them says', () => {
    expect(table('estimated:path:')).toEqual(['reported', 'reported', 'blocks']);
    expect(table('files:c-headers:')).toEqual(['optional', 'blocks', 'blocks']);
    expect(table('files:cpp-headers:')).toEqual(['optional', 'blocks', 'blocks']);
  });
  it('takes the other rules as the table of presets has them', () => {
    expect(table('receivers:')).toEqual(['reported', 'blocks', 'blocks']);
    expect(table('bindings:')).toEqual(['reported', 'reported', 'blocks']);
    expect(table('unassessed:path:')).toEqual(['reported', 'blocks', 'blocks']);
    expect(table('warnings:')).toEqual(['reported', 'reported', 'blocks']);
    expect(table('open:')).toEqual(['reported', 'reported', 'reported']);
    expect(table(`approvals:${ROLE}`)).toEqual(['reported', 'blocks', 'blocks']);
  });
  it('lets the first pass and not the others, with the same keys and texts in all three', () => {
    expect(Object.values(results).map((e) => e.result)).toEqual(['passes', 'blocked', 'blocked']);
    const said = (e: (typeof results)['development']) => e.reasons.map((r) => `${r.key} ${r.item} ${r.text}`).sort();
    expect(said(results.integration)).toEqual(said(results.development));
    expect(said(results.controlled)).toEqual(said(results.development));
    expect(new Set(results.controlled.reasons.map((r) => r.key)).size).toBe(results.controlled.reasons.length);
  });
  it('says which policy, candidate and base it was', () => {
    const { effective } = preset('controlled');
    expect(results.controlled).toMatchObject({ policy: { number: 1, preset: 'controlled', checksum: policyChecksum(effective) }, candidate: candidateOf(p), base: { label: '2.3' } });
    expect(evaluateRelease({ ...p, baselines: [] }, p, preset('controlled')).base).toBeNull();
  });
  it('gives each reason a text, what to do about it, and keys of permanent IDs', () => {
    for (const r of results.controlled.reasons) expect(r.item && r.text && r.mend, r.key).toBeTruthy();
    expect(of(results.controlled.reasons, 'estimated:')[0].key).toMatch(/^estimated:path:ICD-MSG-\d+\/ICD-SIG-\d+\/\{ICD-DEV-\d+\}$/);
    expect(of(results.controlled.reasons, 'files:c-headers')[0].key).toMatch(/^files:c-headers:\{ICD-BUS-\d+\}$/);
  });
  it('has the critical paths that the command line tool lists', () => {
    const { data } = validate(workingCopy({ folder: '', project: p, revision: '', notes: [] })) as unknown as { data: { paths: { key: string; verdict: string; state: string }[] } };
    const open = data.paths.filter((x) => ['Estimated', 'Unassessed'].includes(x.verdict) || ['not carried', 'disconnected'].includes(x.state)).map((x) => `${x.verdict === 'Estimated' ? 'estimated' : 'unassessed'}:${x.key}`);
    expect([...of(results.controlled.reasons, 'estimated:'), ...of(results.controlled.reasons, 'unassessed:')].map((r) => r.key).sort()).toEqual(open.sort());
  });
});

describe('a critical path without a result', () => {
  const p = candidate();
  const acceptAll = (x: Project): Project => checksOf(x).findings.filter((f) => f.level === 'Warning').reduce((y, f) => acceptWarning(y, f, 'Known', 'someone', NOW), x);
  const lru = (x: Project, name: string) => x.devices.find((d) => d.id === name)!.uid!;
  const HEARD = 'ICD-MSG-0142';
  const cases: Record<string, Project> = {
    'no frame carries it': p,
    'the frames carry nothing': committed(editEncoding(p, (r) => r.messageId === HEARD, 'undecided', (frames) => frames.map(({ layout: _l, ...f }) => ({ ...f, signalIds: [] })))),
    'the sender is on no bus that carries it': committed({ ...p, devices: p.devices.map((d) => (d.id === 'ADC-1' ? { ...d, ports: [] } : d)) }),
    'the receivers are on no bus that carries it': committed({ ...p, devices: p.devices.map((d) => (d.id === 'ADC-1' ? d : { ...d, ports: [] })) }),
    'nobody sends it': committed(unsubscribe(p, [{ messageId: HEARD, device: 'ADC-1' }])),
    'it is on no bus': committed(stopTransmitting(p, (r) => r.messageId === HEARD)),
  };

  it.each(Object.keys(cases))('is not let out by accepting warnings: %s', (name) => {
    const x = acceptAll(cases[name]);
    const without = deliveriesOf(x).signals.filter((d) => d.signal.endToEndMs !== undefined && (d.state === 'not carried' || d.state === 'disconnected'));
    expect(without.length).toBeGreaterThan(0);
    for (const n of ['integration', 'controlled'] as const) {
      const reasons = judged(x, preset(n));
      for (const d of without) {
        const about = `path:${d.message.id}/${d.signal.id}/{${lru(x, d.receiver)}}`;
        expect(reasons.filter((r) => r.key.endsWith(about)).map((r) => [r.key, r.effect]), `${n} ${about}`).toEqual([[`unassessed:${about}`, 'blocks']]);
      }
    }
    expect(effects(judged(x, preset('development')), 'unassessed:')).toEqual(['reported']);
  });

  it('leaves the finding under receivers, where it can be accepted for what has no limit', () => {
    const free = acceptAll(committed({ ...p, signals: p.signals.map(({ endToEndMs: _e, ...s }) => s) }));
    const reasons = judged(free, preset('controlled'));
    expect(effects(reasons, 'receivers:not-carried:')).toEqual(['accepted']);
    expect(reasons.filter((r) => r.rule === 'unassessed')).toEqual([]);
  });
});

describe('the keys', () => {
  it('stay the same when everything is renamed', () => {
    // Two signals of one name cannot be told apart in a text about something not assessed.
    const start = candidate();
    const p = committed({ ...start, signals: start.signals.map((s) => (s.id === 'ICD-SIG-0618' ? { ...s, name: '[Total Air Temp]' } : s)) });
    expect(new Set(p.signals.map((s) => s.name)).size).toBe(p.signals.length);
    let q = p;
    for (const d of p.devices) q = rename(q, 'devices', d.id, `Unit-${d.uid!.slice(-2)}`);
    for (const b of p.buses) q = rename(q, 'buses', b.name, `Line-${b.id.slice(-2)}`);
    // The name of that one is also the name of its enumeration.
    q = editDefinition({ ...q, signals: q.signals.map((s, i) => ({ ...s, name: s.name === '[Source Select]' ? s.name : `[Renamed Quantity ${i}]` })) }, () => true, (m) => ({ ...m, name: `Telegram_${m.id.slice(-3)}` }));
    q = committed(q);
    for (const [was, is] of [[p.devices.map((d) => d.id), q.devices.map((d) => d.id)], [p.buses.map((b) => b.name), q.buses.map((b) => b.name)], [p.messages.map((m) => m.name), q.messages.map((m) => m.name)]]) expect(is.filter((x) => was.includes(x))).toEqual([]);
    const keys = (x: Project) => judged(x, own({}, ['c-codecs', 'python-codecs', 'simulink', 'simulation'])).map((r) => r.key).sort();
    expect(keys(q)).toEqual(keys(p));
  });
});

describe('what a candidate is judged by', () => {
  const p = candidate();
  const all = own({ bindings: 'settle', warnings: 'settle', receivers: 'settle' });

  it('is not what is in no checksum: signal bindings, endpoints, history, edits and texts of the project', () => {
    const [d] = p.devices.filter((x) => p.messages.some((m) => p.roles[m.id]?.[x.id] === 'P'));
    const signalId = p.messages.find((m) => p.roles[m.id]?.[d.id] === 'P')!.signalIds[0];
    const beside: Project = {
      ...p, targets: [{ id: 'T1', name: 'SIL', key: 'sil', kind: 'sil' }], signalBindings: [{ device: d.id, signalId, target: 'T1', path: 'model.x' }], history: [], baselineLabel: 'other', commitDraft: 'words',
      signals: p.signals.map((s) => ({ ...s, endToEndMs: 0.001 })), removedIds: { 'ICD-SIG-9999': 'Gone' },
    } as unknown as Project;
    expect(candidateOf(beside)).toEqual({ ...candidateOf(p), revision: 'r0' });
    expect(judged(beside, all)).toEqual(judged(p, all));
  });

  it('is an accepted warning only while its evidence is the same', () => {
    const reason = (x: Project) => of(judged(x, all), 'bindings:unmapped:')[0];
    expect(reason(p).effect).toBe('blocks');
    const accepted = accept(p, 'unmapped:FCC-A');
    expect(reason(accepted)).toMatchObject({ effect: 'accepted', key: reason(p).key });
    expect(reason(accepted).text).toContain('Accepted by someone: Known');
    const other = committed({ ...accepted, mappings: accepted.mappings.slice(1) });
    expect(reason(other)).toMatchObject({ effect: 'blocks', key: reason(p).key });
    expect(reason(other).text).toContain('accepted on other evidence');
    // It goes by the ID, so a rename keeps the decision.
    expect(reason(committed(rename(accepted, 'devices', 'FCC-A', 'FCC-LEFT'))).effect).toBe('accepted');
  });

  it('is not an accepted warning where the policy lets nobody accept it, and never an accepted error', () => {
    expect(of(judged(accept(p, 'unmapped:FCC-A'), own({ bindings: 'block' })), 'bindings:unmapped:')[0].effect).toBe('blocks');
    const bad = committed(sampleProject());
    const error = checksOf(bad).findings.find((f) => f.level === 'Error')!;
    const forged = { ...bad, dispositions: [{ finding: error.id, item: error.item, text: error.text, evidence: error.evidence, reason: 'No', reviewer: 'x', date: NOW }] };
    expect(effects(judged(forged, preset('development')), 'errors:')).toEqual(['blocks']);
  });

  it('is a limit on a signal that nobody receives, as not assessed', () => {
    const [m] = p.messages.filter((x) => x.signalIds.some((id) => p.signals.find((s) => s.id === id)?.endToEndMs !== undefined));
    const alone = committed(fromFiles(toFiles({ ...p, roles: Object.fromEntries(Object.entries(p.roles).map(([id, row]) => [id, Object.fromEntries(Object.entries(row).filter(([, r]) => r !== 'S'))])) } as Project)));
    expect(judged(named(alone), preset('controlled')).some((r) => r.key.startsWith(`unassessed:path:${m.id}/`) && r.key.endsWith('/') && r.effect === 'blocks')).toBe(true);
  });

  it('stays the same through a save and an opening', () => {
    const accepted = accept(p, 'unmapped:FCC-A');
    expect(judged(named(fromFiles(toFiles(accepted))), all)).toEqual(judged(accepted, all));
  });

  it('makes files that have to be asked for only where the policy asks', () => {
    expect(of(judged(p, preset('controlled')), 'files:c-codecs')).toEqual([]);
    const asked = judged(p, own({}, ['c-codecs', 'simulink']));
    expect(effects(asked, 'files:c-codecs')).toEqual(['blocks']);
    expect(effects(asked, 'files:c-headers')).toEqual(['optional']);
  });

  it('is empty when nothing was committed', () => {
    expect(judged(emptyProject(), preset('development'))).toMatchObject([{ key: 'standing:empty', effect: 'blocks' }]);
  });
});

describe('what was lost since the last release', () => {
  const start = releasable();
  const before: Project = { ...start, baselines: [] };
  const first = release(start, candidateOf(start), '2.4', 'someone', NOW);
  const loss: ReturnType<LossesBetween>[number] = { id: 'coverage-limit-removed:ICD-SIG-0611/delay', rule: 'coverage-limit-removed', evidence: '10 ms -> no limit', targets: [], item: 'Mach', level: 'Warning', text: 'The 10 ms limit was removed.', where: 'signals', devices: [] };

  it('gives no reason at the first release, and the evaluation has no base', () => {
    expect(first.error).toBeUndefined();
    expect(of(judged(before, preset('controlled'), () => [loss]), 'coverage:')).toEqual([]);
  });
  it('is asked of the two designs, and is accepted like a warning', () => {
    const seen: unknown[] = [];
    const losses: LossesBetween = (before, after) => { seen.push(before, after); return [loss]; };
    const p = first.project;
    expect(of(judged(p, preset('integration'), losses), 'coverage:')).toMatchObject([{ key: `coverage:${loss.id}`, effect: 'blocks', place: { screen: 'signals' } }]);
    expect(seen).toEqual([subjectOf(p).base!.design, subjectOf(p).design]);
    expect(effects(judged(p, preset('development'), losses), 'coverage:')).toEqual(['reported']);
    expect(effects(judged(acceptWarning(p, loss, 'Meant so', 'someone', NOW), preset('integration'), losses), 'coverage:')).toEqual(['accepted']);
    expect(evaluateRelease(p, p, preset('integration')).base).toEqual({ label: '2.4', checksum: p.baselines[0].checksum });
  });
  it('is not passed over in silence while nothing can compare', () => {
    expect(of(judged(first.project, preset('integration')), 'coverage:')).toMatchObject([{ key: 'coverage:not-compared', effect: 'blocks', nature: 'unassessed' }]);
    // The sample has a baseline from before they kept their content. What the history says of it has no checksum, so it is not asked.
    expect(of(judged(start, preset('integration'), () => [loss]), 'coverage:')).toMatchObject([{ key: 'coverage:not-compared', effect: 'reported' }]);
  });
});

describe('what stands beside the content', () => {
  const { effective } = preset('development');
  const clear = { lacking: [], pending: 0 };
  it('blocks with every policy', () => {
    expect(judgeStanding(clear, effective)).toEqual([]);
    expect(judgeStanding({ ...clear, pending: 2, same: '1.0', label: 'Taken.', altered: 'Altered.' }, effective).map((r) => [r.key, r.effect])).toEqual(
      ['altered', 'label', 'pending', 'same'].map((k) => [`standing:${k}`, 'blocks']));
  });
  it('asks for evidence of the second check only where the policy does, and takes silence for none', () => {
    const asks = { ...effective, recheck: { version: '0.0.40', sha256: 'a'.repeat(64) } };
    expect(judgeStanding(clear, asks)).toMatchObject([{ key: 'recheck:evidence', effect: 'blocks' }]);
    expect(judgeStanding({ ...clear, recheck: { fits: false, text: 'The last check was of r11.' } }, asks)[0].text).toBe('The last check was of r11.');
    expect(judgeStanding({ ...clear, recheck: { fits: true } }, asks)).toEqual([]);
  });
  it('finds a last release whose content was altered', () => {
    const start = releasable();
    const { project: p } = release(start, candidateOf(start), '2.4', 'someone', NOW);
    const altered = { ...p, baselines: [{ ...p.baselines[0], checksum: 'f'.repeat(64) }] };
    expect(evaluateRelease(altered, altered, preset('development')).reasons.map((r) => r.key)).toContain('standing:altered');
  });
  it('lets nothing pass with a policy that cannot be read', () => {
    expect(evaluation(subjectOf(candidate()), [unreadablePolicy('Odd.')], 'r1', undefined)).toMatchObject({ policy: null, result: 'blocked', reasons: [{ key: 'policy:unreadable', text: 'Odd.' }] });
  });
});

describe('a project without a policy', () => {
  /** Recorded from the program before there was an evaluator. */
  const ANSWERS: Record<string, string[]> = {
    'empty': ['empty: an empty design'],
    'the sample, with errors and edits': ['errors: 3 errors', 'pending: 18 uncommitted changes'],
    'errors, committed': ['errors: 3 errors'],
    'warnings and estimates': [],
    'released': ['same: nothing has changed since 2.4'],
    'released, then edited': ['pending: 1 uncommitted change'],
    'released, then committed': [],
    'released, then a warning accepted': [],
    'approval missing': ['approvals: 3 missing approvals (Systems approval, Flight control software approval and Air data supplier approval)'],
    'approval missing, by the saved rule': ['approvals: 3 missing approvals (Systems approval, Flight control software approval and Air data supplier approval)'],
    'approval missing and edited': ['pending: 1 uncommitted change', 'approvals: 3 missing approvals (Systems approval, Flight control software approval and Air data supplier approval)'],
    'one approval given': ['approvals: 2 missing approvals (Flight control software approval and Air data supplier approval)'],
    'all approvals given': [],
  };
  const p = releasable();
  const once = release(p, candidateOf(p), '2.4', 'someone', NOW).project;
  const edit = (x: Project): Project => ({ ...x, signals: x.signals.map((s, i) => (i ? s : { ...s, description: 'other words' })) });
  const strict: Project = { ...p, missingApprovals: 'block' };
  const all: Record<string, [Project, Project?]> = {
    empty: [emptyProject()], 'the sample, with errors and edits': [sampleProject()], 'errors, committed': [committed(sampleProject())],
    'warnings and estimates': [candidate()], released: [once], 'released, then edited': [edit(once)],
    'released, then committed': [commitChanges(edit(once), pendingChanges(edit(once)).map(changeId), { message: 'why', author: 'a', date: NOW })], 'released, then a warning accepted': [accept(once, 'unmapped:FCC-A')],
    'approval missing': [strict], 'approval missing, by the saved rule': [p, strict], 'approval missing and edited': [edit(strict)], 'one approval given': [approve(strict, candidateOf(strict), ROLE, 'R. Viewer', NOW).project],
    'all approvals given': [strict.approvals.reduce((x, role) => approve(x, candidateOf(x), role, 'R. Viewer', NOW).project, strict)],
  };

  it.each(Object.keys(all))('gives exactly the blockers of before: %s', (name) => {
    const [x, saved = x] = all[name];
    expect(blockersOf(x, saved).map((b) => `${b.kind}: ${b.text}`)).toEqual(ANSWERS[name]);
    const e = evaluateRelease(x, saved, undefined);
    expect(e.reasons.map((r) => `${r.key.split(':')[1]}: ${r.text}`).sort()).toEqual([...ANSWERS[name]].sort());
    expect(e).toMatchObject({ policy: null, result: ANSWERS[name].length ? 'blocked' : 'passes' });
  });
});
