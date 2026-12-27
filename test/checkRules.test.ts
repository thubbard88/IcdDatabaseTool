// @vitest-environment node
import { rmSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { run } from '../src/cli/run';
import { baselineDesign, blockersOf, candidateOf, release } from '../src/core/baselines';
import { openedPaths } from '../src/core/bindings/fixPaths';
import { errorCount, judge, RULES, runChecks, warningCount } from '../src/core/checks';
import { analyse, type Analysis } from '../src/core/checks/analysis';
import type { Rule } from '../src/core/checks/rule';
import { inputTimeout, rate } from '../src/core/checks/timing';
import type { Project } from '../src/core/model/types';
import { checksOf } from '../src/core/shared';
import { named } from '../src/core/stored/names';
import { opened } from '../src/core/stored/records';
import { indexFindings } from '../src/extension/explorerFindings';
import { loadReadOnly } from '../src/storage/readOnly';
import { sampleProject } from '../src/webview/model/sample';
import { projects } from './checkAnswers';
import { folderOf } from './cliFolder';
import { releasable } from './releaseFixture';

/* Issue #390: a rule can be asked on its own, and everybody who shows or relies on the checks asks the same rules. */

const all = (await projects()).filter(([, p]) => { try { runChecks(p); return true; } catch { return false; } });
const idOf = (r: Rule) => r.id;
const kindsOf = (r: Rule) => r.gives ?? [r.id];

describe('every rule', () => {
  it('has an ID of its own', () => expect(new Set(RULES.map(idOf)).size).toBe(RULES.length));

  it('gives only the kinds that it names, each finding with evidence and a place to go to', () => {
    for (const [name, p] of all) {
      const a = analyse(p);
      for (const r of RULES) for (const f of judge(a, [r]).findings) {
        expect(kindsOf(r), `${r.id} in ${name}`).toContain(f.rule);
        expect(f.id.startsWith(`${f.rule}:`), f.id).toBe(true);
        // Empty where a finding rests on something that is not there, as for a bus with no LRU.
        expect(typeof f.evidence, f.id).toBe('string');
        expect(f.targets.length, f.id).toBeGreaterThan(0);
      }
    }
  });

  it('reads only the parts of the analysis that it names', () => {
    for (const [name, p] of all) {
      const a = analyse(p);
      for (const r of RULES) {
        const read = new Set<string>();
        judge(new Proxy(a, { get: (x, key) => { read.add(String(key)); return x[key as keyof Analysis]; } }), [r]);
        for (const key of read) expect(['p', ...(r.needs ?? [])], `${r.id} in ${name}`).toContain(key);
      }
    }
  });

  it('says on its own what it says in the whole report', () => {
    for (const [name, p] of all) {
      const whole = runChecks(p);
      const alone = RULES.map((r) => judge(analyse(p), [r]));
      const level = { Error: 0, Warning: 1, Info: 2 };
      expect(alone.flatMap((x) => x.findings).sort((x, y) => level[x.level] - level[y.level]), name).toEqual(whole.findings);
      expect(alone.flatMap((x) => x.unassessed), name).toEqual(whole.unassessed);
      expect(alone.flatMap((x) => x.passing), name).toEqual(whole.passing);
    }
  });
});

describe('one rule', () => {
  it('works out only what it needs', () => {
    const a = analyse(sampleProject());
    const asked: string[] = [];
    judge(new Proxy(a, { get: (x, key) => { asked.push(String(key)); return x[key as keyof Analysis]; } }), [inputTimeout]);
    expect(asked).not.toContain('required');
    expect(asked).not.toContain('routing');
  });

  it('finds what is wrong, and no longer passes', () => {
    const p = sampleProject();
    const frame = p.realizations.find((r) => r.id === 'ICD-PHY-0302')!.frames[2];
    const slow = (x: Project) => judge(analyse(x), [rate]).findings.filter((f) => f.id.startsWith(`rate:${frame.id}/`));
    expect(slow(p)).toEqual([]);
    frame.rateHz = 1;
    expect(slow(p)).toMatchObject([{ rule: 'rate', level: 'Error', actual: '1 Hz' }]);
    expect(judge(analyse(p), [rate]).passing).toEqual([]);
  });

  it('does not pass on a project with nothing to judge', () => {
    const p: Project = { ...sampleProject(), realizations: [] };
    expect(judge(analyse(p), [rate])).toMatchObject({ findings: [], passing: [] });
  });
});

describe('the command line, the page, the side bar and the release', () => {
  it('go by the same rules', async () => {
    const at = folderOf(sampleProject());
    try {
      const p = openedPaths(named(opened((await loadReadOnly(at))!.project)));
      const report = judge(analyse(p), RULES);
      // The page asks checksOf, on Checks and everywhere else.
      expect(checksOf(p)).toEqual(report);
      const { findings, unassessed, passing } = JSON.parse((await run(['validate', at, '--json'])).stdout) as { findings: { rule: string; level: string; text: string }[]; unassessed: { text: string }[]; passing: string[] };
      const said = (xs: { rule: string; level: string; text: string }[]) => xs.map((f) => [f.rule, f.level, f.text].join(' | ')).sort();
      expect(said(findings)).toEqual(said(report.findings));
      expect(unassessed.map((u) => u.text).sort()).toEqual(report.unassessed.map((u) => u.text).sort());
      expect(passing).toEqual([...report.passing].sort());
      expect(indexFindings(p)).toEqual(indexFindings(p, report));
    } finally { rmSync(at, { recursive: true, force: true }); }
  });

  it('and the release keeps their numbers, and is stopped by their errors', () => {
    const p = releasable();
    const report = judge(analyse(p));
    const { project, error } = release(p, candidateOf(p), '2.4', 'someone', '2026-05-06T07:08:09Z');
    expect(error).toBeUndefined();
    expect(project.baselines[0].validation).toMatchObject({ errors: 0, warnings: warningCount(report), unassessed: report.unassessed.length });
    expect(baselineDesign(project, '2.4')).toBeTruthy();

    const bad = sampleProject();
    expect(errorCount(judge(analyse(bad)))).toBeGreaterThan(0);
    expect(blockersOf(bad).some((b) => b.text.includes(`${errorCount(judge(analyse(bad)))} `))).toBe(true);
  });
});
