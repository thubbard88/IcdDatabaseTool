import { describe, expect, it } from 'vitest';
import { designOfStored, kept } from '../src/storage/records';
import { projectWith } from '../src/webview/lib/editRecords';
import { enterFrame } from '../src/webview/lib/descriptions/frameEntry';
import { pastedRows, readPaste, split } from '../src/webview/lib/descriptions/table/paste';
import { changeRequirements } from '../src/webview/lib/descriptions/table/requirements';
import { enterRows, fill, fromOtherPorts, rowsEdit, type Cells, type TableRow, type TableSettings } from '../src/webview/lib/descriptions/table/rows';
import type { Place } from '../src/webview/lib/descriptions/entry';
import { trialIds } from '../src/webview/lib/instances/sharedEdit';
import type { InstanceDesign } from '../src/webview/lib/instances/types';
import { emptyForm } from '../src/webview/lib/newSignal';
import { saveType } from '../src/webview/lib/interfaces';
import { emptyProject } from '../src/webview/model/empty';
import type { DeviceType, Project } from '../src/webview/model/types';

/* The rows of the table of a port (#370): what is proposed, what is read from pasted text, and what is made of them. */

const TYPE: DeviceType = { id: 'T-1', name: 'Air data computer', ports: [{ id: 'CAN1', protocol: 'CAN', direction: 'Transmit' }, { id: 'A1', protocol: 'ARINC 429', direction: 'Transmit' }] };
const ids = trialIds();
const port = (id: string) => TYPE.ports.find((x) => x.id === id)!;
const message = { output: '', name: 'Air_data', subsystem: '+', newSubsystem: 'Air' };
const settings: TableSettings = { bytes: '8', byteOrder: 'little', message };

/** A description that sends two numbers and a flag on CAN, entered by the single forms. */
function onCan(): { p: Project; d: InstanceDesign; revisionId: string } {
  let p = saveType(emptyProject(), TYPE);
  const signal = (name: string, more: object) => ({ id: '', form: { ...emptyForm(), name, ...more }, values: '' });
  const got = enterFrame(p, designOfStored(kept(p)), { type: TYPE, port: port('CAN1') }, {
    address: '0x100', rate: '20', bytes: '8', byteOrder: 'little', message,
    rows: [
      { signal: signal('Altitude', { min: '-2000', max: '60000', unit: 'ft' }), start: '0', width: '24', raw: '', scale: '1', offset: '0' },
      { signal: signal('Speed', { min: '0', max: '512', unit: 'kt', resolution: '0.125' }), start: '24', width: '16', raw: '', scale: '0.125', offset: '0' },
      { signal: signal('Valid', { type: 'bool' }), start: '40', width: '1', raw: '', scale: '', offset: '' },
    ],
  }, ids);
  expect(got.problems).toEqual({});
  p = projectWith(p, got.result.design);
  const d = designOfStored(kept(p));
  return { p, d, revisionId: d.interfaces[0].revisions[0].id };
}
const place = (id: string, revisionId?: string): Place => ({ type: TYPE, port: port(id), ...(revisionId ? { revisionId } : {}) });
const all = () => true;

