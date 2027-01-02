// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { appendFileSync, chmodSync, mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BlockSettings, Project } from '../src/core/model/types';
import { emptyProject } from '../src/core/model/empty';
import { IN_DATABASE, NO_FOLDER, RequirementFiles } from '../src/extension/requirements';
import type { Location } from '../src/storage/location';
import type { ToWebview } from '../src/storage/messages';
import { LIMITS, readRequirementFiles } from '../src/storage/requirementFiles';

/** Something that happens on the disk right before a file is opened, and after it was opened and looked at. */
const disk = vi.hoisted(() => ({ opening: undefined as ((file: string) => void) | undefined, looked: undefined as (() => void) | undefined, bytes: 0 }));
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>();
  return {
    ...fs,
    open: async (...args: Parameters<typeof fs.open>) => {
      disk.opening?.(String(args[0]));
      const handle = await fs.open(...args);
      const [stat, read] = [handle.stat.bind(handle), handle.read.bind(handle) as (...a: unknown[]) => Promise<{ bytesRead: number }>];
      handle.stat = (async (o: never) => { const s = await stat(o); disk.looked?.(); return s; }) as typeof handle.stat;
      handle.read = (async (...a: unknown[]) => { const r = await read(...a); disk.bytes += r.bytesRead; return r; }) as unknown as typeof handle.read;
      return handle;
    },
  };
});

/* Issue #444: which requirement files are read, and what is said of those that are not. */

