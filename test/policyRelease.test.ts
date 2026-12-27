// @vitest-environment node
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { verify } from '../src/cli/verify';
import { approvalsAt, approvalsLacking, approvalStates, approve, askFor, underOtherPolicy } from '../src/core/approvals';
import { blockedText, blockersOf, candidateOf, checkedText, policyRows, release } from '../src/core/baselines';
import { commitChanges, pendingChanges } from '../src/core/changes';
import { changeId } from '../src/core/diff';
import { acceptWarning } from '../src/core/dispositions';
import type { Project } from '../src/core/model/types';
import { MANIFEST, releaseFiles, writeRelease } from '../src/core/releaseFiles';
import { evaluateRelease } from '../src/core/releaseEvaluation';
import { policyIn, PRESETS, rulingOf, rulingSum, setReleasePolicy, type PolicyValues } from '../src/core/releasePolicy';
import { checksOf } from '../src/core/shared';
import { named } from '../src/core/stored/names';
import { prepareSave } from '../src/extension/prepareSave';
import { fromFiles, toFiles } from './present';
import { releasable } from './releaseFixture';

/* Issue #403: a release of an ordinary project that has a release policy. That one without it stays as it is: noPolicy.test.ts. */

const NOW = '2026-05-06T07:08:09Z';
const p = releasable();
const [ROLE] = p.approvals;
const values = (rules: Partial<PolicyValues['rules']> = {}): PolicyValues => ({ rules: { ...PRESETS.development.rules, ...rules }, files: [] });
const approved = (x: Project): Project => x.approvals.reduce((y, r) => approve(y, candidateOf(y), r, 'R. Viewer', NOW).project, x);
const made = (x: Project, stored = x, label = '2.4') => release(x, candidateOf(x), label, 'someone', NOW, stored);
const save = (before: Project | undefined, after: Project) => { const r = prepareSave(before, after, 'Ann', NOW); return 'refused' in r ? r.refused : 'stored'; };
const describeFirst = (x: Project): Project => ({ ...x, signals: x.signals.map((s, i) => (i ? s : { ...s, description: 'other words' })) });
const commitAll = (x: Project): Project => commitChanges(x, pendingChanges(x).map(changeId), { message: 'why', author: 'a', date: NOW });
const kinds = (x: Project, stored = x) => blockersOf(x, stored).map((b) => b.kind);

describe('setting a release policy', () => {
  it('counts each change, and gives back the very same project where nothing changes', () => {
    const one = setReleasePolicy(p, 'development');
    expect(policyIn(one)!.policy).toMatchObject({ form: 1, number: 1, preset: 'development', recheck: null, ...PRESETS.development });
    expect(setReleasePolicy(one, 'development')).toBe(one);
    expect(setReleasePolicy(one, values())).toBe(one);
    const two = setReleasePolicy(one, values({ approvals: 'block' }));
    expect(policyIn(two)!.policy).toMatchObject({ number: 2, preset: 'own' });
    expect(policyIn(setReleasePolicy(two, 'controlled'))!.policy).toMatchObject({ number: 3, preset: 'controlled' });
    expect(p.releasePolicy).toBeUndefined();
  });
  it('writes the rule on missing approvals along with it', () => {
    expect(setReleasePolicy({ ...p, missingApprovals: 'block' }, 'development').missingApprovals).toBe('warn');
    expect(setReleasePolicy(p, 'controlled').missingApprovals).toBe('block');
  });
  it('takes the place of one that cannot be read, with the next number', () => {
    const odd = { ...p, releasePolicy: { form: 9, number: 4 } };
    expect(policyIn(setReleasePolicy(odd, 'integration'))!.policy).toMatchObject({ number: 5, preset: 'integration' });
    expect(policyIn(setReleasePolicy({ ...p, releasePolicy: 'odd' }, 'integration'))!.policy!.number).toBe(1);
  });
});

