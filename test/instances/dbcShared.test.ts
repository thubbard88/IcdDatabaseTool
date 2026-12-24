import { describe, expect, it } from 'vitest';
import { keptDesign, withDesign } from '../../src/storage/records';
import { named } from '../../src/storage/names';
import { exportDbc } from '../../src/webview/lib/dbc/export';
import { planImport, type Choices } from '../../src/webview/lib/dbc/import';
import { parseDbc } from '../../src/webview/lib/dbc/parse';
import { setFrameFor } from '../../src/webview/lib/frameReach';
import type { Setting } from '../../src/webview/lib/instances/types';
import { sampleProject } from '../../src/webview/model/sample';
import type { Project } from '../../src/webview/model/types';
import { CHOICES } from '../dbcFixture';
import { copy, threeAdcs } from './fixtures';

/* A DBC file and messages that several LRUs send by one definition. */

const IDS = ['0x18F', '0x190', '0x191'];
/** Three ADCs that send one definition on one bus, each with an ID of its own. */
function three({ released = false, configurable = [] as Setting[], codes = true } = {}) {
  const s = threeAdcs({ shared: true, released, configurable: ['address', ...configurable] });
  const d = copy(s.d);
  for (const f of d.definitions.flatMap((x) => x.revisions).flatMap((r) => r.encodings).flatMap((e) => e.frames)) {
    Object.assign(f.layout!, { byteOrder: 'little', bitNumbering: 'lsb0' });
    if (!codes) delete f.code;
  }
  let p = named(withDesign(sampleProject(), d));
  const frames = s.messages.map((id) => p.realizations.find((r) => r.messageId === id)!.frames[0].id);
  frames.forEach((id, i) => { p = setFrameFor(p, id, 'address', true, { address: IDS[i] }); });
  return { p, d, frames };
}
const file = (p: Project) => exportDbc(p, p.buses[0], 'Working copy').text;
const plan = (p: Project, text: string, choices: Partial<Choices> = {}) => planImport(p, p.buses[0].name, parseDbc(text), { ...CHOICES, ...choices });
const revision = (p: Project) => keptDesign(p).definitions[0].revisions[0];
const frame = (p: Project, id: string) => p.realizations.flatMap((r) => r.frames).find((f) => f.id === id)!;
/** The file with the first signal of one message at twice the scale. */
const rescaled = (text: string, id: number) => text.replace(new RegExp(`(BO_ ${id} [^\\n]*\\n SG_ [^(]*\\()([\\d.e-]+)`), (_x, a: string, n: string) => `${a}${Number(n) * 2}`);
const slower = (text: string, id: number) => text.replace(new RegExp(`("GenMsgCycleTime" BO_ ${id}) \\d+`), '$1 100');
/** The file with one message only, as the maker of one LRU would send it. */
const only = (text: string, id: number) => {
  let on = true;
  return text.split('\n').filter((l) => { const m = /^BO_ (\d+)/.exec(l); if (m) on = Number(m[1]) === id; else if (!l.startsWith(' SG_')) on = true; return on && !IDS.some((x) => Number(x) !== id && new RegExp(`(BO_|SG_|VAL_|CM_) ${Number(x)}\\b`).test(l)); }).join('\n');
};

describe('an export', () => {
  it.each([true, false])('names the message of each LRU, with settings for code: %s', (codes) => {
    const { p } = three({ codes });
    expect(file(p).match(/^BO_ \d+ \w+: \d \w+/gm)).toEqual(['BO_ 399 AirData_Status_ADC_L: 8 ADC_L', 'BO_ 400 AirData_Status_ADC_C: 8 ADC_C', 'BO_ 401 AirData_Status_ADC_R: 8 ADC_R']);
  });
  it('comes back as no change', () => {
    const { p } = three();
    const got = plan(p, file(p));
    expect(got.conflicts).toEqual([]);
    expect(got.rows.filter((r) => r.state !== 'same')).toEqual([]);
    expect(got.project).toBe(p);
  });
});

