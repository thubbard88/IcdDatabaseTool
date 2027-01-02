// Compiles and runs the C++ cases in test/cpp: npm run cpp-check [-- options]
//
// test/cpp/cases/<name>/          main.cpp, the other sources and expected.txt: all compile into one program, and it prints expected.txt.
//                                 Each header is also compiled by itself, as one that no .cpp file includes would never be compiled.
//                                 A file `no-fp-contract` adds -ffp-contract=off, for chart and logic cases.
// test/cpp/mustNotCompile/<name>/ wrong.cpp must be refused, right.cpp (its corrected twin) must compile, and errors.json names
//                                 the text that the error has, for gcc and for clang. So a typing mistake does not pass as success.
//
// Every check is done with each compiler as C++17 and as C++20. A program of cases/ is built and run twice: without
// optimization, and with -O2.
//
// Options: --compilers a,b   instead of c++, g++ and clang++ (each one that is there)
//          --jobs <n>        cases at the same time, 2 if not given
//          --timeout <s>     time limit of each program, the compiler too, 60 if not given
//          --require         fail when GCC or clang is not there, instead of skipping or using one of them (for CI)
//          --root <folder>   another folder than test/cpp
// Exit code: 0 all passed, or skipped; 1 a check failed, or a compiler is missing; 2 wrong options or a wrong case folder.
//
// test/cpp is also a Bazel module for the same cases. Windows with MSVC is not supported yet.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { blockHeaders } from './blockCpp.mjs';
import { chartCpp } from './chartCpp.mjs';
import { logicBlocks } from './logicBlockCpp.mjs';
import { sampleCpp } from './sampleCpp.mjs';

export const STANDARDS = ['c++17', 'c++20'];
export const FLAGS = ['-Wall', '-Wextra', '-Werror', '-pedantic'];
/** A case with this file is compiled with this flag too: no multiplication and addition joined into one operation. */
export const NO_CONTRACT = { file: 'no-fp-contract', flag: '-ffp-contract=off' };
/** Each program that runs is built a second time with this flag: a fault can hide without optimization, and show with it. */
export const OPTIMIZED = '-O2';
export const COMPILERS = ['c++', 'g++', 'clang++'];
export const SOURCE = '.cpp';
export const HEADERS = ['.h', '.hpp'];
const FAMILIES = ['gcc', 'clang'];
const FAMILY_NAMES = { gcc: 'GCC', clang: 'clang' };
/** Each folder of cases, with the files that a case in it must have. */
const KINDS = { cases: ['main.cpp', 'expected.txt'], mustNotCompile: ['wrong.cpp', 'right.cpp', 'errors.json'] };
/** Other folders that may lie beside them. */
const NO_CASES = ['tools'];
/** Every usual ending of a C++ file, also those that the check does not take. */
const CPP_FILE = /\.(c|cc|cpp|cxx|c\+\+|h|hh|hpp|hxx|h\+\+)$/i;
const SHOWN_LINES = 15;

/**
 * Steps that write files into a case before it is compiled, such as headers that the workbench generates.
 * One line for each generator, in alphabetical order. Each gets { testCase, folder, root }.
 * `folder` is a copy of the case in a temporary folder: write there. It runs once for each case.
 * A generator that writes no file into any case is a failure.
 * Bazel does not run these steps.
 */
export const GENERATORS = [
  blockHeaders,
  chartCpp,
  logicBlocks,
  sampleCpp,
];

export class UsageError extends Error {}

export function parseArgs(args) {
  const options = { compilers: null, jobs: 2, timeout: 60, require: false, root: path.resolve(import.meta.dirname, '../test/cpp') };
  for (let i = 0; i < args.length; i++) {
    const name = args[i];
    if (name === '--require') { options.require = true; continue; }
    if (!['--compilers', '--jobs', '--timeout', '--root'].includes(name)) throw new UsageError(`There is no option ${name}.`);
    const value = args[++i];
    if (value === undefined || value.startsWith('--')) throw new UsageError(`${name} needs a value.`);
    if (name === '--root') options.root = path.resolve(value);
    else if (name === '--compilers') {
      options.compilers = value.split(',').map((x) => x.trim()).filter(Boolean);
      if (!options.compilers.length) throw new UsageError('--compilers needs a name.');
    } else {
      const number = Number(value);
      if (!Number.isInteger(number) || number < 1) throw new UsageError(`${name} needs a whole number from 1.`);
      options[name.slice(2)] = number;
    }
  }
  return options;
}

const running = new Set();
const kill = (child) => {
  // The whole group: a compiler starts programs of its own, and they would go on.
  try { if (process.platform === 'win32') child.kill('SIGKILL'); else process.kill(-child.pid, 'SIGKILL'); } catch { /* it has ended */ }
};

