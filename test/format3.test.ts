// @vitest-environment node
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SessionHost } from '../src/extension/session';
import { type FileSet } from '../src/storage/jsonFiles';
import type { ToWebview } from '../src/storage/messages';
import { designOf } from '../src/storage/migrate';
import { named, stored } from '../src/storage/names';
import { releaseFile } from '../src/storage/recordFiles';
import { candidateOf, exportProblem } from '../src/webview/lib/baselines';
import { commitChanges, pendingChanges } from '../src/webview/lib/changes';
import { identityOf } from '../src/webview/lib/commits';
import { addDevice, removeDevice } from '../src/webview/lib/deviceEdit';
import { changeId } from '../src/webview/lib/diff';
import { fixRequirementIds, idRows } from '../src/webview/lib/requirementIds';
import { usedIds } from '../src/webview/lib/usedIds';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';
import { format2, format3, readFolder, writeFolder } from './folder';
import { fromFiles, jsonRepository, readFiles, toFiles } from './present';

/** A folder in which each commit and each release has a file of its own, and how a folder gets there. */

const base = (() => { const p = sampleProject(); return { ...p, committed: designOf(stored(p)), commitDraft: '' }; })();
const commit = (p: Project, text: string): Project => {
  const next = { ...p, signals: p.signals.map((s, i) => (i === 1 ? { ...s, description: text } : s)) };
  return commitChanges(next, pendingChanges(next).map(changeId), { author: 'A', message: text, date: '2026-02-01T08:00:00.000Z' });
};
const worked = (() => { const p = stored(commit(commit(base, 'one'), 'two')); return { ...p, baselines: p.baselines.map((b) => ({ ...b, date: '2026-01-05' })) }; })();

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'icd-form3-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const repo = () => jsonRepository(dir, { settleMs: 5 });

describe('the conversion', () => {
  it('keeps everything: commits, releases, their checksums and what is exported, to the letter', async () => {
    writeFolder(dir, format2(worked));
    const st = (await repo().load())!;
    await repo().save(st.project, st.revision);
    const now = (await repo().load())!;
    expect(now.warning).toBeUndefined();
    expect(now.project).toEqual(st.project);
    // The releases down to the order of their fields, as exports are made from them.
    expect(JSON.stringify([now.project.history, now.project.baselines])).toBe(JSON.stringify([st.project.history, st.project.baselines]));
    expect(candidateOf(named(now.project))).toEqual(candidateOf(named(st.project)));
    expect(now.project.baselines.map(exportProblem)).toEqual(st.project.baselines.map(exportProblem));
    expect(Object.keys(readFolder(dir)).filter((n) => n.startsWith('history/'))).toEqual([`history/earlier.json`, ...worked.history.slice(0, 2).map((r) => `history/${r.id}.json`)].sort());
  });

  it('keeps the old requirement IDs of a project that was changed over, and the codes of what is gone', async () => {
    // From a commit with an ID, and from one that only has its content to go by.
    const clean = { ...base, commitDraft: '' };
    for (const start of [clean, commit(clean, 'one')]) {
      const fixed = fixRequirementIds(start);
      const over = commitChanges(fixed, pendingChanges(fixed).map(changeId), { author: 'A', message: 'IDs', date: '2026-02-02T08:00:00.000Z' });
      const later = removeDevice(commit(addDevice(over, 'GONE-1', 'Gone'), 'later'), 'GONE-1');
      const code = Object.keys(later.removedIds!).find((k) => k.startsWith('code/ICD-DEV-'))!;
      expect(later.removedIds![code]).toBe('GONE-1');
      expect([...usedIds(later)].filter((id) => id.startsWith('code/'))).toEqual([]);
      const rows = idRows(later);
      expect(rows.filter((r) => r.was && r.was !== r.now).length).toBeGreaterThan(50);
      writeFolder(dir, format2(stored(later)));
      const st = (await repo().load())!;
      expect(idRows(named(st.project))).toEqual(rows);
      await repo().save(st.project, st.revision);
      expect(existsSync(join(dir, 'changes.json'))).toBe(false);
      const now = named((await repo().load())!.project);
      expect(now.requirementIds!.from).toBe(identityOf(start.history[0]));
      expect(idRows(now)).toEqual(rows);
      expect(now.removedIds![code]).toBe('GONE-1');
      expect(addDevice({ ...now, devices: now.devices }, 'GONE_1', 'Another').devices.at(-1)!.code).not.toMatch(/^GONE.1$/);
      writeFolder(dir, {});
    }
  });

  it('comes with the first save and after a question, never with opening', async () => {
    writeFolder(dir, format2(worked));
    const before = readFolder(dir);
    const posts: ToWebview[] = [];
    const asked: string[] = [];
    let answer: string | undefined;
    const h = new SessionHost(repo, { post: (m) => posts.push(m), ask: async (_m, d) => { asked.push(d); return answer; }, error: () => {}, show: () => {}, reopen: () => {} }, { known: 'me', need: async () => 'me' });
    await h.start({ kind: 'folder', path: dir });
    expect([asked, readFolder(dir)]).toEqual([[], before]);
    const { session, revision } = posts.find((m) => m.type === 'project')!;
    const save = () => h.receive({ type: 'save', session, version: 1, base: revision, project: { ...worked, nextRelease: 'X' } });
    await save();
    expect(asked[0]).toMatch(/format 2.*to format 5.*everybody on the project has to update.*merge them first/s);
    expect(posts.at(-1)).toMatchObject({ type: 'saveFailed', message: expect.stringMatching(/Your edits are still here/) });
    expect(readFolder(dir)).toEqual(before);
    answer = 'Convert and save';
    await save();
    expect(posts.at(-1)).toMatchObject({ type: 'saved' });
    expect(existsSync(join(dir, 'changes.json'))).toBe(false);
    // Once.
    const last = posts.at(-1) as Extract<ToWebview, { type: 'saved' }>;
    await h.receive({ type: 'save', session, version: 2, base: last.revision, project: { ...worked, nextRelease: 'Y' } });
    expect([posts.at(-1)!.type, asked.length]).toEqual(['saved', 2]);
  });
});

