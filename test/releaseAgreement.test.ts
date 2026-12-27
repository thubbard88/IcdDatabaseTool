// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { run } from '../src/cli/run';
import type { Project } from '../src/core/model/types';
import { evaluateRelease, judgeContent, subjectOf } from '../src/core/releaseEvaluation';
import { effectivePolicy, presetPolicy, type PresetName } from '../src/core/releasePolicy';
import { designOf } from '../src/core/stored/migrate';
import { stored } from '../src/core/stored/names';
import { folderOf } from './cliFolder';
import { releasable } from './releaseFixture';

/*
 * Issues #403 and #405: one candidate gets the same keys and the same result from every place that judges it. So far the core
 * and the command line tool. The screens and the checker are added here with them.
 */

const candidate = (): Project => {
  const p = releasable();
  const signals = p.signals.map((s) => (s.endToEndMs === undefined ? s : { ...s, latencyMs: 1000, endToEndMs: 100_000 }));
  return { ...p, signals, committed: designOf(stored({ ...p, signals })) };
};
const keys = (reasons: { key: string; effect: string }[]) => reasons.map((r) => `${r.effect} ${r.key}`).sort();

describe.each(['development', 'integration', 'controlled'] as PresetName[])('the preset %s', (name) => {
  const policy = presetPolicy(name, 1);
  const p: Project = { ...candidate(), releasePolicy: policy };
  const effective = effectivePolicy(policy, { approvals: p.approvals })!;

  it('gives the same keys and result in the core and in the tool', async () => {
    const core = evaluateRelease(p, p, { number: 1, effective });
    const tool = JSON.parse((await run(['release', 'check', folderOf(p), '--json'])).stdout);
    expect(keys(tool.reasons)).toEqual(keys(core.reasons));
    expect(tool.result).toBe(core.result);
    expect(tool.policy).toEqual(core.policy);
    // What the content alone is judged by, as the checker will, is all in it.
    expect(keys(tool.reasons)).toEqual(expect.arrayContaining(keys(judgeContent({ ...subjectOf(p), policy: effective }))));
  });
});
