// @vitest-environment node
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { run } from '../src/cli/run';
import { EXIT } from '../src/cli/result';
import { approve } from '../src/core/approvals';
import { candidateOf, release } from '../src/core/baselines';
import type { Project } from '../src/core/model/types';
import { evaluateRelease } from '../src/core/releaseEvaluation';
import { effectivePolicy, policyChecksum, presetPolicy, PRESETS, type PresetName, type ReleasePolicy, type Rules } from '../src/core/releasePolicy';
import { designOf } from '../src/core/stored/migrate';
import { stored } from '../src/core/stored/names';
import { sampleProject } from '../src/webview/model/sample';
import { folderOf, held, put, scratch } from './cliFolder';
import { releasable } from './releaseFixture';

/* Issue #403: `release check` says what the core says, and a policy from outside can only make it stricter. */

const json = async (...args: string[]) => { const r = await run([...args, '--json']); return { ...r, out: JSON.parse(r.stdout) }; };
const committed = (p: Project): Project => ({ ...p, committed: designOf(stored(p)) });
/** Critical paths within their limit by estimate only, and headers that are left out. */
const candidate = (): Project => { const p = releasable(); return committed({ ...p, approvals: [], signals: p.signals.map((s) => (s.endToEndMs === undefined ? s : { ...s, latencyMs: 1000, endToEndMs: 100_000 })) }); };
const own = (rules: Partial<Rules>, files: ReleasePolicy['files'] = []): ReleasePolicy => ({ ...presetPolicy('development', 4), preset: 'own', rules: { ...PRESETS.development.rules, ...rules }, files });
const under = (policy: unknown, p: Project = candidate()): Project => ({ ...p, releasePolicy: policy });
const fileOf = (content: unknown) => join(put(scratch(), { 'policy.json': typeof content === 'string' ? content : JSON.stringify(content) }), 'policy.json');
const check = (folder: string, ...more: string[]) => json('release', 'check', folder, ...more);

describe('the exit code', () => {
  it('is 0 when nothing blocks', async () => {
    const r = await check(folderOf(under(presetPolicy('development', 2))));
    expect([r.code, r.out.result]).toEqual([EXIT.ok, 'passes']);
  });
  it('is 20 when something known to be wrong blocks, even with something not assessed beside it', async () => {
    const r = await check(folderOf(under(presetPolicy('controlled', 2))));
    expect(r.out.reasons.some((x: { nature: string; effect: string }) => x.effect === 'blocks' && x.nature === 'unassessed')).toBe(true);
    expect([r.code, r.out.result]).toEqual([EXIT.failing, 'blocked']);
  });
  it('is 21 when only what is not assessed blocks', async () => {
    const r = await check(folderOf(under(own({ estimated: 'block' }))));
    expect(new Set(r.out.reasons.filter((x: { effect: string }) => x.effect === 'blocks').map((x: { nature: string }) => x.nature))).toEqual(new Set(['unassessed']));
    expect([r.code, r.out.result]).toEqual([EXIT.unassessed, 'blocked']);
  });
  it('is 30 for a policy of the project that cannot be read, also with --policy', async () => {
    const folder = folderOf(under({ ...presetPolicy('development', 2), estimate: 1 }));
    for (const more of [[], ['--policy', 'controlled']]) {
      const r = await check(folder, ...more);
      expect(r.code).toBe(EXIT.invalid);
      expect(r.out.error).toContain('The release policy has "estimate", which this version does not know.');
    }
  });
  it.each([
    ['is not there', join('no', 'such', 'policy.json')], ['is not JSON', fileOf('{')], ['has an unknown value', fileOf({ ...presetPolicy('development', 1), preset: 'strict' })],
  ])('is 30 for a given policy that %s', async (_, given) => {
    const r = await check(folderOf(candidate()), '--policy', given);
    expect([r.code, typeof r.out.error]).toEqual([EXIT.invalid, 'string']);
  });
});

describe('the answer', () => {
  it('is that of the core, for the project and for what stands beside its content', async () => {
    const p = under(presetPolicy('integration', 7), releasable());
    const core = evaluateRelease(p, p, { number: 7, effective: effectivePolicy(presetPolicy('integration', 7), { approvals: p.approvals })! });
    const { out } = await check(folderOf(p));
    const { policy, candidate: of, base, result, reasons } = out;
    expect({ policy, candidate: of, base, result, reasons }).toEqual(JSON.parse(JSON.stringify(core)));
    expect(out.sources).toEqual({ project: { number: 7, preset: 'integration' }, given: null });
    expect(out.summary.blocks).toBe(core.reasons.filter((x) => x.effect === 'blocks').length);
  });
  it('lists for people what blocks, with what to do, and says that a first release had nothing to compare with', async () => {
    const p = under(presetPolicy('controlled', 1), { ...candidate(), baselines: [] });
    const r = await run(['release', 'check', folderOf(p)]);
    expect(r.stdout).toContain('Release policy: controlled, number 1');
    expect(r.stdout).toContain('Blocks the release');
    expect(r.stdout).toContain('Give the figures that prove the delay.');
    expect(r.stdout).toContain('Nothing to compare with');
    expect(r.stdout).toContain('Result: failing (exit code 20).');
  });
  it('is what a release was always blocked by, without any policy', async () => {
    const p = sampleProject();
    const r = await check(folderOf(p));
    expect(r.out).toMatchObject({ policy: null, sources: { project: null, given: null }, result: 'blocked' });
    expect(r.out.reasons).toEqual(JSON.parse(JSON.stringify(evaluateRelease(p, p, undefined).reasons)));
    expect(r.code).toBe(EXIT.failing);
    expect((await check(folderOf(releasable()))).code).toBe(EXIT.ok);
  });
  it('writes nothing', async () => {
    const folder = folderOf(under(presetPolicy('controlled', 1)));
    const before = held(folder);
    await check(folder, '--policy', 'controlled');
    expect(held(folder)).toEqual(before);
  });
});

