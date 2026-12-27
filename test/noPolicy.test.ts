// @vitest-environment node
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { approvalsAt, approvalsLacking, approvalStates, approve, askFor, stopAsking } from '../src/core/approvals';
import { blockedText, blockersOf, candidateOf, GENERATOR, release } from '../src/core/baselines';
import { emptyProject } from '../src/core/model/empty';
import type { Project } from '../src/core/model/types';
import { releaseFiles, writeRelease } from '../src/core/releaseFiles';
import { checksum } from '../src/core/sha256';
import { prepareSave } from '../src/extension/prepareSave';
import { toFiles } from './present';
import { releasable } from './releaseFixture';

/*
 * Issue #403: a project without a release policy releases as it did before there were any, to the byte. noPolicyAnswers.json
 * was recorded from the program before a release looked at a policy. A new answer needs a reason: RECORD_ANSWERS=1 writes it.
 */

const NOW = '2026-05-06T07:08:09Z';
const ANSWERS = join(__dirname, 'noPolicyAnswers.json');
const plain = (text: string) => text.replaceAll(GENERATOR, 'ICD Workbench');

it('gives the answers that were recorded before there were policies', async () => {
  const p = releasable();
  const strict: Project = { ...p, missingApprovals: 'block' };
  const [role] = p.approvals;
  const one = approve(strict, candidateOf(strict), role, 'R. Viewer', NOW).project;
  const all = p.approvals.reduce((x, r) => approve(x, candidateOf(x), r, 'R. Viewer', NOW).project, strict);
  const made = release(all, candidateOf(all), '2.4', 'someone', NOW).project;
  const forced = release({ ...one, missingApprovals: 'warn' }, candidateOf(one), '2.4', 'someone', NOW).project;
  const saved = (before: Project, after: Project) => { const r = prepareSave(before, after, 'Ann', NOW); return 'refused' in r ? r.refused : checksum(toFiles(r.project)); };
  let manifest = '';
  const b = made.baselines[0];
  await writeRelease(b, releaseFiles(b, 'values').filter((f) => f.kind === 'pins'), [], {}, async (path, content) => { if (path.endsWith('manifest.csv')) manifest = new TextDecoder().decode(content); return { outcome: 'saved' } as never; }, () => {}, { mode: 'values' });
  const { snapshot, ...release24 } = b;
  const answers = JSON.parse(plain(JSON.stringify({
    records: all.approvalRecords, states: approvalStates(one), at: approvalsAt(one), lacking: approvalsLacking(one, strict),
    blockers: [strict, one, all, made, emptyProject()].map((x) => [blockersOf(x, strict), blockedText(blockersOf(x)) ?? null]),
    release: { ...release24, snapshot: checksum(snapshot) }, refused: release(one, candidateOf(one), '2.4', 'someone', NOW).error,
    saves: [saved(strict, one), saved(all, made), saved(strict, forced), saved(p, made), saved(emptyProject(), made), saved(strict, askFor(stopAsking(strict, role), 'Other'))],
    // Which source it was built from, and the templates, are no matter of a policy.
    manifest: manifest.split(/\r?\n/).filter((x) => !/^# (Source commit|Template)/.test(x)),
  })));
  if (process.env.RECORD_ANSWERS) writeFileSync(ANSWERS, `${JSON.stringify(answers, null, 1)}\n`);
  expect(answers).toEqual(JSON.parse(readFileSync(ANSWERS, 'utf8')));
});
