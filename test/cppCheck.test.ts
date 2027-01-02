// @vitest-environment node
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { check, COMPILERS, type Exec, FLAGS, type Generator, GENERATORS, HEADERS, identify, NO_CONTRACT, OPTIMIZED, parseArgs, pool, readCases, type Result, run, SOURCE, STANDARDS } from '../scripts/cppCheck.mjs';
import { oldFiles } from '../scripts/blockCpp.mjs';

/* Issue #438: what scripts/cppCheck.mjs decides. No compiler is needed here: it is stood in for. `npm run cpp-check` compiles. */

const REPOSITORY = resolve('test/cpp');
const made: string[] = [];
const folder = () => { const at = mkdtempSync(join(tmpdir(), 'icd-cpp-test-')); made.push(at); return at; };
afterAll(() => made.forEach((at) => rmSync(at, { recursive: true, force: true })));

const POSITIVE = { 'main.cpp': '', 'expected.txt': '1\n2\n' };
const NEGATIVE = { 'wrong.cpp': '', 'right.cpp': '', 'errors.json': '{ "gcc": "gcc says no", "clang": "clang says no" }' };
function rootOf(cases: Record<string, Record<string, string>>) {
  const root = folder();
  for (const [name, files] of Object.entries(cases)) {
    mkdirSync(join(root, name), { recursive: true });
    for (const [file, text] of Object.entries(files)) writeFileSync(join(root, name, file), text);
  }
  return root;
}

const result = (more: Partial<Result> = {}): Result => ({ code: 0, signal: null, stdout: '', stderr: '', timedOut: false, ...more });
const CLANG = '#define __clang__ 1\n#define __GNUC__ 4\n#define __VERSION__ "Clang 1.0"\n';
const GCC = '#define __GNUC__ 16\n#define __VERSION__ "16.0"\n';
const refused = (stderr: string) => result({ code: 1, stderr });

/** Compilers and programs that answer as told. Without an answer, each does what a good case needs. */
function standIn(answers: { compilers?: Record<string, string>; wrong?: Result; right?: Result; build?: Result; program?: Result } = {}) {
  const compilers = answers.compilers ?? { 'c++': CLANG };
  const calls: { program: string; args: string[]; cwd: string }[] = [];
  const exec: Exec = async (program, args, { cwd }) => {
    calls.push({ program, args, cwd });
    if (args.includes('-dM')) return program in compilers ? result({ stdout: compilers[program] }) : result({ code: null, stderr: 'ENOENT' });
    if (!(program in compilers)) return answers.program ?? result({ stdout: '1\r\n2\r\n' });
    if (args.includes('wrong.cpp')) return answers.wrong ?? refused(`wrong.cpp:1:1: error: ${compilers[program] === GCC ? 'gcc' : 'clang'} says no\n`);
    if (args.includes('right.cpp')) return answers.right ?? result();
    // A header by itself.
    if (args.some((a) => /alone\d+\.cpp$/.test(a))) return result();
    return answers.build ?? result();
  };
  return { exec, calls };
}

async function checked(root: string, answers: Parameters<typeof standIn>[0] = {}, args: string[] = []) {
  const said: string[] = [];
  const temp = folder();
  const { exec, calls } = standIn(answers);
  const code = await check(parseArgs(['--root', root, ...args]), { exec, log: (text) => said.push(text), generators: [], temp });
  return { code, said: said.join('\n'), calls, temp };
}

describe('the options', () => {
  it('has two cases at a time and a minute for each program, unless told otherwise', () => {
    expect(parseArgs([])).toEqual({ compilers: null, jobs: 2, timeout: 60, require: false, root: REPOSITORY });
    expect(parseArgs(['--compilers', 'a, b', '--jobs', '4', '--timeout', '5', '--require'])).toMatchObject({ compilers: ['a', 'b'], jobs: 4, timeout: 5, require: true });
  });
  it('refuses what it does not know', () => {
    for (const args of [['--fast'], ['--jobs'], ['--jobs', '0'], ['--jobs', 'two'], ['--compilers', ','], ['--root', '--require']]) expect(() => parseArgs(args), args.join(' ')).toThrow();
  });
});

