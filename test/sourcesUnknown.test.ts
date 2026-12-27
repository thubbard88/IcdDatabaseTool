// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { reportOn } from '../src/checker/report';
import { run } from '../src/cli/run';
import { EXIT } from '../src/cli/result';
import { blockersOf } from '../src/core/baselines';
import { commitChanges, pendingChanges } from '../src/core/changes';
import { runChecks } from '../src/core/checks';
import { changeId } from '../src/core/diff';
import { lostCoverage } from '../src/core/lostCoverage';
import type { Project } from '../src/core/model/types';
import { evaluateRelease } from '../src/core/releaseEvaluation';
import { presetPolicy, PRESETS, setReleasePolicy, type PolicyValues, type PresetName } from '../src/core/releasePolicy';
import { rename } from '../src/core/rename';
import { setSourceNeed, type SourceNeedFields } from '../src/core/sourceNeeds';
import { folderOf } from './cliFolder';
import { storable } from './lostCoverageFixture';
import { fromPlain } from './present';
import { project, type Sent } from './sourcesFixture';

/* A need for sources of which nobody can tell whether it is met is no pass: a release policy blocks it, until a person says with a reason what is so (issue #406). */

/** Two concentrators that read one ADC, and send its value on. */
const PASSED_ON: Sent[] = [{ from: 'ADC', to: ['C1', 'C2'], on: ['A'] }, { from: 'C1', to: ['FCC', 'EFIS'], on: ['B'] }, { from: 'C2', to: ['FCC', 'EFIS'], on: ['C'] }];
const OWN = ['C1', 'C2'].map((device) => ({ device, reason: 'It has a probe of its own.' }));
const need = (p: Project, more: Partial<SourceNeedFields> = {}): Project => { const r = setSourceNeed(p, { signalId: p.signals[0].id, receiver: 'FCC', nominal: 2, minimum: 1, ...more }); if (r.refused !== undefined) throw new Error(r.refused); return r.project; };
const commit = (p: Project): Project => commitChanges(p, pendingChanges(p).map(changeId), { author: 'Ann', message: 'm', date: '2026-01-01T00:00:00Z' });
const base = (sent = PASSED_ON): Project => { const p = project(sent); return { ...storable({ ...p, signals: p.signals.map((s) => ({ ...s, id: 'ICD-SIG-100611' })), messages: p.messages.map((m) => ({ ...m, subsystemId: 'data', signalIds: ['ICD-SIG-100611'] })), subsystems: [{ id: 'data', name: 'Data' }] } as Project), approvals: [] }; };
const about = (p: Project) => evaluateRelease(p).reasons.filter((r) => /sources/.test(r.text));

describe('a need of which it is not known whether it is met', () => {
  const p = need(need(base()), { receiver: 'EFIS' });
  const under = (name: PresetName, q = p) => commit(setReleasePolicy(q, name));
  it('blocks where the policy blocks what is not assessed, one reason for each LRU, and is listed elsewhere', () => {
    for (const [name, effect] of [['development', 'reported'], ['integration', 'blocks'], ['controlled', 'blocks']] as const) {
      expect(about(under(name)).map((r) => [r.key, r.rule, r.effect, r.nature, r.item])).toEqual(p.sourceNeeds!.map((n) => [`unassessed:sources:${n.id}`, 'unassessed', effect, 'unassessed', expect.stringMatching(/ at (FCC|EFIS)$/)]));
    }
  });
  it('says how to settle it, and a written reason does', () => {
    const [r] = about(under('controlled'));
    expect(r.mend).toMatch(/with a reason/);
    expect(r.mend).toContain('Sources');
    const settled = need(need(p, { own: OWN }), { receiver: 'EFIS', own: OWN });
    expect(about(under('controlled', settled))).toEqual([]);
  });
  it('keeps its key when an LRU is renamed', () => {
    expect(about(commit(rename(under('controlled'), 'devices', 'FCC', 'FCC-9'))).map((r) => r.key)).toEqual(about(under('controlled')).map((r) => r.key));
  });
  it('does not block without a policy, and is listed in Checks once for each LRU, with a key of its own', async () => {
    const q = commit(p);
    expect(blockersOf(q)).toEqual([]);
    expect(runChecks(q).unassessed.filter((u) => /has the sources/.test(u.text))).toHaveLength(2);
    const { unassessed } = JSON.parse((await run(['validate', folderOf(q), '--json'])).stdout) as { unassessed: { key: string; text: string }[] };
    expect(new Set(unassessed.filter((u) => /has the sources/.test(u.text)).map((u) => u.key)).size).toBe(2);
  });
  it('gets the same answer from the command line tool and the checker', async () => {
    const q = under('controlled');
    const core = about(q);
    const tool = JSON.parse((await run(['release', 'check', folderOf(q), '--json'])).stdout) as { reasons: typeof core };
    expect(tool.reasons.filter((r) => r.key.startsWith('unassessed:sources:'))).toEqual(core);
    const ME = { version: '0.0.0', sha256: 'c'.repeat(64) };
    const { report } = reportOn({ project: 1, commit: 1, policyNumber: 1, decisions: 1, revision: 'r1', design: fromPlain(q).committed, dispositions: [], policy: { ...presetPolicy('controlled', 1), recheck: ME }, approvals: [], selfApproval: false }, ME)!;
    expect(report.reasons.filter((r) => r.key.startsWith('unassessed:sources:'))).toEqual(core);
    // Nothing that is known to be wrong.
    const only: PolicyValues = { rules: { ...PRESETS.development.rules, unassessed: 'block' }, files: [] };
    expect((await run(['release', 'check', folderOf(commit(setReleasePolicy(p, only)))])).code).toBe(EXIT.unassessed);
  });
});

describe('lost coverage', () => {
  const met = need(base(), { own: OWN });
  const since = (from: Project, to: Project) => lostCoverage(from, to).map((f) => [f.id, f.before, f.after, f.text]);
  const ID = `coverage-not-verified:ICD-SIG-100611/${met.sourceNeeds![0].receiver}/sources`;
  it('is a need that was met and of which that is not known any more', () => {
    expect(since(met, need(met))).toEqual([[ID, 'met', 'unknown', expect.stringMatching(/^It is not known any more whether FCC has the independent sources of SIG that it needs\. .* may only pass it on.*Before, it was met, as modelled\.$/)]]);
    // Nobody touched the need: the connections are others now.
    const apart = need(base(PASSED_ON.slice(1)));
    const now = { ...base(), sourceNeeds: need(base()).sourceNeeds };
    const from = { ...apart, sourceNeeds: now.sourceNeeds, devices: apart.devices.map((d) => ({ ...d, uid: now.devices.find((x) => x.id === d.id)!.uid })) };
    expect(since(from, now).map(([id]) => id)).toContain(ID);
  });
  it('is told as well where the need asks for more now, only if what it asked before is not known either', () => {
    expect(since(need(met, { own: OWN, losses: ['lru'] }), need(met)).map(([id]) => id)).toEqual([ID]);
    const one = need(base(), { nominal: 1, losses: [] });
    expect(since(one, need(one, { losses: [] }))).toEqual([]);
  });
  it('is nothing where it was unknown before, or is met or not met now', () => {
    expect(since(need(base()), need(base()))).toEqual([]);
    expect(since(need(base()), { ...need(base()), description: 'x' } as Project)).toEqual([]);
    expect(since(met, { ...met })).toEqual([]);
  });
});
