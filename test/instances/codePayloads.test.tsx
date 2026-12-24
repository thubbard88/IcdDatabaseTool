import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { codeNameFaults } from '../../src/webview/lib/codeNameChecks';
import { payloadBuses, sharedPayloads } from '../../src/webview/lib/codePayloads';
import { codegenBuses, generateHeader, headerBanner, headerFileName, type StructMode } from '../../src/webview/lib/codegen';
import { defaultTemplate, PAYLOAD_TEMPLATES, type CodeLanguage } from '../../src/webview/lib/codeTemplates';
import { toInstances } from '../../src/webview/lib/instances/form';
import { setValue, upgrade } from '../../src/webview/lib/instances/installations';
import { editDefinition, editInterface, reviseFrom } from '../../src/webview/lib/instances/revisions';
import type { InstanceDesign } from '../../src/webview/lib/instances/types';
import { effectiveFrame } from '../../src/webview/lib/instances/values';
import { renderTemplate } from '../../src/webview/lib/jinja';
import { ProjectProvider } from '../../src/webview/model/store';
import { sampleProject } from '../../src/webview/model/sample';
import type { Project } from '../../src/webview/model/types';
import { Code } from '../../src/webview/screens/Code';
import { analogProject } from '../analogFixture';
import { designOf } from '../../src/storage/migrate';
import { stored } from '../../src/storage/names';
import { done, sampleDesign, threeAdcs, view, type Scenario } from './fixtures';

// Several compilations in one test take longer on a busy machine.
vi.setConfig({ testTimeout: 60_000 });

const LANGS = ['c', 'cpp'] as const;
const MODES = ['values', 'raw'] as const;
const project = (d: InstanceDesign) => ({ ...view(d), records: d }) as Project;

/** Every file of a project by its name, as the Code screen makes them. */
function files(p: Project, lang: CodeLanguage, mode: StructMode, shared = true): Record<string, string> {
  const s = sharedPayloads(p, lang, mode);
  return Object.fromEntries([
    ...codegenBuses(p).map((b) => {
      const h = generateHeader(p, b.name, lang, mode, { shared });
      return [headerFileName(b.name, lang), headerBanner(h) + renderTemplate(defaultTemplate(lang).text, { ...h.context })];
    }),
    ...(shared ? [...s.headers, ...(s.types ? [s.types] : [])] : []).map((h) => [h.file, headerBanner(h) + renderTemplate(PAYLOAD_TEMPLATES[lang], { ...h.context })]),
  ]) as Record<string, string>;
}