describe('what blocks a release by a policy', () => {
  it('is what the evaluation has, put together by kind', () => {
    const strict = setReleasePolicy(p, 'controlled');
    const { reasons, result } = evaluateRelease(strict);
    expect(result).toBe('blocked');
    const points = reasons.filter((r) => r.effect === 'blocks' && r.rule !== 'approvals').length;
    expect(points).toBeGreaterThan(1);
    expect(blockersOf(strict)).toEqual([
      { kind: 'approvals', text: '3 missing approvals (Air data supplier approval, Flight control software approval and Systems approval)' }, { kind: 'policy', text: `${points} points of the release policy` },
    ]);
    expect(made(strict).error).toMatch(/^Not released: 3 missing approvals .* and \d+ points of the release policy\.$/);
    expect(blockersOf(setReleasePolicy(p, 'development'))).toEqual([]);
  });
  it('has the words of before for what always blocks', () => {
    const open = setReleasePolicy(p, 'development');
    const edited = describeFirst(open);
    expect(blockersOf(edited)).toEqual([{ kind: 'pending', text: '1 uncommitted change' }]);
    const once = made(open).project;
    expect(blockedText(blockersOf(once))).toBe('Nothing has changed since 2.4');
    expect(kinds(commitAll(describeFirst(once)))).toEqual([]);
  });
  it('holds until another policy is saved, and does not take one that is not', () => {
    const [open, strict] = [setReleasePolicy(p, 'development'), setReleasePolicy(p, 'controlled')];
    for (const [now, stored] of [[open, strict], [open, p], [p, open], [askFor(open, 'Other'), open]]) {
      expect(blockersOf(now, stored).map((b) => b.text).join()).toContain('a release policy that is not saved');
      expect(made(now, stored).error).toMatch(/not saved/);
    }
  });
  it('is a policy that cannot be read, and nothing else is stopped by it', () => {
    const odd: Project = { ...p, releasePolicy: { form: 1, estimate: 'block' } };
    expect(blockedText(blockersOf(odd))).toBe('Blocked by a release policy that cannot be read');
    expect(evaluateRelease(odd).reasons).toMatchObject([{ key: 'policy:unreadable', text: 'The release policy has "estimate", which this version does not know.' }]);
    expect(save(odd, describeFirst(odd))).toBe('stored');
    expect(save(odd, commitAll(describeFirst(odd)))).toBe('stored');
    expect(approvalsAt(approved(odd)).missing).toEqual([]);
    expect(save(odd, approved(odd))).toBe('stored');
    expect(save(odd, setReleasePolicy(odd, 'development'))).toBe('stored');
    const forced = made({ ...p, releasePolicy: undefined }).project;
    expect(save(odd, { ...forced, releasePolicy: odd.releasePolicy })).toMatch(/^Release 2\.4 cannot be stored: the release policy cannot be read\. .*"estimate"/);
  });
});

describe('an approval in a project with a policy', () => {
  const strict = setReleasePolicy(p, values({ approvals: 'block' }));
  it('names the policy it was given under, and ends with any change of it', () => {
    const all = approved(strict);
    expect(all.approvalRecords!.map((r) => r.policy)).toEqual(all.approvals.map(() => rulingSum(strict)));
    expect([kinds(all), approvalsLacking(all, all)]).toEqual([[], []]);
    // A stricter one, a weaker one, and another list of approvals.
    for (const other of [setReleasePolicy(all, 'controlled'), setReleasePolicy(all, 'development'), askFor(all, 'Other')]) {
      expect(approvalsAt(other).given).toEqual([]);
      expect(approvalStates(other)[0].earlier).toHaveLength(1);
      expect(underOtherPolicy(other, other.approvalRecords![0])).toBe(true);
    }
    // The same rules again are the same policy, whatever its number.
    const back = setReleasePolicy(setReleasePolicy(all, 'controlled'), values({ approvals: 'block' }));
    expect([policyIn(back)!.policy!.number, approvalsAt(back).missing]).toEqual([3, []]);
  });
  it('from before the policy does not count, and can be given again', () => {
    const before = setReleasePolicy(approved(p), values({ approvals: 'block' }));
    expect(kinds(before)).toEqual(['approvals']);
    const again = approve(before, candidateOf(before), ROLE, 'R. Viewer', NOW);
    expect(again.error).toBeUndefined();
    expect(again.project.approvalRecords).toHaveLength(3);
    expect(approvalsAt(again.project).given.map((r) => r.role)).toEqual([ROLE]);
    // One that is new under this policy needs a name, also where the same role approved the same content before.
    expect(save(before, { ...before, approvalRecords: again.project.approvalRecords!.map((r) => ({ ...r, name: r.policy ? '' : r.name })) })).toMatch(/no usable name/);
  });
});

