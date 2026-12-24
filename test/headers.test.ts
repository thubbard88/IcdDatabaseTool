import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { applyAssignment, proposeAssignment } from '../src/webview/lib/autoAssign';
import { busIdent, generateHeader, headerBanner, headerFileName, type StructMode } from '../src/webview/lib/codegen';
import { defaultTemplate, type CodeLanguage } from '../src/webview/lib/codeTemplates';
import { setFrame } from '../src/webview/lib/frames';
import { renderTemplate } from '../src/webview/lib/jinja';
import { sampleProject } from '../src/webview/model/sample';
import type { CodeField, Project } from '../src/webview/model/types';

const AIR = 'ICD-MSG-0142';
/** Only the air data message, auto-assigned: three CAN frames and five labels. */
function assigned(): Project {
  const p = sampleProject();
  const q = applyAssignment(p, proposeAssignment(p, AIR, { replace: true }));
  return { ...q, realizations: q.realizations.filter((r) => r.messageId === AIR && !r.example) };
}
const complete = () => ['0x18F', '0x190', '0x191'].reduce((p, address, i) => setFrame(p, `ICD-PHY-0301-F${i + 1}`, { address }), assigned());
const text = (p: Project, bus: string, lang: CodeLanguage, mode: StructMode, examples = false) => {
  const h = generateHeader(p, bus, lang, mode, { examples });
  return { h, code: headerBanner(h) + renderTemplate(defaultTemplate(lang).text, { ...h.context }) };
};
const why = (p: Project, bus = 'CAN-A', lang: CodeLanguage = 'c') => generateHeader(p, bus, lang, 'values').definitions.filter((d) => d.state === 'blocked').flatMap((d) => d.notes).join(' ');

