// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/cli/run';
import { KeptEdits } from '../src/extension/keptEdits';
import { SessionHost } from '../src/extension/session';
import { checksum } from '../src/core/sha256';
import { layoutOf } from '../src/storage/layout';
import type { ToWebview } from '../src/storage/messages';
import { named, stored } from '../src/core/stored/names';
import { approvalStates } from '../src/core/approvals';
import { baselineProject, exportProblem } from '../src/core/baselines';
import { commitChanges, pendingChanges } from '../src/core/changes';
import { changeId } from '../src/core/diff';
import { requirementsCsv, projectRequirements } from '../src/core/requirements';
import { sampleProject } from '../src/webview/model/sample';
import type { Project, SoftwareMapping } from '../src/core/model/types';
import { readFolder, writeFolder } from './folder';
import { checked, fromFiles, jsonRepository, toFiles } from './present';

/** Format 5 of the folder: a file of flight software variables for each LRU. Step 16 of docs/design/signal-bindings.md. */

const RELEASED = join(__dirname, 'fixtures/released');
const variable = (device: string, signalId: string, name: string): SoftwareMapping => ({ device, signalId, variable: name, type: 'float32', requirement: '' });
/** The sample has variables of one LRU only, so two more LRUs get one each. */
const sample = ((): Project => {
  const p = stored(sampleProject());
  const [a, b] = p.devices.map((d) => d.uid ?? d.id).filter((id) => !p.mappings.some((m) => m.device === id));
  const mappings = [...p.mappings, variable(a, p.signals[0].id, 'one'), variable(b, p.signals[1].id, 'two')];
  return stored({ ...p, mappings, committed: { ...p.committed!, mappings } });
})();
const softwareFiles = (files: Record<string, string>) => Object.keys(files).filter((n) => /(^|\/)software/.test(n)).sort();
const only = (files: Record<string, string>, part: string) => Object.fromEntries(Object.entries(files).filter(([n]) => n.startsWith(part)));
const differing = (a: Record<string, string>, b: Record<string, string>) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((n) => a[n] !== b[n]).sort();

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'icd-format5-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
const repo = (at = dir) => checked(jsonRepository(at));