describe('rows from another port', () => {
  it('are the signals sent elsewhere and not here, with all that can be proposed', () => {
    const { p, d, revisionId } = onCan();
    const at = place('A1', revisionId);
    const r = d.interfaces[0].revisions[0];
    const rows = fromOtherPorts(p, d, r, port('A1'));
    expect(rows.map((x) => p.signals.find((s) => s.id === x.signalId)!.name)).toEqual(['[Altitude]', '[Speed]', '[Valid]']);
    const cells = fill(p, d, at, rows, {}, all).map((x) => x.cells);
    // The label is not made up.
    expect(cells.map((c) => c.label)).toEqual([undefined, undefined, undefined]);
    expect(cells[0]).toMatchObject({ rate: '20', sdi: '00 = all receivers', ssm: '11 = normal operation', scale: '1', first: '13', last: '28' });
    expect(cells[1]).toMatchObject({ scale: '0.125', first: '16' });
    expect(cells[2]).toMatchObject({ first: '11', last: '11', ssm: '00 = normal operation' });
    expect(fromOtherPorts(p, d, r, port('CAN1'))).toEqual([]);
  });

  it('are made once each has its label, and nothing with one refused', () => {
    const { p, d, revisionId } = onCan();
    const at = place('A1', revisionId);
    const rows = fromOtherPorts(p, d, d.interfaces[0].revisions[0], port('A1'));
    const typed: Record<string, Cells> = { [rows[0].key]: { label: '203' }, [rows[1].key]: { label: '203' } };
    const got = enterRows(p, d, at, rows, fill(p, d, at, rows, typed, all), settings, all, ids);
    expect(Object.keys(got.problems)).toEqual([rows[1].key, rows[2].key]);
    expect(got.problems[rows[1].key].label).toMatch(/has a word already/);
    expect(got.problems[rows[2].key].label).toBe('Give the word a label.');
    expect(rowsEdit(p, at, rows, typed, settings, all)(d, ids).design).toBe(d);
    typed[rows[1].key] = { label: '206' };
    typed[rows[2].key] = { label: '270' };
    const made = rowsEdit(p, at, rows, typed, settings, all)(d, ids);
    expect(made.problems).toEqual([]);
    const def = made.design.definitions[0].revisions.at(-1)!;
    expect(def.encodings.map((e) => [e.name, e.frames.length])).toEqual([['CAN', 1], ['ARINC 429', 3]]);
    expect(made.design.interfaces[0].revisions[0].outputs[0].ports).toEqual(['CAN1', 'A1']);
    // Nothing is left to take from the other port.
    expect(fromOtherPorts(projectWith(p, made.design), made.design, made.design.interfaces[0].revisions[0], port('A1'))).toEqual([]);
  });

  it('shares a word among flags, at the next free bit', () => {
    const { p, d, revisionId } = onCan();
    const at = place('A1', revisionId);
    const flag = (key: string, name: string): TableRow => ({ key, output: d.interfaces[0].revisions[0].outputs[0].id, signalId: '', kind: 'add', given: { type: 'bool', name, label: '271', rate: '10' } });
    const rows = [flag('a', 'Heater'), flag('b', 'Test')];
    const filled = fill(p, d, at, rows, {}, all);
    expect(filled.map((x) => [x.cells.first, x.cells.sdi, x.joins])).toEqual([['11', '00 = all receivers', false], ['12', '', true]]);
    const got = enterRows(p, d, at, rows, filled, settings, all, ids);
    expect(got.problems).toEqual({});
    expect(got.result.design.definitions[0].revisions.at(-1)!.encodings[1].frames).toHaveLength(1);
  });

  it('packs the frames of CAN that have one ID, one behind the other', () => {
    const p = saveType(emptyProject(), TYPE);
    const d = designOfStored(kept(p));
    const at = place('CAN1');
    const row = (key: string, name: string): TableRow => ({ key, output: '', signalId: '', kind: 'add', given: { type: 'float', name, min: '0', max: '1000', scale: '1', rate: '10' } });
    const rows = [row('a', 'One'), row('b', 'Two'), row('c', 'Three')];
    const typed = { a: { address: '0x200' }, b: { address: '0x200' }, c: { address: '0x201' } };
    const filled = fill(p, d, at, rows, typed, all);
    expect(filled.map((x) => [x.cells.start, x.cells.width])).toEqual([['0', '16'], ['16', '16'], ['0', '16']]);
    const chosen = settings;
    const got = enterRows(p, d, at, rows, filled, chosen, all, ids);
    expect(got.problems).toEqual({});
    const frames = got.result.design.definitions[0].revisions[0].encodings[0].frames;
    expect(frames.map((f) => [f.address, f.signalIds!.length])).toEqual([['0x200', 2], ['0x201', 1]]);
    // One message, one subsystem, one specification.
    expect([got.result.design.definitions.length, got.result.design.subsystems.length, got.result.design.interfaces.length]).toEqual([1, 1, 1]);
    // A row that is left out is not judged.
    const some = enterRows(p, d, at, rows, fill(p, d, at, rows, {}, (k) => k === 'a'), chosen, (k) => k === 'a', ids);
    expect(Object.keys(some.problems)).toEqual(['a']);
  });
});

