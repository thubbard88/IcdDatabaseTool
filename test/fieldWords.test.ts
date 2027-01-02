import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { FIELDS, labelled, labelWithUnit, textOf } from '../src/core/fieldWords';

const read = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((x) => (x.isDirectory() ? read(join(dir, x.name)) : /\.tsx?$/.test(x.name) ? [readFileSync(join(dir, x.name), 'utf8')] : []));
const forms = [...read('src/webview/components'), ...read('src/webview/screens'), ...read('src/core/bindings'), ...read('src/webview/lib/bindings'), ...['deviceEdit', 'analogEdit'].map((x) => readFileSync(`src/core/${x}.ts`, 'utf8')), ...read('src/core/protocols')].join('\n');
const sheets = readFileSync('src/core/sheets/columns.ts', 'utf8');
/** As the whole of a text in the source, with or without a unit behind it. */
const isIn = (source: string, label: string) => new RegExp(`['"\`>]${label.replace(/[.*+?^\${}()|[\]\\]/g, '\\$&')}(, [^'"\`<]{1,12}| \\([^)]{1,16}\\))?['"\`<{ ]`).test(source);

const labels = (x: unknown, path: string): [string, string][] => (typeof x === 'string' ? [[path, x]] : Array.isArray(x) ? [[path, x[0] as string]]
  : [...('label' in (x as object) && typeof (x as { label: unknown }).label === 'string' && ('parts' in (x as object) || 'choices' in (x as object) || 'one' in (x as object)) ? [[path, (x as { label: string }).label] as [string, string]] : []),
    ...Object.entries(((x as { parts?: object }).parts ?? ('choices' in (x as object) || 'one' in (x as object) ? {} : x)) as object).flatMap(([k, y]) => labels(y, `${path}.${k}`))]);

/** What is on no form: worked out by the program, only seen in a drawing, or kept for another version. */
const ON_NO_FORM = [
  'Folded in the project tree', 'Date', 'Units in a row', 'Heavier line every', 'Highest unit on the left', 'Heading on the left', 'Heading on the right', 'Note on the scale', 'In code', 'Kept from another version', 'Message of the description',
  'Ending of names in code', 'Senders to settle', 'Layout set aside', 'Shared frame', 'Name in requirement IDs', 'Place on the diagram', 'Across', 'Down', 'Drawn as', 'Colour of the area', 'How requirement IDs are made', 'Numbered by order until', 'Names in requirement IDs',
  'Steps that are enough for it', 'Strapped IDs', 'Message on a bus', 'IDs in libraries', 'Came from', 'ID in the library', 'Label there', 'Source document', 'Hash of the package',
  // Hardware that a description says once: stored, and not on a screen yet (#408).
  'Set here', 'Source output in the description', 'Receiver in the description', 'Wire of the source', 'Wire of the receiver',
  'LRUs that make the value themselves',
  'ID of the supplier', 'Read on', 'Rows taken in', 'SHA-256 of the file', 'Sheets of the supplier',
  // Blocks of software: stored, and not on a screen yet (#428). A name goes from here when a form has it.
  'Bazel label', 'Call', 'Calls', 'Chart', 'Edge', 'Elements', 'Full C++ name', 'Gives back', 'Header file', 'Initial value', 'LRUs that run it', 'Line from', 'May have no line', 'Members', 'Name of the class', 'Number of in ports', 'On entry', 'On exit',
  'Outer state', 'Parameters', 'Passes on', 'Rate change', 'Reads the value of the last step', 'Start step', 'Starts in', 'States', 'Stored as', 'Transitions', 'Type of the value', 'Unit it was written in', 'Units the numbers were written in',
  'Value before the first step', 'When both are true', 'While in it', 'Written as',
];

