import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { runChecks } from '../src/webview/lib/checks';
import { generateHeader, headerBanner, headerFileName } from '../src/webview/lib/codegen';
import { defaultTemplate, type CodeLanguage } from '../src/webview/lib/codeTemplates';
import { renderTemplate } from '../src/webview/lib/jinja';
import { sampleProject } from '../src/webview/model/sample';
import type { CodeField, Frame, Project } from '../src/webview/model/types';
import { A, analogProject } from './analogFixture';

/* Issue #115: a header is ready only when Checks finds nothing against the IDs and encodings in it. */

const LANGS: CodeLanguage[] = ['c', 'cpp'];
const PHY = 'ICD-PHY-0301';
/** The sample with one definition on CAN-A, which gives a header that is ready. */
function control(): Project {
  const p = structuredClone(sampleProject());
  return { ...p, realizations: p.realizations.filter((r) => r.bus !== 'CAN-A' || r.id === PHY) };
}
const frameOf = (p: Project) => p.realizations.find((r) => r.id === PHY)!.frames[0];
/** A second frame with the same contents under its own name. */
function second(address: string): Project {
  const p = control();
  const r = p.realizations.find((x) => x.id === PHY)!;
  const f = r.frames[0];
  const twin: Frame = { ...structuredClone(f), id: 'test', address };
  twin.code!.name = 'Other_Message';
  r.frames.push(twin);
  for (const x of r.frames) x.signalIds = p.messages[0].signalIds;
  return p;
}
const altitude = (p: Project) => frameOf(p).layout!.fields[1].code as CodeField;
function lowered(): Project { const p = control(); altitude(p).offset = 0; return p; }
const make = (p: Project, lang: CodeLanguage, bus = 'CAN-A') => {
  const h = generateHeader(p, bus, lang, 'values');
  return { ...h, code: headerBanner(h) + renderTemplate(defaultTemplate(lang).text, { ...h.context }) };
};
const found = (p: Project, rule: string) => runChecks(p).findings.filter((f) => f.rule === rule && /CAN-A/.test(f.item));

describe.each(LANGS)('header in %s', (lang) => {
  it('is ready for the control', () => {
    const h = make(control(), lang);
    expect(h).toMatchObject({ ready: true, problems: [] });
    expect(h.definitions.map((d) => [d.state, d.notes])).toEqual([['included', []]]);
    expect(h.code).not.toMatch(/NOT FOR INTEGRATION/);
  });
  it.each(['399', '0x18F', ' 0x18f '])('is not ready when two frames have the same ID, one written as "%s"', (address) => {
    const p = second(address);
    expect(found(p, 'address-reused')).toHaveLength(1);
    const h = make(p, lang);
    expect(h.ready).toBe(false);
    // Each of the two names the other, and the ID in one form.
    expect(h.definitions.map((d) => [d.frameId, d.state])).toEqual([[frameOf(p).id, 'draft'], ['test', 'draft']]);
    expect(h.definitions[0].notes).toEqual([expect.stringMatching(/Frame ID 0x18F.*Other_Message \(test\)/)]);
    expect(h.definitions[1].notes).toEqual([expect.stringMatching(new RegExp(`Frame ID 0x18F.*AirData_Status\\w* \\(${frameOf(p).id}\\)`))]);
    // It can still be looked at, and says what it is.
    expect(h.code).toMatch(/^\/\*\n \* DRAFT PREVIEW\. NOT FOR INTEGRATION\.\n[\s\S]*0x18F[\s\S]*\*\/\n/);
    expect(h.code).toContain('Other_Message');
  });
  it('is ready with a different ID', () => {
    const p = second('0x190');
    expect(found(p, 'address-reused')).toEqual([]);
    expect(make(p, lang)).toMatchObject({ ready: true, definitions: [{ state: 'included' }, { state: 'included' }] });
  });
  it('is not ready when a field cannot hold the range, until it can again', () => {
    const p = lowered();
    const [finding] = found(p, 'encoding');
    const h = make(p, lang);
    expect(h.ready).toBe(false);
    expect(h.definitions[0]).toMatchObject({ state: 'draft', notes: [expect.stringMatching(/Baro Altitude.*needs −2000 ft but the lowest it can hold is 0 ft/)] });
    // The same reason as in Checks.
    expect(h.definitions[0].notes[0]).toContain(finding.text.split('hold it: ')[1]);
    expect(h.code).toMatch(/DRAFT PREVIEW\. NOT FOR INTEGRATION\.[\s\S]*baro_altitude/);
    altitude(p).offset = altitude(control()).offset;
    expect(make(p, lang)).toMatchObject({ ready: true, code: make(control(), lang).code });
  });
  it('is not held up by an error on another bus, or by an example', () => {
    const p = lowered();
    const r = p.realizations.find((x) => x.bus === 'A429-TX3')!;
    const before = make(control(), lang, 'A429-TX3');
    expect(make(p, lang, 'A429-TX3').code).toBe(before.code);
    expect(r).toBeTruthy();
    const q = second('399');
    const own = q.realizations.find((x) => x.id === PHY)!;
    const twin = own.frames.pop()!;
    q.realizations.push({ ...own, id: 'EX', example: true, frames: [twin] });
    expect(make(q, lang).ready).toBe(true);
  });
  it('names a frame that has no layout yet and uses the same ID', () => {
    const p = second('399');
    delete p.realizations.find((x) => x.id === PHY)!.frames[1].layout;
    expect(make(p, lang).definitions).toMatchObject([{ state: 'draft', notes: [expect.stringContaining('(test)')] }, { state: 'omitted' }]);
  });
  it('compares labels by their value on ARINC 429', () => {
    const p = control();
    const [r] = p.realizations.filter((x) => x.bus === 'A429-TX3');
    const f = r.frames[0];
    r.frames.push({ ...structuredClone(f), id: 'test', code: { ...f.code!, name: 'Again' } });
    const notes = make(p, lang, 'A429-TX3').definitions.find((d) => d.frameId === f.id)!.notes;
    expect(notes).toEqual([expect.stringMatching(/^Label [0-7]{3} is also used by .*\(test\)/)]);
  });
});