const cc = (() => {
  // On the build server a missing compiler must fail, not skip.
  try { execFileSync('cc', ['--version'], { stdio: 'ignore' }); execFileSync('c++', ['--version'], { stdio: 'ignore' }); return true; } catch { return !!process.env.CI; }
})();
const dir = mkdtempSync(join(tmpdir(), 'icd-headers-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function compile(p: Project, bus: string, lang: CodeLanguage, mode: StructMode) {
  const { h, code } = text(p, bus, lang, mode);
  const file = `${mode}_${headerFileName(bus, lang)}`;
  writeFileSync(join(dir, file), code);
  const id = busIdent(bus);
  // Uses every ID and every type the header declares.
  const uses = h.context.messages.map((m, i) => (lang === 'c'
    ? `unsigned long id${i} = ${id}_${m.name.toUpperCase()}_ID; ${id}_${m.name}_t m${i}; unsigned long s${i} = sizeof(((${id}_${m.name}_t *)0)->${m.fields[0].name});`
    : `unsigned long id${i} = icd::${id.toLowerCase()}::${m.name}::kId; icd::${id.toLowerCase()}::${m.name} m${i};`));
  uses.push(...h.context.enums.map((e, i) => (lang === 'c' ? `${id}_${e.name}_t e${i};` : `icd::${id.toLowerCase()}::${e.name} e${i};`)));
  const unit = join(dir, `${mode}_use.${lang === 'c' ? 'c' : 'cpp'}`);
  writeFileSync(unit, `#include "${file}"\n#include "${file}"\n${uses.join('\n')}\n`);
  execFileSync(lang === 'c' ? 'cc' : 'c++', [lang === 'c' ? '-std=c11' : '-std=c++17', '-Wall', '-Wextra', '-Werror', '-pedantic', '-fsyntax-only', unit], { stdio: 'pipe' });
  return h;
}

describe('complete headers', () => {
  const p = complete();
  for (const bus of ['CAN-A', 'A429-TX3']) for (const lang of ['c', 'cpp'] as const) for (const mode of ['values', 'raw'] as const) {
    it.skipIf(!cc)(`${bus} compiles as ${lang}, ${mode}`, () => {
      const h = compile(p, bus, lang, mode);
      expect(h.ready).toBe(true);
      expect(headerBanner(h)).toBe('');
      expect(h.context.messages).toHaveLength(bus === 'CAN-A' ? 3 : 5);
    });
  }
  it('has a structure for every signal, whichever frame it is in', () => {
    const names = generateHeader(p, 'CAN-A', 'c', 'values').context.messages.flatMap((m) => m.fields.map((f) => f.name)).sort();
    expect(names).toEqual(['air_data_valid', 'baro_altitude', 'calibrated_airspeed', 'mach', 'source_select', 'static_air_temp']);
  });
});

describe('headers that are not fit for use', () => {
  it('leaves examples out unless asked, and then says so in the output', () => {
    const p = sampleProject();
    const h = generateHeader(p, 'ETH-AV1', 'c', 'values');
    expect(h.context.messages).toEqual([]);
    expect(h.ready).toBe(false);
    const shown = text(p, 'ETH-AV1', 'c', 'values', true);
    expect(shown.h.context.messages).toHaveLength(1);
    expect(shown.h.ready).toBe(false);
    expect(shown.code).toMatch(/^\/\*\n \* EXAMPLE PREVIEW\. NOT FOR INTEGRATION\./);
  });
  it('blocks a frame with no ID until one is set', () => {
    const before = generateHeader(assigned(), 'CAN-A', 'c', 'values');
    // The single frame it replaces had an ID, but three frames cannot share it.
    expect(before.context.messages).toEqual([]);
    expect(before.definitions.every((d) => d.state === 'blocked' && d.notes.join() === 'No frame ID has been chosen.')).toBe(true);
    expect(generateHeader(complete(), 'CAN-A', 'c', 'values').ready).toBe(true);
  });
  it('blocks IDs that are not numbers or do not fit', () => {
    expect(why(setFrame(complete(), 'ICD-PHY-0301-F1', { address: '[FRAME ID]' }))).toMatch(/is not a number/);
    expect(why(setFrame(complete(), 'ICD-PHY-0301-F1', { address: '0x800' }))).toMatch(/above the largest value, 0x7FF/);
  });
  it('blocks names that come out as the same symbol', () => {
    const p = setFrame(setFrame(complete(), 'ICD-PHY-0301-F1', { code: { name: 'Air', bytes: 5 } }), 'ICD-PHY-0301-F2', { code: { name: 'AIR', bytes: 2 } });
    expect(why(p)).toMatch(/CAN_A_AIR_ID is already declared by ICD-PHY-0301/);
    // Different case is different in C++.
    expect(why(p, 'CAN-A', 'cpp')).toBe('');
    const q = { ...p, buses: [...p.buses, { ...p.buses[0], id: 'x', name: 'CAN_A' }] };
    expect(generateHeader(q, 'CAN-A', 'c', 'values').problems[0]).toMatch(/both become CAN_A/);
    expect(generateHeader(q, 'CAN-A', 'c', 'values').ready).toBe(false);
  });
  it('blocks bad names and types nobody has defined, naming the field', () => {
    const p = complete();
    const field = p.realizations.find((r) => r.id === 'ICD-PHY-0301')!.frames[0].layout!.fields[0];
    field.code = { ...(field.code as CodeField), name: 'int', value: 'Nowhere' };
    expect(why(p)).toMatch(/\[Baro Altitude\]: int cannot be used as a name in code/);
    expect(why(p)).toMatch(/\[Baro Altitude\] has type Nowhere/);
  });
  it('a comment cannot be ended by the data', () => {
    const p = complete();
    const field = p.realizations.find((r) => r.id === 'ICD-PHY-0301')!.frames[0].layout!.fields[0];
    field.code = { ...(field.code as CodeField), unit: 'ft */ int x;' };
    expect(text(p, 'CAN-A', 'c', 'values').code).not.toContain('*/ int x;');
  });
});