/** With a space, as many folders of people have one. */
let base: string;
let folder: string;
beforeEach(() => {
  Object.assign(disk, { opening: undefined, looked: undefined, bytes: 0 });
  base = mkdtempSync(join(tmpdir(), 'icd req '));
  folder = join(base, 'the project');
  mkdirSync(folder);
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

const write = (name: string, content: string | Uint8Array, at = folder) => { mkdirSync(dirname(join(at, name)), { recursive: true }); writeFileSync(join(at, name), content); };
const csv = (...ids: string[]) => `id,title\n${ids.map((i) => `${i},about ${i}`).join('\n')}\n`;
const sdoc = (id: string) => `[REQUIREMENT]\nUID: ${id}\nTITLE: about ${id}\n`;
const level = { by: 'id' as const, high: [], low: ['L'] };
const read = (requirementFiles: string[], more: Partial<BlockSettings> = {}, limits = LIMITS) => readRequirementFiles(folder, { requirementFiles, requirementLevels: level, ...more }, limits);
const ids = (r: Awaited<ReturnType<typeof read>>) => r.list?.requirements.map((x) => x.id);
const texts = (r: Awaited<ReturnType<typeof read>>) => r.problems.map((p) => p.text);

describe('finding the files', () => {
  beforeEach(() => {
    write('req files/b.csv', csv('L-2'));
    write('req files/a.sdoc', sdoc('L-1'));
    write('req files/deep/c.CSV', csv('L-3'));
    write('req files/notes.txt', 'nothing');
    write('req files/.hidden/d.csv', csv('L-9'));
    write('other/e.csv', csv('L-4'));
  });

  it('reads all requirement files in and below a folder, each once, in a fixed order', async () => {
    const r = await read(['req files/', 'req files/b.csv', './req files//deep']);
    expect(r.files).toEqual(['req files/a.sdoc', 'req files/b.csv', 'req files/deep/c.CSV']);
    expect(ids(r)).toEqual(['L-1', 'L-2', 'L-3']);
    expect(r).toMatchObject({ problems: [], incomplete: false });
    expect(Date.parse(r.at!)).toBeGreaterThan(0);
  });

  it('takes * for a part of a name and ** for any folders', async () => {
    expect((await read(['*/*.csv'])).files).toEqual(['other/e.csv', 'req files/b.csv']);
    expect((await read(['**/*.csv'])).files).toEqual(['other/e.csv', 'req files/b.csv']);
    expect((await read(['**/*.CSV'])).files).toEqual(['req files/deep/c.CSV']);
    expect((await read(['req*/**'])).files).toEqual(['req files/a.sdoc', 'req files/b.csv', 'req files/deep/c.CSV']);
    expect((await read(['**/**/**/c.CSV'])).files).toEqual(['req files/deep/c.CSV']);
  });

  it('says which pattern fits nothing, and reads nothing for a level rule by a name that differs in case', async () => {
    const r = await read(['Req files', 'gone/*.csv', 'other']);
    expect(ids(r)).toEqual(['L-4']);
    expect(texts(r)).toEqual(['"Req files" fits no .csv or .sdoc file in the project folder.', '"gone/*.csv" fits no .csv or .sdoc file in the project folder.']);
    expect(r.incomplete).toBe(true);
    expect(r.list!.problems).toBe(r.problems);
  });

  it('gives no list when no file was read, so that nothing is assessed', async () => {
    const r = await read(['gone']);
    expect(r.list).toBeUndefined();
    expect(r).toMatchObject({ files: [], incomplete: true });
  });

  it('does not read a file of another kind that is named, and says so', async () => {
    const r = await read(['req files/notes.txt']);
    expect(texts(r)).toEqual(['This kind of file is not known. It is not read.']);
    expect(r).toMatchObject({ files: [], incomplete: true });
    expect(r.list).toBeUndefined();
  });

  it('refuses a path that is absolute or leads out, whatever is there', async () => {
    write('secret/s.csv', csv('L-SECRET'), base);
    const asked = [join(base, 'secret'), '../secret', 'other/../../secret', '..\\secret\\s.csv', 'C:/secret', '\\\\server\\share', ''];
    const r = await read(asked);
    expect(r.files).toEqual([]);
    expect(texts(r)).toHaveLength(asked.length);
    expect(texts(r)[1]).toBe('"../secret" leads out of the project folder with "..". Nothing is read for it.');
    expect(texts(r)[4]).toBe('"C:/secret" is not relative to the project folder. Nothing is read for it.');
  });

  it('follows no link that leads out of the folder, and one that stays inside', async () => {
    write('secret/s.csv', csv('L-SECRET'), base);
    symlinkSync(join(base, 'secret'), join(folder, 'req files/out'), 'junction');
    symlinkSync(join(folder, 'other'), join(folder, 'req files/in'), 'junction');
    const r = await read(['req files', 'req files/out/s.csv', '**/s.csv']);
    expect(r.files).toEqual(['req files/a.sdoc', 'req files/b.csv', 'req files/deep/c.CSV', 'req files/in/e.csv']);
    expect(ids(r)).not.toContain('L-SECRET');
    expect(texts(r)).toContain('req files/out is a link that leads out of the project folder. It is not read.');
    expect(r.incomplete).toBe(true);
  });

  it.skipIf(process.platform === 'win32')('follows no link to a file outside, and says when a link leads nowhere', async () => {
    write('secret.csv', csv('L-SECRET'), base);
    symlinkSync(join(base, 'secret.csv'), join(folder, 'other/leak.csv'));
    symlinkSync(join(folder, 'no such'), join(folder, 'other/broken.csv'));
    const r = await read(['other']);
    expect(r.files).toEqual(['other/e.csv']);
    expect(texts(r)).toEqual(['other/broken.csv cannot be read (ENOENT).', 'other/leak.csv is a link that leads out of the project folder. It is not read.']);
  });

  it('works when the project folder itself is reached by a link', async () => {
    symlinkSync(folder, join(base, 'by link'), 'junction');
    expect((await readRequirementFiles(join(base, 'by link'), { requirementFiles: ['other'] })).files).toEqual(['other/e.csv']);
  });

  it('comes to an end where links lead round in circles', async () => {
    symlinkSync(folder, join(folder, 'req files/up'), 'junction');
    symlinkSync(join(folder, 'req files'), join(folder, 'other/across'), 'junction');
    const r = await read(['**']);
    expect(ids(r)?.sort()).toEqual(['L-1', 'L-2', 'L-3', 'L-4']);
  });

  it('stops where links between folders lead to very many ways', async () => {
    const names = Array.from({ length: 8 }, (_, i) => `m${i}`);
    for (const n of names) mkdirSync(join(folder, 'maze', n), { recursive: true });
    for (const n of names) for (const m of names) if (m !== n) symlinkSync(join(folder, 'maze', m), join(folder, 'maze', n, m), 'junction');
    const r = await read(['maze/**'], {}, { ...LIMITS, looked: 500 });
    expect(texts(r)[0]).toContain('more than 500 files and folders');
  });

  it.skipIf(process.platform === 'win32')('does not wait for a pipe', async () => {
    execFileSync('mkfifo', [join(folder, 'other/pipe.csv')]);
    const r = await read(['other']);
    expect(texts(r)).toEqual(['other/pipe.csv is not a file or a folder. It is not read.']);
  });
});

describe('a file that becomes another one between the search and the reading', () => {
  beforeEach(() => { write('r/in/a.csv', csv('L-1')); write('secret/a.csv', csv('L-SECRET'), base); });
  /** Once, right before the file is opened. */
  const before = (change: () => void) => { disk.opening = () => { disk.opening = undefined; change(); }; };

  it('does not read through a folder that became a link out of the project', async () => {
    before(() => { renameSync(join(folder, 'r/in'), join(folder, 'was')); symlinkSync(join(base, 'secret'), join(folder, 'r/in'), 'junction'); });
    const r = await read(['r']);
    expect(JSON.stringify(r)).not.toContain('SECRET');
    expect(texts(r)).toEqual(['r/in/a.csv is a link that leads out of the project folder. It is not read.']);
    expect(r).toMatchObject({ files: [], incomplete: true });
  });

  it('does not read it either when the folder is put back at once', async () => {
    before(() => { renameSync(join(folder, 'r/in'), join(folder, 'was')); symlinkSync(join(base, 'secret'), join(folder, 'r/in'), 'junction'); });
    disk.looked = () => { disk.looked = undefined; rmSync(join(folder, 'r/in')); renameSync(join(folder, 'was'), join(folder, 'r/in')); };
    const r = await read(['r']);
    expect(JSON.stringify(r)).not.toContain('SECRET');
    expect(texts(r)).toEqual(['r/in/a.csv was replaced while it was read. It is not read.']);
  });

  it.skipIf(process.platform === 'win32')('does not read a file that became a link, and does not wait for one that became a pipe', async () => {
    before(() => { rmSync(join(folder, 'r/in/a.csv')); symlinkSync(join(base, 'secret/a.csv'), join(folder, 'r/in/a.csv')); });
    expect(texts(await read(['r']))).toEqual(['r/in/a.csv cannot be read (ELOOP).']);
    rmSync(join(folder, 'r/in/a.csv'));
    write('r/in/a.csv', csv('L-1'));
    before(() => { rmSync(join(folder, 'r/in/a.csv')); execFileSync('mkfifo', [join(folder, 'r/in/a.csv')]); });
    expect(texts(await read(['r']))).toEqual(['r/in/a.csv is not a file or a folder. It is not read.']);
  });

  it('reads no more than the limit of a file that grows', async () => {
    disk.looked = () => { disk.looked = undefined; appendFileSync(join(folder, 'r/in/a.csv'), 'L-2,more\n'.repeat(100_000)); };
    expect(texts(await read(['r'], {}, { ...LIMITS, bytes: 100 }))).toEqual(['r/in/a.csv is larger than 100 bytes. It is not read.']);
    expect(disk.bytes).toBe(101);
  });
});

describe('settings and files that are made to take long', () => {
  it('comes to an end with very many * in one name', async () => {
    const name = `${'a'.repeat(200)}.csv`;
    write(`r/${name}`, csv('L-1'));
    expect((await read([`r/${'*a'.repeat(60)}*b.csv`])).files).toEqual([]);
    expect((await read([`r/${'*a'.repeat(60)}*.csv`])).files).toEqual([`r/${name}`]);
  });

  it('takes what stands before, between and after the * for different letters', async () => {
    for (const n of ['ab.csv', 'a.csv', 'axxb.csv', 'b.csv']) write(`r/${n}`, csv(`L-${n}`));
    expect((await read(['r/a*b.csv'])).files).toEqual(['r/ab.csv', 'r/axxb.csv']);
    expect((await read(['r/a*a.csv'])).files).toEqual([]);
    expect((await read(['r/*x*x*'])).files).toEqual(['r/axxb.csv']);
  });

  it('looks at so many entries of the setting, and says so', async () => {
    write('r/a.csv', csv('L-1'));
    const r = await read(['r', 'gone', 'gone too'], {}, { ...LIMITS, entries: 1 });
    expect(texts(r)).toEqual(['The setting has 3 entries, and only the first 1 are looked at. Name folders in place of files.']);
    expect(r).toMatchObject({ files: ['r/a.csv'], incomplete: true });
  });
});

describe('what cannot be read', () => {
  it('names a file that is not UTF-8 relative to the project, and reads the others', async () => {
    write('r/latin.csv', Buffer.from([0x69, 0x64, 0x0a, 0xe9]));
    write('r/utf16.csv', Buffer.from('\uFEFFid\nL-1\n', 'utf16le'));
    write('r/good.csv', Buffer.from('\uFEFFid,title\nL-2,é\n'));
    const r = await read(['r']);
    expect(ids(r)).toEqual(['L-2']);
    expect(texts(r)).toEqual(['r/latin.csv is not UTF-8 text. It is not read. Save it as UTF-8.', 'r/utf16.csv is not UTF-8 text. It is not read. Save it as UTF-8.']);
    expect(JSON.stringify(r)).not.toContain(base);
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('names a file and a folder that may not be opened', async () => {
    write('r/a.csv', csv('L-1'));
    write('r/shut/b.csv', csv('L-2'));
    chmodSync(join(folder, 'r/a.csv'), 0);
    chmodSync(join(folder, 'r/shut'), 0);
    try {
      const r = await read(['r']);
      expect(texts(r)).toEqual(['r/shut cannot be read (EACCES).', 'r/a.csv cannot be read (EACCES).']);
      expect(r.list).toBeUndefined();
    } finally {
      chmodSync(join(folder, 'r/shut'), 0o700);
    }
  });

  it('says when the project folder is not there', async () => {
    const r = await readRequirementFiles(join(base, 'nowhere'), { requirementFiles: ['r'] });
    expect(texts(r)).toEqual(['The project folder cannot be read (ENOENT), so no requirement file was read.']);
    expect(r.incomplete).toBe(true);
  });
});

describe('limits', () => {
  beforeEach(() => { for (const n of [1, 2, 3, 4]) write(`r/${n}.csv`, csv(`L-${n}`)); });
  const size = Buffer.byteLength(csv('L-1'));

  it('reads no more files than the limit, and names the rest', async () => {
    const r = await read(['r'], {}, { ...LIMITS, files: 2 });
    expect(r.files).toEqual(['r/1.csv', 'r/2.csv']);
    expect(texts(r)).toEqual(['4 files fit, and at most 2 are read. Not read: r/3.csv, r/4.csv.']);
    expect(r.incomplete).toBe(true);
  });

  it('leaves out a file that is too large, and those that are too much together', async () => {
    write('r/0.csv', csv('L-0', 'L-00', 'L-000'));
    expect(texts(await read(['r'], {}, { ...LIMITS, bytes: size }))).toEqual([`r/0.csv is larger than ${size} bytes. It is not read.`]);
    const r = await read(['r/[1-4].csv', 'r/1.csv', 'r/2.csv', 'r/3.csv'], {}, { ...LIMITS, total: 2 * size });
    expect(r.files).toEqual(['r/1.csv', 'r/2.csv']);
    expect(texts(r)).toContain(`The requirement files are larger than ${2 * size} bytes together. Not read: r/3.csv.`);
  });

  it('stops looking at the limit of names, and at the depth', async () => {
    expect(texts(await read(['r'], {}, { ...LIMITS, looked: 3 }))[0]).toBe('The patterns lead to more than 3 files and folders. The search stopped, so files can be missing. Name narrower folders.');
    write('d/e/f/g.csv', csv('L-5'));
    const r = await read(['d'], {}, { ...LIMITS, depth: 2 });
    expect(texts(r)).toEqual(['d/e is more than 2 folders deep. It is not read.']);
  });
});

describe('what the rules of the user leave open', () => {
  it('says which level entry fits nothing, and which requirements have no level', async () => {
    write('r/a.csv', csv('L-1', 'X-1', 'X-2', 'L-1'));
    const r = await read(['r'], { requirementLevels: { by: 'id', high: ['HLR-*'], low: ['L'] } });
    expect(texts(r)).toEqual([
      'The ID L-1 is also in r/a.csv, line 2.',
      'The level rule has the entry "HLR-*", and it fits no requirement in the list. An entry is the start of an ID: * has no meaning in it.',
      '2 requirements have no level, as neither the file nor the level rule says it: X-1, X-2.',
    ]);
    // The files were all read.
    expect(r.incomplete).toBe(false);
  });

  it('takes a level rule by file with the names below the project folder, and the retired statuses', async () => {
    write('req/high.csv', 'id,title,status\nA-1,a,Old\nA-2,b,\n');
    const r = await read(['req'], { requirementLevels: { by: 'file', high: ['req/'], low: [] }, retiredStatuses: ['old'] });
    expect(r.list!.requirements).toMatchObject([{ id: 'A-2', levels: ['high'], file: 'req/high.csv' }]);
    expect(r.list!.retired).toBe(1);
    expect(r.problems).toEqual([]);
  });
});

describe('what the host tells the page', () => {
  type Said = Extract<ToWebview, { type: 'requirementFiles' }>;
  let said: Said[];
  let shown: { at?: Location; project: Project } | undefined;
  let changed: () => void;
  const watch = vi.fn((_folder: string, onChange: () => void) => { changed = onChange; return { dispose }; });
  const dispose = vi.fn();
  const host = () => new RequirementFiles(() => shown, (m) => said.push(JSON.parse(JSON.stringify(m)) as Said), watch, 0);
  const project = (requirementFiles?: string[]): Project => ({ ...emptyProject(), ...(requirementFiles && { blockSettings: { requirementFiles } }) });
  const show = (p: Project, at: Location | undefined = { kind: 'folder', path: folder }) => { shown = { at, project: p }; };

  beforeEach(() => { said = []; shown = undefined; watch.mockClear(); dispose.mockClear(); write('r/a.csv', csv('L-1')); });

  it('says nothing of a project that names no files, and watches nothing', async () => {
    const h = host();
    await h.now();
    show(project());
    await h.now();
    expect(said).toEqual([]);
    expect(watch).not.toHaveBeenCalled();
  });

  it('says what the files hold, once, and again when a file or the setting changes', async () => {
    const h = host();
    show(project(['r']));
    await h.now();
    await h.now();
    expect(said).toMatchObject([{ type: 'requirementFiles', read: { files: ['r/a.csv'], list: { requirements: [{ id: 'L-1' }] } } }]);
    expect(watch).toHaveBeenCalledTimes(1);

    // A file that is saved with the same text is no news.
    changed();
    await h.now();
    expect(said).toHaveLength(1);

    write('r/a.csv', csv('L-2'));
    changed();
    await vi.waitFor(() => expect(said).toHaveLength(2));
    expect(said[1].read!.list!.requirements[0].id).toBe('L-2');

    show(project(['r', 'gone']));
    await h.now();
    expect(said[2].read!.problems.map((p) => p.text)).toContain('"gone" fits no .csv or .sdoc file in the project folder.');

    show(project());
    await h.now();
    expect(said[3]).toEqual({ type: 'requirementFiles' });
    expect(dispose).toHaveBeenCalled();
  });

  it('tells a page that opened the same project again, in a new session', async () => {
    const h = host();
    show(project(['r']));
    Object.assign(shown!, { session: 1 });
    await h.now();
    Object.assign(shown!, { session: 2 });
    await h.now();
    expect(said).toHaveLength(2);
  });

  it('does not tell of one project when another was opened while the files were read', async () => {
    const other = join(base, 'other');
    write('r/b.csv', csv('L-OTHER'), other);
    const h = host();
    show(project(['r']));
    disk.opening = () => { disk.opening = undefined; show(project(['r']), { kind: 'folder', path: other }); };
    await h.now();
    expect(said).toEqual([]);
    await vi.waitFor(() => expect(said).toHaveLength(1));
    expect(said[0].read!.files).toEqual(['r/b.csv']);
  });

  it('reads at some time although files change without a pause', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    try {
      const h = new RequirementFiles(() => shown, (m) => said.push(m as Said), watch, 200);
      const reading = vi.spyOn(h, 'now');
      show(project(['r']));
      for (let i = 0; i < 30; i++) { h.look(true); vi.advanceTimersByTime(100); }
      expect(reading).toHaveBeenCalledTimes(1);
      h.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('says and watches nothing once the page has gone, also when it was reading or the project is saved after that', async () => {
    const h = host();
    show(project(['r']));
    disk.opening = () => { disk.opening = undefined; h.dispose(); };
    const first = h.now();
    const second = h.now();
    await Promise.all([first, second]);
    expect(dispose).toHaveBeenCalledTimes(1);
    h.look();
    await new Promise((r) => setTimeout(r, 30));
    expect(said).toEqual([]);
    expect(watch).toHaveBeenCalledTimes(1);
    // The next page is told.
    h.fresh();
    await vi.waitFor(() => expect(said).toHaveLength(1));
  });

  it('says it all again to a page that has just started', async () => {
    const h = host();
    show(project(['r']));
    await h.now();
    h.fresh();
    await h.now();
    expect(said).toHaveLength(2);
    h.dispose();
    expect(dispose).toHaveBeenCalled();
  });

  it('says why there is nothing to read for a database, and for a project without a folder', async () => {
    const h = host();
    show(project(['r']), { kind: 'postgres', host: 'db', port: 5432, database: 'icd', user: 'u', project: 'p' });
    await h.now();
    show(project(['r']), undefined);
    shown = { project: project(['r']) };
    await h.now();
    expect(said.map((m) => m.read!.missing)).toEqual([IN_DATABASE, NO_FOLDER]);
    expect(said[0].read!.list).toBeUndefined();
    expect(watch).not.toHaveBeenCalled();
  });
});
