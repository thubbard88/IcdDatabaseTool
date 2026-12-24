import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { defaultTemplate, type CodeLanguage } from '../src/webview/lib/codeTemplates';
import { generateHeader, headerBanner, headerFileName, type StructMode } from '../src/webview/lib/codegen';
import { renderTemplate } from '../src/webview/lib/jinja';
import type { Project } from '../src/webview/model/types';
import { A, analogProject, B, channelB, editChannel, editReceiver, editSource } from './analogFixture';

const cc = (() => {
  // On the build server a missing compiler must fail, not skip.
  try { execFileSync('cc', ['--version'], { stdio: 'ignore' }); execFileSync('c++', ['--version'], { stdio: 'ignore' }); return true; } catch { return !!process.env.CI; }
})();
const dir = mkdtempSync(join(tmpdir(), 'icd-analog-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const header = (p: Project, bus: string, lang: CodeLanguage, mode: StructMode = 'values') => {
  const h = generateHeader(p, bus, lang, mode);
  return { h, code: headerBanner(h) + renderTemplate(defaultTemplate(lang).text, { ...h.context }) };
};
let n = 0;
/** Compiles the headers with every warning an error, runs `body` and returns what it printed. */
function run(p: Project, buses: string[], lang: CodeLanguage, mode: StructMode, body: string): string {
  const at = join(dir, String(++n));
  mkdirSync(at, { recursive: true });
  for (const bus of buses) writeFileSync(join(at, headerFileName(bus, lang)), header(p, bus, lang, mode).code);
  const unit = join(at, lang === 'c' ? 'use.c' : 'use.cpp');
  // Included twice, to show that it may be.
  writeFileSync(unit, `#include <stdio.h>\n${buses.map((b) => `#include "${headerFileName(b, lang)}"\n`.repeat(2)).join('')}int main(void) {\n${body}\nreturn 0;\n}\n`);
  execFileSync(lang === 'c' ? 'cc' : 'c++', [lang === 'c' ? '-std=c11' : '-std=c++17', '-Wall', '-Wextra', '-Werror', '-pedantic', unit, '-o', join(at, 'use')], { stdio: 'pipe' });
  return execFileSync(join(at, 'use')).toString();
}
const print = (format: string, xs: string[]) => xs.map((x) => `printf("${format} ", ${x});`).join('\n');

describe('header of an analog link', () => {
  const p = analogProject();
  for (const lang of ['c', 'cpp'] as const) for (const mode of ['values', 'raw'] as const) {
    it.skipIf(!cc)(`compiles as ${lang}, ${mode}, and returns the figures of both examples`, () => {
      const input = lang === 'c' ? 'ANA_SPL_left_surface_sensor_ain_' : 'icd::ana_spl::left_surface_sensor_ain::';
      const output = lang === 'c' ? 'ANA_TRIM_pitch_trim_rate_cmd_aout_from_eng' : 'icd::ana_trim::pitch_trim_rate_cmd_aout::fromEng';
      const type = lang === 'c' ? ['ANA_SPL_SurfaceSense_Left_t', 'ANA_TRIM_PitchTrim_Cmd_t'] : ['icd::ana_spl::SurfaceSense_Left', 'icd::ana_trim::PitchTrim_Cmd'];
      const [toEng, inRange] = lang === 'c' ? ['to_eng', 'in_range'] : ['toEng', 'inRange'];
      const out = run(p, ['ANA-SPL', 'ANA-TRIM'], lang, mode, [
        `${type[0]} a; ${type[1]} b; a.left_surface_sensor_ain = 0; b.pitch_trim_rate_cmd_aout = 0; (void)a; (void)b;`,
        `printf("%d %d | ", (int)sizeof(a.left_surface_sensor_ain), (int)sizeof(b.pitch_trim_rate_cmd_aout));`,
        print('%.4f', [0, 410, 2048, 3686, 4095].map((x) => `${input}${toEng}(${x})`)),
        print('%d', [204, 205, 3891, 3892].map((x) => `(int)${input}${inRange}(${x})`)),
        print('%d', ['2.0', '0.5', '0.0', '-0.5', '-2.0', '2.5', '-9.0', '1e300'].map((x) => `(int)${output}(${x})`)),
      ].join('\n'));
      const size = mode === 'raw' ? 2 : 8;
      expect(out.trim()).toBe(`${size} ${size} | -37.5000 -29.9927 0.0000 29.9927 37.4817 0 1 1 0 1638 410 0 -410 -1638 1638 -1638 1638`);
      expect(header(p, 'ANA-SPL', lang, mode).h.ready).toBe(true);
    });
  }
  it.skipIf(!cc)('compiles for every width and coding, with and without thresholds', () => {
    for (const lang of ['c', 'cpp'] as const) for (const coding of ['unsigned', 'twos-complement'] as const) for (const bits of [8, 16, 24, 32]) for (const thresholds of [{}, { invalidBelow: undefined, invalidAbove: undefined }]) {
      const q = editReceiver(editSource(p, B, { converter: { bits, coding }, clamp: false }), A, { converter: { bits, coding }, ...thresholds });
      const output = lang === 'c' ? 'ANA_TRIM_pitch_trim_rate_cmd_aout_from_eng' : 'icd::ana_trim::pitch_trim_rate_cmd_aout::fromEng';
      const top = (coding === 'unsigned' ? 2 ** bits : 2 ** (bits - 1)) - 1;
      expect(run(q, ['ANA-SPL', 'ANA-TRIM'], lang, 'raw', `printf("%.0f %.0f", (double)${output}(1e9), (double)${output}(-1e9));`)).toBe(`${top} ${coding === 'unsigned' ? 0 : -top - 1}`);
    }
  }, 60_000);
  it('without the clamp an output goes to the end of its range', () => {
    const [end] = generateHeader(editSource(p, B, { clamp: false }), 'ANA-TRIM', 'c', 'raw').context.analog[0].ends;
    expect([end.limit_min, end.limit_max]).toEqual(['(-2048)', '2047']);
  });
  it('leaves out a channel with no bits, range or scaling, and says so at the top', () => {
    for (const [q, why] of [[editReceiver(p, A, { converter: undefined }), 'bits'], [editReceiver(p, A, { range: undefined }), 'range'], [editChannel(p, A, (c) => { const { scaling: _s, ...rest } = c; return rest; }), 'scaling']] as const) {
      const { h, code } = header(q, 'ANA-SPL', 'c');
      expect(h.definitions).toMatchObject([{ state: 'omitted', frameId: A }]);
      expect(code).toMatch(/^\/\*\n \* INCOMPLETE\. NOT FOR INTEGRATION\./);
      expect(code).toContain(why);
      expect(h.context.analog).toEqual([]);
    }
  });
  it('blocks bad names and names used twice, and names each input when there are several', () => {
    expect(header(editChannel(p, B, (c) => ({ ...c, code: { name: 'int' } })), 'ANA-TRIM', 'c').h.definitions[0]).toMatchObject({ state: 'blocked', notes: ['int cannot be used as a name in code.'] });
    const twice = { ...p, realizations: p.realizations.map((r) => (r.id === 'ICD-PHY-0309' ? { ...r, channels: [channelB(), { ...channelB(), id: 'NEW' }] } : r)) };
    expect(header(twice, 'ANA-TRIM', 'c').h.definitions[1]).toMatchObject({ state: 'blocked' });
    const two = editChannel(p, A, (c) => ({ ...c, receivers: [...c.receivers, { ...c.receivers[0], device: 'FCC-B' }] }));
    expect(header(two, 'ANA-SPL', 'c').h.context.analog[0].ends.map((e) => e.name)).toEqual(['left_surface_sensor_dcu_ain', 'left_surface_sensor_fcc_b_ain']);
  });
  it('leaves example realizations out', () => {
    const q = { ...p, realizations: p.realizations.map((r) => (r.id === 'ICD-PHY-0308' ? { ...r, example: true } : r)) };
    expect(header(q, 'ANA-SPL', 'c').h.context.analog).toEqual([]);
  });
});