describe('a file that is never changed', () => {
  const files = toFiles(worked);
  const [newest] = worked.history;
  const commitName = `history/${newest.id}.json`;
  const releaseName = Object.keys(files).find((n) => n.startsWith('baselines/'))!;
  const alter = (name: string, how: (t: string) => string): FileSet => ({ ...files, [name]: how(files[name]) });

  it.each([commitName, releaseName, 'history/earlier.json'])('is reported when %s was changed, and stays reported after a save', async (name) => {
    const edited = alter(name, (t) => t.replace(/("(?:message|date)": "[^"]*)/, '$1!'));
    expect(edited[name]).not.toBe(files[name]);
    expect(readFiles(edited).warnings).toEqual([expect.stringContaining(`${name} has been changed since it was written`)]);
    writeFolder(dir, edited);
    const st = (await repo().load())!;
    expect(st.warning).toContain(name);
    await repo().save({ ...st.project, nextRelease: 'X' }, st.revision);
    expect(readFolder(dir)[name]).toBe(edited[name]);
    expect((await repo().load())!.warning).toContain(name);
  });

  it('does not count line ends, a byte order mark, or the order of the folder', () => {
    const windows = Object.fromEntries(Object.entries(files).reverse().map(([n, t]) => [n, `\uFEFF${t.replace(/\n/g, '\r\n')}`]));
    expect(readFiles(windows)).toEqual(readFiles(files));
  });

  it('is not written over by a save that would change or drop it', async () => {
    writeFolder(dir, files);
    const st = (await repo().load())!;
    const history = st.project.history;
    for (const [p, why] of [
      [{ ...st.project, history: history.slice(1) }, `${commitName} would be removed`],
      [{ ...st.project, history: [{ ...history[0], message: 'other' }, ...history.slice(1)] }, `${commitName} would be changed`],
      [{ ...st.project, baselines: st.project.baselines.slice(1) }, /baselines\/.* would be removed/],
    ] as const) await expect(repo().save(p as Project, st.revision)).rejects.toThrow(why);
    expect(readFolder(dir)).toEqual(files);
  });

  it('stops the folder from opening when a release is gone, and when a commit is in the wrong file', () => {
    const { [releaseName]: _gone, ...rest } = files;
    expect(() => fromFiles(rest)).toThrow(new RegExp(`${releaseName} is missing, and a release is never removed. Put it back from Git`));
    const { ['history/earlier.json']: _old, ...without } = files;
    expect(() => fromFiles(without)).toThrow('history/earlier.json is missing.');
    const other = `history/${'0'.repeat(24)}.json`;
    expect(() => fromFiles({ ...files, [other]: files[commitName] })).toThrow(`${other} does not hold the commit it is named after`);
    expect(() => fromFiles(alter(releaseName, (t) => t.replace(/"label": "[^"]*/, '$&0')))).toThrow(`${releaseName} does not hold the release it is named after`);
  });

  it('is shown when only the list in project.json lost it', () => {
    const project = JSON.parse(files['project.json']);
    const got = readFiles({ ...files, 'project.json': JSON.stringify({ ...project, releases: project.releases.slice(1) }) });
    expect(got.project.baselines).toHaveLength(worked.baselines.length);
    expect(got.warnings.join()).toMatch(/is a release that "releases" in project.json does not list/);
  });

  it('changes nothing else when a release is superseded by the next', () => {
    const next = { ...worked, baselines: [{ ...worked.baselines[0], id: 'new', label: '9.9', state: 'Released' as const }, ...worked.baselines.map((b) => ({ ...b, state: 'Superseded' as const }))] };
    const now = toFiles(next);
    expect(Object.keys(now).filter((n) => now[n] !== files[n])).toEqual(expect.arrayContaining(['project.json', `baselines/${releaseFile('9.9')}`]));
    expect(Object.keys(now).filter((n) => now[n] !== files[n])).toHaveLength(2);
  });
});