/** Runs one program with a time limit. Never throws. */
export function run(program, args, { cwd, timeout }) {
  return new Promise((resolve) => {
    // English messages with plain quotes, which errors.json is written for.
    const child = spawn(program, args, { cwd, env: { ...process.env, LC_ALL: 'C' }, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
    running.add(child);
    const said = { stdout: '', stderr: '' };
    for (const stream of ['stdout', 'stderr']) child[stream].setEncoding('utf8').on('data', (text) => { if (said[stream].length < 1_000_000) said[stream] += text; });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; kill(child); child.stdout.destroy(); child.stderr.destroy(); }, timeout * 1000);
    const end = (result) => { clearTimeout(timer); running.delete(child); resolve({ ...said, timedOut, ...result }); };
    child.on('error', (error) => end({ code: null, signal: null, stderr: error.message }));
    child.on('close', (code, signal) => end({ code, signal }));
  });
}

/** What a compiler really is, from the macros that it defines: the name does not tell, on macOS g++ is clang. */
export function identify(macros) {
  const value = (name) => new RegExp(`^#define ${name} (.*)$`, 'm').exec(macros)?.[1].replace(/^"|"$/g, '');
  const family = value('__clang__') ? 'clang' : value('__GNUC__') ? 'gcc' : 'unknown';
  return { family, version: value('__VERSION__') ?? 'of an unknown version' };
}

/** The compilers to use, each real one once, and what to say about the names. */
export async function findCompilers(names, { exec, folder, timeout }) {
  const probe = path.join(folder, 'probe.cpp');
  fs.writeFileSync(probe, '');
  const found = [], notes = [], missing = [];
  for (const name of names) {
    const result = await exec(name, ['-dM', '-E', probe], { cwd: folder, timeout });
    if (result.code !== 0) { missing.push(name); continue; }
    const { family, version } = identify(result.stdout);
    const same = found.find((c) => c.family === family && c.version === version);
    if (same) notes.push(`${name} is the same compiler as ${same.name}: not used again.`);
    else {
      found.push({ name, family, version });
      notes.push(`${name} is ${family === 'unknown' ? 'neither gcc nor clang' : family} (${version}).`);
    }
  }
  return { found, notes, missing };
}

/** Every file below a folder, relative to it. */
const filesOf = (folder) => fs.readdirSync(folder, { recursive: true, withFileTypes: true })
  .filter((x) => !x.isDirectory())
  .map((x) => path.relative(folder, path.join(x.parentPath, x.name)).replaceAll('\\', '/'))
  .sort();

const TAKEN = [SOURCE, ...HEADERS];
/** C++ files with an ending that the check does not take. */
const notTaken = (files) => files.filter((f) => CPP_FILE.test(f) && !TAKEN.some((end) => f.endsWith(end)))
  .map((f) => `${f} is not read. C++ files end with ${TAKEN.join(', ')}.`);

/** Files of a case that nobody would look at. They would be wrong without anybody knowing. */
function unseen(kind, files) {
  return files.flatMap((f) => {
    const wrong = notTaken([f]);
    if (wrong.length) return wrong;
    if (kind === 'mustNotCompile' && f.endsWith(SOURCE) && !KINDS[kind].includes(f)) return [`${f} is not compiled. Only wrong.cpp and right.cpp are.`];
    if (/\/BUILD(\.bazel)?$/.test(f)) return [`${f} hides the files beside it from Bazel. Only the folder of the case has a BUILD.bazel.`];
    // A marker with a mistake in its name would leave out the flag. The marker is the only file without an ending.
    const name = path.posix.basename(f);
    if (f !== NO_CONTRACT.file && (!name.includes('.') || /^no-|fp.?contract/i.test(name))) return [`${f} is not known. The file for ${NO_CONTRACT.flag} is ${NO_CONTRACT.file}, in the folder of the case.`];
    return [];
  });
}

