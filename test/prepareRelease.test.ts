import { describe, expect, it } from 'vitest';
import { stored } from '../src/core/stored/names';
import { designOf } from '../src/core/stored/migrate';
import { approve } from '../src/core/approvals';
import { candidateOf, release } from '../src/core/baselines';
import { commitChanges, pendingChanges } from '../src/core/changes';
import { changeId } from '../src/core/diff';
import { applyRelease, confirmRelease, movedText, newRelease, problemsByStep, rebaseRelease, releaseStates, reviewRelease, takeCandidate, type Around, type Confirmed, type StepId } from '../src/webview/lib/prepareRelease';
import { MANIFEST, outcomeOf, releaseFiles, writeRelease, type Results } from '../src/core/releaseFiles';
import { sha256 } from '../src/core/sha256';
import type { Baseline, Project } from '../src/core/model/types';
import { readPdf } from './pdfReader';
import { releasable } from './releaseFixture';

/* Issue #141: one exact content from the first step to the last file. */

const NOW = '2026-05-06T07:08:09Z';
const at = (saved: Project, change: Partial<Around> = {}): Around => ({ saved, conflicts: 0, user: 'someone', ...change });
const edited = (p: Project): Project => ({ ...p, signals: p.signals.map((s, i) => (i ? s : { ...s, description: 'later' })) });
const committed = (p: Project): Project => commitChanges(p, pendingChanges(p).map(changeId), { message: 'More', author: 'someone', date: NOW });
const text = (b: Uint8Array) => new TextDecoder().decode(b);
const baseline = (): Baseline => { const p = releasable(); return release(p, candidateOf(p), '2.4', 'someone', NOW).project.baselines[0]; };

describe('the review', () => {
  it('says which approvals are missing, and blocks on them only where the project does', () => {
    const p = releasable();
    const d = newRelease(p);
    const open = reviewRelease(p, d, at(p), NOW);
    expect(open.blocking).toEqual([]);
    expect(open.baseline!.approvals!.missing).toEqual(p.approvals);
    const strict: Project = { ...p, missingApprovals: 'block' };
    const held = reviewRelease(strict, d, at(strict), NOW);
    expect(held.blocking).toMatchObject([{ step: 3, problem: { text: expect.stringContaining(p.approvals[0]) } }]);
    expect(applyRelease(true, strict, d, at(strict), NOW)).toMatchObject({ ok: false, why: 'blocked' });
    // Easing the rule without saving it is no way round.
    expect(reviewRelease(p, d, at(strict), NOW).blocking).toHaveLength(1);
    let given = strict;
    for (const role of p.approvals) given = approve(given, d.candidate, role, 'someone', NOW).project;
    expect(reviewRelease(given, d, at(strict), NOW).blocking).toEqual([]);
  });

  it('holds back what is not committed, not settled, not named or labelled twice', () => {
    const p = releasable();
    const d = newRelease(p);
    const first = (q: Project, change = {}, around = {}) => problemsByStep(q, { ...d, ...change }, at(p, around))[1]!.map((x) => x.text).join(' ');
    expect(first(p)).toBe('');
    expect(first(edited(p))).toMatch(/1 uncommitted change\. Commit or discard/);
    expect(first(p, {}, { conflicts: 2 })).toMatch(/other values for 2 edits/);
    expect(first(p, { label: '2.3' })).toMatch(/already a baseline 2\.3/);
    expect(first(p, {}, { user: undefined })).toMatch(/who is releasing/);
  });

  it('never goes on with another commit by itself', () => {
    const p = releasable();
    const d = newRelease(p);
    let so: Confirmed = {};
    for (const step of [1, 2, 3] as StepId[]) so = confirmRelease(p, d, step, so);
    expect(Object.values(releaseStates(p, d, so, {})).map((s) => s.done)).toEqual([true, true, true, false]);
    const q = committed(edited(p));
    expect(candidateOf(q).revision).not.toBe(d.candidate.revision);
    const { draft, notes } = rebaseRelease(q, d);
    expect(draft.candidate).toEqual(d.candidate);
    expect([notes, movedText(q, draft)]).toEqual([[], 'This review is of r118, and the committed design is now r119.']);
    const states = releaseStates(q, draft, so, problemsByStep(q, draft, at(p)));
    expect([1, 2, 3].map((i) => states[i as StepId].done)).toEqual([false, false, false]);
    expect(states[2].changed).toContain('the committed design');
    expect(applyRelease(true, q, draft, at(p), NOW)).toMatchObject({ ok: false });
    expect(applyRelease(false, p, d, at(p), NOW)).toMatchObject({ ok: false, why: 'changed' });
    expect(reviewRelease(q, takeCandidate(q, draft), at(p), NOW).baseline!.revision).toBe('r119');
  });

  it('leaves the baselines that exist as they are', () => {
    const p = releasable();
    const { candidate } = reviewRelease(p, newRelease(p), at(p), NOW);
    expect(candidate.baselines.slice(1).map(({ state: _, ...b }) => b)).toEqual(p.baselines.map(({ state: _, ...b }) => b));
  });
});