/* Issue #116: what a template makes of a bus name has to be usable too. */

const cc = (() => {
  // On the build server a missing compiler must fail, not skip.
  try { execFileSync('cc', ['--version'], { stdio: 'ignore' }); execFileSync('c++', ['--version'], { stdio: 'ignore' }); return true; } catch { return !!process.env.CI; }
})();
const dir = mkdtempSync(join(tmpdir(), 'icd-ready-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
function compiles(code: string, bus: string, lang: CodeLanguage): boolean {
  writeFileSync(join(dir, headerFileName(bus, lang)), code);
  const unit = join(dir, lang === 'c' ? 'use.c' : 'use.cpp');
  writeFileSync(unit, `#include "${headerFileName(bus, lang)}"\nint used;\n`);
  try { execFileSync(lang === 'c' ? 'cc' : 'c++', [lang === 'c' ? '-std=c11' : '-std=gnu++17', '-Wall', '-Wextra', '-Werror', '-pedantic', '-fsyntax-only', unit], { stdio: 'pipe' }); return true; } catch { return false; }
}
/** The control with CAN-A under another name, everywhere. */
const called = (name: string): Project => JSON.parse(JSON.stringify(control()).replaceAll('"CAN-A"', JSON.stringify(name)));
const busFindings = (p: Project) => runChecks(p).findings.filter((f) => f.rule === 'code-name');

describe('the name of a bus in code', () => {
  it.skipIf(!cc).each([
    ['CAN-A', 'can_a'], ['Class-1', 'class_1'], ['restrict', 'restrict'], ['override', 'override'], ['ICD', 'icd'], ['CAN-2', 'can_2'],
  ])('%s is used as before, and compiles in both languages', (name, namespace) => {
    const p = called(name);
    for (const lang of LANGS) {
      const h = make(p, lang, name);
      expect(h).toMatchObject({ ready: true, problems: [], context: { bus: { name, namespace } } });
      expect(compiles(h.code, name, lang), h.code).toBe(true);
    }
    expect(make(p, 'cpp', name).code).toContain(`\nnamespace ${namespace} {\n`);
    expect(busFindings(p)).toEqual([]);
  });
  it.skipIf(!cc).each([
    ['CLASS', 'class', 'CLASS-BUS'], ['Class', 'class', 'Class-BUS'], ['namespace', 'namespace', 'namespace-BUS'], ['Not_Eq', 'not_eq', 'Not_Eq-BUS'], ['STD', 'std', 'STD-BUS'], ['TypeOf', 'typeof', 'TypeOf-BUS'],
  ])('%s is refused in C++, and only there', (name, namespace, other) => {
    const p = called(name);
    const h = make(p, 'cpp', name);
    expect(h.ready).toBe(false);
    expect(h.problems).toEqual([expect.stringMatching(new RegExp(`^${name} .*namespace ${namespace},.*Rename the bus, for example to ${other}\\.$`))]);
    expect(h.code).toMatch(/^\/\*\n \* [A-Z ]+\. NOT FOR INTEGRATION\./);
    // Refused for a reason: it does not compile.
    expect(compiles(h.code, name, 'cpp')).toBe(false);
    const c = make(p, 'c', name);
    expect(c.ready).toBe(true);
    expect(compiles(c.code, name, 'c')).toBe(true);
    expect(busFindings(p)).toEqual([expect.objectContaining({ level: 'Warning', item: name, text: h.problems[0], where: 'buses', targets: [expect.objectContaining({ screen: 'buses', param: name })] })]);
    const renamed = make(called(other), 'cpp', other);
    expect(renamed.ready).toBe(true);
    expect(compiles(renamed.code, other, 'cpp')).toBe(true);
  });
  it.skipIf(!cc)('that starts with a digit is refused in both', () => {
    const p = called('429-TX');
    for (const lang of LANGS) {
      const h = make(p, lang, '429-TX');
      expect(h).toMatchObject({ ready: false, problems: [expect.stringMatching(/^429-TX .*429_(TX|tx).*starts with a digit.*BUS-429-TX\.$/)] });
      expect(compiles(h.code, '429-TX', lang)).toBe(false);
      expect(make(called('BUS-429-TX'), lang, 'BUS-429-TX').ready).toBe(true);
    }
    expect(busFindings(p)).toEqual([expect.objectContaining({ level: 'Error', item: '429-TX' })]);
  });
  it('is suggested so that it does not become the name of another bus in code', () => {
    const p = called('CLASS');
    p.buses.push({ ...p.buses[0], id: 'x', name: 'class_bus' });
    expect(make(p, 'cpp', 'CLASS').problems).toEqual([expect.stringContaining('CLASS-BUS-2.')]);
  });
  it('is no finding for a bus with nothing in a header', () => {
    const p = called('CLASS');
    expect(busFindings({ ...p, realizations: p.realizations.map((r) => ({ ...r, example: true })) })).toEqual([]);
  });
  it('is looked at on an analog link, where the finding leads to its own screen', () => {
    const p: Project = JSON.parse(JSON.stringify(analogProject()).replaceAll('"ANA-SPL"', '"UNION"'));
    expect(p.realizations.some((r) => r.channels?.some((c) => c.id === A))).toBe(true);
    expect(make(p, 'cpp', 'UNION')).toMatchObject({ ready: false, problems: [expect.stringContaining('namespace union')] });
    expect(make(p, 'c', 'UNION').ready).toBe(true);
    expect(busFindings(p)).toEqual([expect.objectContaining({ where: 'analog', targets: [expect.objectContaining({ screen: 'analog', param: 'UNION' })] })]);
  });
  it('gives a template of the project the namespace, and refuses the header whichever name it uses', () => {
    const { context, ready } = make(called('CLASS'), 'cpp', 'CLASS');
    expect(renderTemplate('{{ bus.namespace }} {{ bus.ident | lower }} {{ bus.ident }}', { ...context })).toBe('class class CLASS');
    expect(ready).toBe(false);
  });
});

describe('names that meet a name of the header itself', () => {
  it.skipIf(!cc)('a message called std hides the library in C++', () => {
    const p = control();
    frameOf(p).code!.name = 'std';
    const h = make(p, 'cpp');
    expect(h).toMatchObject({ ready: false, definitions: [{ state: 'blocked', notes: ['std is already declared by the C++ library.'] }] });
    const c = make(p, 'c');
    expect(c.ready).toBe(true);
    expect(compiles(c.code, 'CAN-A', 'c')).toBe(true);
  });
  it.skipIf(!cc)('one message realized twice on an analog link gives one struct, not two of the same name', () => {
    const p = analogProject();
    const r = p.realizations.find((x) => x.channels?.some((c) => c.id === A))!;
    const [c] = r.channels!;
    p.realizations.push({ ...structuredClone(r), id: 'SECOND', channels: [{ ...structuredClone(c), id: 'C2', code: { name: 'other' } }] });
    for (const lang of LANGS) {
      const h = make(p, lang, r.bus);
      expect(h.ready).toBe(false);
      expect(h.definitions.find((d) => d.frameId === 'C2')).toMatchObject({ state: 'blocked', notes: [expect.stringContaining(`is already declared by ${r.id}`)] });
      expect(compiles(h.code, r.bus, lang)).toBe(true);
    }
  });
});