/** The cases of a root folder. Throws with every fault of every case, so that a half case cannot pass as no case. */
export function readCases(root) {
  const cases = [], faults = [];
  // Names with a dot first belong to tools, such as .DS_Store. A link to a folder is no folder here: the links of Bazel lie in the root.
  const entriesOf = (at) => (fs.existsSync(at) ? fs.readdirSync(at, { withFileTypes: true }).filter((x) => !x.name.startsWith('.')) : []);
  for (const entry of entriesOf(root)) {
    if (entry.isDirectory() && !(entry.name in KINDS) && !NO_CASES.includes(entry.name)) faults.push(`${entry.name} is not a folder that is read. Cases are in ${Object.keys(KINDS).join(' and ')}.`);
  }
  for (const [kind, needed] of Object.entries(KINDS)) {
    const at = path.join(root, kind);
    for (const entry of entriesOf(at).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory()) { faults.push(`${kind}/${entry.name} is not a folder. Each case has a folder of its own.`); continue; }
      const testCase = { kind, name: `${kind}/${entry.name}`, dir: path.join(at, entry.name) };
      const files = filesOf(testCase.dir);
      faults.push(...unseen(kind, files).map((fault) => `${testCase.name}/${fault}`));
      const lacks = needed.filter((f) => !files.includes(f));
      if (lacks.length) faults.push(`${testCase.name} has no ${lacks.join(' and no ')}.`);
      else if (kind === 'cases') {
        // A program that does nothing would pass.
        if (!fs.readFileSync(path.join(testCase.dir, 'expected.txt'), 'utf8').trim()) faults.push(`${testCase.name}/expected.txt is empty. The program has to print what it got.`);
      } else {
        try {
          testCase.errors = JSON.parse(fs.readFileSync(path.join(testCase.dir, 'errors.json'), 'utf8'));
          for (const family of FAMILIES) if (typeof testCase.errors[family] !== 'string' || !testCase.errors[family].trim()) faults.push(`${testCase.name}/errors.json has no text for ${family}.`);
        } catch (error) {
          faults.push(`${testCase.name}/errors.json cannot be read: ${error.message}`);
        }
      }
      cases.push(testCase);
    }
  }
  if (!cases.length) faults.push(`There is no case in ${root}.`);
  if (faults.length) throw new UsageError(faults.join('\n'));
  return cases;
}

/** In seconds: a time at which no file is written. */
const LONG_AGO = 946_684_800;
/** The files that were written since the last call, or since the folder was made. It sets their time back. */
function newlyWritten(folder) {
  const files = filesOf(folder).filter((f) => fs.statSync(path.join(folder, f)).mtimeMs !== LONG_AGO * 1000);
  for (const f of files) fs.utimesSync(path.join(folder, f), LONG_AGO, LONG_AGO);
  return files;
}

const lines = (text) => text.replaceAll('\r\n', '\n');
const first = (text) => lines(text).trim().split('\n').slice(0, SHOWN_LINES).join('\n');
/** Why a program did not do its work, or nothing when it did. */
function failure(what, result, timeout) {
  if (result.timedOut) return `${what} did not end within ${timeout} s.`;
  if (result.code === 0) return '';
  return `${what} failed (${result.signal ?? `exit code ${result.code}`}).\n${first(result.stderr || result.stdout)}`;
}

/** One case with one compiler and one standard. Gives what is wrong, or nothing when it passed. */
export async function checkCase(testCase, compiler, { standard, source, out, exec, timeout }) {
  fs.mkdirSync(out, { recursive: true });
  const files = filesOf(source);
  const flags = [`-std=${standard}`, ...FLAGS, ...(files.includes(NO_CONTRACT.file) ? [NO_CONTRACT.flag] : [])];
  const compile = (args) => exec(compiler.name, [...flags, '-I', source, ...args], { cwd: source, timeout });

  if (testCase.kind === 'cases') {
    // Not in mustNotCompile: there a header may be the thing that has to be refused.
    for (const [i, header] of files.filter((f) => HEADERS.some((end) => f.endsWith(end))).entries()) {
      const alone = path.join(out, `alone${i}.cpp`);
      fs.writeFileSync(alone, `#include "${header}"\n`);
      const fault = failure(`The compiler, for ${header} by itself,`, await compile(['-c', alone, '-o', path.join(out, `alone${i}.o`)]), timeout);
      if (fault) return fault;
    }
    const expected = lines(fs.readFileSync(path.join(source, 'expected.txt'), 'utf8'));
    for (const optimized of [[], [OPTIMIZED]]) {
      const how = optimized.length ? `, with ${OPTIMIZED},` : '';
      const program = path.join(out, `program${optimized.join('')}`);
      const built = failure(`The compiler${how}`, await compile([...optimized, ...files.filter((f) => f.endsWith(SOURCE)), '-o', program]), timeout);
      if (built) return built;
      const result = await exec(program, [], { cwd: out, timeout });
      const ran = failure(`The program${how}`, result, timeout);
      if (ran) return ran;
      if (lines(result.stdout) !== expected) return `The output${how} is not that of expected.txt.\nExpected:\n${first(expected)}\nPrinted:\n${first(result.stdout)}`;
    }
    return '';
  }

  const text = testCase.errors[compiler.family];
  if (!text) return `errors.json has no text for a compiler that is neither gcc nor clang.`;
  const twin = failure('The compiler, for right.cpp,', await compile(['-c', 'right.cpp', '-o', path.join(out, 'right.o')]), timeout);
  if (twin) return twin;
  const result = await compile(['-c', 'wrong.cpp', '-o', path.join(out, 'wrong.o')]);
  if (result.timedOut) return failure('The compiler, for wrong.cpp,', result, timeout);
  if (result.code === 0) return 'wrong.cpp compiles, and it must not.';
  // Only what comes after "error:". Before it is the name of the file.
  if (lines(result.stderr).split('\n').some((line) => line.split('error:').slice(1).join('error:').includes(text))) return '';
  return `wrong.cpp is refused, but not for the intended reason. No error has this text: ${text}\n${first(result.stderr)}`;
}

