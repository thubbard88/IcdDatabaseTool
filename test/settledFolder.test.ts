// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { writeFolder } from './folder';
import { storedSample } from './instances/fixtures';
import { jsonRepository, toFiles } from './present';

/** Another program changes a file while the folder is being read. */
const hook = vi.hoisted(() => ({ afterRead: undefined as ((file: string) => void) | undefined }));
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>();
  return { ...fs, readFile: async (...args: Parameters<typeof fs.readFile>) => { const text = await fs.readFile(...args); hook.afterRead?.(String(args[0])); return text; } };
});

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'icd-settled-')); writeFolder(dir, toFiles(storedSample())); });
afterEach(() => { hook.afterRead = undefined; vi.restoreAllMocks(); rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });

/** Runs once, right after signals.json was read. */
const once = (change: (file: string) => void) => { hook.afterRead = (file) => { if (basename(file) === 'signals.json' && !file.includes('committed')) { hook.afterRead = undefined; change(file); } }; };

/** Whether the files count as old, so that their times are trusted, or as just written, so that they are read again. */
const later = (ms: number) => { const now = Date.now(); vi.spyOn(Date, 'now').mockImplementation(() => now + ms); };

describe.each([['long ago', 60_000], ['just now', 0]])('a folder written %s', (_when, ms) => {
  beforeEach(() => later(ms));
  it.each(['another text', 'another text of the same length, with the time of writing set back'])('reads again when a file has %s after it was read', async (how) => {
    let wanted = '';
    // A whole second, so that setting it back loses nothing.
    const time = new Date('2026-01-02T03:04:05Z');
    utimesSync(join(dir, 'signals.json'), time, time);
    once((file) => {
      const text = readFileSync(file, 'utf8');
      const size = statSync(file).size;
      wanted = text.replace(/"name": "(.)/, how === 'another text' ? '"name": "Other $1' : '"name": "#');
      writeFileSync(file, wanted);
      if (how === 'another text') return;
      utimesSync(file, time, time);
      expect([statSync(file).size, statSync(file).mtimeMs]).toEqual([size, time.getTime()]);
    });
    const { project } = (await jsonRepository(dir).load())!;
    expect(wanted).not.toBe('');
    expect(project.signals.map((s) => s.name)).toEqual((JSON.parse(wanted) as { name: string }[]).map((s) => s.name));
  });

  it('reads again when a file has gone or come', async () => {
    once(() => rmSync(join(dir, 'devices/ICD-DEV-0001.json')));
    const { project } = (await jsonRepository(dir).load())!;
    expect(project.devices.some((d) => d.id === 'ICD-DEV-0001')).toBe(false);
  });
});

it('reads files that nobody has touched for a while only once', async () => {
  const count = async (ms: number) => { let n = 0; later(ms); hook.afterRead = (file) => { if (file.endsWith('.json') && !basename(file).startsWith('.')) n += 1; }; await jsonRepository(dir).load(); return n; };
  const [fresh, old] = [await count(0), await count(60_000)];
  expect(fresh).toBe(2 * old);
});