describe('a release by a policy', () => {
  const strict = setReleasePolicy(p, values({ approvals: 'block' }));
  const all = approved(strict);
  const { project: done, error } = made(all);
  const [b, ...earlier] = done.baselines;
  const withRelease = (x: object): Project => ({ ...done, baselines: [{ ...b, ...x }, ...earlier] });

  it('holds the policy in full and what was found, also in a folder', () => {
    expect(error).toBeUndefined();
    expect(b.policy).toEqual({ number: 1, checksum: rulingSum(strict), effective: (rulingOf(strict) as { effective: unknown }).effective });
    expect(b.evaluation).toMatchObject({ result: 'passes', policy: { number: 1, preset: 'own' }, candidate: candidateOf(p), base: { label: '2.3' } });
    expect(b.checked).toBeUndefined();
    const back = named(fromFiles(toFiles(done)));
    expect(back.baselines[0]).toEqual(JSON.parse(JSON.stringify(b)));
    expect(approvalsAt(back).missing).toEqual([]);
  });
  it('is stored, with edits that were typed meanwhile', () => {
    expect(save(all, done)).toBe('stored');
    expect(save(all, describeFirst(done))).toBe('stored');
  });
  it('is not stored together with another policy or another list of approvals', () => {
    const open = made(setReleasePolicy(p, 'development')).project;
    const why = /^Release 2\.4 cannot be stored: the same save changes the release policy/;
    expect(save(p, open)).toMatch(why);
    expect(save(strict, open)).toMatch(why);
    expect(save(all, { ...done, approvals: [] })).toMatch(why);
    expect(save(all, { ...done, releasePolicy: undefined })).toMatch(why);
    // One after the other is fine.
    expect(save(p, setReleasePolicy(p, 'development'))).toBe('stored');
  });
  it('is judged again by the host, whatever the page says', () => {
    const forced = made({ ...all, approvalRecords: [], releasePolicy: undefined, missingApprovals: 'warn' }).project;
    const claims = { ...forced, releasePolicy: strict.releasePolicy, baselines: [{ ...forced.baselines[0], policy: b.policy, evaluation: b.evaluation }, ...earlier] };
    expect(save(strict, claims)).toMatch(/^Release 2\.4 cannot be stored: its release policy blocks it for 3 reasons\. /);
    expect(save(all, withRelease({ policy: undefined }))).toMatch(/does not hold the release policy/);
    expect(save(all, withRelease({ evaluation: undefined }))).toMatch(/what it says of its evaluation/);
    expect(save(all, withRelease({ evaluation: { ...b.evaluation!, reasons: [] } }))).toMatch(/what it says of its evaluation/);
    expect(save(all, withRelease({ checksum: 'f'.repeat(64) }))).toMatch(/no longer matches its checksum/);
    expect(save(all, withRelease({ label: '2.3', id: 'other' }))).toMatch(/already a baseline 2\.3/);
  });
  it('needs a reason for what the policy settles, and passes with it', () => {
    const settle = setReleasePolicy(p, values({ warnings: 'settle' }));
    const ids = evaluateRelease(settle).reasons.filter((r) => r.effect === 'blocks').map((r) => r.key.replace(/^warnings:/, ''));
    expect(ids.length).toBeGreaterThan(0);
    const settled = checksOf(settle).findings.filter((f) => f.level === 'Warning').reduce((x, f) => acceptWarning(x, f, 'Known', 'someone', NOW), settle);
    expect(kinds(settled)).toEqual([]);
    const { project } = made(settled);
    expect(save(settled, project)).toBe('stored');
    expect(save(settled, { ...project, dispositions: [] })).toMatch(/its release policy blocks it/);
  });
  it('is named in the list of its files, with who checked it, and `release verify` holds the two together', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'icd-policy-'));
    try {
      const files = releaseFiles(b, 'values').filter((f) => !f.skip);
      const write = async (path: string, content: Uint8Array) => { mkdirSync(dirname(join(folder, path)), { recursive: true }); writeFileSync(join(folder, path), content); return { outcome: 'saved' } as never; };
      await writeRelease(b, files, [], {}, write, () => {}, { mode: 'values' });
      const text = readFileSync(join(folder, MANIFEST), 'utf8');
      expect(text).toContain(`# Policy,"own, number 1, sha256 ${rulingSum(strict)}"`);
      expect(text).toContain('# Checked by,Checks as reported by the workbench that released it');
      const wrong = async (x: Project) => ((await verify(folder, { folder: '', project: x, revision: '', notes: [] }, undefined)).data as unknown as { findings: { key: string }[] }).findings.map((f) => f.key).filter((k) => k.startsWith('release-identity'));
      expect(await wrong(done)).toEqual([]);
      // The files say what was known where they were made, and the folder alone does not tell which of it is so.
      const checked = { name: 'checker', date: NOW, version: '0.0.40', sha256: 'a'.repeat(64), event: 7 };
      const second = withRelease({ checked });
      for (const release of [undefined, null, { check: 7 }]) {
        await writeRelease(second.baselines[0], files, [], {}, write, () => {}, { mode: 'values' }, async () => ({ project: 'P', number: 9, sum: 'b'.repeat(64), read: NOW, release }));
        expect(readFileSync(join(folder, MANIFEST), 'utf8')).toContain(String(policyRows(second.baselines[0], release)[1][1]));
        expect(await wrong(second)).toEqual([]);
        expect(await wrong(withRelease({ checked: { ...checked, name: 'other' } }))).toEqual(release === null ? [] : ['release-identity:Checked by']);
      }
      await writeRelease(b, files, [], {}, write, () => {}, { mode: 'values' });
      expect(await wrong(withRelease({ policy: { ...b.policy!, number: 2 } }))).toEqual(['release-identity:Policy']);
      expect(await wrong(withRelease({ policy: undefined }))).toEqual(['release-identity:Checked by', 'release-identity:Policy']);
    } finally { rmSync(folder, { recursive: true, force: true }); }
  });
  it('says who checked it', () => {
    const checked = { name: 'checker', date: NOW, version: '0.0.40', sha256: 'a'.repeat(64), event: 7 };
    // Only the record of the server counts, and not what the release says of itself.
    expect(checkedText({ ...b, checked }, { check: 7 })).toBe(`Checked again by the account checker with checker 0.0.40, ${NOW}`);
    expect(policyRows({ ...b, checked }, { check: 7 })[1]).toEqual(['# Checked by', `checker, checker 0.0.40, ${NOW}`]);
    for (const [server, says] of [[undefined, `As the release says, not verified: checker, checker 0.0.40, ${NOW}`], [null, 'Checks as written before the project was governed, not verified'],
      [{ check: null }, 'Checks as reported by the releasing account. Not checked again'], [{ check: 8 }, 'Checks as reported by the releasing account. Not checked again']] as const) {
      expect(checkedText({ ...b, checked }, server)).toBe(says);
      expect(policyRows({ ...b, checked }, server)[1]).toEqual(['# Checked by', says]);
    }
    expect(checkedText({ ...b, policy: { ...b.policy!, effective: { ...b.policy!.effective, selfApproval: false } } })).toBe('Checks as reported by the releasing account. Not checked again');
    // As the server writes a release of a governed project that asked for no second check.
    expect(named(fromFiles(toFiles(withRelease({ checked: null })))).baselines[0].checked).toBeNull();
    expect(checkedText({ ...b, checked: null })).toBe('Checks as reported by the workbench that released it');
    expect(checkedText(earlier[0], { check: null })).toBe('Checks as reported by the releasing account. Not checked again');
    expect(policyRows(earlier[0])).toEqual([]);
  });
  it('can be copied to a place that holds nothing, with those from before the policy', () => {
    expect(save(undefined, done)).toBe('stored');
    expect(save(undefined, setReleasePolicy(done, 'controlled'))).toBe('stored');
  });
});
