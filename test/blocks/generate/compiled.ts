import { execFile, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

/** Asks the compiler about many programs in one run: whether each of them compiles. For the tests of names. */

const CXX = process.env.CXX || 'c++';
/** As in run.test.ts: on the build server a missing compiler must fail, not skip. */
const required = !!process.env.CI && process.platform !== 'win32';
export const version = (() => { if (process.platform === 'win32') return undefined; try { return execFileSync(CXX, ['--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return required ? '' : undefined; } })();

/** The system headers that generated files include. */
export const STANDARD = ['<array>', '<cstddef>', '<cstdint>', '<type_traits>'].map((h) => `#include ${h}`).join('\n');

/** The macros without parameters that these headers bring in, as the compiler at hand says. */
export const macrosHere = (): string[] => {
  const said = execFileSync(CXX, ['-std=c++17', '-dM', '-E', '-x', 'c++', '-'], { input: `${STANDARD}\n`, encoding: 'utf8', maxBuffer: 1 << 26 });
  return [...said.matchAll(/^#define (\w+)(?= |$)/gm)].map((m) => m[1]).sort();
};

/** Generated files as one text, each header once and before its first use, without the system headers. */
export function asOneText(files: Record<string, string>): string {
  const done = new Set<string>();
  const put = (file: string): string => {
    if (done.has(file)) return '';
    done.add(file);
    return files[file].split('\n').map((line) => {
      const other = /^#include "(.*)"/.exec(line)?.[1];
      return other ? put(other) : line.startsWith('#') ? '' : line;
    }).join('\n');
  };
  return Object.keys(files).filter((f) => f.endsWith('.cpp') || f.endsWith('.hpp')).sort().map(put).join('\n');
}

/** The places in the list of the texts that the compiler refuses. Each stands in a namespace of its own, and its number is its file name. */
export async function refusedPrograms(texts: readonly string[]): Promise<Set<number>> {
  const at = mkdtempSync(join(tmpdir(), 'icd-names-'));
  try {
    writeFileSync(join(at, 'all.cpp'), `${STANDARD}\n${texts.map((text, i) => `#line 1 "program${i}."\nnamespace own_${i} {\n${text.replaceAll(/(?<!\w)::icd_blocks\b/g, `::own_${i}::icd_blocks`)}\n}\n`).join('')}`);
    const flags = ['-std=c++17', '-Wall', '-Wextra', '-pedantic', '-Werror', '-fsyntax-only', ...(/clang/i.test(version!) ? ['-ferror-limit=0', '-Wno-unused-private-field'] : ['-fmax-errors=0'])];
    const said = await promisify(execFile)(CXX, [...flags, join(at, 'all.cpp')], { maxBuffer: 1 << 28 }).then(() => '', (error: { stderr?: string }) => error.stderr || String(error));
    const found = new Set([...said.matchAll(/program(\d+)\.:\d+:\d+: (?:fatal )?error/g)].map((m) => Number(m[1])));
    if (said && !found.size) throw new Error(said.slice(0, 2000));
    return found;
  } finally {
    rmSync(at, { recursive: true, force: true });
  }
}
