// @vitest-environment node
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { askOfMany, type Part } from '../src/storage/manyFiles';
import { stored } from '../src/core/stored/names';
import { ConflictError } from '../src/storage/repository';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/core/model/types';
import { readFolder, writeFolder } from './folder';
import { jsonRepository, toFiles } from './present';

/** Very many files are looked at in threads of their own (#303). The sample counts as very many here. */

const own = vi.hoisted(() => ({ reads: [] as string[], asked: [] as string[], before: (_what: string, _files: unknown[], _end: () => void): void => {}, refuse: false, code: '' }));
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>();
  return { ...fs, readFile: async (file: string, how: 'utf8') => { const text = await fs.readFile(file, how); own.reads.push(file); return text; } };
});
vi.mock('node:worker_threads', async (original) => {
  const threads = await original<typeof import('node:worker_threads')>();
  class Worker extends threads.Worker {
    constructor(...args: ConstructorParameters<typeof threads.Worker>) { if (own.refuse) throw new Error('No threads here.'); super(...args); own.code = String(args[0]); }
    postMessage(m: { what: string; files: unknown[] }) { own.asked.push(m.what); own.before(m.what, m.files, () => void this.terminate()); super.postMessage(m); }
  }
  return { ...threads, Worker };
});

const old = stored(sampleProject());
const files = toFiles(old);
const edit = (p: Project, i: number, description: string): Project => ({ ...p, signals: p.signals.map((s, k) => (k === i ? { ...s, description } : s)) });
let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'icd-threads-')); writeFolder(dir, files); Object.assign(own, { reads: [], asked: [], before: () => {}, refuse: false }); });
afterEach(() => { vi.restoreAllMocks(); rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });
/** As if the files had been there for a while. */
const later = () => { const now = Date.now(); vi.spyOn(Date, 'now').mockImplementation(() => now + 60_000); };
const many = () => jsonRepository(dir, { many: 1 });
const readHere = () => own.reads.filter((f) => !basename(f).startsWith('.icd'));

