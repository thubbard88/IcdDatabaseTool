// @vitest-environment node
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { commitChanges, pendingChanges } from '../../src/core/changes';
import { historyProblems } from '../../src/core/commits';
import { changeId } from '../../src/core/diff';
import { editRecords } from '../../src/core/editRecords';
import type { InstanceDesign } from '../../src/core/instances/types';
import type { Project } from '../../src/core/model/types';
import { designOf } from '../../src/core/stored/migrate';
import { named, stored } from '../../src/core/stored/names';
import { layoutOf } from '../../src/storage/layout';
import { sealed } from '../../src/storage/recordFiles';
import { sampleProject } from '../../src/webview/model/sample';
import { block } from '../blocks/edits';
import { BLOCK } from '../blocks/fixture';
import { flat, judge } from '../blocks/mergeJudge';
import { dice, edited, randomModel } from '../blocks/mergePairs';
import { base } from '../blocks/mergeRows';
import { candidateOf, release } from '../../src/core/baselines';
import { released } from '../cliFolder';
import { releasable } from '../releaseFixture';
import { format2, format3, readFolder, writeFolder } from '../folder';
import { jsonRepository, toFiles } from '../present';
import { clone, inWords, merge, type Edit } from './clone';

/** Issue #464: a look at merges that are done, and merges of data with commits or in an older form. */

vi.setConfig({ testTimeout: 120_000 });
const load = async (folder: string): Promise<Project> => (await jsonRepository(folder).load())!.project;

