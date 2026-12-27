import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openedPaths } from '../src/core/bindings/fixPaths';
import { runChecks } from '../src/core/checks';
import type { CheckReport } from '../src/core/checks/types';
import type { Project } from '../src/core/model/types';
import { named } from '../src/core/stored/names';
import { opened } from '../src/core/stored/records';
import { loadReadOnly } from '../src/storage/readOnly';
import { redundantExample } from '../src/webview/model/sampleRedundant';
import { analogProject } from './analogFixture';
import { dice, threeAdcs, withConfiguration, type Dice } from './instances/fixtures';
import { projectOf } from './instances/project';
import { portsProject } from './portsProject';

/**
 * What the checks say of some projects, whole ones and damaged ones (#390). checkAnswers.json was recorded with this from the program
 * before its checks were split into rules. A finding that is meant to read otherwise changes it: record it again with
 * RECORD=1 npx vitest run test/checkAnswers.test.ts, and look at which kinds of findings have changed.
 */

export interface Answer { /** Findings of each kind, and what is not assessed and what holds. */ counts: Record<string, number>; /** Of the whole report: every word, and the order. */ sha: string }
/** Undefined where the damage is so bad that no report can be made. Such a project cannot be opened either. */
export function answerOf(p: Project): Answer | undefined {
  let report: CheckReport;
  try { report = runChecks(p); } catch { return undefined; }
  const counts: Record<string, number> = {};
  for (const kind of [...report.findings.map((f) => f.rule).sort(), ...report.unassessed.map(() => 'not assessed'), ...report.passing.map(() => 'holds')]) counts[kind] = (counts[kind] ?? 0) + 1;
  return { counts, sha: createHash('sha256').update(JSON.stringify(report)).digest('hex').slice(0, 16) };
}

/** A copy, so that nothing is written in the folder. */
export async function folder(path: string): Promise<Project> {
  const dir = mkdtempSync(join(tmpdir(), 'checks-'));
  try {
    cpSync(join(import.meta.dirname, '..', path), dir, { recursive: true });
    return openedPaths(named(opened((await loadReadOnly(dir))!.project)));
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

/** Fields that no rule reads. */
const WORDS = new Set(['description', 'notes', 'note', 'title', 'color', 'fill', 'x', 'y', 'supplier', 'power']);
type Node = Record<string, unknown> | unknown[];
const copy = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
/** Changes some values at random. Most become what the same field has in another record: a wrong reference, a doubled name, a rate or an ID of something else. */
export function damaged(p: Project, r: Dice, times: number): Project {
  const root = copy(p);
  const nodes: Node[] = [];
  const values = new Map<string, unknown[]>();
  const walk = (x: unknown, key: string, top = false) => {
    if (typeof x !== 'object' || x === null) { const same = values.get(key); if (same) same.push(x); else values.set(key, [x]); return; }
    if (!top) nodes.push(x as Node);
    for (const [k, y] of Object.entries(x)) if (!top || !['committed', 'history', 'baselines', 'approvalRecords'].includes(k)) walk(y, Array.isArray(x) ? key : k);
  };
  walk(root, '', true);
  for (let i = 0; i < times; i++) {
    const n = r.pick(nodes);
    const keys = Object.keys(n);
    if (!keys.length) continue;
    // Of a list of records one goes or is there twice. The pairs of a setting stay pairs.
    if (Array.isArray(n)) { const at = r.below(n.length); if (typeof n[at] !== 'object' || Array.isArray(n[at])) continue; if (r.chance(0.5)) n.splice(at, 1); else n.push(copy(n[at])); continue; }
    const k = r.pick(keys);
    if (WORDS.has(k)) continue;
    const was = n[k];
    if (typeof was === 'number' && r.chance(0.5)) n[k] = was * r.pick([-1, 0, 0.1, 50]);
    else if (typeof was !== 'object') n[k] = r.pick(values.get(k) ?? [was]);
  }
  return root;
}

export async function projects(): Promise<[string, Project][]> {
  const whole: [string, Project][] = [
    ['puffin', await folder('samples/puffin-p212/icd')], ['released', await folder('test/fixtures/released/0.0.27')], ['redundant', redundantExample()],
    ['ports', portsProject(redundantExample())], ['analog', analogProject()], ['three ADCs', projectOf(threeAdcs().d)], ['needs', projectOf(withConfiguration().d)],
  ];
  return [...whole, ...whole.flatMap(([name, p], n) => [1, 2, 3, 4, 5, 6].map((seed): [string, Project] => [`${name}, damaged ${seed}`, damaged(p, dice(1000 * n + seed), 15 * seed)]))];
}
export const answers = async (): Promise<Record<string, Answer | null>> => Object.fromEntries((await projects()).map(([name, p]) => [name, answerOf(p) ?? null]));