describe('the compilers', () => {
  it('are told apart by their macros, not by their names', () => {
    expect(identify(CLANG)).toEqual({ family: 'clang', version: 'Clang 1.0' });
    expect(identify(GCC)).toEqual({ family: 'gcc', version: '16.0' });
    expect(identify('')).toMatchObject({ family: 'unknown' });
  });

  it('are each used once, and the other names are said', async () => {
    const { code, said } = await checked(rootOf({ 'cases/a': POSITIVE }), { compilers: { 'c++': CLANG, 'g++': CLANG, 'clang++': CLANG } });
    expect(code).toBe(0);
    expect(said).toContain('c++ is clang (Clang 1.0).');
    expect(said).toContain('g++ is the same compiler as c++: not used again.');
    expect(said).toContain('2 checks, 0 failed.');
  });

  it('are skipped with a clear sentence when there is none', async () => {
    const { code, said } = await checked(rootOf({ 'cases/a': POSITIVE }), { compilers: {} });
    expect(code).toBe(0);
    expect(said).toContain(`Skipped: no C++ compiler was found (looked for ${COMPILERS.join(', ')}). 1 C++ cases were not checked.`);
  });

  it.each([
    ['there is none', {}, 'Not found: GCC and clang. 1'],
    ['there is no GCC', { 'c++': CLANG }, 'Not found: GCC. Found: clang only.'],
    ['there is no clang', { 'g++': GCC }, 'Not found: clang. Found: GCC only.'],
    ['two names are one compiler', { 'g++': CLANG, 'clang++': CLANG }, 'Not found: GCC. Found: clang only.'],
  ] as const)('have to be GCC and clang with --require: fails when %s', async (_name, compilers, words) => {
    const { code, said, calls } = await checked(rootOf({ 'cases/a': POSITIVE }), { compilers }, ['--require']);
    expect(code).toBe(1);
    expect(said).toContain('Failed: --require needs GCC and clang.');
    expect(said).toContain(words);
    expect(calls.filter((c) => c.args.includes('-o'))).toEqual([]);
  });

  it('pass --require when both are there', async () => {
    const { code, said } = await checked(rootOf({ 'cases/a': POSITIVE }), { compilers: { 'c++': CLANG, 'g++': GCC } }, ['--require']);
    expect([code, said.includes('4 checks, 0 failed.')]).toEqual([0, true]);
  });

  it('are named when they were not used', async () => {
    const { code, said } = await checked(rootOf({ 'cases/a': POSITIVE }), { compilers: { 'g++': GCC } });
    expect(code).toBe(0);
    expect(said).toContain('Not used, because not found or not working: c++, clang++.');
  });

  it('have to be there when they are asked for by name', async () => {
    const { code, said } = await checked(rootOf({ 'cases/a': POSITIVE }), { compilers: { 'c++': CLANG } }, ['--compilers', 'c++,g++-99']);
    expect(code).toBe(1);
    expect(said).toContain('there is no compiler g++-99');
    const required = await checked(rootOf({ 'cases/a': POSITIVE }), { compilers: { 'c++': CLANG } }, ['--require', '--compilers', 'c++,g++-99']);
    expect(required.said).toContain('there is no compiler g++-99');
    expect(required.said).toContain('--require needs GCC and clang. Not found: GCC.');
  });
});