describe('a merge that is done', () => {
  /** Ann takes a record out and makes a like one. Ben changes the old one. */
  it.each([
    ['blocks/', 'ICD-BLK-', /"description": "/, '"description": "Edited ', /^Block /],
    ['devices/', 'ICD-DEV-', /"title": "/, '"title": "Edited ', /^LRU /],
    ['definitions/', 'ICD-DEF-', /"description": "/, '"description": "Edited ', /^Message /],
    ['subscriptions/', 'ICD-SUB-', /"device": "/, '"maxAgeMs": 7,\n    "device": "', /^Receiver /],
  ])('tells a change that Git put into another file of %s, and a stop comes with merge.renames=false', async (folder, kind, at, to, says) => {
    const c = await clone(base);
    const all = c.files();
    const name = Object.keys(all).find((n) => n.startsWith(folder) && at.test(all[n]))!;
    const id = new RegExp(`${kind}\\d+`).exec(name)![0];
    const own = (n: string) => !/^(committed|history|baselines)\//.test(n);
    c.git('checkout', '-qb', 'ann');
    writeFolder(c.icd, Object.fromEntries(Object.entries(all).map(([n, t]) => (own(n) ? [n.replaceAll(id, `${kind}987654`), t.replaceAll(id, `${kind}987654`)] : [n, t]))));
    c.git('rm', '-qr', '--cached', '.');
    for (const n of Object.keys(all)) if (own(n) && n.includes(id)) c.git('clean', '-qf', '--', join(c.icd, n));
    c.git('add', '-A'); c.git('commit', '-qm', 'ann');
    c.git('checkout', '-q', 'main');
    writeFileSync(join(c.icd, name), all[name].replace(at, to)); c.git('commit', '-qam', 'ben');
    c.git('merge', '-q', '--no-edit', 'ann');
    const r = await merge(c.icd, '--check');
    expect(r).toMatchObject({ code: 20, compared: true, summary: { differs: r.differs.length, neither: 0 } });
    expect(r.differs.map((d: { text: string }) => d.text).join('\n')).toMatch(says);
    expect(r.differs.every((d: { key: string }) => d.key.includes('987654'))).toBe(true);
    expect((await merge(c.icd, '--check', '--fail-on', 'none')).code).toBe(0);
    c.git('reset', '-q', '--hard', 'HEAD~1');
    expect(() => c.git('-c', 'merge.renames=false', 'merge', '-q', 'ann')).toThrow();
    expect(await merge(c.icd)).toMatchObject({ code: 20, questions: [{ number: 1 }] });
  });

  it('is told apart from what is no merge, one of three, one of a side alone, and an unknown commit', async () => {
    const c = await clone(base);
    const note: Edit = block(BLOCK.monitor, (b) => { b.description = 'Ann says so.'; });
    expect(await merge(c.icd, '--check')).toMatchObject({ code: 0, compared: false });
    await c.branches(note, (p) => p, 'merge', '-q', '--no-ff', '--no-edit', 'ann');
    expect(await merge(c.icd, '--check')).toMatchObject({ code: 0, compared: false });
    c.git('checkout', '-qb', 'cid', 'main~1'); c.git('commit', '-qm', 'c', '--allow-empty');
    c.git('checkout', '-qb', 'dan', 'main~1'); c.git('commit', '-qm', 'd', '--allow-empty');
    c.git('checkout', '-q', 'main');
    c.git('merge', '-q', '--no-edit', 'cid', 'dan');
    expect(await merge(c.icd, '--check')).toMatchObject({ code: 21, compared: false });
    expect(await merge(c.icd, '--check', '--commit', 'HEAD~1')).toMatchObject({ code: 0 });
    for (const bad of [['--check', '--commit', 'none'], ['--check', '--commit', '--all'], ['--commit', 'HEAD'], ['--check', '--choose', '1=mine']]) expect((await inWords(c.icd, ...bad)).code).toBe(2);
  });

  it('with a value that is of neither version, and with one that somebody chose', async () => {
    const c = await clone(base);
    const says = (x: string): Edit => block(BLOCK.monitor, (b) => { b.description = x; });
    expect(await c.branches(says('Ann'), says('Ben'))).toBe(true);
    expect(await merge(c.icd, '--choose', '1=mine')).toMatchObject({ code: 0 });
    c.git('add', '-A'); c.git('commit', '-qm', 'merged');
    expect(await merge(c.icd, '--check')).toMatchObject({ code: 0, differs: [], neither: [], answered: [{ has: 'mine' }] });
    const file = join(c.icd, 'blocks', 'ICD-BLK-100003.json');
    writeFileSync(file, readFileSync(file, 'utf8').replace('"Ben"', '"Cid"'));
    c.git('commit', '-qa', '--amend', '--no-edit');
    expect(await merge(c.icd, '--check')).toMatchObject({ code: 20, differs: [], neither: [{ mine: 'Ben', theirs: 'Ann' }] });
  });

  // The judge is written from the page alone, by somebody else. PAIRS looks at more of them.
  it('is held against a second judge', async () => {
    for (let seed = Number(process.env.FROM ?? 0), n = 0; n < Number(process.env.PAIRS ?? 4); seed++, n++) {
      const d = dice(seed + 1);
      const start = randomModel(d);
      const [a, b] = [edited(start, d, 3).project, edited(start, d, 3).project];
      const c = await clone(start);
      if (await c.branches(() => a, () => b)) continue;
      const [was, now] = [await load(c.icd), await merge(c.icd, '--check')];
      const { both, faults, orders, union } = judge(start, b, a, was);
      const got = flat(was);
      const wrong = [...faults, ...orders, ...(both.length ? [] : [...new Set([...got.keys(), ...union.keys()])].filter((k) => got.get(k) !== union.get(k)))];
      expect(now.code === 0, `seed ${seed}: ${JSON.stringify([wrong, now.differs, now.neither, now.unfit])}`).toBe(wrong.length === 0);
    }
  }, 600_000);
});

describe('a merge of data with commits', () => {
  const fresh = (): Project => { const p = sampleProject(); return stored({ ...p, committed: designOf(stored(p)), commitDraft: '' }); };
  const text = (at: number, field: string, value: string) => (p: Project): Project => ({ ...p, signals: p.signals.map((s, i) => (i === at ? { ...s, [field]: value } : s)) });
  const commits = (who: string, e: (p: Project) => Project): Edit => (p) => { const q = named(e(p)); return stored(commitChanges(q, pendingChanges(q).map(changeId), { author: who, message: `${who} did it`, date: '2026-02-01T08:00:00.000Z' })); };

  it('keeps the commits of both as they were made, and the committed design is that of both', async () => {
    const c = await clone(fresh());
    expect(await c.branches(commits('Ann', text(1, 'description', 'Ann wrote this')), commits('Ben', text(1, 'name', 'By Ben')))).toBe(true);
    const sealed = Object.entries(c.files()).filter(([n]) => n.startsWith('history/'));
    const r = await merge(c.icd);
    expect(r, JSON.stringify(r)).toMatchObject({ code: 0, questions: [] });
    for (const [n, t] of sealed) expect(c.files()[n]).toBe(t);
    const p = await load(c.icd);
    for (const d of [p, p.committed]) expect(d.signals[1]).toMatchObject({ name: 'By Ben', description: 'Ann wrote this' });
    expect(p.history.map((h) => h.author)).toEqual(expect.arrayContaining(['Ann', 'Ben']));
    expect(historyProblems(p)).toEqual([]);
    expect(pendingChanges(named(p))).toEqual([]);
    c.git('add', '-A'); c.git('commit', '-qm', 'merged');
    expect(await merge(c.icd, '--check')).toMatchObject({ code: 0, compared: true });
  });

  it('asks once about a value that both committed, and the answer holds for the committed design too', async () => {
    const c = await clone(fresh());
    await c.branches(commits('Ann', text(1, 'description', 'Ann')), commits('Ben', text(1, 'description', 'Ben')));
    expect((await merge(c.icd)).questions).toHaveLength(1);
    let r = await merge(c.icd, '--choose', '1=theirs');
    if (r.code === 20) r = await merge(c.icd, '--choose', '1=theirs', ...r.unfit.flatMap((u: { key: string }) => ['--accept', u.key]));
    expect(r, JSON.stringify(r)).toMatchObject({ code: 0 });
    const p = await load(c.icd);
    expect([p, p.committed].map((d) => d.signals[1].description)).toEqual(['Ann', 'Ann']);
  });

  it('does not say that both edits of one field are kept where one was chosen', async () => {
    const c = await clone(fresh());
    await c.branches((p) => text(2, 'name', 'By Ann')(text(1, 'description', 'Ann')(p)), (p) => text(2, 'description', 'By Ben')(text(1, 'description', 'Ben')(p)));
    const r = await merge(c.icd, '--choose', '1=mine');
    expect(r).toMatchObject({ code: 0, questions: [{ chosen: 'mine' }] });
    // Of the other signal both are.
    expect(r.remarks).toEqual([expect.stringMatching(/signal By Ann|signal .*Both edits are kept: yours of description, and the one by Ann of name\./)]);
  });

  const makes = (label: string, at: string): Edit => (p) => { const q = named(p); const r = release(q, candidateOf(q), label, 'A. Writer', at); if (r.error) throw new Error(r.error); return stored(r.project); };
  it.each([['ours', '2026-06-01', '2026-06-02', '3.2', '3.1'], ['theirs', '2026-06-02', '2026-06-01', '3.1', '3.2']])('has one current release where both made one, the later one: %s', async (_who, ann, ben, last, first) => {
    const c = await clone(stored(releasable()));
    expect(await c.branches(makes('3.1', `${ann}T08:00:00.000Z`), makes('3.2', `${ben}T08:00:00.000Z`))).toBe(true);
    const r = await merge(c.icd);
    expect(r, JSON.stringify(r)).toMatchObject({ code: 0, questions: [], remarks: [expect.stringContaining(`${last} is the later one`)] });
    const { project: p, warning } = (await jsonRepository(c.icd).load())!;
    expect(warning).toBeUndefined();
    expect(p.baselines.slice(0, 2).map((b) => [b.label, b.state])).toEqual([[last, 'Released'], [first, 'Superseded']]);
    expect(p.baselines.filter((b) => b.state === 'Released')).toHaveLength(1);
    expect([p.baseline, p.baselineLabel]).toEqual([last, `Baseline ${last} + working copy`]);
    c.git('add', '-A'); c.git('commit', '-qm', 'merged');
    expect(await merge(c.icd, '--check')).toMatchObject({ code: 0, differs: [], neither: [] });
  });

  it('keeps the file of our release as it is, whatever the order of the fields in it', async () => {
    const c = await clone(stored(releasable()));
    c.git('checkout', '-qb', 'ann'); await c.edit('Ann', text(1, 'description', 'Ann'));
    c.git('checkout', '-q', 'main'); await c.edit('Ben', makes('3.2', '2026-06-02T08:00:00.000Z'));
    const file = join(c.icd, Object.keys(c.files()).find((n) => n.startsWith('baselines/3.2'))!);
    const { release: made } = JSON.parse(readFileSync(file, 'utf8')) as { release: object };
    const other = sealed({ release: Object.fromEntries(Object.entries(made).reverse()) });
    writeFileSync(file, other); c.git('commit', '-qa', '--amend', '--no-edit');
    c.git('merge', '-q', '--no-commit', '--no-ff', 'ann');
    expect(await merge(c.icd)).toMatchObject({ code: 0, questions: [] });
    expect(readFileSync(file, 'utf8')).toBe(other);
  });

  it('keeps our commit as it was made where theirs released what it removed', async () => {
    const c = await clone(fresh());
    const on = (change: (d: InstanceDesign) => InstanceDesign['definitions']): Edit => (p) => editRecords(p, (d) => ({ design: { ...d, definitions: change(d) }, problems: [], notes: [] })).project;
    const id = 'ICD-DEF-0142';
    const frees = on((d) => d.definitions.map((x) => (x.id === id ? { ...x, revisions: x.revisions.map((r) => ({ ...r, state: 'released' as const, releasedBy: 'Ann', releasedAt: '2026-02-02T08:00:00.000Z' })) } : x)));
    await c.branches(frees, commits('Ben', on((d) => d.definitions.filter((x) => x.id !== id))), 'merge', '-q', '--no-commit', '--no-ff', 'ann');
    const sealed = Object.entries(c.files()).filter(([n]) => n.startsWith('history/'));
    const r = await merge(c.icd);
    expect(r, JSON.stringify(r)).toMatchObject({ code: 20, questions: [] });
    const now = await merge(c.icd, ...r.unfit.flatMap((u: { key: string }) => ['--accept', u.key]));
    expect(now, JSON.stringify(now)).toMatchObject({ code: 0 });
    for (const [n, t] of sealed) expect(c.files()[n]).toBe(t);
  });

  it('finds nothing wrong where a removed record was brought back by the answer', async () => {
    const c = await clone(base);
    const gone: Edit = (p) => ({ ...p, removedIds: { ...p.removedIds, [BLOCK.monitor]: 'monitor' }, blocks: p.blocks!.filter((b) => b.id !== BLOCK.monitor) });
    await c.branches(gone, block(BLOCK.monitor, (b) => { b.description = 'Ben says so.'; }));
    let r = await merge(c.icd, '--choose', '1=mine');
    if (r.unfit.length) r = await merge(c.icd, '--choose', '1=mine', ...r.unfit.flatMap((u: { key: string }) => ['--accept', u.key]));
    expect(r, JSON.stringify(r)).toMatchObject({ code: 0 });
    expect((await load(c.icd)).blocks!.some((b) => b.id === BLOCK.monitor)).toBe(true);
    c.git('add', '-A'); c.git('commit', '-qm', 'merged');
    expect(await merge(c.icd, '--check')).toMatchObject({ differs: [], neither: [] });
  });

  it('names what belongs to the whole project in words', async () => {
    const c = await clone(fresh());
    await c.branches((p) => ({ ...p, nextRelease: '8.8', missingApprovals: 'block' }), (p) => ({ ...p, nextRelease: '9.9' }));
    expect((await merge(c.icd)).questions).toMatchObject([{ where: 'Label of the next release', mine: '9.9', theirs: '8.8' }]);
  });

  it('says by whom and when each record was changed, as the two versions have it', async () => {
    const c = await clone(fresh());
    await c.branches(text(1, 'description', 'Ann'), text(1, 'name', 'By Ben'));
    await merge(c.icd);
    const p = await load(c.icd);
    expect(p.lastChanged?.[`signals/${p.signals[1].id}`]).toMatchObject({ by: 'Ben', at: '2026-04-03T08:00:00.000Z' });
  });

  it.each([['format 4', (p: Project) => toFiles(p, layoutOf(4))], ['format 3', format3], ['format 2', format2]])('in %s on both sides is raised only when that was accepted', async (_form, form) => {
    const c = await clone(fresh());
    const put = (p: Project, who: string) => { writeFolder(c.icd, form(p)); c.git('add', '-A'); c.git('commit', '-qm', who); };
    put(fresh(), 'old');
    c.git('checkout', '-qb', 'ann'); put(text(1, 'description', 'Ann')(fresh()), 'Ann');
    c.git('checkout', '-q', 'main'); put(text(1, 'name', 'By Ben')(fresh()), 'Ben');
    try { c.git('merge', '-q', '--no-commit', '--no-ff', 'ann'); } catch { /* It stops in some of them. */ }
    const r = await merge(c.icd);
    expect(r, JSON.stringify(r)).toMatchObject({ code: 20, questions: [], unfit: [{ accepted: false }], written: false });
    expect((await inWords(c.icd, '--accept', 'nothing')).code).toBe(2);
    expect(await merge(c.icd, '--accept', r.unfit[0].key)).toMatchObject({ code: 0 });
    expect((await load(c.icd)).signals[1]).toMatchObject({ name: 'By Ben', description: 'Ann' });
  });

  it('from before LRUs had permanent IDs is refused, as nobody can tell which LRUs are the same', async () => {
    const c = await clone(fresh());
    const put = (who: string) => { writeFolder(c.icd, { ...readFolder('test/fixtures/format1/sample'), 'note.txt': who }); c.git('add', '-A'); c.git('commit', '-qm', who); };
    put('old');
    c.git('checkout', '-qb', 'ann'); put('Ann');
    c.git('checkout', '-q', 'main'); put('Ben');
    expect(() => c.git('merge', '-q', 'ann')).toThrow();
    const before = c.files();
    const r = await inWords(c.icd);
    expect([r.code, r.stderr]).toEqual([30, expect.stringContaining('before LRUs had permanent IDs')]);
    expect(c.files()).toEqual(before);
  });

  it('does not lose a commit of the workbench, nor a value that this version does not know', async () => {
    const c = await clone(released());
    const sealed = Object.keys(c.files()).filter((n) => /^(history|baselines)\//.test(n));
    expect(sealed.length).toBeGreaterThan(0);
    await c.branches(text(1, 'description', 'Ann'), text(1, 'name', 'By Ben'));
    c.git('merge', '--abort');
    const again = async (says: RegExp, change: () => void) => {
      change();
      c.git('add', '-A'); c.git('commit', '-qm', 'by hand');
      expect(() => c.git('merge', '-q', 'ann')).toThrow();
      const before = c.files();
      const r = await inWords(c.icd);
      expect(r.stderr).toMatch(says);
      expect(r.code).toBe(30);
      expect(c.files()).toEqual(before);
      c.git('merge', '--abort'); c.git('reset', '-q', '--hard', 'HEAD~1');
    };
    const project = join(c.icd, 'project.json');
    await again(/which this version of ICD Workbench does not know/, () => writeFileSync(project, readFileSync(project, 'utf8').replace(/\{/, '{\n  "fromLater": 1,')));
    const commit = join(c.icd, sealed.find((n) => n.startsWith('history/'))!);
    await again(/cannot be used: history\/.* is missing/, () => rmSync(commit));
    await again(/would be lost or changed, and a commit never is/, () => writeFileSync(commit, readFileSync(commit, 'utf8').replace(/"message": "/, '"message": "Edited ')));
  });
});