describe('names of release files', () => {
  it('are safe on every disk, and apart for labels that differ only in case or in signs', () => {
    const labels = ['Rev A', 'rev a', 'rev-a', 'CON', 'nul.', '1/2', '1\\2', '../../etc', '. .', '', 'x'.repeat(300), 'Ä ö 版', 'a:b*c?"<>|', 'trailing. '];
    const names = labels.map((l) => releaseFile(l));
    expect(new Set(names.map((n) => n.toLowerCase())).size).toBe(labels.length);
    for (const n of names) { expect(n).toMatch(/^[a-z0-9][a-z0-9.-]*-[0-9a-f]{12}\.json$/); expect(n.length).toBeLessThan(64); expect(n).not.toMatch(/^(con|nul|aux|prn)(\.|$)/); }
    const p = { ...worked, baselines: labels.slice(0, 5).concat('Rev A').map((label, i) => ({ ...worked.baselines[0], id: `b${i}`, label, state: 'Superseded' as const })) };
    expect(fromFiles(toFiles(p)).baselines).toEqual(p.baselines);
  });
});

describe('what a Git merge can leave behind without a marker', () => {
  const files = toFiles(worked);
  it('a key that is there twice is refused, with its line, as JSON would drop one', () => {
    const name = 'devices/ICD-DEV-0004.json';
    const text = files[name].replace(/\n( +)("title": )(".*?")/, '\n$1$2$3,\n$1$2"C"');
    expect(() => fromFiles({ ...files, [name]: text })).toThrow(/devices\/ICD-DEV-0004\.json has "title" twice in one place, the second time on line \d+/);
  });
  it('files of two formats are not mixed', () => {
    expect(() => fromFiles({ ...files, 'messages.json': format3(worked)['messages.json'] })).toThrow(/messages\.json is from format 3 of the folder, next to files in format 5\. .*not converted yet.*git merge --abort/);
    expect(() => fromFiles({ ...files, 'changes.json': format2(worked)['changes.json'] })).toThrow(/changes\.json is from before each commit had a file of its own/);
    expect(() => fromFiles({ ...files, 'project.json': format2(worked)['project.json'] })).toThrow(/format 2, but .* are from a later one/);
  });
  it('a copy made by a program that keeps folders in step is not read, and mentioned', async () => {
    writeFolder(dir, { ...files, 'history/abc (conflicted copy).json': '{}' });
    const st = (await repo().load())!;
    expect(st.warning).toMatch(/history\/abc \(conflicted copy\)\.json does not have a name the workbench gives/);
    expect(await repo().save({ ...st.project, nextRelease: 'X' }, st.revision)).toBeTruthy();
    expect(existsSync(join(dir, 'history/abc (conflicted copy).json'))).toBe(true);
  });
});
