// @vitest-environment node
import { execFileSync, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { program } from './cppCases';

/** The C++ of each element gives what its cases say, and what the evaluator gives: scripts/logicCpp.mjs compiles and runs it. */

const ROOT = join(import.meta.dirname, '../../..');
const run = (args: string[] = [], env: Record<string, string> = {}) => {
  const { status, stdout, stderr } = spawnSync(process.execPath, [join(ROOT, 'scripts/logicCpp.mjs'), ...args], { encoding: 'utf8', env: { ...process.env, ...env } });
  return { status, said: stdout + stderr };
};
/** On the build server a missing compiler must fail, not skip. The flags are those of GCC and Clang, so Windows is left out. */
const required = !!process.env.CI && process.platform !== 'win32';
const there = (() => { if (process.platform === 'win32') return false; try { execFileSync(process.env.CXX || 'c++', ['--version'], { stdio: 'ignore' }); return true; } catch { return required; } })();

it.skipIf(!there)('is the same in every row, compiled twice', { timeout: 180_000 }, () => {
  const { status, said } = run(['--require']);
  expect(said).not.toContain('Different');
  expect(said.match(/The same in every row/g)).toHaveLength(2);
  expect(status).toBe(0);
});

it('without a compiler it skips and says so, and with --require it fails', () => {
  const none = { CXX: 'no-such-compiler' };
  expect(run([], none)).toMatchObject({ status: 0, said: expect.stringContaining('Skipped: there is no C++ compiler with the name "no-such-compiler".') });
  expect(run(['--require'], none)).toMatchObject({ status: 1, said: expect.stringContaining('Failed: there is no C++ compiler') });
  expect(run(['--required'], none)).toMatchObject({ status: 2, said: expect.stringContaining('There is no option --required.') });
});

it('a result that differs is named with its case and its row', () => {
  const { check, rows } = program();
  // As if the C++ gave 0 everywhere.
  const wrong = check(new BigUint64Array(rows));
  expect(wrong.find((w) => w.startsWith('OR {"inputs":2}') && w.includes('its case "Two ports"'))).toContain('row 2, (false, true): worked out by hand is true, the C++ gives false');
  expect(wrong.some((w) => w.includes('the evaluator gives'))).toBe(true);
  expect(check(new BigUint64Array(1))).toEqual([`The program wrote 1 results, and not ${rows}.`]);
});
