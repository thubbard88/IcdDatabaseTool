import type { Project, SoftwareBlock } from '../../model/types';
import { blockById, blockPath, blocksOf, childrenOf } from '../find';
import { visibilityRefusal } from '../sources';
import { NO_HAND_CODE, type HandFile } from './harness';
import { commentLine } from './types';

/**
 * BUILD.bazel for the generated files (section 6 of docs/design/software-blocks.md): one library for the types, one for each
 * block and one for each calls.hpp, and one test for each harness. What a library needs follows from what its files include, so it cannot fall behind.
 */

type Text = { path: string; text: string };
const text = (x: string): string => JSON.stringify(x);
const list = (all: readonly string[]): string => `[${all.map(text).join(', ')}]`;
/** The target that a generated file belongs to: its path below icd_blocks, without the ending. */
const targetOf = (path: string): string => path.slice('icd_blocks/'.length).replace(/\.[ch]pp$/, '');
/** Bazel refuses a label that stands in a list twice, also as `//src/nav` and `//src/nav:nav`. */
const fullLabel = (x: string): string => x.replace(/^([^:]*\/\/(?:[^:]*\/)?([^:/]+))$/, '$1:$2');
const labels = (all: readonly string[]): string[] => [...new Map(sorted(all).map((x) => [fullLabel(x), x])).values()].sort();
const sorted = (all: Iterable<string>): string[] => [...new Set(all)].sort();

/**
 * The function blocks without a label that the test of this block needs: itself, or those inside it. The calling code names
 * their step, so without their library the test cannot be linked. A class comes through make.hpp, which the team writes.
 */
export function withoutLabel(p: Project, block: SoftwareBlock): SoftwareBlock[] {
  const found: SoftwareBlock[] = [];
  const seen = new Set<string>();
  for (const left = [block]; left.length;) {
    const b = left.pop()!;
    if (seen.has(b.id)) continue;
    seen.add(b.id);
    if (b.kind === 'code' && b.source?.form !== 'class' && !b.source?.target) found.push(b);
    if (b.kind === 'parent') left.push(...childrenOf(p, b.id));
  }
  return found.sort((a, b) => (a.id < b.id ? -1 : 1));
}

/** Who may use the libraries. Wrong data, as after a merge in Git, never becomes text of this file. */
function visibility(p: Project): string[] {
  const set = p.blockSettings?.bazelVisibility;
  if (!set?.length) return ['package(default_visibility = ["//visibility:public"])'];
  if (visibilityRefusal(set) !== undefined) return ['# The visibility in the settings of the project is not a list of Bazel labels, so nobody else may use these.', 'package(default_visibility = ["//visibility:private"])'];
  return [`package(default_visibility = ${list(set)})`];
}

/**
 * Bazel knows a third word beside PASSED and FAILED: SKIPPED, for a test that no platform at hand fits. A test that cannot run
 * yet asks for something that no platform has, so nobody counts it. Where all has to be tested it is built, and fails. A block
 * is a C++ name, so no target of a block has a "-".
 */
const WAITS = [
  '# A test that waits for hand code is SKIPPED, not PASSED. With --test_env=ICD_BLOCKS_ALL_TESTED=1 it runs, and fails.',
  'constraint_setting(name = "hand-code")', '',
  'constraint_value(', '    name = "hand-code-is-written",', '    constraint_setting = ":hand-code",', ')', '',
  'config_setting(', '    name = "all-tested",', '    values = {"test_env": "ICD_BLOCKS_ALL_TESTED=1"},', ')', '',
  'WAITS = select({', '    ":all-tested": [],', '    "//conditions:default": [":hand-code-is-written"],', '})', '',
];

