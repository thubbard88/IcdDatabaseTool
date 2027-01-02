// @vitest-environment node
import { execFile, execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, describe, expect, it } from 'vitest';
import type { Project, SoftwareBlock } from '../../../src/core/model/types';
import { blockFiles, compareFiles, readManifest, type BlockFiles, type Manifest } from '../../../src/core/blocks/generate/files';
import { casesOf, harnessOf } from '../../../src/core/blocks/generate/harness';
import { sampleProject } from '../../../src/webview/model/sample';
import { BLOCK, withBlocks } from '../fixture';
import { blockPath } from '../../../src/core/blocks/find';
import { callingProgram, classProgram, functionProgram } from './cppModels';
import { classHarness, functionHarness, harnessFiles } from './harnessModels';
import { block, blockId, in_, of, out, portId, program, program as projectOf, struct, typeId } from './programs';

/**
 * The test harness of a block (#437): which files there are, which of them are never written again, and what the compiled
 * program says. Nothing that was not run may count as passed.
 */

const SOURCE = 'a test';
const FUNCTION = resolve('test/cpp/cases/harness-function');
const CALLS = resolve('test/cpp/cases/block-calls');

const edited = (p: Project, id: string, change: (b: SoftwareBlock) => SoftwareBlock): Project => ({ ...p, blocks: p.blocks!.map((b) => (b.id === id ? change(b) : b)) });
const built = (p: Project): BlockFiles => blockFiles(p, { source: SOURCE });
const texts = (made: BlockFiles): Map<string, string> => new Map([...made.files, ...made.once].map((f) => [f.path, f.text]));
const text = (made: BlockFiles, path: string): string => texts(made).get(path)!;
/** The files on the disk of a team that has copied each example to its place. */
const copied = (made: BlockFiles): Map<string, string> => new Map([...texts(made), ...made.hand.map((f) => [f.path, text(made, f.example)] as [string, string])]);
const about = { workbench: '0.0.0', source: SOURCE };

