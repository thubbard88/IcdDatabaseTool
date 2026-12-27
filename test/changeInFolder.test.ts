// @vitest-environment node
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stored } from '../src/core/stored/names';
import { kept } from '../src/core/stored/records';
import type { StoredProject } from '../src/core/stored/storedProject';
import { extrasOf, ontoStored, toFiles, type FileSet } from '../src/storage/jsonFiles';
import { JsonRepository, replaceFile, type RepositoryOptions } from '../src/storage/jsonRepository';
import { LAYOUT } from '../src/storage/layout';
import { whyUnsure } from '../src/storage/repository';
import { sampleProject } from '../src/webview/model/sample';
import { readFolder, replace, writeFolder } from './folder';
import { dice } from './instances/fixtures';
import { byHand, edited, starts } from './randomFolder';

/**
 * A change of a folder, with somebody else in it at every single step: an editor or Git, which know nothing of the lock,
 * another program that saves all while this one is asleep, the end of the program, a full disk. Issue #388, package 4.
 */

/** `step` is asked before each step on the disk. What it does itself is no step. `at`: files that are being read or replaced, as several are at once. */
const own = vi.hoisted(() => ({ step: undefined as ((what: string, file: string, half?: () => Promise<unknown>) => Promise<void> | void) | undefined, busy: false, at: [] as string[] }));
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>();
  const at = async (what: string, file: string, half?: () => Promise<unknown>) => {
    if (!own.step || own.busy) return;
    own.busy = true;
    try { await own.step(what, file, half); } finally { own.busy = false; }
  };
  const during = async <T,>(file: string, work: () => Promise<T>) => { own.at.push(file); try { return await work(); } finally { setImmediate(() => own.at.splice(own.at.indexOf(file), 1)); } };
  return {
    ...fs,
    open: async (file: string, flags: string) => {
      await at('open', file);
      const h = await fs.open(file, flags);
      return {
        writeFile: async (text: string) => { try { await at('write', file, () => h.writeFile(text.slice(0, text.length / 2))); } catch (e) { await h.close(); throw e; } return h.writeFile(text); },
        sync: async () => {}, close: () => h.close().catch(() => {}),
      };
    },
    readFile: async (file: string, how: 'utf8') => { await at('read', file); return during(file, () => fs.readFile(file, how)); },
    writeFile: async (file: string, text: string, how: object) => { await at('write', file, () => fs.writeFile(file, '', how)); return fs.writeFile(file, text, how); },
    rename: async (a: string, b: string) => { await at('rename', b); return during(b, () => fs.rename(a, b)); },
    rm: async (file: string, how: object) => { await at('rm', file); return fs.rm(file, how); },
    rmdir: async (file: string) => { await at('rmdir', file); return fs.rmdir(file); },
  };
});
vi.setConfig({ testTimeout: 180_000 });
/** Files are slower on Windows. Which step it is does not depend on the system. */
const EVERY = process.platform === 'win32' ? 3 : 1;

const sample = kept(stored(sampleProject()));
/** One that nothing refers to. */
const extra = (id: string) => ({ ...sample.devices[0], id, name: `Extra ${id}`, title: `Extra ${id}`, ports: [] }) as StoredProject['devices'][number];
const [REMOVED, BY_HAND, GONE, ADDED] = ['ICD-DEV-9001', 'ICD-DEV-9002', 'ICD-DEV-9003', 'ICD-DEV-9004'];
const START: StoredProject = { ...sample, devices: [...sample.devices, extra(REMOVED), extra(GONE)] };
const [FIRST, SECOND] = START.devices.map((d) => d.id);
/** Two files changed, one new, one removed. */
const mine = (words = 'mine') => ({ project: p }: { project: StoredProject }): StoredProject => ({
  ...p,
  signals: p.signals.map((s, i) => (i === 1 ? { ...s, description: words } : s)),
  devices: [...p.devices.filter((d) => d.id !== REMOVED && d.id !== ADDED).map((d) => (d.id === FIRST ? { ...d, title: words } : d)), extra(ADDED)],
});
/** Which parts of it are there. */
const parts = (p: StoredProject, words = 'mine') => [p.signals[1].description === words, p.devices.find((d) => d.id === FIRST)?.title === words, !p.devices.some((d) => d.id === REMOVED), p.devices.some((d) => d.id === ADDED)];