export function buildFile(p: Project, files: readonly Text[], source: string, leftOut: readonly string[] = [], hand: readonly HandFile[] = []): string {
  const blocks = new Map<string, SoftwareBlock>();
  for (const b of blocksOf(p)) if (blockById(p, b.id) === b) blocks.set(blockPath(p, b.id).join('/'), b);
  const libraries = new Map<string, Text[]>();
  for (const f of files.filter((f) => f.path.startsWith('icd_blocks/'))) libraries.set(targetOf(f.path), [...(libraries.get(targetOf(f.path)) ?? []), f]);

  const rules = [...libraries].sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, own]) => {
    const block = blocks.get(name);
    const deps: string[] = [];
    const comments: string[] = [];
    for (const f of own) {
      for (const [, included] of f.text.matchAll(/^#include "(icd_blocks\/[^"]+)"$/gm)) if (targetOf(included) !== name && libraries.has(targetOf(included))) deps.push(`:${targetOf(included)}`);
    }
    if (name === 'types') {
      for (const t of p.blockTypes ?? []) if (t.target && t.header && own.some((f) => f.text.includes(`#include ${/^<.*>$/.test(t.header!) ? t.header! : `"${t.header!}"`}\n`))) deps.push(t.target);
    }
    // The hand code of the code blocks inside: it depends on their headers, and the calling code on it.
    if (block?.kind === 'parent') {
      for (const child of childrenOf(p, block.id).filter((c) => c.kind === 'code').sort((a, b) => (a.id < b.id ? -1 : 1))) {
        if (child.source?.target) deps.push(child.source.target);
        else comments.push(`# The hand code of ${commentLine(blockPath(p, child.id).join('/'))} has no label. A program that links :${name} names its library itself.`);
      }
    }
    const srcs = own.filter((f) => f.path.endsWith('.cpp')).map((f) => f.path).sort();
    return [
      ...comments.sort(),
      'cc_library(',
      `    name = ${text(name)},`,
      ...(srcs.length ? [`    srcs = ${list(srcs)},`] : []),
      `    hdrs = ${list(own.filter((f) => f.path.endsWith('.hpp')).map((f) => f.path).sort())},`,
      // The same numbers as the evaluator: no multiplication and addition joined into one operation.
      ...(block?.kind === 'chart' || block?.kind === 'logic' ? ['    copts = ["-ffp-contract=off"],'] : []),
      '    includes = ["."],',
      ...(deps.length ? [`    deps = ${list(labels(deps))},`] : []),
      ')',
    ].join('\n');
  });

  /** The test of each harness. Its files of cases are in `srcs`: they are those that the program includes. */
  const taken = new Set(libraries.keys());
  let waits = false;
  const tests = files.filter((f) => f.path.startsWith('icd_blocks_test/') && f.path.endsWith('.cpp')).sort((a, b) => (a.path < b.path ? -1 : 1)).map((f) => {
    const own = f.path.slice('icd_blocks_test/'.length, -'.cpp'.length);
    const of = own.slice(0, -'_test'.length);
    // A block can have the name of the test of the block beside it.
    let name = own;
    // The program of the test is a file, and where a library lies below its name, Bazel needs a folder there.
    while (taken.has(name) || [...libraries.keys()].some((x) => x.startsWith(`${name}/`))) name += '_test';
    taken.add(name);
    const header = f.path.replace(/cpp$/, 'hpp');
    const included = [...f.text.matchAll(/^#include "(icd_blocks(?:_test|_cases)\/[^"]+)"$/gm)].map((m) => m[1]);
    const block = blocks.get(of);
    const deps = [`:${of}`];
    const comments: string[] = [];
    if (block?.kind === 'code') {
      if (block.source?.target) deps.push(block.source.target);
      else if (block.source?.form === 'class') comments.push(`# The hand code of ${commentLine(of)} has no label. Until the block has one, :${name} can use only what its make.hpp holds itself.`);
    }
    const wanted = hand.find((h) => h.block === block?.id);
    const missing = block ? withoutLabel(p, block) : [];
    if (missing.length) comments.push(`# :${name} is skipped until the hand code of ${missing.map((b) => commentLine(blockPath(p, b.id).join('/'))).join(', ')} has a label.`);
    // The file is asked for when Bazel reads this one, so the test runs as soon as the team has written it.
    const there = wanted && `glob([${text(wanted.path)}], allow_empty = True)`;
    if (wanted) comments.push(`# :${name} is skipped until ${wanted.path} is there.`);
    if (missing.length || wanted) waits = true;
    return [
      ...comments,
      'cc_test(',
      `    name = ${text(name)},`,
      `    srcs = ${list(sorted([f.path, header, 'icd_blocks_test/harness.hpp', ...included.filter((x) => x !== wanted?.path)]))}${there ? ` + ${there}` : ''},`,
      '    includes = ["."],',
      ...(missing.length ? [`    local_defines = [${text(NO_HAND_CODE)}],`] : []),
      ...(missing.length ? ['    target_compatible_with = WAITS,'] : there ? [`    target_compatible_with = [] if ${there} else WAITS,`] : []),
      `    deps = ${list(labels(deps))},`,
      ')',
    ].join('\n');
  });

  return [
    `# The libraries of the generated code. Generated from ${commentLine(source)}. Do not edit.`,
    // Bazel names this file when a library is missing, so the reason stands here.
    ...leftOut.map((why) => `# ${commentLine(why)}`),
    `load("@rules_cc//cc:defs.bzl", "cc_library"${tests.length ? ', "cc_test"' : ''})`,
    '',
    ...visibility(p),
    '',
    ...(waits ? WAITS : []),
    [...rules, ...tests].join('\n\n'),
    '',
  ].join('\n');
}