it('calls a field what the form calls it that it is edited in, or the sheet where there is no form', () => {
  const all = Object.entries(FIELDS).flatMap(([k, x]) => labels(x, k));
  expect(all.length).toBeGreaterThan(300);
  expect(new Set(all.filter(([, l]) => !isIn(forms, l) && !isIn(sheets, l)).map(([, l]) => l))).toEqual(new Set(ON_NO_FORM));
});

it('has the same words for the values of the signal form', () => {
  // These stand under the same label in the form for signals, so the table cannot take them from somewhere else.
  const form = readFileSync('src/webview/components/NewSignal.tsx', 'utf8');
  const { signals } = FIELDS;
  for (const x of [signals.name, signals.unit, signals.min, signals.max, signals.resolution, signals.accuracy, signals.latencyMs, signals.endToEndMs, signals.bandwidthHz, signals.maxRate, signals.rateHz, signals.description, signals.enumValues.label, signals.type.label]) {
    const label = typeof x === 'string' ? x : x[0];
    expect(isIn(form, label), label).toBe(true);
  }
});

it('has the unit in the label where a form has one, and with the value on Changes', () => {
  expect(labelWithUnit('signals', 'rateHz')).toBe('Required rate (Hz)');
  expect(labelled(['signals', 'ICD-SIG-0611', 'rateHz'])).toEqual({ label: 'Required rate', word: { label: 'Required rate', unit: 'Hz' } });
  expect(textOf(labelled(['signals', 'X', 'rateHz']).word, 100)).toBe('100 Hz');
  expect(textOf(labelled(['buses', 'X', 'loadLimitPct']).word, 50)).toBe('50%');
});

it('says where in a record a value is, and keeps the name of what it does not know', () => {
  expect(labelled(['realizations', 'R', 'frames', 'R-F1', 'rateHz']).label).toBe('Frame R-F1 › Rate');
  expect(labelled(['realizations', 'R', 'channels', 'R-A1', 'receivers', 'DCU', 'converter', 'bits']).label).toBe('Channel R-A1 › Receiver DCU › Bits');
  expect(labelled(['devices', 'D', 'sampling', 'rateHz']).label).toBe('Sample rate');
  expect(labelled(['connectors', 'D|J1', 'pins', '4']).label).toBe('Pin 4');
  expect(labelled(['roles', 'M', 'DCU'])).toMatchObject({ label: 'DCU', word: { choices: { P: 'Sender' } } });
  expect(labelled(['signals', 'S', 'laterField', 'x']).label).toBe('laterField › x');
  expect(labelled(['futureList', 'S', 'constructor']).label).toBe('constructor');
});

it('says a value line by line, without a name of the format', () => {
  const word = (...path: string[]) => labelled(path).word;
  expect(textOf(word('devices', 'D', 'sampling'), { rateHz: 100, method: '' })).toBe('Sampling method: (blank)\nSample rate: 100 Hz');
  expect(textOf(word('devices', 'D', 'ports'), [{ id: 'P1', name: 'CAN1', bus: 'CAN-A', role: 'Transmitter' }])).toBe('Port CAN1:\n  Port ID: P1\n  Bus: CAN-A\n  Role: Transmitter');
  expect(textOf(word('connectors', 'C', 'pins'), { 4: ['CAN H', 'CAN-A', 'Both', '22 AWG', ''] })).toBe('Pin 4:\n  Signal name: CAN H\n  Interface: CAN-A\n  Direction: Both\n  Wire: 22 AWG');
  expect(textOf(word('signals', 'S', 'onChange'), true)).toBe('Yes');
  expect(textOf(word('buses', 'B', 'settings'), [['Bit rate', '500 kbit/s'], ['Load limit', '']])).toBe('Bit rate: 500 kbit/s\nLoad limit: (blank)');
  expect(textOf(word('signals', 'S', 'retiredBy'), 'ICD-SIG-2', 'retiredBy', (f, id) => (f === 'retiredBy' && id === 'ICD-SIG-2' ? '[Mach] (ICD-SIG-2)' : undefined))).toBe('[Mach] (ICD-SIG-2)');
});
