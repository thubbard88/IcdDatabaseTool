import { describe, expect, it } from 'vitest';
import { fromFiles, toFiles } from '../src/storage/jsonFiles';
import { named } from '../src/storage/names';
import { pendingChanges, natureOf } from '../src/webview/lib/changes';
import { generateHeader } from '../src/webview/lib/codegen';
import { assess, decodeRaw, validCounts } from '../src/webview/lib/encoding';
import { sampleProject } from '../src/webview/model/sample';
import type { CodeField, Project, Signal } from '../src/webview/model/types';

const amps: Signal = { id: 'S', name: 'Current', type: 'float', unit: 'A', min: 0, max: 25, resolution: '0.1' };
const u8: CodeField = { name: 'current', value: 'float', raw: 'u8', scale: 0.1, invalid: [255], reserved: [{ from: 251, to: 254 }] };
const layout = { ...sampleProject().realizations[0].frames[0].layout!, total: 8 };
const field = { tag: 'C', name: 'Current', start: 0, len: 8, color: '', detail: '' };

/** The sample with every optional value this work adds. */
function extended(): Project {
  const p = sampleProject();
  const [r, ...rest] = p.realizations;
  const [f] = r.frames;
  const fields = f.layout!.fields.map((x) => (x.tag === 'MACH' ? { ...x, code: { ...(x.code as CodeField), invalid: [1023], reserved: [{ from: 1001, to: 1022 }] } } : x));
  return {
    ...p,
    signals: p.signals.map((s, i) => (i ? s : { ...s, requirements: [{ id: 'AD-REQ-018', title: '' }] })),
    realizations: [{ ...r, frames: [{ ...f, layout: { ...f.layout!, byteOrder: 'little', fields } }] }, ...rest],
  };
}

describe('stored values', () => {
  it('an existing project loads unchanged and has no new pending change', () => {
    const p = sampleProject();
    expect(named(fromFiles(toFiles(p)))).toEqual(p);
    expect(JSON.stringify(toFiles(p))).not.toMatch(/"(invalid|byteOrder)\\?"/);
  });
  it('the new values survive a save and a reload, and are reported as changes', () => {
    const p = extended();
    expect(named(fromFiles(toFiles(p)))).toEqual(p);
    const own = pendingChanges(p).filter((c) => /invalid|reserved|byteOrder|requirements/.test(c.path.join('/')));
    expect(own.map((c) => c.path[c.path.length - 1]).sort()).toEqual(['byteOrder', 'invalid', 'requirements', 'reserved']);
    expect(natureOf(own.find((c) => c.path.includes('requirements'))!)).toBe('Definition');
  });
  it('refuses codes of the wrong shape', () => {
    const files = toFiles(extended());
    const bad = files['realizations.json'].replace(/"from": 1001/, '"from": "x"');
    expect(bad).not.toBe(files['realizations.json']);
    expect(() => fromFiles({ ...files, 'realizations.json': bad })).toThrow(/reserved\[0\]\.from: expected a number/);
  });
  it('generated code states the codes', () => {
    const text = JSON.stringify(generateHeader(extended(), 'CAN-A', 'c', 'values').context);
    expect(text).toContain('invalid 1023, reserved 1001-1022');
  });
});

describe('codes', () => {
  it('decode as the fixture says', () => {
    expect(validCounts(amps, u8)).toEqual({ from: 0, to: 250 });
    expect(decodeRaw(amps, u8, 123)).toEqual({ kind: 'value', text: '12.3 A' });
    expect(decodeRaw(amps, u8, 250).text).toBe('25 A');
    expect([251, 254, 255].map((n) => decodeRaw(amps, u8, n).kind)).toEqual(['reserved', 'reserved', 'invalid']);
    expect(decodeRaw(amps, { ...u8, reserved: [] }, 251).kind).toBe('outside');
  });
  it('one that also stands for a value makes the encoding fail', () => {
    expect(assess(amps, layout, field, u8)).toEqual({ status: 'fits', reasons: [] });
    expect(assess(amps, layout, field, { ...u8, invalid: [250] })).toEqual({ status: 'fails', reasons: ['count 250 is set as invalid but also stands for a value of the signal'] });
    expect(assess(amps, layout, field, { ...u8, reserved: [{ from: 240, to: 254 }] }).status).toBe('fails');
  });
});