describe('a case folder', () => {
  it('has to be whole, and there has to be one', () => {
    expect(() => readCases(rootOf({ 'cases/a': { 'main.cpp': '' }, 'mustNotCompile/b': { 'wrong.cpp': '', 'errors.json': '{}' } }))).toThrow(/cases\/a has no expected\.txt\.\nmustNotCompile\/b has no right\.cpp/);
    expect(() => readCases(rootOf({ 'mustNotCompile/b': { ...NEGATIVE, 'errors.json': '{ "gcc": "x" }' } }))).toThrow('no text for clang');
    expect(() => readCases(rootOf({ 'mustNotCompile/b': { ...NEGATIVE, 'errors.json': '{' } }))).toThrow('cannot be read');
    expect(() => readCases(folder())).toThrow('There is no case');
  });

  it('has to expect some output, or a program that does nothing would pass', () => {
    for (const nothing of ['', ' \n\r\n']) expect(() => readCases(rootOf({ 'cases/a': { ...POSITIVE, 'expected.txt': nothing } }))).toThrow('cases/a/expected.txt is empty');
  });

  it('is not left out without a word when it lies in a wrong place', () => {
    const good = { 'cases/a': POSITIVE };
    expect(() => readCases(rootOf({ ...good, 'mustNotCompiles/b': NEGATIVE }))).toThrow('mustNotCompiles is not a folder that is read');
    expect(() => readCases(rootOf({ ...good, mustNotCompile: NEGATIVE }))).toThrow('mustNotCompile/wrong.cpp is not a folder');
    expect(readCases(rootOf({ ...good, tools: { 'compare.cpp': '' }, '.vscode': { 'a.json': '' }, cases: { '.DS_Store': '' } })).map((c) => c.name)).toEqual(['cases/a']);
  });

  it('has no C++ file that nobody compiles', () => {
    expect(() => readCases(rootOf({ 'cases/a': { ...POSITIVE, 'block.cc': '', 'Other.CPP': '', 'block.hxx': '' } }))).toThrow(/a\/Other\.CPP is not read.*\n.*a\/block\.cc is not read.*\n.*a\/block\.hxx is not read/);
    expect(() => readCases(rootOf({ 'mustNotCompile/b': { ...NEGATIVE, 'block.cpp': '' } }))).toThrow('mustNotCompile/b/block.cpp is not compiled');
  });

  it('has no marker for -ffp-contract=off under another name, or the flag would be missing without a word', () => {
    for (const name of ['no-fp-contact', 'no_fp_contract', 'no-fp-contract.txt', 'No-FP-Contract']) {
      expect(() => readCases(rootOf({ 'cases/a': { ...POSITIVE, [name]: '' } })), name).toThrow(`cases/a/${name} is not known.`);
    }
    expect(() => readCases(rootOf({ 'cases/a': POSITIVE, 'cases/a/more': { [NO_CONTRACT.file]: '' } }))).toThrow('cases/a/more/no-fp-contract is not known.');
    expect(readCases(rootOf({ 'cases/a': { ...POSITIVE, [NO_CONTRACT.file]: '', 'BUILD.bazel': '', 'model.json': '', '.DS_Store': '' } }))).toHaveLength(1);
  });

  it('has no second Bazel file, which would hide the files beside it from Bazel', () => {
    expect(() => readCases(rootOf({ 'cases/a': { ...POSITIVE, 'BUILD.bazel': '' }, 'cases/a/more': { 'BUILD.bazel': '', 'block.cpp': '' } }))).toThrow('cases/a/more/BUILD.bazel');
  });

  it('stops the script with exit code 2', async () => {
    expect((await checked(folder())).code).toBe(2);
  });
});

