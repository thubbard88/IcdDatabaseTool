// @vitest-environment node
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildSync } from 'esbuild';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { historyProblems } from '../src/core/commits';
import { stored } from '../src/core/stored/names';
import { sampleProject } from '../src/webview/model/sample';
import { readFolder, writeFolder } from './folder';
import { jsonRepository, toFiles } from './present';

/**
 * Four programs, each a process of its own, that save different records into one folder at the same time, while two of them
 * are killed again and again. Issue #388. ICD_TEST_SAVERS_SECONDS says how long they are at it, 4 seconds without it.
 */

const SECONDS = Number(process.env.ICD_TEST_SAVERS_SECONDS) || 4;
const WRITERS = 4;

let room: string;
let program: string;
beforeAll(() => {
  room = mkdtempSync(join(tmpdir(), 'icd-savers-'));
  program = join(room, 'saver.cjs');
  buildSync({ entryPoints: [join(__dirname, 'savers/saver.ts')], outfile: program, bundle: true, platform: 'node', format: 'cjs', logLevel: 'error' });
}, 60_000);
const running = new Set<ChildProcess>();
afterAll(() => {
  for (const child of running) child.kill('SIGKILL');
  rmSync(room, { recursive: true, force: true, maxRetries: 20 });
});

/** With a whole save, as every version up to now does it, or with a change. */
const HOW: Record<string, (k: number) => string> = { 'that save all': () => 'save', 'that save what changed': () => 'change', 'of both kinds': (k) => (k % 2 ? 'save' : 'change'), 'on a slow machine': (k) => (k % 2 ? 'save' : 'change') };

describe.each(Object.entries(HOW))('four programs %s into one folder at once', (name, how) => {
  it('lose no save that was called stored, leave nothing half written, and the folder opens without a fault', async () => {
    const dir = mkdtempSync(join(room, 'data-'));
    const start = stored(sampleProject());
    writeFolder(dir, toFiles(start));
    const until = Date.now() + SECONDS * 1000;
    const faults: string[] = [];
    const [sent, confirmed] = [new Array<number>(WRITERS).fill(0), new Array<number>(WRITERS).fill(0)];
    let killed = 0;

    /** One life of writer k. Resolves with whether it was killed. */
    const life = (k: number, round: number) => new Promise<boolean>((done) => {
      // Writer 2 stops itself at its first or second file write. Writer 3 is stopped from outside, on the way that writes files together.
      const child = spawn(process.execPath, [program, dir, String(k), String(WRITERS), String(until), ...(k === 2 ? [String(1 + (round % 2))] : [])], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ICD_SAVER: how(k), ...(name === 'on a slow machine' && { NODE_OPTIONS: `--require=${JSON.stringify(join(__dirname, 'savers/slow.cjs'))}` }) } });
      running.add(child);
      let rest = '';
      let errors = '';
      let dies = false;
      let stopAt = k === 3 ? 1 + (round % 3) : 0;
      child.stderr.on('data', (x) => { errors += x; });
      child.stdout.on('data', (x) => {
        const lines = (rest + x).split('\n');
        rest = lines.pop()!;
        for (const line of lines) {
          const [what, ...more] = line.split(' ');
          const n = Number(more[0]);
          if (what === 'fault') faults.push(`writer ${k}: ${more.join(' ')}`);
          else if (what === 'saving') { sent[k] = Math.max(sent[k], n); if (stopAt && --stopAt === 0) setTimeout(() => child.kill('SIGKILL'), (round * 7) % 23); }
          else if (what === 'dies') dies = true;
          else if (what === 'stored') confirmed[k] = Math.max(confirmed[k], n);
          else if (what === 'has' && n < confirmed[k]) faults.push(`writer ${k} opened with ${n} after ${confirmed[k]} was called stored`);
        }
      });
      child.on('close', (code, signal) => {
        running.delete(child);
        // On Windows a program that kills itself ends with 1, and without a signal.
        const wasKilled = signal === 'SIGKILL' || (dies && process.platform === 'win32' && code === 1);
        if (!wasKilled && code !== 0) faults.push(`writer ${k} ended with ${code ?? signal}: ${errors || 'nothing on its error output'}`);
        done(wasKilled);
      });
    });
    await Promise.all(Array.from({ length: WRITERS }, async (_, k) => {
      for (let round = 0; await life(k, round); round++) {
        killed += 1;
        if (Date.now() >= until) break;
      }
    }));

    expect(faults).toEqual([]);
    expect(killed).toBeGreaterThan(1);
    for (const k of [0, 1]) expect(confirmed[k], `saves of writer ${k}`).toBeGreaterThan(0);

    // A lock that a killed program left without a word in it is only believed for half a minute.
    const repo = jsonRepository(dir, { lockWaitMs: 40_000 });
    const back = (await repo.load())!;
    expect(back.warning).toBeUndefined();
    for (let k = 0; k < WRITERS; k++) {
      const [a, b] = [back.project.signals[k].description, back.project.devices[k].title].map((x) => Number(/^saved (\d+)$/.exec(x ?? '')?.[1] ?? 0));
      expect(a, `writer ${k}: the signal and the LRU`).toBe(b);
      // What was asked for and not answered may be there or not.
      expect(a, `writer ${k}: stored`).toBeGreaterThanOrEqual(confirmed[k]);
      expect(a, `writer ${k}: stored`).toBeLessThanOrEqual(sent[k]);
    }
    expect(historyProblems(back.project)).toEqual([]);
    // Only the files of the four records of each kind are other ones than at the start. A temporary file that a killed
    // program left beside them is not read, and is not looked at here.
    const [now, was] = [readFolder(dir), toFiles(start)];
    const changed = Object.keys({ ...was, ...now }).filter((n) => !/(^|\/)\./.test(n) && was[n] !== now[n]);
    const theirs = [...start.signals.slice(0, WRITERS), ...start.devices.slice(0, WRITERS)].map((x) => x.id);
    expect(changed.filter((n) => !theirs.some((id) => n.includes(id)) && n !== 'signals.json' && n !== 'devices.json')).toEqual([]);
    await repo.save({ ...back.project, baselineLabel: 'after all of them' }, back.revision);
    expect(readdirSync(dir).filter((n) => n === '.icd-lock' || n === '.icd-journal.json' || n.startsWith('.icd-journal-unused'))).toEqual([]);
  }, SECONDS * 1000 + 150_000);
});
