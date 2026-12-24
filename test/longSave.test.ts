// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MANY_FILES, savingNotice } from '../src/extension/savingNotice';
import { SessionHost } from '../src/extension/session';
import type { ToWebview } from '../src/storage/messages';
import { replaceFile } from '../src/storage/jsonRepository';
import { checked, jsonRepository } from './present';

/** A save that takes long: what is shown, and what a second window is told. */

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'icd-long-')); cpSync(join(__dirname, 'fixtures/format1/sample'), dir, { recursive: true }); });
afterEach(() => { for (const x of [dir, `${dir}-half`]) rmSync(x, { recursive: true, force: true, maxRetries: 5 }); });

describe('the notification', () => {
  const start = (what: Parameters<typeof savingNotice>[1] = 'converting') => {
    const shown: { title: string; said: [string, number][]; over: boolean }[] = [];
    const notice = savingNotice((title, work) => {
      const x = { title, said: [] as [string, number][], over: false };
      shown.push(x);
      void work((message, percent) => x.said.push([message, percent])).then(() => { x.over = true; });
    }, what);
    return { shown, notice };
  };
  it('counts the files, adds up to all of them, and goes when the save ends', async () => {
    const { shown, notice } = start();
    for (let i = 1; i <= 12416; i++) notice.report(i, 12416);
    expect(shown).toHaveLength(1);
    expect(shown[0].title).toBe('Converting, do not close');
    expect(shown[0].said).toContainEqual(['3,229 of 12,416 files', 1]);
    expect(shown[0].said.length).toBeLessThanOrEqual(101);
    expect(shown[0].said.reduce((n, [, x]) => n + x, 0)).toBe(100);
    expect(shown[0].over).toBe(false);
    notice.end();
    await Promise.resolve();
    expect(shown[0].over).toBe(true);
  });
  it('is not shown for few files, and does not say that a plain save converts', () => {
    const few = start();
    for (let i = 1; i <= MANY_FILES; i++) few.notice.report(i, MANY_FILES);
    few.notice.end();
    expect(few.shown).toEqual([]);
    const plain = start('saving');
    plain.notice.report(1, MANY_FILES + 1);
    expect(plain.shown[0].title).toBe('Saving, do not close');
  });
  it('says so when it finishes an earlier save', () => {
    const { shown, notice } = start('finishing');
    notice.report(1, MANY_FILES + 1);
    expect(shown[0].title).toBe('Finishing an interrupted save');
  });
});