describe('the files', () => {
  it('are one for each LRU with a variable on each line, in the design and in the committed one, and hold what format 4 held', () => {
    const files = toFiles(sample);
    const lrus = [...new Set(sample.mappings.map((m) => m.device))].sort();
    expect(softwareFiles(files)).toEqual([...lrus.map((x) => `committed/software/${x}.json`), ...lrus.map((x) => `software/${x}.json`)]);
    for (const x of lrus) {
      const own = files[`software/${x}.json`];
      expect(own.split('\n').filter((l) => l.includes('"mapping"'))).toHaveLength(sample.mappings.filter((m) => m.device === x).length);
      expect(own.endsWith('\n')).toBe(true);
    }
    const old = fromFiles(toFiles(sample, layoutOf(4)));
    const back = fromFiles(files);
    expect(back.mappings).toEqual(old.mappings);
    expect(checksum(back)).toBe(checksum(old));
    expect(back.committed).toEqual(old.committed);
    expect(toFiles(back)).toEqual(files);
  });

  it('keep variables whose LRU is gone, of an LRU with an odd ID, and two for one value, in the order they had', () => {
    const [m] = sample.mappings;
    const mappings = [variable('ICD-DEV-9999', m.signalId, 'gone'), ...sample.mappings, { ...m, variable: 'twice' }, variable('some thing/../else', m.signalId, 'odd'), { ...m, variable: 'three times' }];
    const p = { ...sample, mappings } as Project;
    const files = toFiles(p);
    expect(files['software/ICD-DEV-9999.json']).toContain('"gone"');
    expect(softwareFiles(files).filter((n) => /^software\/x-[0-9a-f]{24}\.json$/.test(n))).toHaveLength(1);
    const back = fromFiles(files);
    expect(back.mappings.map((x) => x.variable)).toEqual(mappings.map((x) => x.variable));
    expect(toFiles(back)).toEqual(files);
  });

  it('stay as they are when an LRU is renamed', async () => {
    await repo().save(sample, 'empty');
    const before = readFolder(dir);
    const { project, revision } = (await repo().load())!;
    const id = project.mappings[0].device;
    await repo().save({ ...project, devices: project.devices.map((d) => ((d.uid ?? d.id) === id ? { ...d, name: 'Renamed' } : d)) }, revision);
    expect(differing(before, readFolder(dir)).filter((n) => n.includes('software'))).toEqual([]);
  });

  it('change alone when a variable is added, with who did it, and one removed is in removed/', async () => {
    await repo().save(sample, 'empty');
    const before = readFolder(dir);
    const got = (await repo().load())!;
    const { device } = got.project.mappings[0];
    const taken = new Set(got.project.mappings.filter((m) => m.device === device).map((m) => m.signalId));
    const m = variable(device, got.project.signals.find((s) => !taken.has(s.id))!.id, 'added');
    const key = `mappings/${m.device}|${m.signalId}`;
    const by = { by: 'Ann', at: '2026-02-01T08:00:00.000Z' };
    const revision = await repo().save({ ...got.project, mappings: [...got.project.mappings, m], lastChanged: { ...got.project.lastChanged, [key]: by } }, got.revision);
    expect(differing(before, readFolder(dir))).toEqual([`software/${device}.json`]);
    expect(readFolder(dir)[`software/${device}.json`]).toContain('"changed": { "by": "Ann"');
    const back = (await repo().load())!.project;
    expect([back.lastChanged![key], back.mappings.at(-1)]).toEqual([by, m]);
    await repo().save({ ...back, mappings: got.project.mappings, lastChanged: { ...back.lastChanged, [key]: { ...by, by: 'Ben' } } }, revision);
    expect(differing(before, readFolder(dir)).map((n) => n.split('/')[0])).toEqual(['removed']);
    expect((await repo().load())!.project.lastChanged![key].by).toBe('Ben');
  });

  it('are refused by name when they are damaged, or hold a variable of another LRU', () => {
    const files = toFiles(sample);
    const [one, two] = softwareFiles(files).filter((n) => n.startsWith('software/'));
    expect(() => fromFiles({ ...files, [one]: files[two] })).toThrow(/^software\/\S+ at mappings\[0\] is a variable of \S+, and does not belong in this file/);
    expect(() => fromFiles({ ...files, [one]: '{}' })).toThrow(`${one} has no list "mappings".`);
    expect(() => fromFiles({ ...files, [one]: files[one].replace(/"variable": "[^"]*"/, '"variable": 5') })).toThrow(new RegExp(`${one} at mappings\\[0\\]\\.mapping\\.variable`));
    expect(() => fromFiles({ ...files, [one]: files[one].replace('"place": 0', '"place": "x"').replace(/"place": \d+/, '"place": "x"') })).toThrow(/mappings\[0\]\.place: expected a number/);
  });
});

/** A window on the folder. Answers what is asked with `answer`. */
async function windowOn(answer: () => string | undefined) {
  const posts: ToWebview[] = [];
  const asked: string[] = [];
  const host = new SessionHost(() => repo(), { post: (m) => posts.push(m), ask: async (_m, d) => { asked.push(d); return answer(); }, error: () => {}, show: () => {}, reopen: () => {} }, { known: 'me', need: async () => 'me' });
  await host.start({ kind: 'folder', path: dir });
  const opened = posts.find((m): m is Extract<ToWebview, { type: 'project' }> => m.type === 'project')!;
  const save = (project: Project) => host.receive({ type: 'save', session: opened.session, version: 1, base: opened.revision, project: project as never });
  return { posts, asked, save, close: () => host.start(undefined) };
}
const from27 = () => cpSync(join(RELEASED, '0.0.27'), dir, { recursive: true });

describe('a folder that version 0.0.27 wrote', () => {
  it('is not touched by opening it, and the first save asks and writes nothing on no, with the edits still there', async () => {
    from27();
    const before = readFolder(dir);
    let answer: string | undefined;
    const w = await windowOn(() => answer);
    try {
      expect([w.asked, readFolder(dir)]).toEqual([[], before]);
      const edited = { ...(await repo().load())!.project, nextRelease: 'EDITED' };
      await w.save(edited);
      expect(w.asked).toHaveLength(1);
      expect(w.asked[0]).toMatch(/format 4.*to format 5.*flight software.*everybody on the project has to update.*merge them first/s);
      expect(w.posts.at(-1)).toMatchObject({ type: 'saveFailed', message: expect.stringMatching(/Your edits are still here/) });
      expect(readFolder(dir)).toEqual(before);
      answer = 'Convert and save';
      await w.save(edited);
      expect(w.posts.at(-1)).toMatchObject({ type: 'saved' });
    } finally { await w.close(); }
    const now = readFolder(dir);
    expect(JSON.parse(now['project.json'])).toMatchObject({ formatVersion: 5, nextRelease: 'EDITED' });
    expect([now['software.json'], now['committed/software.json']]).toEqual([undefined, undefined]);
  });

  it('keeps its commits, release, approvals and integration data to the byte, and they verify and export as before', async () => {
    from27();
    const before = readFolder(dir);
    const was = (await repo().load())!;
    await repo().save({ ...was.project, nextRelease: 'X' }, was.revision);
    const after = readFolder(dir);
    for (const part of ['history/', 'baselines/', 'integration/', 'definitions/', 'messages/', 'subscriptions/', 'devices/', 'committed/devices/']) expect(only(after, part), part).toEqual(only(before, part));
    expect(differing(before, after).filter((n) => !n.includes('software'))).toEqual(['people.json', 'project.json'].filter((n) => before[n] !== after[n]));
    expect(JSON.parse(after['project.json']).approvalRecords).toEqual(JSON.parse(before['project.json']).approvalRecords);

    const [a, b] = [named(was.project), named((await repo().load())!.project)];
    expect(b.baselines).toEqual(a.baselines);
    expect(exportProblem(b.baselines[0])).toBeUndefined();
    expect(approvalStates(b)).toEqual(approvalStates(a));
    // Without the edit that is not committed, all three are for what is there.
    const asCommitted = (p: Project) => approvalStates({ ...p, ...p.committed } as Project).map((x) => !!x.current);
    expect([asCommitted(a), asCommitted(b)]).toEqual([[true, true, true], [true, true, true]]);
    expect(pendingChanges(b).map(changeId)).toEqual([...pendingChanges(a).map(changeId)]);
    const csv = (p: Project) => { const x = baselineProject(p, p.baselines[0])!; return requirementsCsv(x, projectRequirements(x)); };
    expect(csv(b)).toBe(csv(a));
  });

  it('is checked by the command line tool before and after, and no record is said to have changed between the two', async () => {
    from27();
    const old = join(RELEASED, '0.0.27');
    const was = (await repo().load())!;
    await repo().save({ ...was.project, nextRelease: 'X' }, was.revision);
    const records = await run(['records', dir, '--against', old, '--json']);
    expect(JSON.parse(records.stdout)).toMatchObject({ findings: [], added: { commits: [], releases: [] } });
    expect(records.code).toBe(0);
    const checks = async (folder: string) => { const r = await run(['check', folder, '--json']); const { findings, summary } = JSON.parse(r.stdout); return { code: r.code, findings, summary }; };
    expect(await checks(dir)).toEqual(await checks(old));
  });

  it('takes edits that were kept from before it was converted, also when they cannot be saved as they are', async () => {
    from27();
    const kept = mkdtempSync(join(tmpdir(), 'icd-kept-'));
    try {
      const at = { kind: 'folder' as const, path: dir };
      const start = (await repo().load())!;
      const id = start.project.signals[0].id;
      const describe_ = (text: unknown) => ({ ...start.project, signals: start.project.signals.map((s) => (s.id === id ? { ...s, description: text } : s)) }) as Project;
      for (const text of ['Kept from before', 5]) {
        const mine = new KeptEdits(kept, { waitMs: 0, quietMs: 0, beatMs: 5 } as never);
        mine.hold(() => ({ at, base: start.revision, stored: start.project, project: describe_(text) }) as never);
        // This window has ended. One that is still there writes its set again when somebody takes it away, and the next round
        // would find that one. It looks every 3 s in the program, which a slow computer needs for a round, and here at once.
        await mine.dispose();
        const set = readdirSync(kept).filter((n) => !n.includes('.stored'))[0];
        const v = JSON.parse(readFileSync(join(kept, set), 'utf8'));
        expect(v.projectFormat).toBe(5);
        writeFileSync(join(kept, set), JSON.stringify({ ...v, projectFormat: 4, pid: 999_999 }));
        const got = (await repo().load())!;
        await repo().save({ ...got.project, nextRelease: `N${text}` }, got.revision);
        const [found] = await new KeptEdits(kept, { alive: () => false } as never).find(at);
        expect(found.problem).toBeUndefined();
        expect((found.edits!.project as Project).signals.find((s) => s.id === id)!.description).toBe(text);
        for (const n of readdirSync(kept)) rmSync(join(kept, n));
      }
    } finally { rmSync(kept, { recursive: true, force: true }); }
  });
});

describe('two branches', () => {
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' } });
  const keep = (what: string) => { git('add', '-A'); git('commit', '-qm', what); };
  const unsettled = () => git('diff', '--name-only', '--diff-filter=U').split('\n').filter(Boolean);
  const merge = (branch: string) => { try { git('merge', '-q', '--no-edit', branch); } catch { /* It stopped. */ } return unsettled(); };
  beforeEach(() => { git('init', '-q', '-b', 'main'); git('config', 'user.name', 'test'); git('config', 'user.email', 'test@example.invalid'); });

  /** A variable for a value without one, by the nth LRU, named and committed by someone. */
  const add = async (n: number, by: string, date: string, nth = 0) => {
    const { project, revision } = (await repo().load())!;
    const device = [...new Set(project.mappings.map((m) => m.device))].sort()[n];
    const taken = new Set(project.mappings.filter((m) => m.device === device).map((m) => m.signalId));
    const m = variable(device, project.signals.filter((s) => !taken.has(s.id))[nth].id, `added_by_${by}`);
    const next = named({ ...project, mappings: [...project.mappings, m], lastChanged: { ...project.lastChanged, [`mappings/${m.device}|${m.signalId}`]: { by, at: date } } });
    await repo().save(stored(commitChanges(next, pendingChanges(next).map(changeId), { author: by, message: `By ${by}`, date })), revision);
    keep(by);
  };

  it('that each add and commit a variable to different LRUs merge without a conflict, and both are there with who did it', async () => {
    await repo().save(sample, 'empty');
    keep('start');
    git('checkout', '-qb', 'ann');
    await add(0, 'Ann', '2026-02-01T08:00:00.000Z');
    git('checkout', '-q', 'main');
    await add(1, 'Ben', '2026-02-02T08:00:00.000Z');
    expect(merge('ann')).toEqual([]);
    const x = (await repo().load())!;
    expect(x.warning).toBeUndefined();
    for (const by of ['Ann', 'Ben']) {
      const m = x.project.mappings.find((y) => y.variable === `added_by_${by}`)!;
      expect(x.project.committed!.mappings).toContainEqual(m);
      expect(x.project.lastChanged![`mappings/${m.device}|${m.signalId}`].by).toBe(by);
    }
    expect(x.project.mappings).toHaveLength(sample.mappings.length + 2);
    expect(pendingChanges(named(x.project))).toEqual([]);
    // Read and saved again, no file changes.
    await repo().save(x.project, x.revision);
    expect(git('status', '--short')).toBe('');
  });

  it('that each add to the same LRU are settled as docs/git.md says: keep both lines, with a comma between them', async () => {
    await repo().save(sample, 'empty');
    keep('start');
    git('checkout', '-qb', 'ann');
    await add(0, 'Ann', '2026-02-01T08:00:00.000Z');
    git('checkout', '-q', 'main');
    await add(0, 'Ben', '2026-02-02T08:00:00.000Z', 1);
    const files = ['committed/software', 'software'].map((at) => `${at}/${[...new Set(sample.mappings.map((m) => m.device))].sort()[0]}.json`);
    // The second takes another value, so this is two variables and not two names for one.
    expect(merge('ann')).toEqual(files);
    for (const n of files) writeFileSync(join(dir, n), readFileSync(join(dir, n), 'utf8').replace(/^<<<<<<< .*\n/m, '').replace(/\n=======\n/, ',\n').replace(/^>>>>>>> .*\n/m, ''));
    const x = (await repo().load())!;
    expect(x.warning).toBeUndefined();
    for (const by of ['Ann', 'Ben']) expect(x.project.committed!.mappings).toContainEqual(x.project.mappings.find((y) => y.variable === `added_by_${by}`));
    expect(x.project.mappings).toHaveLength(sample.mappings.length + 2);
    expect(pendingChanges(named(x.project))).toEqual([]);
  });

  it('of which one is still in format 4: one that left the variables alone merges, one that changed them is refused by name', async () => {
    writeFolder(dir, toFiles(sample, layoutOf(4)));
    keep('start');
    for (const branch of ['quiet', 'busy']) git('branch', branch);
    const { project, revision } = (await repo().load())!;
    await repo().save({ ...project, nextRelease: 'X' }, revision);
    keep('converted');
    const edit = (name: string, from: string, to: string) => { const at = join(dir, name); const text = readFileSync(at, 'utf8'); expect(text).toContain(from); writeFileSync(at, text.replace(from, to)); };
    git('checkout', '-q', 'quiet');
    edit('signals.json', sample.signals[3].name, '[Renamed on the branch]');
    keep('quiet');
    git('checkout', '-q', 'busy');
    edit('software.json', sample.mappings[0].variable, 'changed_on_the_branch');
    keep('busy');
    git('checkout', '-q', 'main');
    expect(merge('quiet')).toEqual([]);
    expect((await repo().load())!.project.signals[3].name).toBe('[Renamed on the branch]');
    expect(merge('busy')).toEqual(['software.json']);
    expect(existsSync(join(dir, 'software.json'))).toBe(true);
    git('add', 'software.json');
    await expect(repo().load()).rejects.toThrow(/software\.json is from format 4 of the folder, next to files in format 5\..*not converted yet.*git merge --abort/);
    // What the message says: undo, convert the branch, merge again.
    git('merge', '--abort');
    git('checkout', '-q', 'busy');
    const late = (await repo().load())!;
    // Changed and changed back, as the message says to do: Save is then on, and writes the same project in the new form.
    await repo().save({ ...late.project }, late.revision);
    expect(existsSync(join(dir, 'software.json'))).toBe(false);
    keep('converted late');
    git('checkout', '-q', 'main');
    // Both sides made the file of that LRU, so Git stops there, at the one line that differs.
    const file = `software/${sample.mappings[0].device}.json`;
    expect(merge('busy')).toEqual([file]);
    const text = readFileSync(join(dir, file), 'utf8');
    expect(text.slice(text.indexOf('<<<<<<<'), text.indexOf('>>>>>>>')).split('\n').filter((l) => l.includes('"mapping"'))).toHaveLength(2);
    git('checkout', '--theirs', file);
    expect((await repo().load())!.project.mappings[0].variable).toBe('changed_on_the_branch');
  });
});