describe('very many files', () => {
  it('give the same project, and none of them is read here', async () => {
    const plain = await jsonRepository(dir).load();
    later();
    own.reads = [];
    expect(await many().load()).toEqual(plain);
    expect([readHere(), new Set(own.asked)]).toEqual([[], new Set(['take', 'read', 'again'])]);
  });
  it('are no matter for a thread when they are few', async () => {
    await jsonRepository(dir).load();
    expect(own.asked).toEqual([]);
  });
  it.each(['cannot be started', 'ends in the middle'])('are read here when a thread %s', async (how) => {
    const plain = await jsonRepository(dir).load();
    later();
    own.reads = [];
    // Those of the test before are gone after a while.
    await vi.waitFor(async () => { own.asked = []; own.refuse = true; await askOfMany('look', ['x'], (x) => x, () => {}); expect(own.asked).toEqual([]); }, { timeout: 10_000, interval: 2500 });
    own.refuse = how === 'cannot be started';
    if (!own.refuse) own.before = (what, _files, end) => { if (what === 'take' || what === 'read') end(); };
    expect(await many().load()).toEqual(plain);
    expect(readHere().length).toBeGreaterThanOrEqual(Object.keys(files).length);
  }, 20_000);
  it.each(['take', 'read', 'again'])('are read here when a thread cannot be asked to %s, and the next questions are answered', async (question) => {
    const plain = await jsonRepository(dir).load();
    later();
    let refused = 0;
    own.before = (what) => { if (what === question && !refused++) throw new Error('It cannot be told.'); };
    expect(await many().load()).toEqual(plain);
    expect(refused).toBeGreaterThan(0);
    // The threads stay, and each answer still belongs to its question.
    for (let i = 0; i < 3; i++) expect(await many().load()).toEqual(plain);
  });
  it('are read again when one changes while they are looked at', async () => {
    later();
    let changed = false;
    own.before = (what) => {
      if (changed || what !== 'again') return;
      changed = true;
      const at = join(dir, 'project.json');
      writeFileSync(at, readFileSync(at, 'utf8').replace(/"nextRelease": "[^"]*"/, '"nextRelease": "changed"'));
    };
    const got = (await many().load())!;
    expect([changed, got.project.nextRelease]).toEqual([true, 'changed']);
    expect(got.revision).toBe((await jsonRepository(dir).load())!.revision);
  });
  it('that are new are read twice, as the clock of a file system can stand still', async () => {
    let read = 0;
    own.before = (what, asked) => { if ((what === 'take' ? (asked as Part[]).flatMap((x) => x.files) : what === 'read' ? asked as string[] : []).some((f) => f.endsWith('signals.json') && !f.includes('committed'))) read += 1; };
    await many().load();
    expect(read).toBe(2);
    later();
    await many().load();
    expect(read).toBe(3);
  });
  it('are not overwritten when somebody else wrote one of the same length and set the time back', async () => {
    const time = new Date('2026-01-02T03:04:05Z');
    const names = Object.keys(files).filter((n) => n === 'signals.json' || /^(devices|messages)\//.test(n)).filter((_, i) => i % 4 === 0);
    for (const name of names) utimesSync(join(dir, name), time, time);
    later();
    for (const name of names) {
      const r = many();
      const { project, revision } = (await r.load())!;
      const file = join(dir, name);
      const wanted = readFileSync(file, 'utf8').replace(/"(name|title|label)": "[^"]/, '"$1": "#').replace(/"place": \d/, '"place": 7');
      const { size } = statSync(file);
      if (wanted === readFileSync(file, 'utf8')) continue;
      writeFileSync(file, wanted);
      utimesSync(file, time, time);
      expect([statSync(file).size, statSync(file).mtimeMs]).toEqual([size, time.getTime()]);
      await expect(r.save(edit(project, 0, 'ours'), revision), name).rejects.toThrow(ConflictError);
      expect(readFileSync(file, 'utf8')).toBe(wanted);
    }
  });
  it('are saved, taken up and removed as few are', async () => {
    const steps = [(p: Project) => edit(p, 0, 'one'), (p: Project) => ({ ...p, devices: p.devices.slice(0, -1) }), (p: Project) => edit(p, 1, 'two')];
    const run = async (r: ReturnType<typeof many>) => { let { project, revision } = (await r.load())!; for (const s of steps) revision = await r.save(project = s(project), revision); return [revision, readFolder(dir)]; };
    const plain = await run(jsonRepository(dir));
    rmSync(dir, { recursive: true });
    mkdirSync(dir);
    writeFolder(dir, files);
    later();
    expect(await run(many())).toEqual(plain);
  });
  it('that are damaged or have a strange name are named', async () => {
    const name = Object.keys(files).find((n) => n.startsWith('definitions/'))!;
    writeFolder(dir, { ...files, [name.replace('.json', ' copy.json')]: '{}' });
    expect((await many().load())!.warning).toContain(' copy.json');
    writeFileSync(join(dir, name), '{ "place": ');
    await expect(many().load()).rejects.toThrow(`${name} is not valid JSON`);
  });
  it.skipIf(process.platform === 'win32')('can be links, and one that cannot be read is named', async () => {
    const { revision } = (await jsonRepository(dir).load())!;
    mkdirSync(join(dir, '.elsewhere'));
    renameSync(join(dir, 'signals.json'), join(dir, '.elsewhere/s.json'));
    symlinkSync(join(dir, '.elsewhere/s.json'), join(dir, 'signals.json'));
    expect((await many().load())!.revision).toBe(revision);
    if (process.getuid?.() === 0) return;
    chmodSync(join(dir, '.elsewhere/s.json'), 0);
    await expect(many().load()).rejects.toThrow('signals.json could not be read: EACCES');
  });
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('lie in folders whose rights are asked in threads as well', async () => {
    const r = many();
    expect(await r.access!()).toEqual({ edit: true });
    expect(new Set(own.asked)).toEqual(new Set(['writable']));
    const folder = join(dir, 'devices');
    chmodSync(folder, 0o555);
    try { expect(await r.access!()).toEqual(await jsonRepository(dir).access!()); expect((await r.access!()).edit).toBe(false); } finally { chmodSync(folder, 0o755); }
  });
  it('leave the disk to a save that begins', async () => {
    later();
    const r = many();
    const { project, revision } = (await r.load())!;
    let saved: Promise<string> | undefined;
    own.before = () => { saved ??= r.save(edit(project, 0, 'ours'), revision); };
    const got = (await r.load())!;
    expect([got.revision, got.project.signals[0].description]).toEqual([await saved, 'ours']);
  });
});

it('what goes wrong with an answer ends the asking, and the next one is answered', async () => {
  // One that is larger than a thread has room for at first, and one with letters that take several bytes.
  const files: Record<string, string> = { ...toFiles(old), 'large.json': 'é€😀'.repeat(40_000), 'empty.json': '' };
  for (const name of ['large.json', 'empty.json']) writeFileSync(join(dir, name), files[name]);
  const names = Object.keys(files);
  let n = 0;
  await expect(askOfMany('look', names, (x) => join(dir, x), () => { n += 1; throw new Error('enough'); })).rejects.toThrow('enough');
  expect(n).toBe(1);
  const seen: string[] = [];
  await askOfMany('read', [...names, 'missing.json'], (x) => join(dir, x), (name, got) => { seen.push(name); expect(got?.text).toBe(files[name]); });
  expect(seen.sort()).toEqual([...names, 'missing.json'].sort());
});

it('a file is looked at before it is read, so that a change in between is seen at the next look', async () => {
  await vi.waitFor(async () => { own.code = ''; await askOfMany('look', ['x'], (x) => x, () => {}); expect(own.code).not.toBe(''); }, { timeout: 10_000, interval: 2500 });
  const did: string[] = [];
  let ask: (m: object) => void = () => {};
  const parts: Record<string, object> = {
    'node:fs': { openSync: () => 3, fstatSync: () => { did.push('look'); return { size: 0 }; }, readSync: () => { did.push('read'); return 0; }, closeSync: () => { did.push('close'); } },
    'node:path': { sep: '/' }, 'node:buffer': {},
    'node:worker_threads': { parentPort: { on: (_: string, work: typeof ask) => { ask = work; }, postMessage: () => { did.push('answer'); } } },
  };
  (new Function('require', own.code) as (get: (name: string) => object) => void)((name) => parts[name]);
  ask({ what: 'read', files: ['a'] });
  expect(did).toEqual(['look', 'read', 'close', 'answer']);
}, 20_000);
