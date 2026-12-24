import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { busNamespace } from '../../src/webview/lib/codegen';
import type { CodecOptions } from '../../src/webview/lib/codec/cCodec';
import type { Codec } from '../../src/webview/lib/codec/codecFiles';
import { mayBeInvalid, type WireField } from '../../src/webview/lib/codec/wireFrames';
import { vectorsOf, type Values, type Vector } from '../../src/webview/lib/codec/vectors';

/** Builds and runs generated codecs with every C and C++ compiler that is there. */

const version = (cc: string) => { try { return execFileSync(cc, ['--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return undefined; } };
const found = [['cc', 'c++'], ['gcc', 'g++'], ['clang', 'clang++']].map(([c, cpp]) => ({ c, cpp, is: version(c)?.replace(/^\S+/, ''), both: version(cpp) }));
const SANITIZE = ['-fsanitize=address,undefined', '-fno-sanitize-recover=all'];
/** Whether programs can be run with checks for memory errors and undefined behaviour. Compilers on Windows often lack the libraries. */
function sanitizes(cc: string): boolean {
  if (process.platform !== 'win32') return true;
  const at = mkdtempSync(join(tmpdir(), 'icd-codec-try-'));
  try {
    writeFileSync(join(at, 'a.c'), 'int main(void) { return 0; }\n');
    execFileSync(cc, [...SANITIZE, '-o', join(at, 'a.exe'), join(at, 'a.c')], { stdio: 'ignore' });
    execFileSync(join(at, 'a.exe'), { stdio: 'ignore' });
    return true;
  } catch { return false; } finally { rmSync(at, { recursive: true, force: true }); }
}
export const compilers = found.filter((x, i) => x.is && x.both && found.findIndex((y) => y.is === x.is) === i).map((x) => ({ ...x, sanitize: sanitizes(x.c) ? SANITIZE : [] }));
// On the build server a missing compiler must fail, not skip.
if (!compilers.length && process.env.CI) throw new Error('There is no C and C++ compiler.');

const WARNINGS = ['-Wall', '-Wextra', '-Wpedantic', '-Wconversion', '-Wshadow', '-Werror'];
export const LANGUAGES = [['c', '-std=c99'], ['cpp', '-std=c++11'], ['cpp', '-std=c++20']] as const;

let dir: string | undefined;
let count = 0;
export function folder(): string {
  dir ??= mkdtempSync(join(tmpdir(), 'icd-codec-'));
  const made = join(dir, String(count++));
  mkdirSync(made);
  return made;
}
export const cleanup = () => dir;

const run = promisify(execFile);
/**
 * The same as `build` for a large program, beside each other. The program is compiled once by each compiler, as C, and linked
 * with the codec in every language, which has the names of C in each.
 */
export async function buildOnce(codec: Codec, main: string): Promise<string[]> {
  const at = folder();
  for (const f of codec.files) writeFileSync(join(at, f.name), f.text);
  const source = codec.files.find((f) => f.name.endsWith('.c'))!.name;
  writeFileSync(join(at, 'main.c'), `#include "${source.replace(/c$/, 'h')}"\n${main}`);
  return (await Promise.all(compilers.map(async (cc, n) => {
    const object = join(at, `main${n}.o`);
    const program = run(cc.c, ['-std=c99', '-O0', ...WARNINGS, ...cc.sanitize.filter((x) => x.includes('address')).map(() => '-fsanitize=address'), '-c', '-o', object, join(at, 'main.c')]);
    return Promise.all(LANGUAGES.map(async ([lang, std], i) => {
      const exe = join(at, `run${n}${i}.exe`);
      const tool = lang === 'c' ? cc.c : cc.cpp;
      await Promise.all([program, run(tool, ['-x', lang === 'c' ? 'c' : 'c++', std, '-O2', ...WARNINGS, ...cc.sanitize, '-c', '-o', `${exe}.o`, join(at, source)])]);
      await run(tool, [...cc.sanitize, '-o', exe, `${exe}.o`, object]);
      return (await run(exe, [])).stdout.replace(/\r/g, '');
    }));
  }))).flat();
}

/** Compiles as C and as C++ and runs it. Returns what it printed each time. */
export function build(codec: Codec, main: string, flags: string[] = []): string[] {
  const at = folder();
  for (const f of codec.files) writeFileSync(join(at, f.name), f.text);
  const source = codec.files.find((f) => f.name.endsWith('.c'))!.name;
  writeFileSync(join(at, 'main.c'), `#include "${source.replace(/c$/, 'h')}"\n#include "${source.replace(/c$/, 'h')}"\n${main}`);
  return compilers.flatMap((cc, n) => LANGUAGES.map(([lang, std], i) => {
    const exe = join(at, `run${n}${i}.exe`);
    const [tool, language] = lang === 'c' ? [cc.c, ['-x', 'c', std]] : [cc.cpp, ['-x', 'c++', std]];
    const compile = (args: string[]) => execFileSync(tool, args, { stdio: 'pipe' });
    compile([...language, '-O2', ...WARNINGS, ...cc.sanitize, ...flags, '-c', '-o', `${exe}.o`, join(at, source)]);
    // The runner is large, and only has to find out: without optimization it compiles in a fraction of the time.
    compile([...language, '-O0', ...WARNINGS, ...cc.sanitize.filter((x) => x.includes('address')).map(() => '-fsanitize=address'), ...flags, '-c', '-o', `${exe}m.o`, join(at, 'main.c')]);
    compile([...cc.sanitize, '-o', exe, `${exe}.o`, `${exe}m.o`]);
    return execFileSync(exe, { encoding: 'utf8', stdio: 'pipe' }).replace(/\r/g, '');
  }));
}

function literal(f: WireField, v: number | bigint | boolean): string {
  if (typeof v === 'boolean') return String(v);
  if (typeof v === 'bigint') {
    if (f.value.type.startsWith('u') || f.raw.type.startsWith('u') && f.value.kind === 'enum') return `UINT64_C(${v})`;
    return v === -(2n ** 63n) ? '(-INT64_C(9223372036854775807) - 1)' : v < 0n ? `-INT64_C(${-v})` : `INT64_C(${v})`;
  }
  if (!Number.isFinite(v)) return Number.isNaN(v) ? 'NAN' : v < 0 ? '-INFINITY' : 'INFINITY';
  if (Object.is(v, -0)) return '-0.0';
  return /[.e]/.test(String(v)) ? String(v) : `${v}.0`;
}

/** A program that runs every vector, with buffers of exactly the right size so that one byte too many is noticed. */
export function runner(codec: Codec, options: CodecOptions, vectors: (f: Codec['wire']['frames'][number]) => Vector[] = (f) => vectorsOf(f, options)): string {
  const out: string[] = [];
  let checks = 0;
  for (const f of codec.wire.frames) {
    const name = `icd_${busNamespace(codec.wire.bus)}_${f.name}`;
    const word = f.protocol === 'ARINC 429';
    const members = (v: Values) => f.fields.flatMap((x) => [{ m: x.name, x, v: v[x.name] }, ...(mayBeInvalid(x) ? [{ m: `${x.name}_valid`, x, v: v[`${x.name}_valid`] }] : [])]);
    const cast = (x: WireField, m: string) => (m.endsWith('_valid') || x.value.kind === 'bool' ? '' : x.value.kind === 'enum' ? `(icd_${busNamespace(codec.wire.bus)}_${x.value.type}_enum_t)` : x.value.kind === 'real' ? `(${x.value.type})` : `(${x.value.type.startsWith('u') ? 'uint' : 'int'}${x.value.type.slice(1)}_t)`);
    vectors(f).forEach((v) => {
      const id = `"${f.name}: ${v.name.replace(/"/g, '')}"`;
      const n = v.data?.length ?? f.bytes;
      const wordText = (data: number[]) => `UINT32_C(0x${[...data].reverse().map((b) => b.toString(16).padStart(2, '0')).join('')})`;
      if (v.encode) {
        checks++;
        out.push(`{ ${name}_eng_t e; uint16_t at = 77; icd_wire_status_t s;`, ...members(v.values!).map(({ m, x, v: value }) => `e.${m} = ${cast(x, m)}${literal(x, value)};`));
        const want = `expect(s == ICD_WIRE_${v.encode.status} && at == ${v.encode.field ?? 'ICD_WIRE_NO_FIELD'}, "encode", ${id}, (int)s, (int)at);`;
        if (word) out.push(`uint32_t w = 0xA5A5A5A5u; s = ${name}_encode(&e, &w, &at); ${want}`, `expect(w == ${v.encode.data ? wordText(v.encode.data) : '0xA5A5A5A5u'}, "word", ${id}, (int)(w >> 16), (int)(w & 0xFFFFu)); }`);
        else out.push(
          `uint8_t *d = (uint8_t *)malloc(${f.bytes}); memset(d, 0xA5, ${f.bytes}); s = ${name}_encode(&e, d, ${f.bytes}, &at); ${want}`,
          `{ static const uint8_t want[] = { ${(v.encode.data ?? Array(f.bytes).fill(0xa5)).join(', ')} }; for (int i = 0; i < ${f.bytes}; i++) expect(d[i] == want[i], "byte", ${id}, i, d[i]); } free(d); }`,
        );
      }
      if (v.decode) {
        checks++;
        out.push(`{ ${name}_eng_t e, before; uint16_t at = 77; icd_wire_status_t s; memset(&e, 0, sizeof e); memset(&before, 0, sizeof before);`);
        if (word) out.push(`s = ${name}_decode(${wordText(v.data!)}, &e, &at);`);
        else out.push(`{ uint8_t *d = (uint8_t *)malloc(${n || 1}); static const uint8_t in[] = { ${v.data!.join(', ') || 0} }; memcpy(d, in, ${n}); s = ${name}_decode(d, ${n}, &e, &at); free(d); }`);
        out.push(`expect(s == ICD_WIRE_${v.decode.status} && at == ${v.decode.field ?? 'ICD_WIRE_NO_FIELD'}, "decode", ${id}, (int)s, (int)at);`);
        out.push(...(v.decode.values ? members(v.decode.values).map(({ m, x, v: value }) => `expect(e.${m} == ${cast(x, m)}${literal(x, value)}, "${m}", ${id}, 0, 0);`) : [`expect(memcmp(&e, &before, sizeof e) == 0, "left alone", ${id}, 0, 0);`]), '}');
      }
    });
  }
  // In pieces, because one function with thousands of blocks takes a compiler very long.
  const parts: string[][] = [[]];
  for (const block of out.join('\n').split(/\n(?=\{ icd_)/)) { if (parts[parts.length - 1].length >= 60) parts.push([]); parts[parts.length - 1].push(block); }
  return `#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
static int bad = 0;
static void expect(int ok, const char *what, const char *id, int a, int b) { if (!ok) { bad++; printf("%s, %s: %d %d\\n", id, what, a, b); } }
${parts.map((x, i) => `static void part${i}(void) {\n${x.join('\n')}\n}`).join('\n')}
int main(void) { ${parts.map((_, i) => `part${i}();`).join(' ')} printf("${checks} checked, %d wrong\\n", bad); return 0; }
`;
}