describe('the files', () => {
  const into = (disk: Map<string, Uint8Array>, fails: (path: string) => boolean = () => false) => async (path: string, content: Uint8Array) => {
    if (fails(path)) return { outcome: 'failed' as const, message: 'The disk is full.' };
    disk.set(path, content);
    return { outcome: 'saved' as const };
  };
  const quiet = () => {};
  const VALUES = { mode: 'values' as const };

  it('all name the same release, and are the same however the project moved on', () => {
    const b = baseline();
    const files = releaseFiles(b, 'values').filter((f) => !f.skip);
    expect(files.map((f) => f.key)).toEqual(expect.arrayContaining(['pins', 'requirements', 'latency-pdf', 'latency-csv']));
    expect(files.some((f) => f.path.startsWith('headers/'))).toBe(true);
    for (const f of files) {
      const said = f.type === 'application/pdf' ? readPdf(f.make()).texts.map((t) => t.text).join('') : text(f.make());
      expect(said, f.path).toContain(b.revision!);
      expect(said.replace(/\s/g, ''), f.path).toContain(b.checksum!);
    }
    const later = releaseFiles({ ...structuredClone(b), state: 'Superseded' }, 'values').filter((f) => !f.skip);
    expect(later.map((f) => sha256(f.make()))).toEqual(files.map((f) => sha256(f.make())));
  });

  it('never makes a header that is not ready, and says why', () => {
    const p = releasable();
    const r = p.realizations.find((x) => x.bus === 'CAN-A' && !x.example)!;
    const bad: Project = { ...p, realizations: p.realizations.map((x) => (x === r ? { ...x, frames: x.frames.map((f) => ({ ...f, layout: undefined })) } : x)) };
    const b = { ...baseline(), snapshot: structuredClone(designOf(stored(bad))) };
    const f = releaseFiles(b, 'values').find((x) => x.key === 'c:CAN-A')!;
    expect(f.skip).toMatch(/^Not ready for integration\. ./);
  });

  it('keeps going past a file that fails, is not complete, and a retry adds just that one from the same baseline', async () => {
    const b = baseline();
    const files = releaseFiles(b, 'values').filter((f) => !f.skip);
    const disk = new Map<string, Uint8Array>();
    const told: Results[] = [];
    const first = await writeRelease(b, files, [], {}, into(disk, (p) => p.endsWith('.pdf')), (r) => told.push(r), VALUES);
    expect(first['latency-pdf']).toEqual({ state: 'failed', why: 'The disk is full.' });
    expect(first[MANIFEST]).toMatchObject({ state: 'skipped' });
    expect(disk.has(MANIFEST)).toBe(false);
    expect(disk.size).toBe(files.length - 1);
    expect(outcomeOf(files, [], first)).toMatchObject({ tone: 'error', failed: 1, text: expect.stringContaining('not complete') });
    const before = new Map(disk);
    const wrote: string[] = [];
    const again = await writeRelease(b, files, [], first, async (path, content) => { wrote.push(path); return into(disk)(path, content); }, quiet, VALUES);
    expect(wrote).toEqual([files.find((f) => f.key === 'latency-pdf')!.path, MANIFEST]);
    for (const [path, content] of before) expect(disk.get(path)).toBe(content);
    expect(outcomeOf(files, [], again)).toMatchObject({ tone: 'ok', text: `The package is complete: ${files.length + 1} files written.` });
    const list = text(disk.get(MANIFEST)!);
    expect(list).toContain(b.id);
    for (const f of files) expect(list).toContain(`${f.path},included,${sha256(disk.get(f.path)!)}`);
  });

  it('is not complete with a skipped file, unless that was left out', async () => {
    const b = baseline();
    const files = releaseFiles(b, 'values').map((f) => (f.key === 'pins' ? { ...f, skip: 'Not ready.' } : { ...f, skip: undefined, make: () => new Uint8Array(1) }));
    const run = (off: string[]) => writeRelease(b, files, off, {}, into(new Map()), quiet, VALUES).then((r) => outcomeOf(files, off, r));
    expect(await run([])).toMatchObject({ tone: 'warn', text: expect.stringContaining('not complete') });
    expect(await run(['pins'])).toMatchObject({ tone: 'ok' });
  });

  it('writes nothing from a baseline that was altered, and claims nothing about downloads', async () => {
    const b = baseline();
    const files = releaseFiles(b, 'values').slice(0, 1);
    const disk = new Map<string, Uint8Array>();
    const altered = { ...b, snapshot: { ...b.snapshot!, connectors: [] } };
    expect((await writeRelease(altered, files, [], {}, into(disk), quiet, VALUES)).pins).toMatchObject({ state: 'failed', why: expect.stringContaining('altered since release') });
    expect(disk.size).toBe(0);
    const handed = await writeRelease(b, files, [], {}, async () => ({ outcome: 'started' }), quiet, VALUES);
    expect(outcomeOf(files, [], handed).text).toMatch(/cannot be seen from here/);
  });
});
