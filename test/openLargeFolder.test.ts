// @vitest-environment node
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stored } from '../src/core/stored/names';
import { sampleProject } from '../src/webview/model/sample';
import { readFolder, writeFolder } from './folder';
import { jsonRepository, toFiles } from './present';

/**
 * A very large project is listed and read in one go when it is opened, half of its files as copies of the other half, and
 * one quick question at the end tells whether all of it still stands (#357). It has to come out as it does file by file.
 */

const own = vi.hoisted(() => ({ before: (_what: string): void => {} }));
vi.mock('node:worker_threads', async (original) => {
  const threads = await original<typeof import('node:worker_threads')>();
  class Worker extends threads.Worker {
    postMessage(m: { what: string }) { own.before(m.what); super.postMessage(m); }
  }
  return { ...threads, Worker };
});

const sample = toFiles(stored(sampleProject()));
const puffin = readFolder('samples/puffin-p212/icd');
let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'icd-large-')); own.before = () => {}; });
afterEach(() => { vi.restoreAllMocks(); rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });
/** As if the files had been there for a while, so that one look at them is enough. */
const later = () => { const now = Date.now(); vi.spyOn(Date, 'now').mockImplementation(() => now + 60_000); };
const open = async (many?: number) => { try { return JSON.stringify(await jsonRepository(dir, many ? { many } : {}).load()); } catch (e) { return `Not opened: ${(e as Error).message}`; } };

/** Windows does not replace a file while a thread reads it. The program tries again for a while then, and so does this. */
function replace(from: string, to: string) {
  for (let n = 0; ; n++) {
    try { return renameSync(from, to); } catch (e) { if (process.platform !== 'win32' || n === 200) throw e; }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
  }
}

/** Always the same numbers for one seed. */
function dice(seed: number) {
  let x = seed;
  const next = () => { x = (Math.imul(x, 1_664_525) + 1_013_904_223) >>> 0; return x / 2 ** 32; };
  return { next, of: <T,>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)] };
}

it.each([['the sample', sample], ['Puffin P-212', puffin]])('opens the same: %s', async (_, files) => {
  writeFolder(dir, files);
  later();
  const plain = await open();
  expect(plain).toContain('"signals"');
  expect(await open(1)).toBe(plain);
});

const DAMAGE: Record<string, (text: string, at: number) => string | undefined> = {
  gone: () => undefined,
  empty: () => '',
  'cut off': (t, at) => t.slice(0, Math.floor(at * t.length)),
  garbled: (t, at) => { const i = Math.floor(at * t.length); return `${t.slice(0, i)}#${t.slice(i + 1)}`; },
  'not finished merging': (t) => `<<<<<<< HEAD\n${t}=======\n${t}>>>>>>> other\n`,
  'one key twice': (t) => t.replace(/^( +"[^"]+": [^\n{[]*,)\n/m, '$1\n$1\n'),
  'another value': (t) => t.replace(/: "[^"]*"/, ': 7'),
  'something newer': (t) => t.replace('{', '{\n  "newer": { "a": "é😀" },'),
  'other line ends': (t) => t.replaceAll('\n', '\r\n'),
  'a mark in front': (t) => `\uFEFF${t}`,
  'laid out in one line': (t) => { try { return JSON.stringify(JSON.parse(t)); } catch { return t; } },
};

describe('says the same of a damaged project', () => {
  it.each(Object.keys(DAMAGE))('%s', async (what) => {
    const { next, of } = dice(what.length);
    const names = Object.keys(puffin).filter((n) => n.endsWith('.json'));
    const said = new Set<string>();
    for (const kind of [/^history\//, /^definitions\//, /^committed\/(definitions|messages)\//, /^(committed\/)?signals\.json$/, /^project\.json$/, /./]) {
      const name = of(names.filter((n) => kind.test(n)));
      const text = DAMAGE[what](puffin[name], next());
      rmSync(dir, { recursive: true });
      mkdirSync(dir);
      writeFolder(dir, Object.fromEntries(Object.entries(puffin).flatMap(([n, t]) => (n !== name ? [[n, t]] : text === undefined ? [] : [[n, text]]))));
      const plain = await open();
      later();
      expect(await open(1), name).toBe(plain);
      vi.restoreAllMocks();
      said.add(plain);
    }
    // Nothing is wrong with a file whose lines end otherwise, or that has a mark in front.
    if (['other line ends', 'a mark in front'].includes(what)) expect(said.size).toBe(1); else expect(said.size).toBeGreaterThan(1);
  });
});

describe('a folder that changes while it is opened', () => {
  // One after another gets the next number, in a fixed order. So at any moment the first ones have it, and the others have the one before.
  const marked = ['project.json', ...Object.keys(sample).filter((n) => /^(committed\/)?(definitions|messages)\//.test(n)).filter((_, i) => i % 5 === 0)];
  const numbered = (text: string, n: number) => text.replace(/^\{(\n {2}"number": \d+,)?/, `{\n  "number": ${n},`);
  it.each([1, 2, 3, 4, 5, 6])('is never opened as a mixture, seed %i', async (seed) => {
    const { next, of } = dice(seed);
    const files = Object.fromEntries(Object.entries(sample).map(([n, t]) => [n, marked.includes(n) ? numbered(t, 0) : t]));
    writeFolder(dir, files);
    later();
    const order = [...marked].sort(() => next() - 0.5);
    let [steps, asked] = [0, 0];
    const write = () => {
      const name = order[steps % order.length];
      const text = numbered(files[name], Math.floor(steps / order.length) + 1);
      steps += 1;
      const at = join(dir, name);
      if (next() < 0.5) return writeFileSync(at, text);
      writeFileSync(join(dir, '.new'), text);
      replace(join(dir, '.new'), at);
    };
    own.before = () => { asked += 1; if (steps < 3 * order.length && next() < 0.7) for (let n = of([1, 2, 5, order.length]); n; n--) write(); };
    const r = new (await import('../src/storage/jsonRepository')).JsonRepository(dir, { many: 1 });
    await r.load();
    const { extras } = r as unknown as { extras: Record<string, { number: number }> };
    const seen = order.map((n) => extras[n].number);
    expect(asked).toBeGreaterThan(1);
    expect(steps).toBeGreaterThan(0);
    const turn = seen.findIndex((n) => n !== seen[0]);
    expect(turn < 0 || seen.slice(turn).every((n) => n === seen[0] - 1), seen.join(' ')).toBe(true);
  });
  it.each(['taken away', 'put there'])('has a file %s in a folder in a folder', async (how) => {
    writeFolder(dir, sample);
    const name = Object.keys(sample).find((n) => n.startsWith('definitions/'))!;
    const other = how === 'taken away' ? name : `${dirname(name)}/R9.json`;
    later();
    let done = false;
    own.before = (what) => {
      if (done || what !== 'again') return;
      done = true;
      if (how === 'taken away') rmSync(join(dir, name)); else writeFileSync(join(dir, other), readFileSync(join(dir, name), 'utf8'));
    };
    const got = await open(1);
    expect(done).toBe(true);
    expect(got).toBe(await open());
    expect(got).toMatch(how === 'put there' ? /^Not opened: definitions\/.*does not hold the record it is named after/ : /./);
  });
});