describe('a case that has to run', () => {
  const root = () => rootOf({ 'cases/a': { ...POSITIVE, 'block.cpp': '', 'block.hpp': '' } });
  const builds = (calls: ReturnType<typeof standIn>['calls']) => calls.filter((c) => c.args.includes('main.cpp'));

  it('is compiled as C++17 and as C++20 with the flags and all its sources, and passes with the expected output', async () => {
    const { code, calls } = await checked(root());
    expect(code).toBe(0);
    // Each standard is built twice: without optimization, and with it.
    // Two cases run side by side, so the order is not fixed.
    expect(builds(calls).map((c) => [...c.args.slice(0, FLAGS.length + 1), c.args.includes(OPTIMIZED)].join(' ')).sort())
      .toEqual(['c++17', 'c++20'].flatMap((standard) => [false, true].map((optimized) => [`-std=${standard}`, ...FLAGS, optimized].join(' '))));
    for (const build of builds(calls)) expect(build.args.filter((a) => a.endsWith(SOURCE))).toEqual(['block.cpp', 'main.cpp']);
  });

  it('has the flag against joined operations only when it asks for it', async () => {
    const { calls } = await checked(rootOf({ 'cases/plain': POSITIVE, 'cases/chart': { ...POSITIVE, [NO_CONTRACT.file]: '' } }));
    const of = (name: string) => builds(calls).filter((c) => c.cwd.endsWith(name)).map((c) => c.args.includes(NO_CONTRACT.flag));
    expect([of('chart'), of('plain')]).toEqual([[true, true, true, true], [false, false, false, false]]);
  });

  it('has each header compiled by itself, and fails when one does not compile', async () => {
    const root = rootOf({ 'cases/a': { ...POSITIVE, 'unused.hpp': '', 'old.h': '' } });
    const included: string[] = [];
    const { exec } = standIn();
    const said: string[] = [];
    const code = await check(parseArgs(['--root', root]), {
      generators: [],
      log: (text) => said.push(text),
      exec: async (program, args, options) => {
        const alone = args.find((a) => /alone\d+\.cpp$/.test(a));
        if (!alone) return exec(program, args, options);
        included.push(readFileSync(alone, 'utf8'));
        return included.at(-1) === '#include "unused.hpp"\n' ? refused('unused.hpp:1:1: error: no') : result();
      },
    });
    expect([...new Set(included)]).toEqual(['#include "old.h"\n', '#include "unused.hpp"\n']);
    expect(code).toBe(1);
    expect(said.join('\n')).toContain('The compiler, for unused.hpp by itself, failed');
    expect(said.join('\n')).toContain('2 checks, 2 failed.');
  });

  it('has no header compiled by itself when it must not compile', async () => {
    const { calls } = await checked(rootOf({ 'mustNotCompile/a': { ...NEGATIVE, 'block.hpp': '' } }));
    expect(calls.filter((c) => c.args.some((a) => a.includes('alone')))).toEqual([]);
  });
  it.each([
    ['the compiler refuses it', { build: refused('block.cpp:1:1: error: no') }, 'The compiler failed (exit code 1).'],
    ['the program prints something else', { program: result({ stdout: '1\n3\n' }) }, 'The output is not that of expected.txt.'],
    ['the program fails', { program: result({ code: null, signal: 'SIGSEGV' }) }, 'The program failed (SIGSEGV).'],
    ['the program does not end', { program: result({ code: null, timedOut: true }) }, 'The program did not end within 60 s.'],
  ])('fails when %s', async (_name, answers, words) => {
    const { code, said } = await checked(root(), answers);
    expect(code).toBe(1);
    expect(said).toContain('FAIL  c++  c++17  cases/a');
    expect(said).toContain('FAIL  c++  c++20  cases/a');
    expect(said).toContain(words);
  });
});

describe('a case that must not compile', () => {
  const root = () => rootOf({ 'mustNotCompile/a': NEGATIVE });
  it('passes when each compiler refuses it with its own text', async () => {
    const { code, said } = await checked(root(), { compilers: { 'c++': CLANG, 'g++': GCC } });
    expect(said).toContain('4 checks, 0 failed.');
    expect(code).toBe(0);
  });
  it.each([
    ['it compiles', { wrong: result() }, 'wrong.cpp compiles, and it must not.'],
    ['it is refused for another reason', { wrong: refused('wrong.cpp:1:1: error: expected ;') }, 'not for the intended reason'],
    ['the text is only in a note', { wrong: refused('x: error: other\nx: note: clang says no') }, 'not for the intended reason'],
    ['the text is only in the name of the file', { wrong: refused('clang says no.cpp:1:1: error: other') }, 'not for the intended reason'],
    ['the twin does not compile either', { right: refused('right.cpp:1:1: error: no') }, 'for right.cpp, failed'],
    ['the compiler does not end', { wrong: result({ code: null, timedOut: true }) }, 'did not end within'],
  ])('fails when %s', async (_name, answers, words) => {
    const { code, said } = await checked(root(), answers);
    expect(code).toBe(1);
    expect(said).toContain(words);
  });
});