describe('pasted text', () => {
  it('is split by tabs, commas, wide blanks or single blanks', () => {
    expect(split('a\tb c\n1\t2')).toEqual([['a', 'b c'], ['1', '2']]);
    expect(split('a;b\n1;2')).toEqual([['a', 'b'], ['1', '2']]);
    expect(split('Label   Parameter\n203   Baro Altitude')).toEqual([['Label', 'Parameter'], ['203', 'Baro Altitude']]);
    expect(split('203 Baro Altitude ft 1')).toEqual([['203', 'Baro Altitude', 'ft', '1']]);
  });

  it('has its columns told by the heading', () => {
    const read = readPaste('Label\tParameter\tSDI\tBits\tResolution\tRange\tUpdate (Hz)\tUnits\n203\tBaro Altitude\t00\t11-28\t1 ft\t-2000 to 60000\t20\tft', true);
    expect(read.columns).toEqual(['label', 'name', 'sdi', 'bits', 'scale', 'range', 'rate', 'unit']);
    expect(read.rows).toHaveLength(1);
    expect(readPaste('CAN ID\tSignal\tStart bit\tLength\tPeriod ms\n0x100\tMach\t0\t16\t50', false).columns).toEqual(['address', 'name', 'first', 'width', 'period']);
  });

  it('has them told by what is in them, without a heading', () => {
    expect(readPaste('203   Baro Altitude   11-28   ft   20 Hz\n205   Mach Number   11-28   kt   10 Hz', true).columns).toEqual(['label', 'name', 'bits', 'unit', 'rate']);
    expect(readPaste('0x100\tMach Number\t42', false).columns).toEqual(['address', 'name', 'skip']);
  });

  it('fills the rows of signals that are known, and adds those that are new', () => {
    const { p, d, revisionId } = onCan();
    const rows = fromOtherPorts(p, d, d.interfaces[0].revisions[0], port('A1'));
    const text = 'Label\tName\tRate (Hz)\tBits\tScale\tRange\tUnit\n203\taltitude\t25\t12-28\t\t\t\n310\tWind Speed\t5\t\t0.5\t0..250\tkt';
    const got = pastedRows(p, readPaste(text, true), rows, rows[0].output);
    expect(got).toHaveLength(4);
    expect(got[0].given).toEqual({ label: '203', rate: '25', first: '12', last: '28' });
    expect(got[3]).toMatchObject({ signalId: '', given: { type: 'float', name: 'Wind Speed', label: '310', rate: '5', scale: '0.5', min: '0', max: '250', unit: 'kt' } });
    const at = place('A1', revisionId);
    const on = (k: string) => k !== rows[1].key && k !== rows[2].key;
    const made = enterRows(p, d, at, got, fill(p, d, at, got, {}, on), settings, on, ids);
    expect(made.problems).toEqual({});
    expect(made.result.design.signals.map((s) => s.name)).toContain('[Wind Speed]');
  });
});

describe('requirements of several signals', () => {
  it('are changed as one, and nothing with one value refused', () => {
    const { p } = onCan();
    const [a, b, flag] = p.signals.map((s) => s.id);
    const bad = changeRequirements(p, { [a]: { latencyMs: '40' }, [b]: { latencyMs: 'soon' } });
    expect(bad.project).toBe(p);
    expect(Object.keys(bad.problems)).toEqual([b]);
    const got = changeRequirements(p, { [a]: { latencyMs: '40', endToEndMs: '100', description: 'Pressure altitude' }, [b]: { latencyMs: '40' }, [flag]: { resolution: '1' } });
    expect(got.changed).toEqual(['[Altitude]', '[Speed]']);
    expect(got.project.signals[0]).toMatchObject({ latencyMs: 40, endToEndMs: 100, description: 'Pressure altitude' });
    expect(got.replaced).toEqual([]);
    const committed = { ...p, committed: { ...p.committed, signals: p.signals } };
    expect(changeRequirements(committed, { [a]: { latencyMs: '40' } }).replaced).toEqual(['[Altitude]']);
  });

  it('replace a committed signal with all that uses it, but never in a released message', () => {
    const { p, d } = onCan();
    const [a, b] = p.signals.map((s) => s.id);
    const signals = p.signals.map((s) => (s.id === a ? { ...s, requirements: [{ id: 'REQ-1', text: 'Altitude is sent.' }] } : s)) as Project['signals'];
    const now: Project = { ...p, signals, mappings: [{ signalId: a, device: 'DU-1', variable: 'alt_ft' }] as Project['mappings'], committed: { ...p.committed, signals } };
    const got = changeRequirements(now, { [a]: { latencyMs: '40' }, [b]: { rateHz: '10' } });
    expect(got.problems).toEqual({});
    expect(got.replaced).toEqual(['[Altitude]', '[Speed]']);
    const old = got.project.signals.find((s) => s.id === a)!;
    const next = got.project.signals.find((s) => s.id === old.retiredBy)!;
    expect(next).toMatchObject({ name: '[Altitude]', latencyMs: 40, replaces: a, requirements: [{ id: 'REQ-1' }] });
    const m = designOfStored(kept(got.project)).definitions[0].revisions[0];
    expect(m.signalIds).toContain(next.id);
    expect(m.signalIds).not.toContain(a);
    expect(m.encodings[0].frames[0].layout!.fields.map((f) => f.signalId)).toContain(next.id);
    expect(got.project.mappings[0]).toMatchObject({ signalId: next.id, variable: 'alt_ft' });

    // The words that describe it are no part of what is fixed.
    const said = changeRequirements(now, { [a]: { description: 'Pressure altitude' } });
    expect([said.changed, said.replaced]).toEqual([['[Altitude]'], []]);
    expect(said.project.signals[0]).toMatchObject({ id: a, description: 'Pressure altitude' });

    const released = projectWith(now, { ...d, signals, definitions: d.definitions.map((x) => ({ ...x, revisions: x.revisions.map((r) => ({ ...r, state: 'released' as const })) })) });
    const no = changeRequirements({ ...released, committed: now.committed }, { [a]: { latencyMs: '40' } });
    expect(no.problems[a].latencyMs).toMatch(/released/);
  });
});
