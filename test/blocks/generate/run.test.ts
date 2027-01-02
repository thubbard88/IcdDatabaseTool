// @vitest-environment node
import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { faultsOf } from '../../../src/core/blocks/faults';
import { glueOf } from '../../../src/core/blocks/generate/glue';
import { models } from './models';
import { cppProgram } from './standIns';

/**
 * Whether the generated program does what the diagram says: random programs are compiled with their calling code and run,
 * and what runs when and what each block reads is held against the reference in reference.ts.
 */

const CXX = process.env.CXX || 'c++';
/** On the build server a missing compiler must fail, not skip. The flags are those of GCC and Clang, so Windows is left out. */
const required = !!process.env.CI && process.platform !== 'win32';
const there = (() => { if (process.platform === 'win32') return false; try { execFileSync(CXX, ['--version'], { stdio: 'ignore' }); return true; } catch { return required; } })();

const SEEDS = Array.from({ length: 150 }, (_, i) => i + 1);

/** The programs of which the calling code can be written: the others have two delays on one way, which is refused. */
function accepted() {
  const { p, roots } = models(SEEDS);
  const errors = faultsOf(p).filter((f) => f.level === 'Error');
  const refused = roots.map((id) => { const made = glueOf(p, id, 'a test'); return 'leftOut' in made ? made.leftOut : undefined; });
  return { p, roots: roots.filter((_, i) => !refused[i]), refused: refused.filter((x): x is string => !!x), errors };
}

describe('random programs', () => {
  const made = accepted();

  it('have no other fault than two delays on one way', () => {
    for (const reason of [...made.refused, ...made.errors.map((f) => f.text)]) expect(reason).toMatch(/two delays|two variables|delayed on two lines|only handed round in a circle|which is not generated/);
    expect(made.roots.length).toBeGreaterThanOrEqual(50);
  });

  it.skipIf(!there)('run as the reference says, before any init() and after it, with -O2 and with the check for undefined behaviour', { timeout: 300_000 }, async () => {
    const { files, expected } = cppProgram(made.p, made.roots);
    const at = mkdtempSync(join(tmpdir(), 'icd-glue-cpp-'));
    try {
      for (const [file, text] of Object.entries(files)) {
        mkdirSync(dirname(join(at, file)), { recursive: true });
        writeFileSync(join(at, file), text);
      }
      const run = promisify(execFile);
      const built = async (name: string, flags: string[]) => {
        await run(CXX, [...flags, '-Wall', '-Wextra', '-Werror', '-pedantic', '-I', at, join(at, 'main.cpp'), '-o', join(at, name)]);
        const { stdout } = await run(join(at, name), [], { maxBuffer: 1 << 26 });
        // The first line that differs, with the lines before it, which say which program it is.
        const [got, want] = [stdout.split('\n'), expected.split('\n')];
        const first = want.findIndex((line, i) => line !== got[i]);
        expect({ name, around: first < 0 ? [] : got.slice(Math.max(0, first - 5), first + 1) }).toEqual({ name, around: first < 0 ? [] : want.slice(Math.max(0, first - 5), first + 1) });
        expect(got.length).toBe(want.length);
      };
      await Promise.all([built('optimized', ['-std=c++17', '-O2']), built('checked', ['-std=c++20', '-fsanitize=undefined', '-fno-sanitize-recover=all'])]);
    } finally {
      rmSync(at, { recursive: true, force: true });
    }
  });
});
