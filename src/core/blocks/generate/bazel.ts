import type { Project, SoftwareBlock } from '../../model/types';
import { blockById, blockPath, blocksOf, childrenOf } from '../find';
import { commentLine } from './types';

/**
 * BUILD.bazel for the generated files (section 6 of docs/design/software-blocks.md): one library for the types, one for each
 * block and one for each calls.hpp. What a library needs follows from what its files include, so it cannot fall behind.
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

export function buildFile(p: Project, files: readonly Text[], source: string, leftOut: readonly string[] = []): string {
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

  return [
    `# The libraries of the generated code. Generated from ${commentLine(source)}. Do not edit.`,
    // Bazel names this file when a library is missing, so the reason stands here.
    ...leftOut.map((why) => `# ${commentLine(why)}`),
    'load("@rules_cc//cc:defs.bzl", "cc_library")',
    '',
    'package(default_visibility = ["//visibility:public"])',
    '',
    rules.join('\n\n'),
    '',
  ].join('\n');
}