const cc = (() => {
  // On the build server a missing compiler must fail, not skip.
  try { execFileSync('cc', ['--version'], { stdio: 'ignore' }); execFileSync('c++', ['--version'], { stdio: 'ignore' }); return true; } catch { return !!process.env.CI; }
})();
const root = mkdtempSync(join(tmpdir(), 'icd-payloads-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
let n = 0;
/** Compiles all headers together, each included twice, with every warning an error. Runs `body` and returns what it printed. */
function compile(made: Record<string, string>, lang: CodeLanguage, body = ''): string {
  const at = join(root, String(++n));
  execFileSync('mkdir', ['-p', at]);
  for (const [name, text] of Object.entries(made)) writeFileSync(join(at, name), text);
  const unit = join(at, `use.${lang === 'c' ? 'c' : 'cpp'}`);
  writeFileSync(unit, `${Object.keys(made).map((f) => `#include "${f}"\n`.repeat(2)).join('')}#include <stdio.h>\nint main(void) {\n${body}\nreturn 0;\n}\n`);
  const flags = [lang === 'c' ? '-std=c99' : '-std=c++17', '-Wall', '-Wextra', '-Werror', '-pedantic'];
  execFileSync(lang === 'c' ? 'cc' : 'c++', [...flags, unit, '-o', join(at, 'use')], { stdio: 'pipe' });
  return execFileSync(join(at, 'use')).toString().trim();
}

/** The three on one bus, each with an address of its own. */
function shared(): Scenario {
  const s = threeAdcs({ shared: true });
  s.d.realizations.forEach((r, i) => { s.d = done(setValue(s.d, r.frames[0].id, 'address', { address: `0x19${i}` })); });
  return s;
}
const STRUCT = (s: Scenario) => sharedPayloads(project(s.d), 'c', 'values').headers[0].context.messages[0].name;

describe('one payload for three air data computers', () => {
  it.each([['three buses', threeAdcs], ['one bus', shared]] as const)('stands once, on %s', (_, make) => {
    const made = files(project(make().d), 'c', 'values');
    const text = Object.values(made).join('\n');
    expect(text.match(/float calibrated_airspeed;/g)).toHaveLength(1);
    expect(text.match(/^typedef enum/gm)).toHaveLength(1);
    expect(Object.keys(made).filter((f) => f.startsWith('payload_'))).toHaveLength(2);
    for (const code of ['L', 'C', 'R']) expect(text.match(new RegExp(`_AirData_Status_ADC_${code}_t;`, 'g'))).toHaveLength(1);
    expect(text).not.toContain('NOT FOR INTEGRATION');
  });
  for (const lang of LANGS) for (const mode of MODES) {
    it.skipIf(!cc)(`compiles as ${lang}, ${mode}, with and without the option`, () => {
      for (const s of [threeAdcs(), shared()]) for (const on of [true, false]) compile(files(project(s.d), lang, mode, on), lang);
    });
  }
  it.skipIf(!cc)('is written and read by one function for all of them, and the old names still work', () => {
    const s = shared();
    const p = project(s.d);
    const made = files(p, 'c', 'raw');
    const struct = STRUCT(s);
    const f = sharedPayloads(p, 'c', 'raw').headers[0].context.messages[0].fields.find((x) => x.name === 'calibrated_airspeed')!;
    // Little-endian, least significant bit first: the test is of the names and types, and of the bits and scale in the header.
    const body = `
  CAN_A_AirData_Status_ADC_L_t l = {0}; CAN_A_AirData_Status_ADC_C_t c = {0}; CAN_A_AirData_Status_ADC_R_t r = {0};
  ${struct}_t *all[3]; uint64_t wire; int i;
  const unsigned ids[3] = { CAN_A_AIRDATA_STATUS_ADC_L_ID, CAN_A_AIRDATA_STATUS_ADC_C_ID, CAN_A_AIRDATA_STATUS_ADC_R_ID };
  all[0] = &l; all[1] = &c; all[2] = &r;
  for (i = 0; i < 3; i++) {
    const double sent = 100.0 + 50.0 * i;
    ${struct}_t got = {0};
    all[i]->calibrated_airspeed = (${f.type})((sent - (${f.offset})) / ${f.scale} + 0.5);
    wire = ((uint64_t)all[i]->calibrated_airspeed & ((1ull << ${f.bit_length}) - 1u)) << ${f.start_bit % 32};
    got.calibrated_airspeed = (${f.type})((wire >> ${f.start_bit % 32}) & ((1ull << ${f.bit_length}) - 1u));
    printf("%x %.1f ", ids[i], got.calibrated_airspeed * ${f.scale} + (${f.offset}));
  }`;
    expect(compile(made, 'c', body)).toBe('190 100.0 191 150.0 192 200.0');
  });
  it.skipIf(!cc)('keeps the values of an enumeration and the address under their names in C++', () => {
    const p = project(threeAdcs().d);
    const e = generateHeader(p, 'CAN-A', 'cpp', 'values').context.enums[0];
    expect(compile(files(p, 'cpp', 'values'), 'cpp', `icd::can_a::AirData_Status_ADC_L m; m.source_select = icd::can_a::${e.name}::${e.values[1].name}; printf("%x %d", (unsigned)m.kId, (int)m.source_select);`)).toBe(`18f ${e.values[1].value}`);
  });
});

describe('what does not use the shared payload', () => {
  it('is an installation with a layout of its own', () => {
    const s = threeAdcs({ configurable: ['address', 'layout'] });
    const r = s.d.realizations[1];
    const { layout, payloadBytes, code } = structuredClone(effectiveFrame(s.d, r, r.frames[0])!);
    layout!.fields[0].name += ' own';
    const d = done(setValue(s.d, r.frames[0].id, 'layout', { layout, payloadBytes, code }));
    const p = project(d);
    expect(p.buses.map((b) => generateHeader(p, b.name, 'c', 'values', { shared: true }).context.messages[0].payload !== '')).toEqual([true, false, true]);
    if (cc) for (const lang of LANGS) compile(files(p, lang, 'values'), lang);
  });
  it('is a message with one instance and no interface, so the sample stays as it is to the byte', () => {
    const p = project(toInstances(sampleDesign()));
    expect(payloadBuses(p).size).toBe(0);
    for (const lang of LANGS) for (const mode of MODES) {
      expect(files(p, lang, mode)).toEqual(files(sampleProject(), lang, mode, false));
      if (cc) compile(files(p, lang, mode), lang);
    }
  });
});

it('two revisions in one receiver have two names, and both compile together', () => {
  const s = threeAdcs();
  let d = done(reviseFrom(s.d, s.definition, '1.3', s.newId));
  const next = d.definitions[0].revisions[1].id;
  d = done(editDefinition(d, next, (c) => { c.encodings[0].frames[0].rateHz = 100; return c; }, s.newId));
  d = done(reviseFrom(d, s.interface, '1.3', s.newId));
  const own = d.interfaces[0].revisions[1].id;
  d = done(editInterface(d, own, (c) => { c.outputs[0].definition = next; return c; }, s.newId));
  d = done(upgrade(d, [s.adcs[1]], own, s.newId));
  const p = project(d);
  const made = sharedPayloads(p, 'c', 'values').headers;
  expect(new Set(made.map((h) => h.file)).size).toBe(2);
  const used = p.buses.map((b) => generateHeader(p, b.name, 'c', 'values', { shared: true }).context.messages[0].payload);
  expect([used[0] === used[2], used[0] === used[1]]).toEqual([true, false]);
  if (cc) for (const lang of LANGS) compile(files(p, lang, 'values'), lang);
});

/** One of the three has a revision in which another signal, by default with one value more, has the place of [Source Select]. */
function replacedIn(s: Scenario, more = [{ value: 7, name: 'STANDBY', meaning: 'Standby' }]) {
  let d = done(reviseFrom(s.d, s.definition, '1.3', s.newId));
  const next = d.definitions[0].revisions[1];
  const old = d.signals.find((x) => x.enumValues?.length)!;
  const signal = { ...structuredClone(old), id: 'ICD-SIG-9001', enumValues: [...old.enumValues!, ...more] };
  d.signals.push(signal);
  Object.assign(next, JSON.parse(JSON.stringify(next).replaceAll(old.id, signal.id)));
  d.messages[1].definition = next.id;
  return { p: project(d), old };
}
it('a signal that takes the place of another has an enumeration of its own', () => {
  const { p, old } = replacedIn(threeAdcs());
  const { types } = sharedPayloads(p, 'c', 'values');
  expect(types!.context.enums.map((e) => [e.name.split('_').at(-1), e.values.some((v) => v.name === 'STANDBY')])).toEqual([[old.id.slice(8), false], ['9001', true]]);
  expect(generateHeader(p, 'CAN-B', 'c', 'values', { shared: true }).context.enums[0].payload).toBe(types!.context.enums[1].name);
  if (cc) for (const lang of LANGS) for (const mode of MODES) compile(files(p, lang, mode), lang);
});

it('two revisions with other values in one enumeration are not both in the header of one bus', () => {
  const { p } = replacedIn(shared());
  for (const lang of LANGS) for (const on of [true, false]) {
    const h = generateHeader(p, 'CAN-A', lang, 'values', { shared: on });
    expect(h.definitions.map((x) => x.state)).toEqual(['included', 'blocked', 'included']);
    expect(h.definitions[1].notes.join()).toContain('two enumerations with different values');
  }
});

it.skipIf(!cc)('two signals with one enumeration, name and values, have one type, so the name on the bus fits every struct', () => {
  const { p, old } = replacedIn(shared(), []);
  for (const lang of LANGS) {
    const { context, ready } = generateHeader(p, 'CAN-A', lang, 'values', { shared: true });
    expect([ready, new Set(context.messages.map((m) => m.payload)).size]).toEqual([true, 2]);
    const [bus, type, value] = lang === 'c' ? ['CAN_A_', '_t', 'CAN_A_SOURCE_SELECT_'] : ['icd::can_a::', '', 'icd::can_a::SourceSelect::'];
    const own = (id: string) => (lang === 'c' ? `SOURCE_SELECT_${id}_ADC2` : `icd::payload::SourceSelect_${id}::ADC2`);
    const body = [
      `${bus}SourceSelect${type} chosen = ${value}ADC2;`,
      ...context.messages.map((m, i) => `${bus}${m.name}${type} m${i}; m${i}.source_select = chosen; printf("%d ", (int)m${i}.source_select); m${i}.source_select = ${value}STBY; chosen = m${i}.source_select; printf("%d ", (int)chosen); chosen = ${value}ADC2;`),
      // Both names of the shared type are there.
      ...[old.id.slice(8), '9001'].map((id) => `chosen = ${own(id)}; printf("%d ", (int)chosen);`),
    ].join('\n');
    expect(compile(files(p, lang, 'values'), lang, body)).toBe('1 2 1 2 1 2 1 1');
  }
});

it('is not ready while no installation has the frame right', () => {
  const s = threeAdcs({ released: false });
  s.d.definitions[0].revisions[0].encodings[0].frames[0].layout!.fields[1].start = s.d.definitions[0].revisions[0].encodings[0].frames[0].layout!.fields[0].start;
  const p = project(s.d);
  expect(sharedPayloads(p, 'c', 'values').headers).toEqual([]);
  expect(generateHeader(p, 'CAN-A', 'c', 'values', { shared: true }).ready).toBe(false);
});

describe('the code of an instance', () => {
  const analog = () => {
    const old = designOf(stored(analogProject()));
    const m = old.messages.find((x) => x.id === 'ICD-MSG-0164')!;
    const link = old.realizations.find((x) => x.messageId === m.id)!;
    old.messages.push({ ...structuredClone(m), id: 'ICD-MSG-1640' });
    old.realizations.push({ ...structuredClone(link), id: 'ICD-PHY-1640', messageId: 'ICD-MSG-1640', channels: link.channels!.map((c) => ({ ...structuredClone(c), id: 'ICD-PHY-1640-A1' })) });
    return toInstances(old);
  };
  it('tells two analog messages of one name on one link apart', () => {
    const d = analog();
    expect(generateHeader(project(d), 'ANA-TRIM', 'c', 'values').ready).toBe(false);
    d.messages.at(-1)!.code = 'FCC_B';
    const h = generateHeader(project(d), 'ANA-TRIM', 'c', 'values');
    expect(h.ready).toBe(true);
    expect(h.context.analog.map((m) => [m.name, m.ends[0].name])).toEqual([['PitchTrim_Cmd', 'pitch_trim_rate_cmd_aout'], ['PitchTrim_Cmd_FCC_B', 'pitch_trim_rate_cmd_aout_fcc_b']]);
    if (cc) for (const lang of LANGS) compile(files(project(d), lang, 'values', false), lang);
  });
  it('is not blamed for a bad name of the message', () => {
    const s = threeAdcs({ released: false });
    s.d.definitions[0].revisions[0].name = 'Air Data';
    expect(codeNameFaults(project(s.d)).map((x) => [x.about, x.name])).toEqual(s.messages.map((id) => [`message/${id}`, 'Air Data']));
  });
});

describe('the Code screen', () => {
  const show = (p: Project) => render(<ProjectProvider initial={p}><Code /></ProjectProvider>);
  it('offers the shared headers, and shows each file', () => {
    const p = project(threeAdcs().d);
    show(p);
    const text = () => screen.getByLabelText('Generated header').textContent!;
    expect(text()).toContain('float calibrated_airspeed;');
    fireEvent.click(screen.getByLabelText('Shared payload headers'));
    const { headers: [h], types } = sharedPayloads(p, 'c', 'values');
    expect(text()).toContain(`#include "${h.file}"`);
    expect(text()).not.toContain('float calibrated_airspeed;');
    fireEvent.click(screen.getByRole('button', { name: h.file }));
    expect(text()).toContain('float calibrated_airspeed;');
    fireEvent.click(screen.getByRole('button', { name: types!.file }));
    expect(text()).toContain('typedef enum');
  });
  it('does not offer them for a project of today', () => {
    show(project(toInstances(sampleDesign())));
    expect(screen.queryByLabelText('Shared payload headers')).toBeNull();
  });
});