let dir: string;
let ahead = 0;
const clock = Date.now.bind(Date);
beforeEach(() => { dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'icd-change-'))); ahead = 0; vi.spyOn(Date, 'now').mockImplementation(() => clock() + ahead); });
afterEach(() => { own.step = undefined; vi.restoreAllMocks(); rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });
const start = () => { own.step = undefined; ahead = 0; rmSync(join(dir, '.icd-lock'), { force: true }); rmSync(join(dir, '.icd-journal.json'), { force: true }); writeFolder(dir, toFiles(START)); };
const data = (): FileSet => Object.fromEntries(Object.entries(readFolder(dir)).filter(([n]) => !/(^|\/)\./.test(n)));
const file = (id: string) => join(dir, 'devices', `${id}.json`);
const opened = async (options: RepositoryOptions = {}) => { const r = new JsonRepository(dir, { lockWaitMs: 200, ...options }); const { project: known, revision: base } = (await r.load())!; return { r, known, base }; };
/** As a program that is started afterwards finds it, after the while that a lock is believed. */
const now = async () => { own.step = undefined; ahead += 60_000; const got = (await new JsonRepository(dir).load())!; expect(got.warning).toBeUndefined(); return got.project; };
/** Counts the steps, and does something at one of them. While `not` says so, it waits for the next one. */
function atStep(n: number, act: (what: string, file: string, half?: () => Promise<unknown>) => Promise<void> | void, not = () => false) {
  const seen = { steps: 0, at: '' };
  own.step = async (what, name, half) => { if (seen.at || seen.steps++ < n || not()) return; seen.at = `${what} ${name.slice(dir.length + 1)}`; await act(what, name, half); };
  return seen;
}

describe('an editor, a script or Git changes files without a look at the lock', () => {
  /** In one step. Of a file that is written in place the program can see a half, and then says that it cannot be read and writes nothing. */
  const put = (at: string, text: string) => { writeFileSync(join(dir, '.by-hand'), text); replace(join(dir, '.by-hand'), at); };
  const edit = (id: string, by: (v: Record<string, unknown>) => void) => { const v = JSON.parse(readFileSync(file(id), 'utf8')) as Record<string, unknown>; by(v); put(file(id), JSON.stringify(v, null, 2) + '\n'); };
  /** In the file that the change writes, in another, in a new one, and one is removed. */
  const byEditor = (n: number) => {
    edit(FIRST, (v) => { v.later = n; });
    edit(SECOND, (v) => { ((v.device ?? v.record ?? v) as Record<string, unknown>).title = `by hand ${n}`; });
    put(file(BY_HAND), readFileSync(file(SECOND), 'utf8').replaceAll(SECOND, BY_HAND).replace(/"ports": \[[^]*?\n {2,4}\]/, '"ports": []'));
    rmSync(file(GONE), { force: true });
  };
  const theirs = (n: number) => ({ later: (JSON.parse(readFileSync(file(FIRST), 'utf8')) as { later?: number }).later, other: readFileSync(file(SECOND), 'utf8').includes(`"by hand ${n}"`), fresh: existsSync(file(BY_HAND)), gone: !existsSync(file(GONE)) });

  /** Between the last look at a file and the new one in its place nobody can be kept out. Those few steps are left out. */
  const isGap = (what: string, name: string) => (what === 'rename' && name === file(FIRST)) || (own.at.includes(file(FIRST)) && existsSync(join(dir, '.icd-journal.json')));

  /**
   * Windows replaces no file that the program is reading, and here the editor is in the program, which cannot read on while
   * the editor waits for it. So it comes at the next step at which none of its files is open.
   */
  const isOpen = () => process.platform === 'win32' && [FIRST, SECOND, BY_HAND, GONE].some((id) => own.at.includes(file(id)));

  it('at any step: both are there', async () => {
    let gap = 0;
    let over = 0;
    for (let n = 0; ; n += EVERY) {
      start();
      const { r, known, base } = await opened();
      let inGap = false;
      const seen = atStep(n, (what, name) => { if (isGap(what, name)) { inGap = true; gap += 1; return; } byEditor(n); }, isOpen);
      const got = await r.change(mine(), { base, known });
      own.step = undefined;
      if (!seen.at) break;
      if (inGap) continue;
      if (got.over) over += 1;
      expect(theirs(n), `step ${n}, ${seen.at}`).toEqual({ later: n, other: true, fresh: true, gone: true });
      expect(parts(await now()), `step ${n}, ${seen.at}`).toEqual([true, true, true, true]);
      expect(existsSync(join(dir, '.icd-journal.json'))).toBe(false);
    }
    expect(gap).toBeLessThan(12);
    expect(over).toBeGreaterThan(10);
  });
  it('and once more while the change is taken back or starts over: nothing of theirs is lost', async () => {
    const { below } = dice(388);
    let refused = 0;
    for (let i = 0; i < 160 / EVERY; i++) {
      start();
      const { r, known, base } = await opened();
      const [first, second] = [40 + below(80), 1 + below(40)];
      let steps = 0;
      let last = -1;
      own.step = (what, name) => { steps += 1; if (steps < first || last >= first || (last >= 0 && steps < first + second) || isGap(what, name) || isOpen()) return; last = last < 0 ? 0 : first; byEditor(last); };
      const e = await r.change(mine(), { base, known }).then(() => undefined, (x: Error) => x);
      own.step = undefined;
      if (last < 0) continue;
      expect(theirs(last), `steps ${first} and ${second}: ${e?.message}`).toEqual({ later: last, other: true, fresh: true, gone: true });
      if (e) refused += 1; else expect(parts((await opened()).known), `steps ${first} and ${second}`).toEqual([true, true, true, true]);
    }
    expect(refused).toBeLessThan(20);
  });
  it('again and again: it gives up, says so, and leaves the files to them', async () => {
    start();
    const { r, known, base } = await opened();
    let n = 0;
    own.step = (what, name) => { if (what === 'rename' && name.endsWith('.icd-journal.json')) edit(FIRST, (v) => { v.later = ++n; }); };
    await expect(r.change(mine(), { base, known })).rejects.toThrow(/^Nothing was written, because another program keeps changing the files/);
    own.step = undefined;
    expect(JSON.parse(readFileSync(file(FIRST), 'utf8'))).toMatchObject({ later: n });
    expect(parts(await now())).toEqual([false, false, false, false]);
  });
});