describe('the work', () => {
  it('runs no more side by side than the limit, and keeps the order', async () => {
    let now = 0, most = 0;
    const results = await pool([5, 1, 3, 1, 1], 2, async (ms) => {
      most = Math.max(most, ++now);
      await new Promise((done) => setTimeout(done, ms));
      now--;
      return ms;
    });
    expect([most, results]).toEqual([2, [5, 1, 3, 1, 1]]);
  });

  it('is done in a temporary folder that is removed, also after a failure', async () => {
    const { temp, calls } = await checked(rootOf({ 'cases/a': POSITIVE }), { build: refused('error:') });
    expect(calls.every((c) => c.cwd.startsWith(temp))).toBe(true);
    expect(existsSync(temp)).toBe(false);
  });

  it('lets each generator write files into a copy of the case before it is compiled, once for each case', async () => {
    const root = rootOf({ 'cases/a': POSITIVE });
    const { exec, calls } = standIn({ compilers: { 'c++': CLANG, 'g++': GCC } });
    const ran: string[] = [];
    const header: Generator = ({ folder: at, testCase }) => {
      ran.push(`header ${testCase.name}`);
      mkdirSync(join(at, 'icd_blocks'));
      writeFileSync(join(at, 'icd_blocks/types.hpp'), '#pragma once\n');
    };
    const source: Generator = async ({ folder: at }) => { ran.push('source'); writeFileSync(join(at, 'generated.cpp'), ''); };
    const code = await check(parseArgs(['--root', root]), { exec, log: () => {}, generators: [header, source] });
    expect([code, ran]).toEqual([0, ['header cases/a', 'source']]);
    // Two compilers, two standards: each builds what was written, and compiles the new header by itself.
    expect(calls.filter((c) => c.args.includes('generated.cpp'))).toHaveLength(8);
    expect(calls.filter((c) => c.args.some((a) => a.endsWith('alone0.cpp')))).toHaveLength(4);
    expect(readdirSync(join(root, 'cases/a')).sort()).toEqual(['expected.txt', 'main.cpp']);
  });

  it('fails the case whose files could not be made', async () => {
    const said: string[] = [];
    const code = await check(parseArgs(['--root', rootOf({ 'cases/a': POSITIVE })]), { exec: standIn().exec, log: (t) => said.push(t), generators: [() => { throw new Error('no template'); }] });
    expect(code).toBe(1);
    expect(said.join('\n')).toContain('The files could not be made ready: no template');
  });

  it('fails when a generator writes no file into any case, but not when it writes into one of them', async () => {
    const root = rootOf({ 'cases/a': POSITIVE, 'cases/b': { ...POSITIVE, 'same.hpp': '' } });
    const tried = async (...generators: Generator[]) => {
      const said: string[] = [];
      return { code: await check(parseArgs(['--root', root]), { exec: standIn().exec, log: (t) => said.push(t), generators }), said: said.join('\n') };
    };
    const good: Generator = ({ testCase, folder: at }) => { if (testCase.name === 'cases/a') writeFileSync(join(at, 'block.hpp'), ''); };
    // The same text as before is written too.
    const again: Generator = ({ testCase, folder: at }) => { if (testCase.name === 'cases/b') writeFileSync(join(at, 'same.hpp'), ''); };
    const idle: Generator = () => {};
    expect((await tried(good, again)).code).toBe(0);
    const { code, said } = await tried(good, idle);
    expect(code).toBe(1);
    expect(said).toContain('Failed: the generator idle wrote no file into any case.');
    expect(said).not.toContain('generator good');
  });

  it('fails when a generator writes a C++ file that is not compiled', async () => {
    const said: string[] = [];
    const wrong: Generator = ({ folder: at }) => writeFileSync(join(at, 'block.cc'), '');
    const code = await check(parseArgs(['--root', rootOf({ 'cases/a': POSITIVE })]), { exec: standIn().exec, log: (t) => said.push(t), generators: [wrong] });
    expect(code).toBe(1);
    expect(said.join('\n')).toContain('block.cc is not read.');
  });

  it('fails when only the optimized program prints something else', async () => {
    const said: string[] = [];
    const { exec, calls } = standIn();
    const code = await check(parseArgs(['--root', rootOf({ 'cases/a': POSITIVE })]), {
      generators: [],
      log: (t) => said.push(t),
      exec: async (program, args, options) => (program.endsWith(`program${OPTIMIZED}`) ? result({ stdout: '3\n' }) : exec(program, args, options)),
    });
    expect(calls.length).toBeGreaterThan(0);
    expect(code).toBe(1);
    expect(said.join('\n')).toContain('The output, with -O2, is not that of expected.txt.');
  });

  it('writes the block headers, and names the files that are checked in and are old (#433)', () => {
    expect(GENERATORS.map((g) => g.name)).toContain('blockHeaders');
    const dir = rootOf({ 'icd_blocks': { 'types.hpp': 'now\r\n', 'gone.hpp': '', 'old.hpp': 'before\n' } });
    expect(oldFiles(dir, { 'icd_blocks/types.hpp': 'now\n', 'icd_blocks/old.hpp': 'now\n', 'icd_blocks/new.hpp': '' }))
      .toEqual(['icd_blocks/old.hpp is old.', 'icd_blocks/new.hpp is missing.', 'icd_blocks/gone.hpp is no longer generated.']);
  });

  it('stops a program at its time limit', async () => {
    const ended = await run(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { cwd: tmpdir(), timeout: 0.2 });
    expect(ended.timedOut).toBe(true);
    expect(ended.code).not.toBe(0);
  });
});