/** Calls `work` for each item, at most `limit` at a time. Gives the results in the order of the items. */
export async function pool(items, limit, work) {
  const results = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const at = next++;
      results[at] = await work(items[at]);
    }
  }));
  return results;
}

/** The whole check. Gives the exit code. */
export async function check(options, { exec = run, log = console.log, generators = GENERATORS, temp = fs.mkdtempSync(path.join(os.tmpdir(), 'icd-cpp-')) } = {}) {
  try {
    const cases = readCases(options.root);
    const { found, notes, missing } = await findCompilers(options.compilers ?? COMPILERS, { exec, folder: temp, timeout: options.timeout });
    notes.forEach((note) => log(note));
    // A compiler that was asked for by name has to be there.
    const unnamed = options.compilers ? missing : [];
    if (unnamed.length) log(`Failed: there is no compiler ${unnamed.join(', ')}.`);
    // CI checks with both: only GCC shows which parameter is wrong, and teams use both.
    const lacking = options.require ? FAMILIES.filter((family) => !found.some((c) => c.family === family)) : [];
    if (lacking.length) {
      const have = FAMILIES.filter((family) => !lacking.includes(family)).map((family) => FAMILY_NAMES[family]);
      log(`Failed: --require needs GCC and clang. Not found: ${lacking.map((family) => FAMILY_NAMES[family]).join(' and ')}.${have.length ? ` Found: ${have.join('')} only.` : ''} ${cases.length} C++ cases were not checked.`);
    }
    if (unnamed.length || lacking.length) return 1;
    if (!found.length) {
      log(`Skipped: no C++ compiler was found (looked for ${(options.compilers ?? COMPILERS).join(', ')}). ${cases.length} C++ cases were not checked.`);
      return 0;
    }

    if (missing.length) log(`Not used, because not found or not working: ${missing.join(', ')}.`);

    const wrote = new Set();
    const prepared = await pool(cases, options.jobs, async (testCase) => {
      const source = path.join(temp, 'source', testCase.name);
      try {
        fs.cpSync(testCase.dir, source, { recursive: true });
        newlyWritten(source);
        for (const generate of generators) {
          await generate({ testCase, folder: source, root: options.root });
          const files = newlyWritten(source);
          if (files.length) wrote.add(generate);
          const wrong = notTaken(files);
          if (wrong.length) throw new Error(wrong.join('\n'));
        }
        return { testCase, source };
      } catch (error) {
        return { testCase, source, fault: `The files could not be made ready: ${error.message}` };
      }
    });
    const checks = found.flatMap((compiler) => STANDARDS.flatMap((standard) => prepared.map((p) => ({ compiler, standard, ...p }))));
    const results = await pool(checks, options.jobs, async ({ compiler, standard, testCase, source, fault }) => {
      const out = path.join(temp, 'out', compiler.family + found.indexOf(compiler), standard, testCase.name);
      return fault ?? await checkCase(testCase, compiler, { standard, source, out, exec, timeout: options.timeout });
    });

    results.forEach((fault, i) => {
      const { compiler, standard, testCase } = checks[i];
      log(`${fault ? 'FAIL' : 'ok  '}  ${compiler.name}  ${standard}  ${testCase.name}`);
      if (fault) log(fault.replace(/^/gm, '      '));
    });
    const failed = results.filter(Boolean).length;
    // After a fault, the generators behind it did not run.
    const idle = prepared.some((p) => p.fault) ? [] : generators.filter((generate) => !wrote.has(generate));
    for (const generate of idle) log(`Failed: the generator ${generate.name || `number ${generators.indexOf(generate) + 1}`} wrote no file into any case.`);
    log(`${results.length} checks, ${failed} failed.`);
    return failed || idle.length ? 1 : 0;
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    log(error.message);
    return 2;
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    console.log(error.message);
    process.exit(2);
  }
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'icd-cpp-'));
  // Ctrl+C does not reach programs in groups of their own.
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => {
    running.forEach(kill);
    fs.rmSync(temp, { recursive: true, force: true });
    process.exit(130);
  });
  process.exitCode = await check(options, { temp });
}