it('asleep at any step while another program saves all: theirs stays, and mine is there or it says what became of it', async () => {
  const said = new Map<string, number>();
  for (let n = 0; ; n += EVERY) {
    start();
    const { r, known, base } = await opened();
    const seen = atStep(n, async () => {
      ahead += 60_000;
      const other = new JsonRepository(dir, { lockWaitMs: 200 });
      const { project, revision } = (await other.load())!;
      await other.save({ ...project, devices: project.devices.map((d) => (d.id === SECOND ? { ...d, title: 'theirs' } : d)) }, revision);
    });
    const e = await r.change(mine(), { base, known }).then(() => undefined, (x: Error) => x);
    own.step = undefined;
    if (!seen.at) break;
    const left = await now();
    const at = `step ${n}, ${seen.at}: ${e?.message}`;
    expect(left.devices.find((d) => d.id === SECOND)?.title, at).toBe('theirs');
    const there = parts(left);
    expect(new Set(there).size, `${at}: ${there.join()}`).toBe(1);
    if (!e) expect(there[0], at).toBe(true);
    else if (!whyUnsure(e)) { expect(e.message, at).toMatch(/^Nothing was written|^Another program is saving/); expect(there[0], at).toBe(false); }
    const what = !e ? 'stored' : whyUnsure(e) ? 'unsure' : 'refused';
    said.set(what, (said.get(what) ?? 0) + 1);
  }
  expect([...said.keys()].sort()).toEqual(['refused', 'stored', 'unsure']);
});

it('stopped at any step: all of it is there or nothing, and the next change goes through', async () => {
  start();
  const before = data();
  { const { r, known, base } = await opened(); await r.change(mine(), { base, known }); }
  const after = data();
  const ends = new Set<string>();
  for (let n = 0; ; n += EVERY) {
    start();
    const { r, known, base } = await opened();
    let steps = 0;
    let dead = false;
    own.step = async (_what, _name, half) => { if (!dead && steps++ < n) return; if (!dead) { dead = true; await half?.(); } throw new Error('killed'); };
    await r.change(mine(), { base, known }).catch(() => {});
    if (!dead) break;
    const journal = existsSync(join(dir, '.icd-journal.json'));
    const left = await now();
    const which = JSON.stringify(data()) === JSON.stringify(after) ? 'after' : 'before';
    if (which === 'before') expect(data(), `step ${n}`).toEqual(before);
    // Once the journal is there it is the new one.
    if (journal) expect(which, `step ${n}`).toBe('after');
    ends.add(which);
    if (n % 5) continue;
    const next = await opened();
    await next.r.change(mine('more'), { base: next.base, known: left });
    expect(parts(await now(), 'more')).toEqual([true, true, true, true]);
  }
  expect([...ends].sort()).toEqual(['after', 'before']);
});

