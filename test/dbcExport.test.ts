import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { subscribe } from '../src/webview/lib/designEdits';
import { exportDbc } from '../src/webview/lib/dbc/export';
import { planImport } from '../src/webview/lib/dbc/import';
import { parseDbc } from '../src/webview/lib/dbc/parse';
import { readBytes, writeBytes } from '../src/webview/lib/dbc/text';
import type { Project, Realization } from '../src/webview/model/types';
import { canProject, CHOICES, countsIn, dbcPath, dbcText, vectors } from './dbcFixture';

const LONG = 'Cabin_Pressure_Controller_Outflow_Valve_Position';

/** What a project can hold that a DBC file has trouble with. */
function rich(): Project {
  const dbc = parseDbc(dbcText('classic.dbc'));
  let p = planImport(canProject({ 'Identifier length': '11-bit' }), 'BUS', dbc, CHOICES).project;
  const table = planImport(canProject({ 'Identifier length': '11-bit' }), 'BUS', dbc, CHOICES).conflicts[0].key;
  p = planImport(canProject({ 'Identifier length': '11-bit' }), 'BUS', dbc, { ...CHOICES, answers: { [table]: 'apart' } }).project;
  // An import leaves these out since #307, as the file does not define its messages wholly. A project can have them all the same.
  p = subscribe(p, dbc.messages.flatMap((m) => [...new Set(m.signals.flatMap((s) => s.receivers))].map((device) => ({ messageId: p.messages.find((x) => x.name === m.name)!.id, device }))));
  const change = (name: string, by: (r: Realization) => Realization) => { const { id } = p.messages.find((m) => m.name === name)!; p = { ...p, realizations: p.realizations.map((r) => (r.messageId === id ? by(r) : r)) }; };
  const frame = (name: string, by: (f: Realization['frames'][number]) => Realization['frames'][number]) => change(name, (r) => ({ ...r, frames: r.frames.map(by) }));

  // Two transmissions of one message on the bus, as two LRUs of one kind make them (#164).
  const first = p.realizations.find((r) => r.messageId === p.messages.find((m) => m.name === 'Display_Alive')!.id)!;
  p = { ...p, realizations: [...p.realizations, { ...first, id: 'ICD-PHY-9001', frames: first.frames.map((f) => ({ ...f, id: 'ICD-PHY-9001-F1', address: '0x402' })) }] };
  // Names of more than 32 characters, two of them the same up to there, and texts with characters that need care.
  p = {
    ...p,
    messages: p.messages.map((m) => (m.name === 'Vibration' ? { ...m, name: LONG, description: 'Ends in a backslash \\' } : m)),
    signals: p.signals.map((s) => (s.name === '[Oil_Temp]' ? { ...s, unit: '°C', description: 'A "quoted" word, 5 µm and 3 Ω' } : s.name === '[Fuel_Data Pump_State]' ? { ...s, enumValues: [...s.enumValues!, { value: 2, name: 'Spare', meaning: '', reserved: true }] } : s)),
  };
  frame(LONG, (f) => ({ ...f, layout: { ...f.layout!, fields: f.layout!.fields.map((x, i) => ({ ...x, code: { ...x.code as object, name: `${LONG}_${i}` } as typeof x.code })) } }));
  // Neither a whole number of milliseconds, nor an encoding for every field.
  frame('Orphan', (f) => ({ ...f, rateHz: 3 }));
  frame('Engine_Speeds', (f) => ({ ...f, layout: { ...f.layout!, fields: f.layout!.fields.map((x) => (x.name === '[Start_Count]' ? { ...x, code: undefined } : x)) } }));
  // Both in one field, as code reads packed values.
  frame('Fuel_Data', (f) => {
    const [a, b, ...rest] = f.layout!.fields;
    const bits = (x: typeof a) => ({ ...x.code as Exclude<typeof x.code, unknown[] | undefined>, startBit: x.start, bitLength: x.len, signalId: x.signalId });
    return { ...f, layout: { ...f.layout!, fields: [{ tag: 'P', name: 'Packed', start: a.start, len: b.start + b.len - a.start, color: a.color, detail: '', code: [bits(a), bits(b)] }, ...rest] } };
  });
  return p;
}

