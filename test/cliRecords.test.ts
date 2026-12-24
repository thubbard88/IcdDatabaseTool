// @vitest-environment node
import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { open } from '../src/cli/project';
import { run } from '../src/cli/run';
import { named, stored } from '../src/storage/names';
import { keptDesign, withDesign } from '../src/storage/records';
import { approve, askFor, removeApproval } from '../src/webview/lib/approvals';
import { candidateOf, release } from '../src/webview/lib/baselines';
import { changeId } from '../src/webview/lib/diff';
import { commitChanges, pendingChanges } from '../src/webview/lib/changes';
import { revisionSum } from '../src/webview/lib/instances/edit';
import { reviseFrom } from '../src/webview/lib/instances/revisions';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';
import { fixture, folderOf, held, link, released, scratch } from './cliFolder';
import { copy, threeAdcs } from './instances/fixtures';

/* Issues #181 and #182, step 1: `records` finds a commit or a release that is gone or changed between two states of a folder. */

const json = async (...args: string[]) => { const r = await run([...args, '--json']); return { code: r.code, ...JSON.parse(r.stdout) }; };
const between = (before: Project, after: Project) => json('records', folderOf(after), '--against', folderOf(before));
const keys = (r: any) => r.findings.map((f: any) => f.key);

let n = 0;
const work = (p: Project, message = `Commit ${++n}`): Project => {
  const next = { ...p, signals: p.signals.map((s, i) => (i ? s : { ...s, description: message })) };
  return commitChanges(next, pendingChanges(next).map(changeId), { message, author: 'someone', date: `2026-06-01T00:00:${String(n % 60).padStart(2, '0')}Z` });
};
const releaseAs = (p: Project, label: string): Project => { const r = release(p, candidateOf(p), label, 'someone', '2026-06-02T00:00:00Z'); if (r.error) throw new Error(r.error); return r.project; };
const approved = (p: Project): Project => { const r = approve(askFor(p, 'Safety'), candidateOf(p), 'Safety', 'Someone Else', '2026-06-01T12:00:00Z'); if (r.error) throw new Error(r.error); return r.project; };
/** Released as 2.4, committed since, and approved. */
const state = () => { const { signals, ...rest } = released(); return approved(work({ ...rest, signals: signals.map((s) => { const { endToEndMs: _x, ...x } = s; return x; }) } as Project)); };

describe('what may happen', () => {
  it('is nothing at all, or a change of the working copy', async () => {
    const p = state();
    expect(await between(p, p)).toMatchObject({ code: 0, findings: [], allowed: [], added: { commits: [], releases: [] } });
    expect(await between(p, { ...p, signals: p.signals.slice(1) })).toMatchObject({ code: 0, findings: [] });
  });

  it('is a new commit and a new release, which supersedes the one before', async () => {
    const p = state();
    const r = await between(p, releaseAs(work(p, 'More'), '2.5'));
    expect(r).toMatchObject({ code: 0, findings: [], allowed: [{ key: 'release-superseded:2.4' }], added: { releases: [{ label: '2.5' }] }, summary: { commitsAdded: 1, releasesAdded: 1 } });
    expect(r.allowed[0].text).toContain('nothing else in them changed');
  });

  it('is an approval that was withdrawn, which is reported and fails only on request', async () => {
    const p = state();
    const after = removeApproval(p, p.approvalRecords![0]);
    const r = await between(p, after);
    expect([r.code, r.summary.warnings, r.findings[0].level]).toEqual([0, 1, 'Warning']);
    expect(r.findings[0].key).toMatch(/^approval-removed:Safety\|/);
    expect(r.findings[0].text).toContain('recorded as given by Someone Else');
    const [now, before] = [folderOf(after), folderOf(p)];
    expect((await run(['records', now, '--against', before, '--fail-on', 'error,warning'])).code).toBe(20);
    expect((await run(['records', now, '--against', before])).stdout).toContain('Withdrawing an approval removes its record');
    expect(keys(await between(p, { ...p, approvalRecords: [{ ...p.approvalRecords![0], name: 'Another' }] }))[0]).toMatch(/^approval-changed:/);
  });
});

describe('what may not', () => {
  const p = releaseAs(state(), '2.5');
  const [newest, older, ...rest] = p.baselines;
  const id = p.history[0].id!;
  const cases: Record<string, [Project, string[]]> = {
    'a commit is gone': [{ ...p, history: p.history.slice(1) }, [`commit-removed:${id}`]],
    'a commit says something else': [{ ...p, history: p.history.map((h, i) => (i ? h : { ...h, author: 'nobody' })) }, [`commit-changed:${id}`]],
    'a commit records other changes': [{ ...p, history: p.history.map((h, i) => (i ? h : { ...h, changes: [] })) }, [`commit-changed:${id}`]],
    'a release is gone': [{ ...p, baselines: [newest, ...rest] }, ['release-removed:2.4']],
    'a release holds something else, with a checksum to match': [releaseWith(p, 1), ['release-changed:2.4']],
    'a release names another person': [{ ...p, baselines: [newest, { ...older, actor: 'nobody' }, ...rest] }, ['release-changed:2.4']],
    'approvals were put into a release': [{ ...p, baselines: [{ ...newest, approvals: { given: [], missing: [] } }, older, ...rest] }, ['release-changed:2.5']],
    'an old release is the released one again': [{ ...p, baselines: [newest, { ...older, state: 'Released' }, ...rest] }, ['release-state:2.4']],
    'a release is superseded by nothing': [{ ...p, baselines: [{ ...newest, state: 'Superseded' }, older, ...rest] }, ['release-state:2.5']],
    'the releases are turned round': [{ ...p, baselines: [older, newest, ...rest] }, ['release-order:all']],
    'a new release does not hold what its checksum says': [{ ...p, baselines: [{ ...newest, label: '2.6', id: 'x', checksum: '0' }, { ...newest, state: 'Superseded' }, older, ...rest] }, ['release-altered:2.6']],
    'a new release has the label of an old one': [{ ...p, baselines: [{ ...newest, label: ' 2.5' }, { ...newest, state: 'Superseded' }, older, ...rest] }, ['release-label-reused: 2.5']],
  };
  it.each(Object.entries(cases))('%s', async (_name, [after, found]) => {
    const r = await between(p, after);
    expect([r.code, r.outcome, keys(r)]).toEqual([20, 'failing', found]);
    expect(r.summary.errors).toBe(1);
  });
});

