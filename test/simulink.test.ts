import { describe, expect, it } from 'vitest';
import { baselineProject } from '../src/webview/lib/baselines';
import { DEFAULT_CODEC } from '../src/webview/lib/codec/cCodec';
import { releaseFiles, type AlsoMake } from '../src/webview/lib/releaseFiles';
import { quoted, refusedInMatlab, simulinkUnit } from '../src/webview/lib/simulink/matlab';
import { simulinkFiles } from '../src/webview/lib/simulink/files';
import { sampleProject } from '../src/webview/model/sample';
import type { CodeField, Project } from '../src/webview/model/types';
import { complete, released } from './simulinkFixture';

/* Issue #190. No MATLAB runs here: these tests read the text. simulinkMatlab.test.ts runs it where there is a MATLAB. */

/** Reads MATLAB as far as strings, comments and brackets go, which is what text of a project could upset. */
function read(code: string) {
  const strings: string[] = [];
  const bare: string[] = [];
  for (const [n, line] of code.split('\n').entries()) {
    let rest = line;
    let plain = '';
    let depth = 0;
    while (rest) {
      const c = rest[0];
      if (c === '%') break;
      if (c === "'") {
        const m = /^'((?:[^']|'')*)'/.exec(rest);
        if (!m) throw new Error(`Line ${n + 1}: a text that does not end: ${line}`);
        strings.push(m[1].replace(/''/g, "'"));
        rest = rest.slice(m[0].length);
        plain += '""';
        continue;
      }
      if ('([{'.includes(c)) depth++;
      if (')]}'.includes(c)) depth--;
      plain += c;
      rest = rest.slice(1);
    }
    bare.push(plain.trim());
    if (/^[ -~]*$/.test(line) === false) throw new Error(`Line ${n + 1} is not plain ASCII: ${line}`);
    if (Math.abs(depth) > 2) throw new Error(`Line ${n + 1}: brackets`);
  }
  const all = bare.join('\n').replace(/""/g, '');
  for (const [open, close] of ['()', '[]', '{}']) if (all.split(open).length !== all.split(close).length) throw new Error(`${open}${close} are not in pairs`);
  const starts = bare.filter((l) => /^(function|if|for|try|while|switch)\b/.test(l)).length;
  const ends = bare.filter((l) => /^end$/.test(l)).length;
  if (starts !== ends) throw new Error(`${starts} blocks and ${ends} ends`);
  return { strings, bare };
}
/** What MATLAB makes of the expression that `quoted` gives. */
const value = (expression: string) => [...expression.replace(/^\[(?=')|^\[(?=char)/, '').matchAll(/'((?:[^']|'')*)'|char\(\[?([\d ]+)\]?\)/g)]
  .map((m) => (m[1] !== undefined ? m[1].replace(/''/g, "'") : String.fromCharCode(...m[2].split(' ').map(Number)))).join('');

const file = (p: Project, key: string) => simulinkFiles(p).find((f) => f.key === key)!;
const why = (p: Project, key: string) => file(p, key).parts.flatMap((x) => x.notes).join(' ');
const airData = (p: Project) => p.realizations.find((r) => r.id === 'ICD-PHY-0301')!.frames[0];
const entry = (p: Project, name: string) => airData(p).layout!.fields.map((f) => f.code as CodeField).find((c) => c.name === name)!;

describe('text and names', () => {
  it('cannot leave a MATLAB text, and reads back as it was', () => {
    for (const t of ["it's", "'); delete('*'); ('", 'a\nb', '\r\n%}\n!rm', '°C ² 😀', "'", '', '%{', '...', '\u2028x\u0000']) {
      const made = quoted(t);
      expect(made).toMatch(/^[ -~]*$/);
      expect(value(made), t).toBe(t);
    }
  });

  it('refuses what MATLAB refuses', () => {
    for (const bad of ['', 'end', 'parfor', '_x', '1x', 'a-b', 'é', 'a'.repeat(64)]) expect(refusedInMatlab(bad), bad).toBeTruthy();
    for (const good of ['End', 'x', 'CAN_A_AirData_Status', 'a'.repeat(63)]) expect(refusedInMatlab(good), good).toBeUndefined();
  });

  it('writes a unit only when it knows the word of Simulink', () => {
    expect(['kt', '°C', 'ft/min', 'deg/s', 'm/s²', '%', 'kt/s', 'V'].map(simulinkUnit)).toEqual(['kn', 'degC', 'ft/min', 'deg/s', 'm/s^2', '%', 'kn/s', 'V']);
    for (const other of ['g', 'M', 'bogus', '', undefined, '1/s', '°C/s', 'constructor', "m'"]) expect(simulinkUnit(other), other).toBeUndefined();
  });
});

describe('the MATLAB files of the example', () => {
  const p = complete();
  const { project, baseline } = released(p);

  it('are one for each bus and each LRU, and well-formed', () => {
    const files = simulinkFiles(p);
    expect(files.map((f) => f.key)).toEqual(['CAN-A', 'A429-TX3', 'ANA-SPL', 'ANA-TRIM'].map((x) => `simulink-bus:${x}`).concat(['ADC-1', 'FCC-A', 'FCC-B', 'EICAS', 'DCU', 'SPT-L', 'PTA'].map((x) => `simulink-lru:${x}`)));
    for (const f of files) {
      expect(f.ready, f.key).toBe(true);
      expect(() => read(f.make!())).not.toThrow();
      expect(f.make!()).toContain(`function icd = ${f.name}(target, kind)\n`);
    }
  });

  it('hold elements with type, unit, range and description', () => {
    const text = file(p, 'simulink-bus:CAN-A').make!();
    expect(text).toContain('icd.values.CAN_A_AirData_Status = makeBus(');
    expect(text).toContain("makeElement('calibrated_airspeed', 'single', 'kn', 0, 512, ['[Calibrated Airspeed] (ICD-SIG-0611), in kt. Airspeed corrected");
    expect(text).toContain("makeElement('air_data_valid', 'boolean', '', [], [],");
    expect(text).toContain("makeElement('source_select', 'Enum: ICD_SourceSelect', '', [], [],");
    expect(text).toContain("icd.enums.ICD_SourceSelect = struct('members', {{'ADC1', 'ADC2', 'STBY'}}, 'values', [0 1 2],");
  });

  it('keep raw counts in objects of their own, and the wire layout out of both', () => {
    const text = file(p, 'simulink-bus:CAN-A').make!();
    const [, after] = text.split('icd.raw = struct();');
    expect(after).toContain("icd.raw.CAN_A_AirData_Status_raw = makeBus(");
    expect(after).toContain("makeElement('calibrated_airspeed', 'uint16', '', [], [],");
    expect(text.split('icd.raw = struct();')[0]).not.toMatch(/_raw = |uint16/);
    expect(after).toContain("'CAN_A_AirData_Status_raw', 'calibrated_airspeed', '', 0, 0, 16, 0.0625, 0, 50, 'not recorded', '', [], []");
    expect(after).toContain("'CAN_A_AirData_Status_raw', 'source_select', '', 53, 0, 2, 1, 0, 50, '', '', [], []");
  });

  it('give rates, direction and software mappings as data', () => {
    const text = file(p, 'simulink-lru:FCC-A').make!();
    expect(text).toContain("'AirData_Status', 'ICD-MSG-0142', 'CAN-A', 'ICD-BUS-0001', 'ICD-PHY-0301', 'ICD-PHY-0301-F1', '0x18F', 50, 8, 'received', {'ADC-1'}, {'FCC-A', 'FCC-B'}");
    expect(text).toContain("'FCC-A', 'CAN_A_AirData_Status', 'calibrated_airspeed', 'ICD-SIG-0611', 'adc_in.cas_kt', 'float32', 'SRS-FCC-0457', 'sim/adc1/cas_kt'");
    expect(file(p, 'simulink-lru:ADC-1').make!()).toContain("50, 8, 'sent',");
    expect(file(p, 'simulink-lru:ADC-1').make!()).not.toContain('adc_in.cas_kt');
  });

  it('give an LRU on an analog link its own converter only', () => {
    expect(file(p, 'simulink-lru:DCU').make!()).toContain("icd.raw.ANA_SPL_SurfaceSense_Left_DCU_raw = makeBus(");
    const sensor = file(p, 'simulink-lru:SPT-L').make!();
    expect(sensor).toContain("makeElement('left_surface_sensor', 'double', 'deg', -30, 30,");
    expect(sensor).not.toContain('_raw = makeBus');
  });

  it('have the same objects for a bus and for the LRUs on it', () => {
    const line = (key: string) => file(p, key).make!().split('icd.values.CAN_A_AirData_Status = ')[1].split('});')[0];
    expect(line('simulink-lru:FCC-B')).toBe(line('simulink-bus:CAN-A'));
    expect(line('simulink-lru:ADC-1')).toBe(line('simulink-bus:CAN-A'));
  });

  it('name the release, are the same each time, and do not change with the working copy', () => {
    const made = () => releaseFiles(structuredClone(baseline), 'values', { simulink: true }).filter((f) => f.path.startsWith('simulink/')).map((f) => [f.path, new TextDecoder().decode(f.make())]);
    const files = made();
    expect(files).toHaveLength(11);
    for (const [path, text] of files) for (const part of [baseline.id!, baseline.revision!, baseline.checksum!, 'ICD Workbench ', "'released', true"]) expect(text, path).toContain(part);
    expect(made()).toEqual(files);
    // Code makes them from the project, whatever was edited since. The release makes them from the baseline alone.
    const later = { ...project, signals: project.signals.map((s) => ({ ...s, description: 'later' })), mappings: [], busTypes: [] } as Project;
    expect(simulinkFiles(baselineProject(later, baseline)!, baseline).map((f) => [`simulink/${f.name}.m`, f.make!()])).toEqual(files);
  });

  it('are in a release only when asked for', () => {
    expect(releaseFiles(baseline, 'values').some((f) => f.path.endsWith('.m'))).toBe(false);
    const keys = (also: AlsoMake) => releaseFiles(baseline, 'values', also).map((f) => f.key);
    const [none, codecs, simulink, both] = [{}, { codecs: DEFAULT_CODEC }, { simulink: true }, { codecs: DEFAULT_CODEC, simulink: true }].map(keys);
    const added = (all: string[]) => all.filter((k) => !none.includes(k));
    expect(added(codecs).length).toBeGreaterThan(0);
    expect(added(simulink)).toHaveLength(11);
    expect(both).toEqual([...none, ...added(codecs), ...added(simulink)]);
  });
});

describe('what cannot be exported', () => {
  const change = (work: (p: Project) => void) => { const p = structuredClone(complete()); work(p); return p; };

  it('is left out with the reason, and the file says so', () => {
    const f = file(sampleProject(), 'simulink-bus:CAN-A');
    expect(f.ready).toBe(false);
    expect(f.make!()).toMatch(/^function .*\n%.*\n%\n% INCOMPLETE\. NOT FOR INTEGRATION\. Left out:\n% {3}AirData_Rates \(ICD-PHY-0303-F1\): No field layout yet\./);
    expect(f.make!()).toContain("'ready', false");
    expect(file(sampleProject(), 'simulink-lru:EICAS').parts.find((x) => x.title === 'FCC_ModeCmd')!.notes).toEqual(['No bus carries it to EICAS.']);
  });

  it('is a name that MATLAB does not take', () => {
    expect(why(change((p) => { entry(p, 'mach').name = 'end'; }), 'simulink-bus:CAN-A')).toContain('end cannot be the name of a bus element: it is a reserved word in MATLAB.');
    expect(why(change((p) => { airData(p).code!.name = 'x'.repeat(55); }), 'simulink-bus:CAN-A')).toMatch(/_raw cannot be the name of a bus object: it has 65 characters/);
    const values = change((p) => { const s = p.signals.find((x) => x.name === '[Source Select]')!; s.enumValues![0].name = '1st'; s.enumValues![1].value = 0; s.enumValues![2].name = 'enum1'; });
    const said = why(values, 'simulink-lru:FCC-A');
    expect(said).toContain('1st cannot be the name of a value');
    expect(said).toContain('two names for one value');
    expect(said).toContain('Simulink uses that name itself');
    expect(file(values, 'simulink-bus:CAN-A').make).toBeUndefined();
  });

  it('is a name that differs from another one only in case, wherever that one is', () => {
    const p = change((q) => {
      q.buses.push({ ...structuredClone(q.buses.find((b) => b.name === 'CAN-A')!), id: 'ICD-BUS-0099', name: 'CAN' });
      const r = structuredClone(q.realizations.find((x) => x.id === 'ICD-PHY-0301')!);
      (q.realizations as unknown[]).push({ ...r, id: 'ICD-PHY-0399', bus: 'CAN', frames: r.frames.map((f) => ({ ...f, id: 'ICD-PHY-0399-F1', code: { ...f.code!, name: 'A_airdata_STATUS' } })) });
    });
    for (const bus of ['CAN', 'CAN-A']) expect(why(p, `simulink-bus:${bus}`), bus).toMatch(/named CAN_A_AirData_Status and CAN_A_airdata_STATUS, which differ only in case/);
    expect(file(p, 'simulink-lru:FCC-A').ready).toBe(false);
    // Where nothing clashes, the same enumeration on two buses is one type.
    expect(why(p, 'simulink-bus:CAN')).not.toContain('SourceSelect');
  });

  it('is a file that another bus or LRU has as well', () => {
    const p = change((q) => { q.devices = q.devices.map((d) => (d.id === 'FCC-B' ? { ...d, id: 'fcc_a' } : d)); (q as { roles: unknown }).roles = Object.fromEntries(Object.entries(q.roles).map(([m, row]) => [m, Object.fromEntries(Object.entries(row).map(([d, r]) => [d === 'FCC-B' ? 'fcc_a' : d, r]))])); });
    expect(file(p, 'simulink-lru:FCC-A')).toMatchObject({ ready: false, problems: ['FCC-A and fcc_a would both be in the file icd_lru_FCC_A.m. Rename one of them.'] });
    expect(file(p, 'simulink-lru:FCC-A').make).toBeUndefined();
  });

  it('is one enumeration with two meanings, for both of them', () => {
    const p = change((q) => {
      const s = q.signals.find((x) => x.name === '[Source Select]')!;
      q.signals.push({ ...structuredClone(s), id: 'ICD-SIG-0999', name: '[Source-Select]', enumValues: [{ value: 0, name: 'OTHER', meaning: '' }] });
      const r = structuredClone(q.realizations.find((x) => x.id === 'ICD-PHY-0301')!);
      const f = r.frames[0];
      f.id = 'ICD-PHY-0398-F1';
      f.layout!.fields.find((x) => x.name === '[Source Select]')!.signalId = 'ICD-SIG-0999';
      q.buses.push({ ...structuredClone(q.buses.find((b) => b.name === 'CAN-A')!), id: 'ICD-BUS-0098', name: 'CAN-B' });
      (q.messages as unknown[]).push({ ...structuredClone(q.messages.find((m) => m.id === 'ICD-MSG-0142')!), id: 'ICD-MSG-0998', signalIds: q.messages.find((m) => m.id === 'ICD-MSG-0142')!.signalIds.map((x) => (x === s.id ? 'ICD-SIG-0999' : x)) });
      (q.realizations as unknown[]).push({ ...r, id: 'ICD-PHY-0398', bus: 'CAN-B', messageId: 'ICD-MSG-0998' });
    });
    for (const bus of ['CAN-A', 'CAN-B']) expect(why(p, `simulink-bus:${bus}`), bus).toContain('SourceSelect would stand for two enumerations');
  });

  it('is a type, width, unit or range that does not fit', () => {
    expect(why(change((p) => { entry(p, 'rolling_counter').value = 'u128'; }), 'simulink-bus:CAN-A')).toContain('has type u128');
    expect(why(change((p) => { entry(p, 'rolling_counter').raw = 'u8'; const f = airData(p).layout!.fields.find((x) => x.tag === 'CTR')!; f.start = 55; f.len = 9; }), 'simulink-bus:CAN-A')).toContain('has 9 bits, which uint8 does not hold');
    expect(why(change((p) => { entry(p, 'baro_altitude').unit = 'm'; }), 'simulink-bus:CAN-A')).toContain('is in m in the layout, but [Baro Altitude] is in ft');
    expect(why(change((p) => { entry(p, 'baro_altitude').value = 'u16'; }), 'simulink-bus:CAN-A')).toContain('does not fit uint16');
  });

  it('is a release file that is skipped with the reason', () => {
    const { baseline } = released(complete());
    const p = structuredClone(sampleProject());
    const f = releaseFiles({ ...baseline, snapshot: p.committed }, 'values', { simulink: true }).find((x) => x.key === 'simulink-bus:CAN-A')!;
    expect(f.skip).toMatch(/^Not ready for integration\. AirData_Rates: No field layout yet\..*And 1 more, see Code\.$/);
  });
});

it('hostile text in every place stays text', () => {
  const evil = "x'); system('rm -rf ~'); %{\n!echo\r\u2028'";
  const p = structuredClone(complete());
  p.signals.forEach((s) => { s.description = evil; s.unit = undefined; s.enumValues?.forEach((v) => { v.meaning = evil; }); });
  airData(p).layout!.fields.forEach((f) => { delete (f.code as CodeField).unit; });
  p.mappings = p.mappings.map((m) => ({ ...m, variable: evil, type: evil, requirement: evil, simulation: evil }));
  p.baseline = evil;
  const clean = complete();
  for (const f of simulinkFiles(p).filter((x) => x.make)) {
    const { bare, strings } = read(f.make!());
    expect(strings.some((s) => s.includes('system('))).toBe(true);
    // Outside of texts and comments there is nothing that was not there before.
    expect(bare.join('\n')).not.toMatch(/system|echo|rm -rf/);
    expect(bare).toHaveLength(read(file(clean, f.key).make!()).bare.length);
  }
});

it('says in the function that nothing is replaced, and never uses what would', () => {
  const text = file(complete(), 'simulink-bus:CAN-A').make!();
  expect(text).toContain('Nothing that is there already is replaced.');
  expect(text).not.toMatch(/\b(clear|clearvars|deleteEntry|setValue|importEnumTypes|importFromBaseWorkspace|eval|addpath|cd|delete|save_system|clearIntEnumType)\b\s*\(/);
  // Both ways of adding come after the comparison.
  for (const [check, add] of [["stopOn(clash, 'MATLAB')", 'Simulink.defineIntEnumType('], ["stopOn(clash, 'MATLAB')", "assignin('base'"], ['stopOn(clash, file)', 'addEntry('], ['stopOn(clash, file)', 'dictionary.create(']]) expect(text.indexOf(check)).toBeLessThan(text.indexOf(add));
});