it('with a disk that is full from any step on: all of it is there or nothing, and it goes on when there is room again', async () => {
  start();
  const before = data();
  const said = new Set<string>();
  for (let n = 0; ; n += EVERY) {
    start();
    const { r, known, base } = await opened();
    let steps = 0;
    let full = false;
    own.step = async (what, _name, half) => { if (steps++ < n || what !== 'write') return; full = true; await half?.(); throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' }); };
    const e = await r.change(mine(), { base, known }).then(() => undefined, (x: Error) => x);
    own.step = undefined;
    if (!full) break;
    expect(e?.message, `step ${n}`).toContain('ENOSPC');
    if (/The stored files are as they were/.test(e!.message)) expect(data()).toEqual(before);
    const there = parts(await now());
    expect(new Set(there).size, `step ${n}: ${e!.message}`).toBe(1);
    if (there[0]) expect(whyUnsure(e), e!.message).toBeTruthy();
    said.add(String(there[0]));
    const next = await opened();
    await next.r.change(mine('more'), { base: next.base, known: next.known });
    expect(parts(await now(), 'more')).toEqual([true, true, true, true]);
  }
  expect(said.has('false')).toBe(true);
});

it('any one file that cannot be written: it is named, all is as it was, and the same program can try again', async () => {
  start();
  const before = data();
  for (const id of [FIRST, ADDED, START.signals[1].id]) {
    let locked = true;
    let hit = '';
    const { r, known, base } = await opened({ replace: async (at, text, last) => {
      if (locked && at.includes(id)) { hit = at; throw new Error('EACCES: permission denied'); }
      await replaceFile(at, text, last);
    } });
    const e = await r.change(mine(), { base, known }).then(() => undefined, (x: Error) => x);
    if (!hit) continue;
    expect(e?.message).toMatch(new RegExp(`${id}.*could not be written: .*EACCES.*The stored files are as they were`));
    expect(data()).toEqual(before);
    locked = false;
    await r.change(mine(), { base, known });
    expect(parts(await now())).toEqual([true, true, true, true]);
    start();
  }
});

describe.each([['few files', undefined], ['very many files', 1]] as const)('two programs and an editor in turns, with %s', (_name, many) => {
  it('leave after each change what a whole save would leave', async () => {
    let changes = 0;
    for (let seed = 1; seed <= 12 / EVERY; seed++) {
      const die = dice(seed * 7919);
      const begin = starts[seed % starts.length][1](die);
      writeFolder(dir, ontoStored(toFiles(begin, LAYOUT, {}), {}, {}, LAYOUT, {}));
      const programs = await Promise.all([0, 1].map(async () => ({ ...(await opened(many ? { many } : {})) })));
      for (let n = 1; n <= 14; n++) {
        // As if a while had gone by, so that a look at a file is enough.
        ahead += 10_000;
        if (die.chance(0.35)) {
          const now = byHand(data(), die);
          const was = data();
          writeFolder(dir, now);
          if (!(await new JsonRepository(dir).load().then((x) => !x!.warning, () => false))) { writeFolder(dir, was); continue; }
        }
        const p = die.pick(programs);
        const disk = data();
        let next: StoredProject | undefined;
        const work = ({ project }: { project: StoredProject }) => (next ??= edited(project, die, 100 * seed + n)!);
        const e = await p.r.change(work, { base: p.base, known: p.known }).then((x) => { Object.assign(p, { known: x.stored.project, base: x.stored.revision }); }, (x: Error) => x);
        if (e) { expect(data()).toEqual(disk); continue; }
        changes += 1;
        const target = ontoStored(toFiles(next!, LAYOUT, disk), disk, {}, LAYOUT, extrasOf(disk));
        expect(data(), `seed ${seed}, change ${n}`).toEqual(Object.fromEntries(Object.entries(target).sort(([a], [b]) => (a < b ? -1 : 1))));
        expect((await new JsonRepository(dir).load())!.revision, `seed ${seed}, change ${n}`).toBe(p.base);
      }
    }
    expect(changes).toBeGreaterThan(100 / EVERY);
  });
});
