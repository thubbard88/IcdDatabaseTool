// @vitest-environment node
import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { ELEMENTS } from '../../../src/core/blocks/logic/elements';
import type { Value } from '../../../src/core/blocks/logic/types';
import { build, typeOf } from '../logic/build';
import { readLogicTrace } from '../logic/logicTrace';
import { blockId } from './programs';
import { evaluate, filesOfBlocks, type Item, mainOf, projectOf, type Run, traceItems } from './logicModels';
import { kindsOf, randomInputs, randomLogic, wrongWith } from './logicRandom';

/**
 * The code of whole logic diagrams gives, step for step, what the traces and the evaluator give. One program holds all
 * diagrams. With LOGIC_CPP_ALL=1 it is built with c++ and the compiler in GXX (g++ if not set), each as C++17 and C++20,
 * without optimization, with -O2, and with the check for undefined behaviour.
 */

const traceOf = (name: string) => readLogicTrace(readFileSync(join(import.meta.dirname, '../../fixtures/blocks/traces/logic', `${name.replaceAll('_', '-')}.trace`), 'utf8'));
const RANDOM = 500, STEPS = 200;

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
const there = (() => { if (process.platform === 'win32') return false; try { execFileSync(compiler, ['--version'], { stdio: 'ignore' }); return true; } catch { return required; } })();

const run = promisify(execFile);

/** Builds and runs the program in each way, two at a time, and gives what differs. */
async function differences(files: Record<string, string>, made: ReturnType<typeof mainOf>, builds = BUILDS): Promise<string[]> {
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
      while (next < builds.length) {
        const i = next++, [cxx, ...flags] = builds[i];
        const exe = join(at, `run${i}`), out = join(at, `out${i}.bin`);
        try {
          await run(cxx, [...flags, ...FLAGS, '-I', at, '-o', exe, join(at, 'main.cpp')], { maxBuffer: 1 << 26 });
          await run(exe, [join(at, 'in.bin'), out], { maxBuffer: 1 << 26 });
          const bytes = readFileSync(out);
          wrong.push(...made.check(new BigUint64Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length))).slice(0, 5).map((w) => `${builds[i].join(' ')}: ${w}`));
        } catch (e) { wrong.push(`${builds[i].join(' ')}: ${String((e as { stderr?: string }).stderr || e).slice(0, 2000)}`); }
      }
    }));
    return wrong;
  } finally { rmSync(at, { recursive: true, force: true }); }
}

const ids = (n: number) => Array.from({ length: n }, (_, i) => blockId(i + 1));

/** The program of these diagrams, run on these rows. */
function programOf(items: readonly Item[], runs: (p: ReturnType<typeof projectOf>) => Run[]) {
  const p = projectOf(items);
  return { files: filesOfBlocks(p, ids(items.length)), made: mainOf(p, runs(p)) };
}

describe.skipIf(!there)('the C++ of a whole logic diagram', () => {
  it('gives every trace, and again after init()', { timeout: 600_000 }, async () => {
    const items = traceItems((name) => traceOf(name).dt);
    const { files, made } = programOf(items, () => items.map((x) => {
      const rows = traceOf(x.name).rows.map((r) => ({ in: r.inputs as Record<string, Value>, out: r.outputs as Record<string, Value> }));
      return { rows, restart: Math.ceil(rows.length / 2) };
    }));
    expect(await differences(files, made)).toEqual([]);
  });

  // 1 + 2^-27 times 1 - 2^-27 is 1 - 2^-54, which rounds to 1, and 1 - 1 is 0. A processor that does both in one operation
  // gets -2^-54 instead. GCC does that on ARM, and -ffp-contract=off is not passed here.
  it('keeps a product and a difference apart', { timeout: 600_000 }, async () => {
    const logic = build({ a: 'float64', one: 'float64' }, {
      product: [{ kind: 'multiply', value: ['0.999999992549419403076171875'] }, 'a'], rest: [{ kind: 'subtract' }, 'product', 'one'],
      zero: [{ kind: 'constant', type: typeOf('float64'), value: ['0'] }], none: [{ kind: 'compare', op: '==' }, 'rest', 'zero'],
    }, { y: ['boolean', 'none'] });
    const rows = [{ in: { a: 1 + 2 ** -27, one: 1 }, out: { y: true } }];
    const { files, made } = programOf([{ name: 'fused', logic, dt: 1 }], () => [{ rows, restart: 0 }]);
    expect(await differences(files, made)).toEqual([]);
  });

  it(`gives what the evaluator gives, for ${RANDOM} random diagrams with ${STEPS} steps`, { timeout: 1_200_000 }, async () => {
    const diagrams = Array.from({ length: RANDOM }, (_, i) => randomLogic(i + 1));
    expect(diagrams.flatMap((d, i) => wrongWith(d).map((w) => `seed ${i + 1}: ${w}`))).toEqual([]);
    // Every element is in them.
    expect([...new Set(diagrams.flatMap(kindsOf))].sort()).toEqual(ELEMENTS.map((e) => e.kind).sort());
    const items = diagrams.map(({ logic, dt }, i) => ({ name: `seed${i + 1}`, logic, dt }));
    const { files, made } = programOf(items, (p) => items.map((x, i) => ({ rows: evaluate(p, i + 1, randomInputs(x.logic, STEPS, i + 1)), restart: i % 2 ? 0 : 60 })));
    expect(await differences(files, made)).toEqual([]);
  });
});