/** One release with other content, whose checksum was worked out again. */
function releaseWith(p: Project, at: number): Project {
  const altered = releaseAs({ ...work({ ...p, baselines: [] }), baselines: [] }, p.baselines[at].label).baselines[0];
  return { ...p, baselines: p.baselines.map((b, i) => (i === at ? { ...altered, id: b.id, state: b.state } : b)) };
}

/** Folders of versions that were handed out, in the formats of then. What is written here is in the format of now. */
describe.each([...readdirSync('test/fixtures/released').sort().map((v) => `released/${v}`), 'format1/worked', 'format1/messy'])('after %s was brought to the present format', (name) => {
  it('nothing is found, and what was lost or changed on the way is', async () => {
    const before = fixture(name);
    const files = held(before);
    const { project } = await open(before);
    const p = stored(project);
    const check = async (after: Project) => json('records', folderOf(after), '--against', before);
    expect(await check(p)).toMatchObject({ code: 0, findings: [], added: { commits: [], releases: [] } });
    expect(await check(work(project, 'After the conversion'))).toMatchObject({ code: 0, findings: [], summary: { commitsAdded: 1 } });
    if (p.history.length) {
      expect(keys(await check({ ...p, history: p.history.slice(1) }))[0]).toMatch(/^commit-removed:/);
      expect(keys(await check({ ...p, history: p.history.map((h, i) => (i ? h : { ...h, message: 'x' })) }))[0]).toMatch(/^commit-(changed|removed):/);
    }
    if (p.baselines.length) {
      expect(keys(await check({ ...p, baselines: p.baselines.slice(1) }))).toContain(`release-removed:${p.baselines[0].label}`);
      expect(keys(await check({ ...p, baselines: p.baselines.map((b, i) => (i ? b : { ...b, actor: 'x' })) }))).toEqual([`release-changed:${p.baselines[0].label}`]);
    }
    expect(held(before)).toEqual(files);
  });
});

it('finds that a released revision of a definition or an interface is gone or changed, also when its checksum was worked out again', async () => {
  const { d, definition, newId } = threeAdcs();
  const p = named(withDesign(sampleProject(), d));
  const after = (change: (x: typeof d) => void) => { const x = copy(keptDesign(p)); change(x); return named(withDesign(p, x)); };
  const own = d.interfaces[0].revisions[0].id;
  expect(await between(p, p)).toMatchObject({ code: 0, findings: [] });
  // A working revision beside it is what the workbench makes.
  expect(await between(p, named(withDesign(p, reviseFrom(keptDesign(p), definition, '1.3', newId).design)))).toMatchObject({ code: 0, findings: [] });
  expect(keys(await between(p, after((x) => { const r = x.definitions[0].revisions[0]; r.description = 'Other'; r.released!.checksum = revisionSum(r); })))).toEqual([`revision-changed:${definition}`]);
  expect(keys(await between(p, after((x) => { const r = x.interfaces[0].revisions[0]; r.state = 'working'; delete r.released; })))).toEqual([`revision-changed:${own}`]);
  const gone = await between(p, sampleProject());
  expect(gone.code).toBe(20);
  expect(keys(gone)).toEqual(expect.arrayContaining([`revision-removed:${definition}`, `revision-removed:${own}`]));
});

it('finds that a name in old commits got another meaning', async () => {
  const before = fixture('format1/worked');
  const p = stored((await open(before)).project);
  const [[a, one], [b, two]] = Object.entries(p.oldNames!.devices);
  const r = await json('records', folderOf({ ...p, oldNames: { ...p.oldNames!, devices: { ...p.oldNames!.devices, [a]: two, [b]: one } } }), '--against', before);
  expect([r.code, keys(r)]).toEqual([20, [`old-name-changed:devices/${a}`, `old-name-changed:devices/${b}`].sort()]);
});

it('refuses to compare a folder with itself, also through a link, and one that is not there', async () => {
  const folder = folderOf(state());
  const way = `${scratch()}/link`;
  link(folder, way);
  expect((await run(['records', folder])).code).toBe(2);
  expect(await json('records', folder, '--against', folder)).toMatchObject({ code: 2, error: expect.stringContaining('the same folder') });
  expect(await json('records', folder, '--against', way)).toMatchObject({ code: 2 });
  expect(await json('records', folder, '--against', scratch())).toMatchObject({ code: 30 });
});
