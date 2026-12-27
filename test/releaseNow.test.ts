import { describe, expect, it } from 'vitest';
import { blockedText, candidateOf, release, sameDesignText } from '../src/core/baselines';
import { approve } from '../src/core/approvals';
import { acceptWarning } from '../src/core/dispositions';
import { checksOf } from '../src/core/shared';
import { governedPolicy } from '../src/core/governed';
import type { Governed } from '../src/core/model/governed';
import type { Project } from '../src/core/model/types';
import { evaluateRelease } from '../src/core/releaseEvaluation';
import { releaseNow } from '../src/core/releaseNow';
import { PRESETS, setReleasePolicy } from '../src/core/releasePolicy';
import { releasable } from './releaseFixture';

/* The one count of what blocks a release, for Baselines and every step of Prepare a baseline release (#403, #405). */

const NOW = '2026-05-06T07:08:09Z';
const RECHECK = { version: '0.0.40', sha256: 'a'.repeat(64) };
const server = (more: Partial<Governed> = {}): Governed => ({
  account: 'ann', rights: [], rules: { number: 1, required: ['Systems', 'Safety'], selfApproval: false }, commits: 1, releases: 0, approvals: [],
  check: { says: 'r1 has not been checked independently.', evidence: null, checkers: [], last: null }, ...more,
});
const strict = (): Project => ({ ...releasable(), dispositions: [], approvals: ['Systems', 'Safety'], releasePolicy: governedPolicy('controlled', RECHECK) });
const blocking = (now: ReturnType<typeof releaseNow>) => now.evaluation!.reasons.filter((r) => r.effect === 'blocks');

describe('what stands in the way of a release now', () => {
  it('names the points, the approvals and the second check apart, and together they are all the reasons', () => {
    const p = strict();
    const now = releaseNow(p, p, server());
    const text = blockedText(now.blockers)!;
    expect(now.blockers.map((b) => b.kind)).toEqual(['approvals', 'policy', 'recheck']);
    expect(text).toMatch(/^Blocked by 2 missing approvals \(Systems and Safety\), \d+ points of the release policy and a second check that has not passed$/);
    expect(Number(/(\d+) points/.exec(text)![1]) + 2 + 1).toBe(blocking(now).length);
  });

  it('goes by the accepted warnings that are saved where a server records the release', () => {
    const saved = strict();
    const [r] = blocking(releaseNow(saved, saved)).filter((x) => x.rule === 'warnings' || x.rule === 'receivers');
    expect(r).toBeDefined();
    const p = { ...saved, dispositions: releasable().dispositions };
    expect(releaseNow(p, saved, server())).toEqual(releaseNow(saved, saved, server()));
  });

  it('does not count that nothing changed beside what makes another release of it', () => {
    const policy = { rules: { ...PRESETS.development.rules, approvals: 'report' as const }, files: [] };
    const p = setReleasePolicy({ ...releasable(), approvals: [] }, policy);
    const once = release(p, candidateOf(p), '2.4', 'someone', NOW).project;
    expect(releaseNow(once).blockers).toEqual([{ kind: 'same', text: 'nothing has changed since 2.4' }]);
    const other = setReleasePolicy(once, { ...policy, rules: { ...policy.rules, warnings: 'settle' } });
    expect(evaluateRelease(other).reasons.some((r) => r.key === 'standing:same')).toBe(true);
    const now = releaseNow(other);
    expect(now.blockers).toEqual([{ kind: 'policy', text: `${blocking(now).length} points of the release policy` }]);
  });

  it('says so beside a second check that is out of date, as that changes nothing', () => {
    const p: Project = { ...releasable(), dispositions: [], approvals: [], releasePolicy: governedPolicy({ rules: { ...PRESETS.development.rules, approvals: 'block' }, files: [] }, RECHECK) };
    const rules = { number: 1, required: [], selfApproval: false };
    const passed = server({ rules, check: { says: null, evidence: 3, checkers: [], last: null } });
    const once = release(p, candidateOf(p), '2.4', 'someone', NOW, p, { recheck: { fits: true } }).project;
    expect(releaseNow(once, once, passed).blockers.map((b) => b.kind)).toEqual(['same']);
    const now = releaseNow(once, once, server({ rules }));
    expect(now.blockers.map((b) => b.kind)).toEqual(['same', 'recheck']);
    expect(blockedText(now.blockers)).toBe('Nothing has changed since 2.4');
  });

  it('says that the design is the one of the last release, and what else differs', () => {
    const p = releasable();
    expect(sameDesignText(p)).toBeUndefined();
    const once = release(p, candidateOf(p), '2.4', 'someone', NOW).project;
    expect(sameDesignText(once)).toBe('The committed design is the same as in baseline 2.4. Nothing else differs so far.');
    const [warning] = checksOf(once).findings.filter((f) => f.level === 'Warning' && !once.dispositions?.some((d) => d.finding === f.id));
    const accepted = acceptWarning(once, warning, 'known', 'someone', NOW);
    expect(sameDesignText(accepted)).toBe('The committed design is the same as in baseline 2.4. Only the accepted warnings differ.');
    const approved = approve(accepted, candidateOf(accepted), accepted.approvals[0], 'someone', NOW).project;
    expect(sameDesignText(approved)).toBe('The committed design is the same as in baseline 2.4. Only the accepted warnings and the approvals differ.');
    expect(releaseNow(approved).blockers).toEqual([]);
  });

  it('is what it always was without a policy', () => {
    const p = releasable();
    expect(releaseNow(p)).toEqual({ blockers: [] });
    expect(releaseNow(p, p, server({ check: undefined }))).toEqual({ blockers: [{ kind: 'approvals', text: '2 missing approvals (Systems and Safety)' }] });
  });
});