describe('the files of a harness', () => {
  it('are there for every kind of block, with the files of the team beside them', () => {
    const made = built(callingProgram());
    expect(made.leftOut).toEqual([]);
    for (const path of ['exec', 'exec/filter', 'exec/guidance', 'exec/guidance/law', 'exec/guidance/limit', 'exec/modes', 'exec/monitor']) {
      expect(texts(made).has(`icd_blocks_test/${path}_test.cpp`), path).toBe(true);
      expect(texts(made).has(`icd_blocks_test/${path}_test.hpp`), path).toBe(true);
    }
    expect(made.files.some((f) => f.path === 'icd_blocks_test/harness.hpp')).toBe(true);
    // A class block, blocks that call, and a parent with Parts need something of hand code.
    expect(made.hand.map((f) => f.path).sort()).toEqual(['exec/filter', 'exec/guidance/law', 'exec/guidance', 'exec'].map((x) => `icd_blocks_cases/${x}/make.hpp`).sort());
    // They are never written by the workbench. What belongs in them is shown in a generated file.
    expect(made.once).toEqual([]);
    for (const f of made.hand) expect(text(made, f.example)).toContain(`// Copy it to ${f.path}, and write there what is shown below.`);
  });

  it('a project without blocks gets none', () => {
    expect(built(sampleProject())).toMatchObject({ files: [], once: [], hand: [] });
  });

  it('a block that is left out has none', () => {
    const p = edited(functionHarness(), blockId(2), (b) => ({ ...b, ports: b.ports.map((x) => (x.name === 'gain' ? { ...x, type: undefined } : x)) }));
    expect(harnessOf(p, blockId(2), SOURCE)).toHaveProperty('leftOut');
    expect([...texts(built(p)).keys()].filter((x) => x.startsWith('icd_blocks_test/exec/scale'))).toEqual([]);
  });

  it('has one file of cases for each requirement that the block owns, with the ID in its name and in the name of the case', () => {
    const p = withBlocks();
    const owned = edited(p, BLOCK.filter, (b) => ({ ...b, lowLevel: [{ id: 'LLR-3' }, { id: 'LLR-1', title: 'Filter the altitude' }, { id: 'LLR-2' }] }));
    const cases = casesOf(owned, BLOCK.filter);
    expect(cases.map((c) => c.path)).toEqual([1, 2, 3].map((n) => `icd_blocks_cases/exec/nav_filter/LLR-${n}.hpp`));
    const made = harnessOf({ ...owned, blocks: owned.blocks!.map((b) => (b.id === BLOCK.monitor ? { ...b, ports: b.ports.map((x) => ({ ...x, rateChange: true })) } : b)) }, BLOCK.filter, SOURCE);
    if ('leftOut' in made) throw new Error(made.leftOut);
    const first = made.once.find((f) => f.path === cases[0].path)!.text;
    expect(first).toContain('// Cases of requirement LLR-1 of block exec/nav_filter: Filter the altitude');
    expect(first).toContain('{"LLR-1", {\n      }},');
    // High-level requirements are not tested at a block.
    expect(made.once.map((f) => f.path).join()).not.toContain('HLR');
  });

  it('a requirement that is added later gets a file of its own, and the others stay as they are', () => {
    const before = built(classHarness());
    const p = edited(classHarness(), blockId(2), (b) => ({ ...b, lowLevel: [...b.lowLevel!, { id: 'LLR-8' }] }));
    const after = built(p);
    const disk = new Map(texts(before));
    disk.set('icd_blocks_cases/exec/counter/LLR-7.hpp', '// filled by the team\n');
    const last = readManifest(compareFiles(before, new Map(), undefined, about).manifest.text) as Manifest;
    const run = compareFiles(after, disk, last, about);
    expect(run.write.map((f) => f.path).filter((x) => x.startsWith('icd_blocks_cases/'))).toEqual(['icd_blocks_cases/exec/counter/LLR-8.hpp']);
    expect(text(after, 'icd_blocks_test/exec/counter_test.cpp')).toContain('{"LLR-8", "", cases_LLR_8},');
    // The team's files are only asked to be there. What is in them is theirs.
    expect(run.differences.map((d) => d.path).filter((x) => x.startsWith('icd_blocks_cases/'))).toEqual(['icd_blocks_cases/exec/counter/LLR-8.hpp']);
  });

  it('never removes a file of cases, also when its requirement or its block is gone', () => {
    const before = built(classHarness());
    const disk = copied(before);
    const last = readManifest(compareFiles(before, new Map(), undefined, about).manifest.text) as Manifest;
    for (const p of [
      edited(classHarness(), blockId(2), (b) => ({ ...b, lowLevel: undefined })),
      edited(classHarness(), blockId(2), (b) => ({ ...b, name: 'tally' })),
      { ...classHarness(), blocks: classHarness().blocks!.filter((b) => b.id !== blockId(2)) },
    ]) {
      const run = compareFiles(built(p), disk, last, about);
      expect(run.remove.filter((x) => x.startsWith('icd_blocks_cases/'))).toEqual([]);
      for (const mine of ['LLR-7.hpp', 'make.hpp']) expect(run.write.map((f) => f.path)).not.toContain(`icd_blocks_cases/exec/counter/${mine}`);
    }
  });

  describe('names the files of the team that no test includes any more', () => {
    const LLR7 = 'icd_blocks_cases/exec/counter/LLR-7.hpp';
    const MAKE = 'icd_blocks_cases/exec/counter/make.hpp';
    const filled = (at: string, held: Map<string, string>) => held.set(at, held.get(at)!.replace('{"LLR-7", {\n      }}', '{"filled by the team", {step}}'));
    /** What a run and the next --check say, when `p` was written and became `next`. `lost`: without the list of the last run. */
    const after = (next: Project, { lost = false, change = (_: Map<string, string>) => {} } = {}) => {
      const before = built(classHarness());
      const first = compareFiles(before, new Map(), undefined, about);
      const disk = filled(LLR7, copied(before));
      change(disk);
      const last = readManifest(first.manifest.text) as Manifest;
      if (lost) last.once = [];
      const made = built(next);
      const run = compareFiles(made, disk, last, about);
      for (const f of run.write) disk.set(f.path, f.text);
      for (const path of run.remove) disk.delete(path);
      disk.set(run.manifest.path, run.manifest.text);
      const again = compareFiles(made, disk, readManifest(run.manifest.text) as Manifest, about);
      expect([...run.write.map((f) => f.path), ...run.remove]).not.toContain(LLR7);
      expect(again.differences.map((d) => d.path)).toEqual(again.differences.filter((d) => d.state === 'no longer used').map((d) => d.path));
      expect(run.differences.filter((d) => d.state === 'no longer used')).toEqual(again.differences);
      return Object.fromEntries(again.differences.map((d) => [d.path, d.why]));
    };
    const renamed = edited(classHarness(), blockId(2), (b) => ({ ...b, name: 'tally' }));

    it('after a block was renamed, with its ID and the file to move them to, in each run until they are gone', () => {
      const said = (path: string) => `It was for block ${blockId(2)}, which is now exec/tally. No test includes it, so nothing in it is run. Move what you need to icd_blocks_cases/exec/tally/${path}, and remove this file.`;
      expect(after(renamed)).toEqual({ [LLR7]: said('LLR-7.hpp'), [MAKE]: said('make.hpp') });
      // Also when generated.json is the one of the other side of a merge.
      expect(after(renamed, { lost: true })).toEqual({ [LLR7]: said('LLR-7.hpp'), [MAKE]: said('make.hpp') });
    });

    it('after the block or the requirement is gone, or went to another block', () => {
      expect(after({ ...classHarness(), blocks: classHarness().blocks!.filter((b) => b.id !== blockId(2)) })[LLR7])
        .toBe(`It was for block ${blockId(2)}, which is gone. No test includes it, so nothing in it is run. No other file takes its place. Remove it when you do not need it.`);
      const handed = { ...classHarness(), blocks: classHarness().blocks!.map((b) => ({ ...b, lowLevel: b.id === blockId(1) ? [{ id: 'LLR-7' }] : undefined })) };
      expect(Object.keys(after(handed))).toEqual([LLR7]);
      expect(after(handed)[LLR7]).toContain('Move what you need to icd_blocks_cases/exec/LLR-7.hpp');
      // A twin that differs only in case gives the file another name.
      const twin = edited(classHarness(), blockId(2), (b) => ({ ...b, lowLevel: [...b.lowLevel!, { id: 'llr-7' }] }));
      expect(after(twin)[LLR7]).toMatch(/Move what you need to icd_blocks_cases\/exec\/counter\/LLR-7_[0-9a-f]{6}\.hpp/);
    });

    it('when the team took the line with the ID out, but no helper of the team', () => {
      const change = (disk: Map<string, string>) => {
        disk.set(LLR7, disk.get(LLR7)!.replace(/^\/\/ For block .*\n/m, ''));
        disk.set('icd_blocks_cases/exec/common.hpp', '#pragma once\n');
      };
      const said = after(renamed, { change });
      expect(Object.keys(said)).toEqual([LLR7, MAKE]);
      expect(said[LLR7]).toContain('It does not say for which block it was.');
      expect(said[LLR7]).toContain('Move what you need to icd_blocks_cases/exec/tally/LLR-7.hpp');
    });

    it('but not those of a block that is left out: they are used again when it is mended', () => {
      const broken = edited(classHarness(), blockId(2), (b) => ({ ...b, ports: b.ports.map((x) => (x.name === 'total' ? { ...x, type: undefined } : x)) }));
      expect(built(broken).leftOut.map((x) => x.block)).toContain(blockId(2));
      expect(after(broken)).toEqual({});
      expect(after(broken, { change: (disk) => disk.set(LLR7, '// mine\n') })).toEqual({});
    });
  });

  it('names a file of cases that C++ and every system can take', () => {
    const ids = ['LLR 3/a', 'llr-1', 'LLR-1', 'make', 'CON', 'a_b', 'a-b', 'x'.repeat(300)];
    const p = edited(classHarness(), blockId(2), (b) => ({ ...b, lowLevel: ids.map((id) => ({ id })) }));
    const cases = casesOf(p, blockId(2));
    const names = cases.map((c) => c.path.slice(c.path.lastIndexOf('/') + 1));
    expect(new Set(names.map((x) => x.toLowerCase())).size).toBe(ids.length);
    for (const name of names) expect(name).toMatch(/^[A-Za-z0-9_-]{1,107}\.hpp$/);
    expect(names.map((x) => x.toLowerCase())).not.toContain('make.hpp');
    expect(names.map((x) => x.toLowerCase())).not.toContain('con.hpp');
    expect(new Set(cases.map((c) => c.cases)).size).toBe(ids.length);
    for (const c of cases) expect(c.cases).toMatch(/^cases_(?!.*__)[A-Za-z0-9_]+$/);
    // The function does not depend on the other requirements, as the file that holds it is never written again.
    const alone = casesOf(edited(classHarness(), blockId(2), (b) => ({ ...b, lowLevel: [{ id: 'LLR-1' }] })), blockId(2));
    expect(alone[0].cases).toBe(cases.find((c) => c.id === 'LLR-1')!.cases);
  });

  it('writes the files of the team, and the examples for those that it writes itself, as recorded', () => {
    const said = [functionHarness(), classHarness()].flatMap((p) => { const made = built(p); return [...made.once, ...made.files.filter((f) => made.hand.some((h) => h.example === f.path))]; }).map((f) => `=== ${f.path}\n${f.text}`).join('');
    const file = resolve('test/expected/blocks/harness-once.txt');
    if (process.env.RECORD) writeFileSync(file, said);
    expect(said).toBe(readFileSync(file, 'utf8').replaceAll('\r\n', '\n'));
  });

  it('puts one test for each harness into BUILD.bazel, with its files of cases and the hand code', () => {
    const p = edited(classHarness(), blockId(2), (b) => ({ ...b, source: { ...b.source!, target: '//src:counter' } }));
    const build = text(built(p), 'BUILD.bazel');
    expect(build).toContain('load("@rules_cc//cc:defs.bzl", "cc_library", "cc_test")');
    expect(build).toContain([
      'cc_test(',
      '    name = "exec/counter_test",',
      '    srcs = ["icd_blocks_cases/exec/counter/LLR-7.hpp", "icd_blocks_test/exec/counter_test.cpp", "icd_blocks_test/exec/counter_test.hpp", "icd_blocks_test/harness.hpp"] + glob(["icd_blocks_cases/exec/counter/make.hpp"], allow_empty = True),',
      '    includes = ["."],',
      '    target_compatible_with = [] if glob(["icd_blocks_cases/exec/counter/make.hpp"], allow_empty = True) else WAITS,',
      '    deps = ["//src:counter", ":exec/counter"],',
      ')',
    ].join('\n'));
    expect(build).toContain('name = "exec_test"');
    expect(text(built(classHarness()), 'BUILD.bazel')).toContain('# The hand code of exec/counter has no label. Until the block has one, :exec/counter_test can use only what its make.hpp holds itself.');
  });

  it('tells a test that cannot be linked that it runs nothing: of a function block without a label, and of each parent around it', () => {
    const p = functionHarness();
    const of_ = (x: Project) => [...text(built(x), 'BUILD.bazel').matchAll(/name = "([^"]+_test)",\n(?: {4}(?!name).*\n)*? {4}local_defines = \["ICD_BLOCKS_NO_HAND_CODE"\],\n {4}target_compatible_with = WAITS,/g)].map((m) => m[1]);
    expect(of_(p)).toEqual(['exec/scale_test', 'exec_test']);
    expect(text(built(p), 'BUILD.bazel')).toContain('# :exec_test is skipped until the hand code of exec/scale has a label.\ncc_test(');
    expect(built(p).noLabel).toEqual([blockId(1), blockId(2)].map((block, i) => ({ block, reason: `${['exec', 'exec/scale'][i]}: the hand code of exec/scale has no Bazel label.` })));
    const labelled = edited(p, blockId(2), (b) => ({ ...b, source: { ...b.source!, target: '//src:scale' } }));
    expect([of_(labelled), built(labelled).noLabel]).toEqual([[], []]);
    // Nothing waits there, so the file has no more than before.
    expect(text(built(labelled), 'BUILD.bazel')).not.toMatch(/WAITS|hand-code/);
    // Without BUILD.bazel a build of the team links them, and nobody here knows how.
    expect(blockFiles(p, { source: SOURCE, bazel: false }).noLabel).toEqual([]);
  });

  it('names a block as not run until its make.hpp is there, and then the generated files are still the same', () => {
    const made = built(classHarness());
    const path = 'icd_blocks_cases/exec/counter/make.hpp';
    const at = (disk: [string, string][]) => compareFiles(made, new Map(disk), undefined, { workbench: '1', source: SOURCE });
    const notRun = (disk: [string, string][]) => at(disk).notRun.map((x) => x.reason);
    const first = `exec/counter: not written yet. Copy icd_blocks_test/exec/counter_make_example.hpp to ${path}, and write there what it shows.`;
    const other = expect.stringMatching(/^exec: not written yet\./);
    expect(notRun([])).toEqual([first, other]);
    expect(notRun([[path, '// mine\n']])).toEqual([expect.stringMatching(/^exec\/counter: no case has a step yet/), other]);
    expect(at([[path, '// mine\n']]).manifest).toEqual(at([]).manifest);
    // A parent can wait for its make.hpp and for a label: it is one block.
    const both = program([
      block(1, 'exec', 'parent', []),
      block(2, 'keeps', 'code', [out('a', of('int32'))], { parent: blockId(1), source: { form: 'class' } }),
      block(3, 'adds', 'code', [out('b', of('int32'))], { parent: blockId(1), source: { form: 'function' } }),
    ]);
    const waits = compareFiles(built(both), new Map(), undefined, { workbench: '1', source: SOURCE }).notRun;
    expect(waits.map((x) => x.block).sort()).toEqual([1, 2, 3].map(blockId));
    expect(waits.find((x) => x.block === blockId(1))!.reason).toMatch(/^exec: not written yet\. .* Also, the hand code of exec\/adds has no Bazel label\.$/);
  });

  it('names a block whose files of cases hold no step, until one of them does', () => {
    const p = edited(functionHarness(), blockId(2), (b) => ({ ...b, source: { ...b.source!, target: '//src:scale' } }));
    const made = built(p);
    const notRun = (change: (x: string) => string, at = made) => compareFiles(at, new Map(made.once.map((f, i) => [f.path, i ? f.text : change(f.text)])), undefined, { workbench: '1', source: SOURCE }).notRun.map((x) => x.reason);
    const said = ['exec/scale: no case has a step yet. Write steps into the files in icd_blocks_cases/exec/scale.'];
    expect(notRun((x) => x)).toEqual(said);
    expect(notRun((x) => x.replaceAll('\n', '\r\n'))).toEqual(said);
    expect(notRun((x) => x, built(edited(p, blockId(2), (b) => ({ ...b, lowLevel: b.lowLevel!.map((r) => ({ ...r, title: 'Another title' })) }))))).toEqual(said);
    expect(notRun((x) => x.replace('", {', '", {{Inputs{}, Expected{}}'))).toEqual([]);
  });

  it('leaves the test programs out when the project or the run says so, and never loses or blames the files of the team', () => {
    const p = classHarness();
    const before = built(p);
    for (const none of [blockFiles(p, { source: SOURCE, tests: false }), built({ ...p, blockSettings: { tests: false } })]) {
      expect(none.files.map((f) => f.path).filter((x) => x.startsWith('icd_blocks_'))).toEqual([]);
      expect(none.once).toEqual([]);
      expect(text(none, 'BUILD.bazel')).not.toContain('cc_test');
      const at = (x: Parameters<typeof compareFiles>[0], disk: ReadonlyMap<string, string>, last?: Manifest) => compareFiles(x, disk, last, { workbench: '1', source: SOURCE });
      const disk = copied(before);
      const last = readManifest(at(before, disk).manifest.text) as Manifest;
      const after = at(none, disk, last);
      expect(after.remove).toContain('icd_blocks_test/harness.hpp');
      expect(after.remove.filter((x) => x.startsWith('icd_blocks_cases/'))).toEqual([]);
      expect(after.differences.filter((d) => d.path.startsWith('icd_blocks_cases/'))).toEqual([]);
      expect(after.notRun).toEqual([]);
      // They stay in the list, so that a later run with tests knows them.
      expect((readManifest(after.manifest.text) as Manifest).once).toEqual([...before.once, ...before.hand].map((f) => f.path).sort());
    }
  });

  it('gives the libraries the visibility of the settings, and never writes wrong data into the file', () => {
    const line = (bazelVisibility?: string[]) => text(built({ ...classHarness(), blockSettings: { ...(bazelVisibility && { bazelVisibility }) } }), 'BUILD.bazel').split('\n').filter((l) => /visibility/.test(l));
    for (const none of [undefined, []]) expect(line(none)).toEqual(['package(default_visibility = ["//visibility:public"])']);
    expect(line(['//src/app:__subpackages__', ':friends'])).toEqual(['package(default_visibility = ["//src/app:__subpackages__", ":friends"])']);
    for (const bad of ['//a"])\nload("//evil:x.bzl", "x")', '//a\n', 'public', 5 as unknown as string]) {
      const all = line([bad]);
      expect(all).toEqual([expect.stringMatching(/^# The visibility in the settings/), 'package(default_visibility = ["//visibility:private"])']);
      expect(all.join('')).not.toContain('evil');
    }
  });

  it('says which ports only hand on, and asks for the parts of a parent inside as one value', () => {
    const p = program([
      block(1, 'exec', 'parent', [in_('a', of('int32'))]),
      block(2, 'inner', 'parent', [in_('a', of('int32'), { from: portId(1, 1) }), out('b', of('int32'), { from: portId(2, 1) })], { parent: blockId(1) }),
      block(3, 'keeps', 'code', [in_('a', of('int32'), { from: portId(2, 1) })], { parent: blockId(2), source: { form: 'class' } }),
    ]);
    const made = built(p);
    expect(made.leftOut).toEqual([]);
    expect(text(made, 'icd_blocks_test/exec/inner_test.cpp')).toContain('out port b, which only hands on an in port');
    expect(text(made, 'icd_blocks_test/exec_make_example.hpp')).toContain('//   ::icd_blocks::exec::inner::Block::Parts inner;  // of your objects');
    expect(text(made, 'icd_blocks_test/exec/inner_make_example.hpp')).toContain('//   YourClass keeps;  // derives from ::icd_blocks::exec::inner::keeps::Block');
  });

  it('gives a test another name when a block beside has it', () => {
    const p = functionHarness();
    const twin = { ...p.blocks![1], id: blockId(3), name: 'scale_test', lowLevel: undefined, ports: p.blocks![1].ports.map((x, i) => ({ ...x, id: portId(3, i + 1) })) };
    const names = [...text(built({ ...p, blocks: [...p.blocks!, twin] }), 'BUILD.bazel').matchAll(/name = "([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(names).size).toBe(names.length);
    // Also when only what is inside that block is generated: a program cannot lie where Bazel needs a folder.
    const inside = program([
      block(1, 'exec', 'parent', []),
      block(2, 'exec_test', 'parent', [in_('a', undefined)]),
      block(3, 'one', 'code', [out('b', of('int32'))], { parent: blockId(2), source: { form: 'function' } }),
    ]);
    const all = [...text(built(inside), 'BUILD.bazel').matchAll(/name = "([^"]+)"/g)].map((m) => m[1]);
    expect(all).toContain('exec_test/one');
    expect(all.filter((x) => all.some((y) => y.startsWith(`${x}/`) && x.endsWith('_test')))).toEqual([]);
  });
});

/* ---------- The compiled program ---------- */

const CXX = process.env.CXX || 'c++';
/** On the build server a missing compiler must fail, not skip. The flags are those of GCC and Clang, so Windows is left out. */
const required = !!process.env.CI && process.platform !== 'win32';
const there = (() => { if (process.platform === 'win32') return false; try { execFileSync(CXX, ['--version'], { stdio: 'ignore' }); return true; } catch { return required; } })();
const run = promisify(execFile);
const folders: string[] = [];
afterAll(() => { for (const at of folders) rmSync(at, { recursive: true, force: true }); });

function folder(files: Iterable<[string, string]>, from?: string): string {
  const at = mkdtempSync(join(tmpdir(), 'icd-harness-'));
  folders.push(at);
  if (from) cpSync(from, at, { recursive: true });
  for (const [file, held] of files) {
    mkdirSync(dirname(join(at, file)), { recursive: true });
    writeFileSync(join(at, file), held);
  }
  return at;
}
const compile = (at: string, sources: string[]) => run(CXX, ['-std=c++17', '-Wall', '-Wextra', '-Werror', '-pedantic', '-I', '.', ...sources, '-o', 'program'], { cwd: at });
/** The exit code, what was printed, and the report. */
async function ran(at: string, args = ['--junit', 'report.xml'], env: Record<string, string> = {}) {
  const result = await run(join(at, 'program'), args, { cwd: at, env: { ...process.env, XML_OUTPUT_FILE: '', ...env } })
    .then((r) => ({ code: 0, stdout: r.stdout }), (e: { code: number; stdout: string }) => ({ code: e.code, stdout: e.stdout }));
  const report = join(at, 'report.xml');
  return { ...result, xml: existsSync(report) ? readFileSync(report, 'utf8') : '' };
}

describe.skipIf(!there)('a compiled harness', () => {
  const LLR1 = 'icd_blocks_cases/exec/scale/LLR-1.hpp';
  const held = (path: string) => readFileSync(join(FUNCTION, path), 'utf8');
  const program = async (files: [string, string][]) => {
    const at = folder(files, FUNCTION);
    await compile(at, ['main.cpp', 'hand.cpp']);
    return at;
  };

  it('fails when the body of the block is wrong, and says where', { timeout: 120_000 }, async () => {
    const at = await program([['hand.cpp', held('hand.cpp').replace('in.offsets[i] + 1', 'in.offsets[i] + (i == 1 ? 2 : 1)')]]);
    const result = await ran(at);
    expect(result.code).toBe(1);
    expect(result.stdout).toContain('FAILED   LLR-1: in range');
    expect(result.stdout).toContain('step 1, shifted[1]: got 4, expected 3');
    expect(result.xml).toContain('<failure message="step 1, shifted[1]: got 4, expected 3&#10;step 2, shifted[1]: got 2, expected 1"/>');
    expect(result.xml).toContain('failures="2"');
  });

  it('finds a body that writes to an in port through a cast', { timeout: 120_000 }, async () => {
    const result = await ran(await program([['hand.cpp', held('hand.cpp').replace('  out.active', '  const_cast<double&>(in.gain) = 9;\n  out.active')]]));
    expect(result.code).toBe(1);
    expect(result.stdout).toContain('step 1, in port gain, which the block must not change: got 9, expected 1.5');
  });

  it('compares within the tolerance, takes a NaN only when asked, and compares whole numbers and enumerations exactly', { timeout: 120_000 }, async () => {
    const cases = held(LLR1)
      .replace('out::ratio{1.333, 0.001}', 'out::ratio{1.3, 0.001}')
      .replace('out::ratio{NAN, 0.0, icd_test::nanEqual}', 'out::ratio{NAN}')
      .replace('Expected{out::level{{0, 1, types::Mode::Standby}}', 'Expected{out::level{{0, 2, types::Mode::Active}, 100.0}')
      .replace('out::ratio{-1}', 'out::ratio{INFINITY, 1e300}');
    const result = await ran(await program([[LLR1, cases]]));
    expect(result.code).toBe(1);
    expect(result.stdout).toContain('ratio: got 1.3333333333333333, expected 1.3 within 0.001');
    expect(result.stdout).toMatch(/step 1, ratio: got -?nan, expected nan/);
    // A large tolerance of the port does not reach its whole numbers and enumerations.
    expect(result.stdout).toContain('level.count: got 1, expected 2');
    expect(result.stdout).toContain('level.mode: got Standby (0), expected Active (1)');
    expect(result.stdout).toContain('step 2, ratio: got -1, expected inf within');
  });

  it('never counts a case without values as passed, and says which requirements were not tested', { timeout: 120_000 }, async () => {
    const empty = built(functionHarness()).once;
    const result = await ran(await program(empty.map((f) => [f.path, f.text] as [string, string])));
    expect(result.code).toBe(0);
    expect(result.stdout).toContain('exec/scale: 0 passed, 0 failed, 3 not run.');
    expect(result.stdout).toContain('Requirements without a result: 3 of 3: LLR 3/a, LLR-1, LLR-2.');
    expect(result.xml).toContain('tests="3" failures="0" errors="0" skipped="3"');
    expect(result.xml.match(/<skipped message="Not run: the case has no step."\/>/g)).toHaveLength(3);
  });

  it('builds before any hand code is written, runs nothing, and never says passed', { timeout: 120_000 }, async () => {
    const [f, c] = [functionHarness(), classHarness()].map((p) => ({ p, made: built(p) }));
    const all = (made: BlockFiles) => [...made.files, ...made.once].map((x) => [x.path, x.text] as [string, string]);
    const written = 'Not run: not written yet. Copy icd_blocks_test/exec/counter_make_example.hpp to icd_blocks_cases/exec/counter/make.hpp, and write there what it shows.';
    const label = 'Not run: hand code that this test needs has no Bazel label.';
    for (const [files, path, defines, said, why] of [
      [all(c.made), 'exec/counter', [], ['NOT RUN  LLR-7: Add the step while enabled'], written],
      // A block that owns no requirement.
      [all(c.made), 'exec', [], ['NOT RUN  no case'], 'Not run: not written yet.'],
      [all(f.made), 'exec/scale', ['-DICD_BLOCKS_NO_HAND_CODE'], ['NOT RUN  LLR 3/a', 'NOT RUN  LLR-1', 'NOT RUN  LLR-2'], label],
      // Both: the label comes first, as without it nothing can be linked.
      [all(c.made), 'exec/counter', ['-DICD_BLOCKS_NO_HAND_CODE'], ['NOT RUN  LLR-7'], label],
    ] as [[string, string][], string, string[], string[], string][]) {
      const at = folder(files);
      await compile(at, [`icd_blocks_test/${path}_test.cpp`, ...defines]);
      const result = await ran(at);
      expect(result.code).toBe(0);
      for (const line of said) expect(result.stdout).toContain(line);
      expect(result.stdout).toContain(why);
      expect(result.stdout).toContain(`${path}: nothing was tested.`);
      expect(result.stdout).not.toMatch(/passed/);
      expect(result.xml).toContain(`tests="${said.length}" failures="0" errors="0" skipped="${said.length}"`);
      for (const [args, env] of [[['--junit', 'report.xml', '--all-tested'], {}], [['--junit', 'report.xml'], { ICD_BLOCKS_ALL_TESTED: '1' }]] as const) {
        const asked = await ran(at, [...args], env);
        expect(asked.code).toBe(1);
        expect(asked.xml).toContain(`failures="${said.length}" errors="0" skipped="0"`);
      }
      expect((await ran(at, ['--odd'])).code).toBe(2);
    }
  });

  it('says so for a file of cases that gives none', { timeout: 120_000 }, async () => {
    const none = held(LLR1).replace(/return \{[\s\S]*\n {2}\};/, 'return {};');
    const result = await ran(await program([[LLR1, none]]));
    expect(result.xml).toContain('<skipped message="Not run: this requirement has no case."/>');
    expect(result.stdout).toContain('Requirements without a result: 3 of 3: LLR 3/a, LLR-1, LLR-2.');
  });

  it('does not compile with a file of cases that stands empty', { timeout: 120_000 }, async () => {
    await expect(compile(folder([[LLR1, '']], FUNCTION), ['main.cpp', 'hand.cpp'])).rejects.toThrow(/cases_LLR_1/);
  });

  it('writes a report that a reader of XML takes, whatever a person typed', { timeout: 120_000 }, async () => {
    const cases = held(LLR1).replace('"in range"', '"a<b & \\"c\\" \\x01 \\xff caf\\xc3\\xa9"');
    const result = await ran(await program([[LLR1, cases]]), [], { XML_OUTPUT_FILE: 'report.xml' });
    expect(result.code).toBe(0);
    expect(result.xml).toContain('name="LLR-1: a&lt;b &amp; &quot;c&quot; ? ? café"');
    expect(result.xml).toContain('<property name="requirement" value="LLR-1"/>');
  });

  it('leaves a report that says so when the program stops in the middle, and refuses an option that it does not know', { timeout: 120_000 }, async () => {
    const at = await program([['hand.cpp', `#include <cstdlib>\n${held('hand.cpp').replace('out.level.count = 1;', 'if (in.value == 2.0f) std::abort();')}`]]);
    writeFileSync(join(at, 'report.xml'), '<testsuites tests="1" failures="0"/>');
    const result = await ran(at);
    expect(result.code).not.toBe(0);
    // A report that is missing is easily not seen. This one names the case that stopped the program.
    expect(result.xml).toContain('tests="1" failures="0" errors="1" skipped="0"');
    expect(result.xml).toContain('name="LLR-1: in range"');
    expect(result.xml).toContain('<error message="The test ended in the middle');
    expect(result.stdout).toContain('NOT RUN  LLR 3/a');
    expect((await ran(at, ['--junit'])).code).toBe(2);
  });

  it('fails when the code under test ends the program as if all was well, or a file of cases does', { timeout: 120_000 }, async () => {
    for (const files of [
      [['hand.cpp', `#include <cstdlib>\n${held('hand.cpp').replace('out.level.count = 1;', 'std::exit(0);')}`]],
      [[LLR1, held(LLR1).replace('  return {', '  std::exit(0);\n  return {').replace('#include <cmath>', '#include <cmath>\n#include <cstdlib>')]],
    ] as [string, string][][]) {
      const result = await ran(await program(files));
      expect(result.code).toBe(1);
      expect(result.xml).toContain('errors="1"');
    }
  });

  it('leaves the file by which Bazel knows a program that ended too early, and removes it at the end', { timeout: 120_000 }, async () => {
    for (const [body, left] of [['', false], ['std::_Exit(0);', true]] as const) {
      const at = await program([['hand.cpp', `#include <cstdlib>\n${held('hand.cpp').replace('out.level.count = 1;', `out.level.count = 1; ${body}`)}`]]);
      await ran(at, undefined, { TEST_PREMATURE_EXIT_FILE: 'early' });
      expect(existsSync(join(at, 'early'))).toBe(left);
    }
  });

  it('counts what was not run as failed when asked, by an option or by the environment', { timeout: 120_000 }, async () => {
    const at = await program([]);
    expect((await ran(at)).code).toBe(0);
    for (const [args, env] of [[['--junit', 'report.xml', '--all-tested'], {}], [['--junit', 'report.xml'], { ICD_BLOCKS_ALL_TESTED: '1' }]] as const) {
      const result = await ran(at, [...args], env);
      expect(result.code).toBe(1);
      expect(result.stdout).toContain('exec/scale: 2 passed, 2 failed, 0 not run.');
      expect(result.xml).toContain('tests="4" failures="2" errors="0" skipped="0"');
      expect(result.xml).toContain('<failure message="Not run: the case has no step. It counts as failed, as it was asked that all is tested."/>');
    }
    expect((await ran(at, undefined, { ICD_BLOCKS_ALL_TESTED: '0' })).code).toBe(0);
    // All requirements have a result.
    const filled = held(LLR1);
    const all = await program([2, 3].map((n) => {
      const c = casesOf(functionHarness(), blockId(2)).find((x) => x.id === (n === 2 ? 'LLR-2' : 'LLR 3/a'))!;
      return [c.path, filled.replace('cases_LLR_1', c.cases)] as [string, string];
    }));
    expect((await ran(all, ['--all-tested'])).code).toBe(0);
  });

  it('gives two cases of one name two names, as a reader of the report takes them for one', { timeout: 120_000 }, async () => {
    const result = await ran(await program([[LLR1, held(LLR1).replace('"nothing in: the ratio is a NaN"', '"in range"')]]));
    expect([...result.xml.matchAll(/<testcase [^>]*name="(LLR-1[^"]*)"/g)].map((m) => m[1])).toEqual(['LLR-1: in range', 'LLR-1: in range (2)']);
  });

  it('does not compile with a struct or an array that lacks a value, and takes a whole one', { timeout: 120_000 }, async () => {
    const of_ = (level: string) => compile(folder([[LLR1, held(LLR1).replace('{3.0f, 1, types::Mode::Active}', level)]], FUNCTION), ['main.cpp', 'hand.cpp']);
    for (const short of ['{3.0f, 1}', '{{3.0f, 1}}', '{3.0f}', '{}']) await expect(of_(short), short).rejects.toThrow(/level|Near|AllMembers/);
    await of_('types::Level{3.0f, 1, types::Mode::Active}');
    const array = compile(folder([[LLR1, held(LLR1).replace('in::offsets{{1, 2, 3}}', 'in::offsets{{1, 2}}')]], FUNCTION), ['main.cpp', 'hand.cpp']);
    await expect(array).rejects.toThrow(/write every element/);
  });

  it('does not compile where the compiler may take a NaN for any number', { timeout: 120_000 }, async () => {
    const at = folder([], FUNCTION);
    await expect(run(CXX, ['-std=c++17', '-ffast-math', '-I', '.', '-c', 'main.cpp', '-o', 'main.o'], { cwd: at })).rejects.toThrow(/ffast-math/);
  });

  it('finds a class block whose init() does not bring back the start', { timeout: 120_000 }, async () => {
    const CLASS = resolve('test/cpp/cases/harness-class');
    const hand = readFileSync(join(CLASS, 'hand.hpp'), 'utf8');
    for (const [text_, code] of [[hand, 0], [hand.replace('    total_ = 0;\n', ''), 1]] as const) {
      const at = folder([['hand.hpp', text_]], CLASS);
      await compile(at, ['main.cpp']);
      const result = await ran(at);
      expect(result.code, result.stdout).toBe(code);
    }
  });

  it('asks for all members, and compares them, of existing structs, also with two records of one struct and arrays inside', { timeout: 120_000 }, async () => {
    const header = { header: 'nav.hpp', cppName: 'nav::Fix' };
    const inner = struct(1, 'Inner', [['a', of('float', { length: 2 })], ['b', of('int64')]]);
    const one = { ...struct(2, 'FixA', [['x', of('double')]]), ...header };
    const two = { ...struct(3, 'FixB', [['y', of('uint64')]]), ...header };
    const p = projectOf([
      block(1, 'exec', 'parent', []),
      block(2, 'nav', 'code', [
        in_('fix', of(typeId(2)), { optional: true }), in_('all', of(typeId(1), { length: 2 }), { optional: true }),
        out('fix_a', of(typeId(2))), out('fix_b', of(typeId(3))), out('echo', of(typeId(1), { length: 2 })),
      ], { parent: blockId(1), source: { form: 'function' }, lowLevel: [{ id: 'LLR-1' }] }),
    ], [inner, one, two]);
    const made = built(p);
    expect(made.leftOut).toEqual([]);
    const tag = /struct (Ports_\w+)/.exec(text(made, 'icd_blocks/exec/nav.hpp'))![1];
    const path = 'icd_blocks_cases/exec/nav/LLR-1.hpp';
    const step = (fix: string, all: string) => text(made, path).replace('{"LLR-1", {\n', `{"limits", {\n{Inputs{in::fix{{1.0, 2u}}, in::all{{ {{{1, 2}}, 3}, {{{4, 5}}, 6} }}}, Expected{out::fix_a{${fix}, 0.0}, out::fix_b{icd_test::unchecked}, out::echo{${all}}}},\n`);
    const files = (cases: string): [string, string][] => [
      ...made.files.map((f) => [f.path, f.text] as [string, string]),
      ['nav.hpp', '#pragma once\n#include <cstdint>\nnamespace nav { struct Fix { int hidden = 7; double x = 0; std::uint64_t y = 0; }; }\n'],
      ['hand.cpp', `#include "icd_blocks/exec/nav.hpp"\nvoid icd_blocks::exec::nav::Block::step(const In& in, const Out& out, ${tag}) { out.fix_a = in.fix; out.fix_a.y = 18446744073709551615u; out.echo = in.all; out.echo[1].b = -9223372036854775807 - 1; }\n`],
      [path, cases],
    ];
    const sources = ['icd_blocks_test/exec/nav_test.cpp', 'hand.cpp'];
    const at = folder(files(step('{1.0, 18446744073709551614u}', '{{{1, 2}}, 3}, {{{4, 5}}, 9223372036854775807}'.replace(/^(.*)$/, '{ $1 }'))));
    await compile(at, sources);
    const result = await ran(at);
    expect(result.stdout).toContain('fix_a.y: got 18446744073709551615, expected 18446744073709551614');
    expect(result.stdout).toContain('echo[1].b: got -9223372036854775808, expected 9223372036854775807');
    expect(result.stdout).toContain('Not compared: members of FixA that are not in its record');
    expect(result.xml).toContain('<property name="not-compared" value="members of FixA that are not in its record');
    await expect(compile(folder(files(step('{1.0}', '{ {{{1, 2}}, 3}, {{{4, 5}}, 6} }'))), sources)).rejects.toThrow(/fix_a|Near|AllMembers/);
    await expect(compile(folder(files(step('{1.0, 2u}', '{ {{{1, 2}}, 3}, {{{4}}, 6} }'))), sources)).rejects.toThrow(/write every element/);
  });

  it('does not compile with a case that lacks a new in port, or has the ports in an old order', { timeout: 120_000 }, async () => {
    const p = functionHarness();
    const changed = (change: (ports: SoftwareBlock['ports']) => SoftwareBlock['ports']) => {
      const made = harnessOf(edited(p, blockId(2), (b) => ({ ...b, ports: change(b.ports) })), blockId(2), SOURCE);
      if ('leftOut' in made) throw new Error(made.leftOut);
      const after = built(edited(p, blockId(2), (b) => ({ ...b, ports: change(b.ports) })));
      // The generated files are new. The hand code and the cases are as they were, but for the port tag.
      const tag = /struct (Ports_\w+)/.exec(text(after, 'icd_blocks/exec/scale.hpp'))![1];
      const files: [string, string][] = after.files.map((f) => [f.path.endsWith('scale_test.cpp') ? 'main.cpp' : f.path, f.text]);
      return compile(folder([...files, ['hand.cpp', held('hand.cpp').replace('Ports_98bcf108', tag)]], FUNCTION), ['main.cpp', 'hand.cpp']);
    };
    const added = { id: portId(2, 11), name: 'bias', place: 3, direction: 'in' as const, type: of('float') };
    await expect(changed((ports) => [...ports, added])).rejects.toThrow(/Inputs/);
    // A new out port has to be named too, if only as not looked at.
    await expect(changed((ports) => [...ports, { ...out('extra', of('bool')), id: portId(2, 11), place: 11 }])).rejects.toThrow(/Expected/);
    // Two ports of one type change places: the values would go to the wrong port.
    const twice = [...p.blocks![1].ports, { ...in_('other', of('float')), id: portId(2, 11), place: 11 }];
    await expect(changed(() => twice)).rejects.toThrow(/Inputs/);
    await expect(changed((ports) => ports.map((x) => (x.name === 'value' ? { ...x, place: 2 } : x.name === 'gain' ? { ...x, place: 1 } : x)))).rejects.toThrow(/value|gain/);
  });

  it('compiles for every type, also with ports that are called std and types', { timeout: 300_000 }, async () => {
    const p = functionProgram();
    const owned = edited(p, blockId(2), (b) => ({ ...b, lowLevel: [{ id: 'LLR-1' }] }));
    for (const [program_, id, from, make] of [
      [owned, blockId(2), 'block-function', ''],
      [classProgram(), blockId(2), 'block-class', 'inline auto make() { return Filter{}; }'],
    ] as const) {
      const made = harnessFiles(program_, id);
      const path = blockPath(program_, id).join('/');
      const filled = make ? [[`icd_blocks_cases/${path}/make.hpp`, `#pragma once\n#include "icd_blocks_test/${path}_test.hpp"\n#include "icd_blocks/${path}/calls.hpp"\nnamespace icd_blocks_cases::${path.replaceAll('/', '::')}::icd_case {\nstruct Filter final : ::icd_blocks::${path.replaceAll('/', '::')}::Block, ::icd_blocks::${path.replaceAll('/', '::')}::calls::Call_read_clock {\n  void init() override {}\n  void step(const In&, const Out&, ${/struct (Ports_\w+)/.exec(made.files[`icd_blocks/${path}.hpp`])![1]}) override {}\n  bool read_clock(const std::uint32_t&, std::uint64_t&) override { return true; }\n};\n${make}\n}\n`] as [string, string]] : [];
      const at = folder([...Object.entries(made.written), ...Object.entries(made.files), ...filled], resolve('test/cpp/cases', from));
      await run(CXX, ['-std=c++17', '-Wall', '-Wextra', '-Werror', '-pedantic', '-I', '.', '-c', 'main.cpp', '-o', 'main.o'], { cwd: at });
    }
  });

  it('runs parents with Parts, calls, a chart and a logic block, with the objects of the hand code', { timeout: 300_000 }, async () => {
    const p = edited(callingProgram(), blockId(1), (b) => ({ ...b, lowLevel: [{ id: 'LLR-20' }] }));
    const made = built(p);
    const space = (path: string) => `namespace icd_blocks_cases::${path.replaceAll('/', '::')}::icd_case {`;
    const make = (path: string, body: string): [string, string] => [
      `icd_blocks_cases/${path}/make.hpp`,
      `#pragma once\n#include "hand.hpp"\n#include "icd_blocks_test/${path}_test.hpp"\n${space(path)}\n${body}\n}\n`,
    ];
    const clock = 'struct Clock final : ::icd_blocks::exec::filter::calls::Call_read_clock {\n  std::int32_t read_clock(const std::int32_t& offset) override { return offset; }\n};\nstruct Calls { Clock read_clock; };';
    // What block-calls prints for its first four steps.
    const steps = [[20, false, false], [40, false, false], [60, false, false], [80, false, true]]
      .map(([altitude, alarm, active]) => `{Inputs{in::altitude{${altitude}}}, Expected{out::alarm{${alarm}}, out::active{${active}}}},`).join('\n');
    const files: [string, string][] = [
      ...made.files.map((f) => [f.path, f.text] as [string, string]),
      make('exec/filter', 'inline auto make() { return Filter{}; }'),
      make('exec/guidance', clock),
      make('exec/guidance/law', clock),
      make('exec', 'struct Objects {\n  Filter filter;\n  ::icd_blocks::exec::Block::Parts parts() { return {filter, filter}; }\n};'),
      ['icd_blocks_cases/exec/LLR-20.hpp', `#pragma once\n#include "icd_blocks_test/exec_test.hpp"\n${space('exec')}\ninline std::vector<Case> cases_LLR_20() {\n  return {{"four steps", {\n${steps}\n  }}, {"again, after init()", {\n${steps}\n  }}};\n}\n}\n`],
      ['step.cpp', '#include <cstdint>\nstd::int32_t step_now = 0;\n'],
    ];
    const at = folder(files);
    for (const file of ['hand.hpp', 'hand.cpp']) cpSync(join(CALLS, file), join(at, file));
    writeFileSync(join(at, 'hand.cpp'), readFileSync(join(at, 'hand.cpp'), 'utf8').replace('std::int32_t step_now = 0;\n', ''));
    const library = [...made.files.map((f) => f.path).filter((x) => x.startsWith('icd_blocks/') && x.endsWith('.cpp')), 'hand.cpp', 'step.cpp'];
    // One after the other, so that the test does not take all cores.
    for (const path of ['exec', 'exec/filter', 'exec/guidance', 'exec/guidance/law', 'exec/guidance/limit', 'exec/modes', 'exec/monitor']) {
      await compile(at, [`icd_blocks_test/${path}_test.cpp`, ...library]);
      const result = await ran(at);
      expect({ path, code: result.code }).toEqual({ path, code: 0 });
      // Only the root owns a requirement. The others say that they tested nothing.
      if (path === 'exec') expect(result.stdout).toContain('exec: 2 passed, 0 failed, 0 not run.');
      else {
        expect(result.stdout).toContain(`${path}: 0 passed, 0 failed, 1 not run.`);
        expect(result.xml).toContain('<skipped message="Not run: this block owns no low-level requirement, so it has no case."/>');
      }
    }
  });
});
