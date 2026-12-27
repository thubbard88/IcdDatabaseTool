// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { run } from '../src/cli/run';
import { EXIT } from '../src/cli/result';
import { candidateOf, release } from '../src/core/baselines';
import type { Baseline, Project } from '../src/core/model/types';
import { judgeContent, subjectOf } from '../src/core/releaseEvaluation';
import { effectivePolicy, policyChecksum, presetPolicy, PRESETS, type EffectivePolicy, type FileKind } from '../src/core/releasePolicy';
import { designOf } from '../src/core/stored/migrate';
import { stored } from '../src/core/stored/names';
import { folderOf, scratch } from './cliFolder';
import { releasable } from './releaseFixture';

/* Issue #403: a release that was made under a policy is exported and verified with the files that the policy asks for. */

const json = async (...args: string[]) => { const r = await run([...args, '--json']); return { ...r, out: JSON.parse(r.stdout) }; };
/** With `skipped`, headers are not ready: some critical paths are within their limit by estimate only. */
const candidate = (skipped: boolean): Project => {
  const p = releasable();
  const signals = skipped ? p.signals.map((s) => (s.endToEndMs === undefined ? s : { ...s, latencyMs: 1000, endToEndMs: 100_000 })) : p.signals;
  return { ...p, approvals: [], signals, committed: designOf(stored({ ...p, signals })) };
};
const policyFor = (files: FileKind[]): EffectivePolicy => effectivePolicy({ ...presetPolicy('development', 1), preset: 'own', files }, { approvals: [] })!;
/** Released as 2.4, holding a policy as a release made under one does. */
function underPolicy(files: FileKind[], { skipped = false, change = (b: Baseline) => b } = {}): Project {
  const before = candidate(skipped);
  const { project, error } = release(before, candidateOf(before), '2.4', 'someone', '2026-05-06T07:08:09Z');
  if (error) throw new Error(error);
  const [made, ...rest] = project.baselines;
  const effective = policyFor(files);
  const checksum = policyChecksum(effective);
  return {
    ...project,
    baselines: [change({
      ...made, policy: { number: 1, checksum, effective },
      evaluation: { policy: { number: 1, preset: effective.preset, checksum }, candidate: { revision: made.revision!, checksum: made.checksum! }, base: null, result: 'passes', reasons: [] },
    }), ...rest],
  };
}
const exported = async (p: Project, ...more: string[]) => {
  const [folder, out] = [folderOf(p), scratch()];
  const r = await json('export', folder, '--baseline', '2.4', '--out', out, ...more);
  return { ...r, folder, release: join(out, r.out.folder ?? '') };
};
const verified = async (x: { release: string; folder: string }) => json('release', 'verify', x.release, '--project', x.folder);
const found = (r: { out: { findings: { key: string }[] } }, rule: string) => r.out.findings.filter((f) => f.key.startsWith(`${rule}:`));

describe('export of a release with a policy', () => {
  it('is incomplete and ends with 20 when a required file is skipped, whatever --fail-on says', async () => {
    const p = underPolicy(['c-headers'], { skipped: true });
    const r = await exported(p, '--fail-on', 'none');
    const core = judgeContent({ ...subjectOf(candidate(true)), policy: policyFor(['c-headers']) }).filter((x) => x.rule === 'files' && x.effect === 'blocks');
    expect(core.length).toBeGreaterThan(0);
    expect(r.code).toBe(EXIT.failing);
    expect(r.out.complete).toBe(false);
    expect(r.out.missing.map((m: { key: string }) => m.key).sort()).toEqual(core.map((x) => x.key).sort());
  });
  it('is incomplete when a required file is left out', async () => {
    const r = await exported(underPolicy(['pins']), '--without', 'pins');
    expect([r.code, r.out.missing]).toEqual([EXIT.failing, [{ key: 'files:pins', item: 'Pin lists', text: 'It was left out.' }]]);
    const text = await run(['export', r.folder, '--baseline', '2.4', '--without', 'pins']);
    expect(text.stdout).toContain('The package is not complete. The release policy asks for');
  });
  it('makes the files that have to be asked for, and names them in the manifest', async () => {
    const r = await exported(underPolicy(['simulation']));
    expect([r.code, r.out.complete]).toEqual([EXIT.ok, true]);
    expect(readFileSync(join(r.release, 'release-manifest.csv'), 'utf8')).toContain('# Option,simulation,yes');
    expect(r.out.files.some((f: { path: string }) => f.path.startsWith('simulation/'))).toBe(true);
    expect(found(await verified(r), 'release-required')).toEqual([]);
  });
  it('asks for them also where they are not ready, and then lacks them', async () => {
    const r = await exported(underPolicy(['simulink', 'python-codecs']));
    const manifest = readFileSync(join(r.release, 'release-manifest.csv'), 'utf8');
    expect(manifest).toContain('# Option,simulink,yes');
    expect(manifest).toContain('# Option,codec-python,yes');
    expect(r.code).toBe(EXIT.failing);
    expect(r.out.missing.some((m: { key: string }) => m.key.startsWith('files:simulink:'))).toBe(true);
    expect(r.out.missing.some((m: { key: string }) => m.key.startsWith('files:python-codecs:'))).toBe(true);
  });
});

