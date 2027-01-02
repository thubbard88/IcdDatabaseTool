// Compiles the C++ of each element of a logic block, runs it, and compares it with the evaluator (#448).
//   node scripts/logicCpp.mjs [--require]
// The program is built twice: with a check for undefined behaviour, and optimized. CXX names another compiler than c++.
// --require: fail when there is no compiler, instead of skipping (for CI), as in scripts/cppCheck.mjs.
// Exit code: 0 the same, or skipped; 1 different, or no compiler with --require; 2 wrong options.
import { execFile, execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { build } from 'esbuild';

const run = promisify(execFile);
const compiler = process.env.CXX || 'c++';
const FLAGS = ['-std=c++17', '-Wall', '-Wextra', '-Werror', '-pedantic'];
const WAYS = { 'with a check for undefined behaviour': ['-fsanitize=undefined', '-fno-sanitize-recover=all'], 'optimized': ['-O2'] };

const options = process.argv.slice(2), required = options.includes('--require');
const unknown = options.find((o) => o !== '--require');
if (unknown !== undefined) { console.error(`There is no option ${unknown}.`); process.exit(2); }

try { execFileSync(compiler, ['--version'], { stdio: 'ignore' }); } catch {
  console.log(`${required ? 'Failed' : 'Skipped'}: there is no C++ compiler with the name "${compiler}". The C++ of the logic elements was NOT compared with the evaluator.`);
  process.exit(required ? 1 : 0);
}

const at = mkdtempSync(join(tmpdir(), 'icd-logic-cpp-'));
try {
  const bundle = join(at, 'cases.mjs');
  await build({ entryPoints: [fileURLToPath(new URL('../test/blocks/logic/cppCases.ts', import.meta.url))], bundle: true, platform: 'node', format: 'esm', outfile: bundle, logLevel: 'warning' });
  const made = (await import(pathToFileURL(bundle).href)).program();
  writeFileSync(join(at, 'main.cpp'), made.source);
  writeFileSync(join(at, 'in.bin'), made.input);
  console.log(`${made.kinds} of ${made.elements} elements, ${made.cases} cases, ${made.byHand} of them worked out by hand, ${made.rows} rows.`);
  const results = await Promise.all(Object.entries(WAYS).map(async ([way, flags], i) => {
    const exe = join(at, `run${i}.exe`), out = join(at, `out${i}.bin`);
    try {
      await run(compiler, [...FLAGS, ...flags, '-o', exe, join(at, 'main.cpp')], { maxBuffer: 1 << 26 });
      await run(exe, [join(at, 'in.bin'), out], { maxBuffer: 1 << 26 });
    } catch (e) { return [way, [`${e.message}\n${e.stderr ?? ''}`.slice(0, 4000)]]; }
    const bytes = readFileSync(out);
    return [way, made.check(new BigUint64Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length)))];
  }));
  for (const [way, wrong] of results) {
    console.log(wrong.length ? `Different, ${way}: ${wrong.length}\n${wrong.slice(0, 20).join('\n')}` : `The same in every row, ${way}.`);
    if (wrong.length) process.exitCode = 1;
  }
} finally { rmSync(at, { recursive: true, force: true }); }