/** Bazel builds the same case folders. What both have to know is held together here. */
describe('the Bazel module in test/cpp', () => {
  const read = (file: string) => readFileSync(join(REPOSITORY, file), 'utf8').replaceAll('\r\n', '\n');
  const listed = (text: string) => [...text.matchAll(/"([^"]*)"/g)].map((m) => m[1]);

  it('has the standards and the flags of the script', () => {
    const value = (name: string) => listed(new RegExp(`^${name} = (.*)$`, 'm').exec(read('flags.bzl'))![1]);
    expect(value('STANDARDS')).toEqual(STANDARDS);
    expect(value('FLAGS')).toEqual(FLAGS);
    expect([value('NO_CONTRACT_FILE'), value('NO_CONTRACT_FLAG')]).toEqual([[NO_CONTRACT.file], [NO_CONTRACT.flag]]);
    expect(value('OPTIMIZED')).toEqual([OPTIMIZED]);
  });

  it('takes the sources that the script takes', () => {
    const rule = read('cpp.bzl');
    const globs = [...rule.matchAll(/native\.glob\(\[("[^\]]*)\]/g)].map((m) => listed(m[1]));
    expect(globs).toEqual([HEADERS.map((end) => `**/*${end}`), [`**/*${SOURCE}`]]);
  });

  it('has cases of both kinds', () => {
    expect(new Set(readCases(REPOSITORY).map((c) => c.kind))).toEqual(new Set(['cases', 'mustNotCompile']));
  });

  it('names the function in each clang text, or a mistake in its name would pass as the intended one', () => {
    for (const c of readCases(REPOSITORY).filter((x) => x.name.startsWith('mustNotCompile/stand-in-'))) expect(c.errors!.clang, c.name).toContain("definition of 'step' does not match");
  });

  it('builds every case that has to run, and no file is listed by hand', () => {
    const cases = readCases(REPOSITORY);
    const built = cases.filter((c) => existsSync(join(c.dir, 'BUILD.bazel')));
    // The cases that must not compile are of the script alone.
    expect(built.map((c) => c.name)).toEqual(cases.filter((c) => c.kind === 'cases').map((c) => c.name));
    for (const c of built) expect(read(`${c.name}/BUILD.bazel`), c.name).toBe('load("//:cpp.bzl", "cpp_case")\n\ncpp_case()\n');
  });
});