describe('a conversion', () => {
  it('is reported file by file, and the notice ends also when the save fails', async () => {
    for (const fails of [true, false]) {
      const seen: [number, number][] = [];
      const events: string[] = [];
      const posts: ToWebview[] = [];
      const host = new SessionHost(() => checked(jsonRepository(dir, { settleMs: 5, replace: async (file, text) => { if (fails && file.endsWith('signals.json')) throw new Error('disk full'); await replaceFile(file, text); } })),
        { post: (m) => posts.push(m), ask: async (_m, detail) => { events.push(detail); return 'Convert and save'; }, error: () => {}, show: () => {}, reopen: () => {}, saving: (converting) => { events.push(`converting ${converting}`); return { report: (done, of) => seen.push([done, of]), end: () => events.push('end') }; } }, { known: 'Zoe', need: async () => 'Zoe' });
      try {
        await host.start({ kind: 'folder', path: dir });
        const opened = posts.find((m): m is Extract<ToWebview, { type: 'project' }> => m.type === 'project')!;
        await host.receive({ type: 'save', session: opened.session, version: 1, base: opened.revision, project: { ...opened.project!, baselineLabel: 'edited' } });
      } finally { await host.start(undefined); }
      expect(events).toEqual([expect.stringContaining('about a minute or more for a very large project'), 'converting true', 'end']);
      expect(posts.some((m) => m.type === (fails ? 'saveFailed' : 'saved'))).toBe(true);
      if (fails) continue;
      const [, of] = seen[0];
      expect(of).toBeGreaterThan(50);
      expect(seen).toEqual(Array.from({ length: of }, (_, i) => [i + 1, of]));
    }
  });

  it('that was cut off is finished by the next opening, which reports it once, also when two open at one time', async () => {
    const events: string[] = [];
    const seen: [number, number][] = [];
    const half = `${dir}-half`;
    let writes = 0;
    // The folder as it is at the 40th file, which is what a program leaves that is stopped there.
    const first = checked(jsonRepository(dir, { replace: async (file, text) => {
      if (++writes === 40) cpSync(dir, half, { recursive: true, filter: (x) => !x.endsWith('.icd-lock') });
      await replaceFile(file, text);
    } }));
    const { project, revision } = (await first.load())!;
    await first.save(project, revision);
    const at = join(half, '.icd-journal.json');
    expect(existsSync(at)).toBe(true);
    let running = 0;
    const slow = async (file: string, text: string) => { running += 1; await new Promise((r) => setTimeout(r, 5)); await replaceFile(file, text); running -= 1; };
    const again = () => checked(jsonRepository(half, { lockWaitMs: 1, replace: slow, finishing: () => { events.push('start'); return { report: (done, of) => seen.push([done, of]), end: () => events.push(`end, ${running} running`) }; } }));
    const [a, b] = await Promise.all([again().load(), again().load()]);
    expect(events).toEqual(['start', 'end, 0 running']);
    const [, of] = seen[0];
    expect(seen).toEqual(Array.from({ length: of }, (_, i) => [i + 1, of]));
    expect(b!.revision).toBe(a!.revision);
    expect(a!.project).toEqual(project);
    expect(existsSync(at)).toBe(false);
  });

  it('of a program that has ended is no reason to wait, and one that runs, or runs elsewhere, is', async () => {
    const child = spawnSync(process.execPath, ['-e', '']).pid;
    let own = '';
    const r = checked(jsonRepository(dir, { replace: async (file, text) => { own ||= readFileSync(join(dir, '.icd-lock'), 'utf8'); await replaceFile(file, text); } }));
    const { project, revision } = (await r.load())!;
    let last = await r.save(project, revision);
    const [token, pid, here] = own.split(' ');
    expect(Number(pid)).toBe(process.pid);
    const save = async (lock: string, n: number) => { writeFileSync(join(dir, '.icd-lock'), lock); return checked(jsonRepository(dir, { lockWaitMs: 30 })).save({ ...project, baselineLabel: `edit ${n}` }, last); };
    last = await save(`${token} ${child} ${here}`, 1);
    expect(existsSync(join(dir, '.icd-lock'))).toBe(false);
    for (const lock of [`${token} ${process.pid} ${here}`, `${token} ${child} ${'0'.repeat(16)}`, 'someone']) await expect(save(lock, 2)).rejects.toThrow('Another program is saving');
  });

  it('left by another computer is finished by itself once its lock is old, without another file changing', async () => {
    writeFileSync(join(dir, '.icd-lock'), 'someone');
    writeFileSync(join(dir, '.icd-journal.json'), JSON.stringify({ direction: 'forward', files: {} }));
    const r = checked(jsonRepository(dir, { lockWaitMs: 1, watchFolder: () => ({ dispose() {} }) }));
    await expect(r.load()).rejects.toThrow('Another program is saving');
    const errors: Error[] = [];
    const watching = await new Promise<{ dispose(): void } | undefined>((done) => {
      const w = r.watch!(() => done(w), (e) => errors.push(e));
      setTimeout(() => utimesSync(join(dir, '.icd-lock'), 1, 1), 5500);
    });
    watching!.dispose();
    expect(errors).toEqual([]);
    expect(existsSync(join(dir, '.icd-journal.json'))).toBe(false);
  }, 30_000);

  it('is told to a second window as another save, which reads and saves only once it is over', async () => {
    let go = () => {};
    let begun = () => {};
    const [gate, started] = [new Promise<void>((r) => { go = r; }), new Promise<void>((r) => { begun = r; })];
    const first = checked(jsonRepository(dir, { replace: async (file, text) => { if (file.endsWith('signals.json') || file.endsWith('project.json')) { begun(); await gate; } await replaceFile(file, text); } }));
    const second = checked(jsonRepository(dir, { lockWaitMs: 50 }));
    const before = (await second.load())!;
    const { project, revision } = (await first.load())!;
    const saving = first.save(project, revision);
    await started;
    await expect(second.load()).rejects.toThrow('Another program is saving to this folder. Try again in a moment.');
    await expect(second.save({ ...before.project, baselineLabel: 'second' }, before.revision)).rejects.toThrow('Another program is saving to this folder. Try again in a moment.');
    go();
    const saved = await saving;
    expect((await second.load())!.revision).toBe(saved);
  });
});