describe('release verify of a release with a policy', () => {
  it('finds nothing against a release that the workbench made under a policy', async () => {
    const before: Project = { ...candidate(false), releasePolicy: { ...presetPolicy('development', 1), preset: 'own', files: ['pins', 'requirements', 'latency'] } };
    const { project, error } = release(before, candidateOf(before), '2.4', 'someone', '2026-05-06T07:08:09Z');
    expect([error, project.baselines[0].policy?.number]).toEqual([undefined, 1]);
    const x = await exported(project);
    expect([x.code, x.out.complete]).toEqual([EXIT.ok, true]);
    const r = await verified(x);
    // The headers are optional here and not ready, which is said as it always was.
    expect([r.code, r.out.findings.map((f: { key: string }) => f.key), r.out.release.evaluation]).toEqual([EXIT.ok, ['release-incomplete:release'], 'passes']);
  });
  it('says which policy it was and who says that it was checked', async () => {
    const x = await exported(underPolicy(['pins']));
    const r = await verified(x);
    expect(r.code).toBe(EXIT.ok);
    expect(r.out.release).toMatchObject({ policy: { number: 1, preset: 'own', checksum: policyChecksum(policyFor(['pins'])) }, evaluation: 'passes', checked: null });
    const text = await run(['release', 'verify', x.release, '--project', x.folder]);
    expect(text.stdout).toContain('Checks as reported by the workbench that released it.');
  });
  it('says what the release does not hold', async () => {
    const r = await verified(await exported(underPolicy(['pins', 'c-headers'], { skipped: true }), '--without', 'pins'));
    const errors = found(r, 'release-required') as unknown as { path: string; level: string }[];
    expect(errors.some((e) => e.path.startsWith('icd-pins'))).toBe(true);
    expect(errors.some((e) => e.path.startsWith('headers/'))).toBe(true);
    expect(r.code).toBe(EXIT.failing);
  });
  it('works out the checksum of the policy again', async () => {
    const altered = underPolicy(['pins'], { change: (b) => ({ ...b, policy: { ...b.policy!, effective: { ...b.policy!.effective, rules: PRESETS.controlled.rules } } }) });
    const r = await verified(await exported(altered));
    expect(found(r, 'release-policy-altered')).toHaveLength(1);
    expect(r.code).toBe(EXIT.failing);
  });
  it('misses the second check that the policy asked for, and the evaluation', async () => {
    const without = underPolicy(['pins'], { change: (b) => { const effective = { ...b.policy!.effective, recheck: { version: '0.0.40', sha256: 'a'.repeat(64) } }; const checksum = policyChecksum(effective); return { ...b, policy: { ...b.policy!, effective, checksum }, evaluation: undefined }; } });
    const r = await verified(await exported(without));
    expect(found(r, 'release-not-checked')).toHaveLength(1);
    expect(found(r, 'release-not-evaluated')).toHaveLength(1);
  });
});
