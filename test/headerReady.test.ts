import { describe, expect, it } from 'vitest';
import { runChecks } from '../src/webview/lib/checks';
import { generateHeader, headerBanner } from '../src/webview/lib/codegen';
import { defaultTemplate, type CodeLanguage } from '../src/webview/lib/codeTemplates';
import { renderTemplate } from '../src/webview/lib/jinja';
import { sampleProject } from '../src/webview/model/sample';
import type { CodeField, Frame, Project } from '../src/webview/model/types';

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
