import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import type { mainOf } from './logicModels';

/**
 * Builds and runs the program of logicModels.ts. With LOGIC_CPP_ALL=1 it is built with c++ (or CXX) and with the compiler in
 * GXX (g++ if not set), each as C++17 and C++20, without optimization, with -O2, and with the check for undefined behaviour.
 */

const FLAGS = ['-Wall', '-Wextra', '-Werror', '-pedantic'];
const WAYS = { checked: ['-fsanitize=undefined', '-fno-sanitize-recover=all'], optimized: ['-O2'], plain: [] };
const all = !!process.env.LOGIC_CPP_ALL;
const compiler = process.env.CXX || 'c++';
/** -ffp-contract=off is left out on purpose: the files have to hold without it. */
const BUILDS = all
  ? [compiler, process.env.GXX || 'g++'].flatMap((cxx) => ['c++17', 'c++20'].flatMap((std) => Object.values(WAYS).map((flags) => [cxx, `-std=${std}`, ...flags])))
  : [[compiler, '-std=c++17', ...WAYS.checked], [compiler, '-std=c++20', ...WAYS.optimized]];

/** On the build server a missing compiler must fail, not skip. The flags are those of GCC and Clang, so Windows is left out. */
const required = !!process.env.CI && process.platform !== 'win32';
export const there = (() => { if (process.platform === 'win32') return false; try { execFileSync(compiler, ['--version'], { stdio: 'ignore' }); return true; } catch { return required; } })();

const run = promisify(execFile);

/** Builds and runs the program in each way, two at a time, and gives what differs. `more`: flags beside those of each way. */
export async function differences(files: Record<string, string>, made: ReturnType<typeof mainOf>, more: readonly string[] = []): Promise<string[]> {
  const at = mkdtempSync(join(tmpdir(), 'icd-logic-'));
  try {
    for (const [file, text] of Object.entries({ ...files, 'main.cpp': made.source })) {
      mkdirSync(dirname(join(at, file)), { recursive: true });
      writeFileSync(join(at, file), text);
    }
    writeFileSync(join(at, 'in.bin'), made.input);
    const wrong: string[] = [];
    let next = 0;
    await Promise.all([0, 1].map(async () => {
      while (next < BUILDS.length) {
        const i = next++, [cxx, ...flags] = BUILDS[i];
        const exe = join(at, `run${i}`), out = join(at, `out${i}.bin`);
        try {
          await run(cxx, [...flags, ...FLAGS, ...more, '-I', at, '-o', exe, join(at, 'main.cpp')], { maxBuffer: 1 << 26 });
          await run(exe, [join(at, 'in.bin'), out], { maxBuffer: 1 << 26 });
          const bytes = readFileSync(out);
          wrong.push(...made.check(new BigUint64Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length))).slice(0, 5).map((w) => `${BUILDS[i].join(' ')}: ${w}`));
        } catch (e) { wrong.push(`${BUILDS[i].join(' ')}: ${String((e as { stderr?: string }).stderr || e).slice(0, 2000)}`); }
      }
    }));
    return wrong;
  } finally { rmSync(at, { recursive: true, force: true }); }
}