describe('a change of what several LRUs share', () => {
  it('is asked about first, and then reaches all of them', () => {
    const { p, frames } = three();
    const text = rescaled(only(file(p), 399), 399);
    const asked = plan(p, text);
    expect(asked.project).toBe(p);
    expect(asked.conflicts).toEqual([expect.objectContaining({ kind: 'shared', text: 'The file changes AirData_Status 1.2, which ADC-L, ADC-C and ADC-R send.', options: [{ value: 'all', label: 'Change it for all 3 of them' }, { value: 'omit', label: 'Leave the message out' }] })]);
    expect(asked.rows.find((r) => r.id === '0x18F')!.state).toBe('conflict');
    const [{ key }] = asked.conflicts;
    expect(plan(p, text, { answers: { [key]: 'omit' } }).project).toBe(p);
    const done = plan(p, text, { answers: { [key]: 'all' } }).project;
    const scales = (q: Project, id: string) => frame(q, id).layout!.fields.map((f) => (f.code && !Array.isArray(f.code) ? f.code.scale ?? 1 : undefined));
    expect(scales(done, frames[0])).not.toEqual(scales(p, frames[0]));
    for (const id of frames) expect(scales(done, id)).toEqual(scales(done, frames[0]));
    expect(plan(done, text).project).toBe(done);
  });
  it('is left out where another message of the file says otherwise', () => {
    const { p } = three();
    const got = plan(p, rescaled(file(p), 400));
    expect(got.project).toBe(p);
    expect(got.conflicts).toEqual([]);
    expect(got.rows.find((r) => r.id === '0x190')).toMatchObject({ state: 'out', details: [{ text: expect.stringMatching(/^The file has AirData_Status_ADC_L in line \d+ otherwise\. Both are AirData_Status 1\.2/) }] });
  });
  it('is one question where all of the file agree', () => {
    const { p } = three();
    const text = [399, 400, 401].reduce(rescaled, file(p));
    const got = plan(p, text, { answers: { 'shared:message:399/': 'all' } });
    expect(got.conflicts).toHaveLength(1);
    expect(got.rows.filter((r) => r.kind === 'message').map((r) => r.state)).toEqual(['changed', 'same', 'same']);
  });
  it('is refused with a reason when the definition is released, and the rest of the file is taken', () => {
    const { p } = three({ released: true });
    const text = rescaled(file(p), 399).replace('\nBO_ 399', '\nBO_ 80 Extra: 1 FCC_1\n SG_ Beat : 0|4@1+ (1,0) [0|15] "" FCC_2\n\nBO_ 399');
    const got = plan(p, text);
    expect(got.conflicts).toEqual([]);
    expect(got.rows.find((r) => r.id === '0x18F')).toMatchObject({ state: 'out', details: [{ text: 'The file changes AirData_Status 1.2, which is released and cannot be changed. Make a new revision in Messages first.' }] });
    expect(got.rows.find((r) => r.id === '0x50')!.state).toBe('new');
    expect(revision(got.project)).toEqual(revision(p));
  });
});

describe('the rate and the ID', () => {
  it('are set for the one LRU where its interface permits it, also when the definition is released', () => {
    const { p, frames } = three({ released: true, configurable: ['rate'] });
    const text = slower(file(p), 400).replaceAll(/\b401\b/g, '500');
    const answers = { 'moved:message:500': 'move' };
    const got = plan(p, text, { answers });
    expect(got.conflicts.map((c) => c.kind)).toEqual(['moved']);
    expect(got.rows.find((r) => r.id === '0x190')!.details.map((x) => x.text)).toEqual([expect.stringMatching(/every 100 ms.*This is for ADC-C only\.$/)]);
    expect(frames.map((id) => frame(got.project, id).rateHz)).toEqual([frame(p, frames[0]).rateHz, 10, frame(p, frames[2]).rateHz]);
    expect(frames.map((id) => frame(got.project, id).address)).toEqual(['0x18F', '0x190', '0x1F4']);
    expect(revision(got.project)).toEqual(revision(p));
    expect(plan(got.project, text, { answers }).project).toBe(got.project);
  });
  it('are asked about where the interface does not', () => {
    const { p, frames } = three();
    const text = slower(only(file(p), 399), 399);
    const got = plan(p, text);
    expect(got.conflicts.map((c) => c.kind)).toEqual(['shared']);
    const all = plan(p, text, { answers: { [got.conflicts[0].key]: 'all' } }).project;
    expect(frames.map((id) => frame(all, id).rateHz)).toEqual([10, 10, 10]);
  });
  it('are refused where the definition is released as well', () => {
    const { p } = three({ released: true });
    const got = plan(p, slower(file(p), 399));
    expect(got.project).toBe(p);
    expect(got.rows.find((r) => r.id === '0x18F')).toMatchObject({ state: 'out', details: [{ text: expect.stringMatching(/^AirData_Status 1\.2 is released and cannot be changed\. Make a new revision/) }] });
  });
});

describe('which LRU a message is of', () => {
  it('is said by its ID, where the file has the name of the message alone', () => {
    const { p } = three();
    const got = plan(p, file(p).replaceAll('AirData_Status_ADC_C', 'AirData_Status'));
    expect(got.conflicts).toEqual([]);
    expect(got.project).toBe(p);
  });
  it('is said by its sender on another bus', () => {
    const { d } = three();
    const p = named(withDesign(sampleProject(), { ...d, buses: [...d.buses, { ...copy(d.buses[0]), id: 'ICD-BUS-0109', name: 'CAN-Z', code: 'CAN-Z' }] }));
    const got = planImport(p, 'CAN-Z', parseDbc('BU_: ADC_C\nBO_ 80 AirData_Status: 8 ADC_C\n'), { ...CHOICES, answers: { 'port:ADC_C': 'new' } });
    expect(got.conflicts.find((c) => c.kind === 'message')?.text).toBe('The project has a message AirData_Status from ADC-C already.');
  });
});