describe('a given policy', () => {
  it('leaves an approval that was given under the policy of the project', async () => {
    const asked = under(presetPolicy('integration', 2), { ...releasable(), approvals: ['Systems approval'] });
    const lacking = (out: { reasons: { key: string }[] }) => out.reasons.some((x) => x.key === 'approvals:Systems approval');
    expect(lacking((await check(folderOf(asked))).out)).toBe(true);
    const given = approve(asked, candidateOf(asked), 'Systems approval', 'someone', '2026-05-06T07:08:09Z');
    expect(given.error).toBeUndefined();
    const folder = folderOf(given.project);
    for (const more of [[], ['--policy', 'controlled']]) expect(lacking((await check(folder, ...more)).out)).toBe(false);
  });
  const sets = async (folder: string, given: string) => {
    const { out } = await check(folder, '--policy', given);
    return { out, blocking: out.reasons.filter((x: { effect: string }) => x.effect === 'blocks').map((x: { key: string }) => x.key).sort() as string[] };
  };
  it('counts alone in a project without one', async () => {
    for (const name of Object.keys(PRESETS) as PresetName[]) {
      const p = candidate();
      const { out } = await sets(folderOf(p), name);
      const effective = effectivePolicy(undefined, { approvals: [] }, presetPolicy(name, 1))!;
      expect(out.policy).toEqual({ number: 0, preset: name, checksum: policyChecksum(effective) });
      expect(out.sources).toEqual({ project: null, given: { from: name, number: null, preset: name } });
    }
  });
  it('cannot make the policy of the project weaker, rule by rule', async () => {
    const folder = folderOf(under(presetPolicy('controlled', 3)));
    const { blocking: alone } = await sets(folder, 'controlled');
    const { out, blocking } = await sets(folder, 'development');
    expect(blocking).toEqual(alone);
    expect(out.policy).toMatchObject({ number: 3, preset: 'controlled' });
    expect(out.sources).toEqual({ project: { number: 3, preset: 'controlled' }, given: { from: 'development', number: null, preset: 'development' } });
  });
  it('adds its stricter rules and its files to those of the project', async () => {
    const mine = own({ estimated: 'block' });
    const file = fileOf(own({ warnings: 'settle' }, ['c-headers']));
    const { out } = await sets(folderOf(under(mine)), file);
    const effective = effectivePolicy(mine, { approvals: [] }, own({ warnings: 'settle' }, ['c-headers']))!;
    expect(out.policy).toEqual({ number: 4, preset: 'own', checksum: policyChecksum(effective) });
    expect(out.sources.given).toEqual({ from: file, number: 4, preset: 'own' });
    expect(effective.rules).toMatchObject({ estimated: 'block', warnings: 'settle' });
    expect(out.reasons.some((x: { key: string; effect: string }) => x.key.startsWith('files:c-headers:') && x.effect === 'blocks')).toBe(true);
  });
  it('can be the file of a base branch, also when the head has none', async () => {
    const base = folderOf(under(presetPolicy('controlled', 5)));
    const head = folderOf(candidate());
    const r = await check(head, '--policy', join(base, 'release-policy.json'));
    expect([r.code, r.out.policy.preset]).toEqual([EXIT.failing, 'controlled']);
  });
});

describe('nothing changed since the last release', () => {
  const releasedUnder = (policy?: ReleasePolicy): Project => {
    const p: Project = { ...releasable(), approvals: [], ...(policy ? { releasePolicy: policy } : {}) };
    const { project, error } = release(p, candidateOf(p), '2.4', 'someone', '2026-05-06T07:08:09Z');
    expect(error).toBeUndefined();
    return project;
  };

  it.each([['with a policy', presetPolicy('development', 1)], ['without one', undefined]])('is listed and does not fail the check, %s', async (_, policy) => {
    const p = releasedUnder(policy);
    const folder = folderOf(p);
    const r = await check(folder);
    expect([r.code, r.out.result, r.out.summary.blocks]).toEqual([EXIT.ok, 'passes', 0]);
    expect(r.out.reasons.find((x: { key: string }) => x.key === 'standing:same')).toMatchObject({ effect: 'reported', text: 'Nothing to release: nothing has changed since 2.4.' });
    const said = await run(['release', 'check', folder]);
    expect(said.stdout).toContain('Nothing to release: nothing has changed since 2.4.');
    expect(said.stdout).toContain('Result: ok (exit code 0).');
    // The release itself goes on refusing it.
    expect(release(p, candidateOf(p), '2.5', 'someone', '2026-05-06T07:08:09Z').error).toMatch(/nothing has changed since 2\.4/i);
  });
  it('leaves the other reasons to decide the exit code', async () => {
    const r = await check(folderOf(releasedUnder()), '--policy', 'controlled');
    expect(r.out.reasons.find((x: { key: string }) => x.key === 'standing:same').effect).toBe('reported');
    expect([r.code, r.out.result]).toEqual([EXIT.failing, 'blocked']);
  });
});