const p = rich();
const out = exportDbc(p, p.buses[0], 'Working copy');

describe('the exported file', () => {
  it('is the one that cantools and canmatrix have read', () => {
    const { bytes } = writeBytes(out.text);
    // To make it again: UPDATE_DBC=1 npx vitest run test/dbcExport.test.ts, and then fixtures/dbc/vectors.py.
    if (process.env.UPDATE_DBC) writeFileSync(dbcPath('exported.dbc'), bytes);
    expect(readBytes(readFileSync(dbcPath('exported.dbc'))).text).toBe(readBytes(bytes).text);
  });

  it('holds the counts and values the workbench has in the frames of cantools', () => {
    const v = vectors.exported;
    const seen = new Set<string>();
    for (const x of v.frames) {
      const f = p.realizations.flatMap((r) => r.frames).find((y) => Number(y.address) === x.id)!;
      const got = countsIn(p, f, x.data);
      for (const [name, raw] of Object.entries(x.raw)) {
        const at = got.get(name) ?? got.get(longName(x.id, name))!;
        seen.add(`${x.id} ${name}`);
        expect(at.raw, `${name} in ${x.data}`).toBe(raw);
        expect(at.raw * (at.code.scale ?? 1) + (at.code.offset ?? 0)).toBeCloseTo(x.values[name], 9);
      }
    }
    expect(seen.size).toBe(v.messages.flatMap((m) => m.signals).length);
  });

  it('gives two frames of one message names of their own', () => {
    expect(vectors.exported.messages.filter((m) => m.name.startsWith('Display_Alive')).map((m) => [m.id, m.name])).toEqual([[1024, 'Display_Alive'], [1026, 'Display_Alive_402']]);
  });

  it('says what is not in it', () => {
    const left = out.left.map((x) => `${x.item}: ${x.text}`).join('\n');
    expect(left).toMatch(/\[Start_Count\] in Engine_Speeds .*Its encoding is not recorded/);
    expect(left).toMatch(/Orphan .*3 Hz is not a whole number of milliseconds/);
    expect(left).toMatch(/Orphan .*The file names no sender/);
    expect(left).toMatch(/Pump_State\] in Fuel_Data .*does not say that Spare is set aside/);
    expect(left).toMatch(/A blank was put after a backslash/);
    expect(writeBytes(out.text).lost).toEqual(['Ω']);
  });

  it('is read back as no change, with long names, packed fields and both frames of one message', () => {
    const got = planImport(p, 'BUS', parseDbc(out.text), CHOICES);
    expect(got.conflicts).toEqual([]);
    expect(got.rows.filter((r) => r.state !== 'same')).toEqual([]);
    expect(got.project).toBe(p);
  });

  it('leaves out a frame that cannot be sent as it is, with the reason', () => {
    const bad = (change: object) => exportDbc({ ...p, realizations: p.realizations.map((r, i) => (i ? r : { ...r, frames: r.frames.map((f) => ({ ...f, ...change })) })) }, p.buses[0], '').left[0];
    expect(bad({ address: undefined })).toEqual({ item: expect.stringContaining('Engine_Speeds'), text: 'Not in the file. No frame ID has been chosen.' });
    expect(bad({ address: '0x200' })).toEqual({ item: expect.stringContaining('Fuel_Data'), text: 'Not in the file. Engine_Speeds has the same frame ID.' });
    expect(bad({ address: '0x900' }).text).toMatch(/^Not in the file\./);
    expect(bad({ payloadBytes: 4 }).text).toMatch(/^Not in the file\./);
  });
});

function longName(id: number, short: string): string {
  const m = parseDbc(out.text).messages.find((x) => x.id === id)!;
  return [...m.signals].find((s) => s.name.slice(0, 20) === short.slice(0, 20) && out.text.includes(`BA_ "SystemSignalLongSymbol" SG_ ${id} ${short} "${s.name}";`))!.name;
}
