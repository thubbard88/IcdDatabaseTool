import { describe, expect, it } from 'vitest';
import { exportDbc } from '../src/webview/lib/dbc/export';
import { planImport, type Choices } from '../src/webview/lib/dbc/import';
import { parseDbc } from '../src/webview/lib/dbc/parse';
import { cryptoRandom, NUMBERS, numbers } from '../src/webview/lib/newNumbers';
import { NOT_SUBSCRIBED } from '../src/webview/lib/subscribeGuard';
import { publishersOf, subscribersOf } from '../src/webview/lib/routing';
import { runChecks } from '../src/webview/lib/checks';
import { sampleProject } from '../src/webview/model/sample';
import type { Layout, Project } from '../src/webview/model/types';
import { hardware } from './addSignalFixture';
import { CHOICES } from './dbcFixture';

/* An import into the example project, which has buses, devices and messages that were not made by one. */

const AIR = 'ICD-PHY-0301';
const layoutOf = (p: Project) => p.realizations.find((r) => r.id === AIR)!.frames[0].layout!;
/** The byte order of the frame is not recorded in the example. */
const settled = (order: Pick<Layout, 'byteOrder' | 'bitNumbering'> = { byteOrder: 'little', bitNumbering: 'lsb0' }): Project => {
  const p = sampleProject();
  return { ...p, realizations: p.realizations.map((r) => (r.id === AIR ? { ...r, frames: r.frames.map((f) => ({ ...f, layout: { ...f.layout!, ...order } })) } : r)) };
};
const plan = (p: Project, text: string, choices: Partial<Choices> = {}, bus = 'CAN-A') => planImport(p, bus, parseDbc(text), { ...CHOICES, subsystem: 'air', ...choices });
const file = (p: Project) => exportDbc(p, p.buses.find((b) => b.name === 'CAN-A')!, 'Working copy').text;
const errors = (p: Project) => runChecks(p).findings.filter((f) => f.level === 'Error').length;

describe('the frame of the example', () => {
  const p = settled();
  const text = file(p);
  it('goes out and comes back as no change', () => {
    expect(text).toMatch(/BO_ 399 AirData_Status: 8 ADC_1\n SG_ /);
    expect(plan(p, text).project).toBe(p);
    expect(plan(p, text).kept).toHaveLength(4);
  });
  it('gets the byte order that was not recorded, when the file has every field', () => {
    const q = plan(sampleProject(), text);
    expect(q.rows.find((r) => r.id === '0x18F')!.details[0].text).toMatch(/Its byte order was not recorded/);
    expect(layoutOf(q.project)).toMatchObject({ byteOrder: 'little', bitNumbering: 'lsb0' });
    expect(layoutOf(q.project).fields).toEqual(layoutOf(p).fields);
    expect(plan(q.project, text).project).toBe(q.project);
  });
  it('is not touched without that when a field is not in the file, because where its bits are is not known', () => {
    const q = sampleProject();
    const got = plan(q, text.replace(/ SG_ mach.*\n/, '').replace(/.*\bmach\b.*\n/g, ''));
    expect(got.rows.find((r) => r.id === '0x18F')).toMatchObject({ state: 'out', details: [{ text: expect.stringMatching(/not recorded/) }] });
    expect(got.project).toBe(q);
  });
  it('asks nothing about a message that is left out whatever the answer', () => {
    const q = sampleProject();
    const other = text.replace('AirData_Status: 8 ADC_1', 'AirData_Status: 8 FCC_A');
    // With every field in the file, the sender is a question.
    expect(plan(p, other).conflicts.map((c) => c.kind)).toEqual(['publisher']);
    const got = plan(q, other.replace(/ SG_ mach.*\n/, '').replace(/.*\bmach\b.*\n/g, ''));
    expect(got.rows.find((r) => r.id === '0x18F')!.state).toBe('out');
    expect(got.conflicts).toEqual([]);
  });
  it('moves one field and leaves names, colours, details and requirements of the others alone', () => {
    const line = text.split('\n').find((l) => l.includes(' SG_ mach'))!;
    expect(line).toBeTruthy();
    const got = plan(p, text.replace(line, line.replace(/\(([\d.e-]+),/, (_x, n: string) => `(${Number(n) * 2},`)));
    expect(got.conflicts).toEqual([]);
    const [was, now] = [layoutOf(p), layoutOf(got.project)];
    const at = was.fields.findIndex((f) => f.name === '[Mach]');
    expect(now.fields.filter((_f, i) => i !== at)).toEqual(was.fields.filter((_f, i) => i !== at));
    expect(now.fields[at]).toMatchObject({ tag: was.fields[at].tag, color: was.fields[at].color, start: was.fields[at].start });
    expect(got.project.signals).toBe(p.signals);
    expect(got.project.messages).toBe(p.messages);
  });
});

describe('a node', () => {
  const text = 'BU_: ADC_1 FCC_A\nBO_ 80 Extra: 1 ADC_1\n SG_ Beat : 0|4@1+ (1,0) [0|15] "" FCC_A\nBA_DEF_ BO_ "GenMsgCycleTime" INT 0 1000;\nBA_DEF_DEF_ "GenMsgCycleTime" 100;\n';
  it('is the LRU of that name, and gets no second port. It does not receive a message that the file does not define wholly', () => {
    const p = sampleProject();
    const got = plan(p, text);
    const q = got.project;
    expect(q.devices).toBe(p.devices);
    const m = q.messages.find((x) => x.name === 'Extra')!;
    expect(m.subsystemId).toBe('air');
    expect([publishersOf(q, m), subscribersOf(q, m)]).toEqual([['ADC-1'], []]);
    // A DBC file has no resolution and no rate of a signal (#307).
    expect(got.notes.filter((n) => n.what === NOT_SUBSCRIBED).map((n) => n.text)).toEqual(['FCC-A cannot be a receiver of Extra. It is not completely defined. Logical: [Beat] has no resolution or rate.']);
    expect(errors(q)).toBe(errors(p));
  });
  it('that has a free port asks which one it is', () => {
    const p = hardware({ without: ['ADC-1', 'FCC-A', 'FCC-B'] });
    const got = plan(p, text, {}, 'CAN-B');
    expect(got.project).toBe(p);
    const ports = got.conflicts.filter((c) => c.kind === 'port');
    expect(ports.map((c) => c.options.map((o) => o.label))).toEqual([['Wire CAN2 to CAN-B', 'Add a port to it', 'Leave its wiring as it is'], ['Wire CAN2 to CAN-B', 'Add a port to it', 'Leave its wiring as it is']]);
    const answers = Object.fromEntries(ports.map((c) => [c.key, c.options[0].value]));
    const q = plan(p, text, { answers }, 'CAN-B').project;
    expect(q.devices.find((d) => d.id === 'ADC-1')!.ports.filter((x) => x.bus === 'CAN-B').map((x) => x.name)).toEqual(['CAN2']);
    expect(plan(q, text, { answers }, 'CAN-B').project).toBe(q);
  });
});

describe('a message the project has', () => {
  it('on another bus can be the same one, and is then sent on both', () => {
    const p = hardware();
    const name = p.messages.find((m) => m.id === 'ICD-MSG-0143')!.name;
    const text = `BU_: ADC_1\nBO_ 80 ${name}: 8 ADC_1\n`;
    const [c] = plan(p, text, {}, 'CAN-B').conflicts;
    expect(c).toMatchObject({ kind: 'message', options: [{ value: 'same' }, { value: 'apart' }, { value: 'omit' }] });
    const q = plan(p, text, { answers: { [c.key]: 'same' } }, 'CAN-B').project;
    expect(q.realizations.filter((r) => r.messageId === 'ICD-MSG-0143').map((r) => r.bus)).toEqual(['CAN-A', 'CAN-B']);
    expect(q.messages).toBe(p.messages);
  });
  it('without an ID on this bus gets the one of the file', () => {
    const p = sampleProject();
    const { name } = p.messages.find((m) => m.id === 'ICD-MSG-0150')!;
    const got = plan(p, `BU_: FCC_A\nBO_ 80 ${name}: 4 FCC_A\n`);
    expect(got.rows.find((r) => r.name === name)!.state).toBe('changed');
    expect(got.project.realizations.find((r) => r.id === 'ICD-PHY-0304')!.frames[0]).toMatchObject({ id: 'ICD-PHY-0304-F1', address: '0x50', rateHz: 20, payloadBytes: 4 });
  });
});

it('gives new records IDs nothing has', () => {
  const p = sampleProject();
  const q = plan(p, 'BU_: NEW_1 NEW_2\nBO_ 80 One: 1 NEW_1\n SG_ A : 0|4@1+ (1,0) [0|0] "" NEW_2\nBO_ 81 Two: 1 NEW_1\n SG_ B : 0|4@1+ (1,0) [0|0] "" NEW_2\n').project;
  const ids = [...q.signals.map((s) => s.id), ...q.messages.map((m) => m.id), ...q.realizations.map((r) => r.id), ...q.devices.map((d) => d.uid)];
  expect(new Set(ids).size).toBe(ids.length);
  expect(q.messages.length).toBe(p.messages.length + 2);
});

it('compares a file of a thousand messages in reasonable time', () => {
  // As in the product. Counting up from one number, as tests do, goes past all given before for each new one.
  Object.assign(NUMBERS, numbers(cryptoRandom));
  const p = sampleProject();
  const text = `BU_: ADC_1 FCC_A\n${Array.from({ length: 1000 }, (_, i) => `BO_ ${1000 + i} Msg_${i}: 8 ADC_1\n${Array.from({ length: 8 }, (_x, k) => ` SG_ S_${i}_${k} : ${k * 8}|8@1+ (1,0) [0|0] "" FCC_A\n`).join('')}`).join('')}`;
  const from = performance.now();
  const q = plan(p, text).project;
  const middle = performance.now();
  expect(q.signals.length).toBe(p.signals.length + 8000);
  expect(plan(q, text).project).toBe(q);
  const took = [middle - from, performance.now() - middle];
  expect(Math.max(...took), took.join(' ')).toBeLessThan(20_000);
}, 60_000);
