import { describe, expect, it } from 'vitest';
import { csvRows, toCsv } from '../src/core/csv';
import { shareHardware } from '../src/core/instances/shareHardware';
import type { Project } from '../src/core/model/types';
import { omissionsOf } from '../src/core/sheets/omissions';
import { csvFiles, sheetsOf } from '../src/core/sheets/workbook';
import { designRead, instancesOf } from '../src/core/stored/records';
import { stored } from '../src/core/stored/names';
import { ALTITUDE, CONNECTOR, ENABLE, ownHardware } from './instances/ownHardware';
import { projectOf } from './instances/project';
import { planCsv } from './sheetFixture';

/* Issue 408: a spreadsheet shows the whole values of every LRU. What a description says of them, an import does not write into one LRU. */

const BELOW = 'Reads ground below';

/** Six LRUs on one description. ADC-R keeps its own threshold and its own offset, each with a reason. */
function shared(): Project {
  const s = ownHardware();
  const d = s.d;
  const l = d.discreteLinks.find((x) => x.bus === 'ICD-BUS-0222')!;
  l.receiver = l.receiver.map((r) => (r[0] === BELOW ? [BELOW, '1.3 V'] : r));
  (d.realizations.find((r) => r.id === 'ICD-PHY-0712')!.channels![0] as { source: { errors: { offset: unknown } } }).source.errors.offset = { value: 0.05, unit: 'abs', basis: 'measured' };
  const first = (d.realizations.find((r) => r.id === 'ICD-PHY-0710')!.channels![0] as { source: { errors: { offset: unknown } } }).source.errors.offset;
  const done = shareHardware(d, { revision: s.revision, devices: s.adcs, parts: {
    [CONNECTOR]: { values: { 'pins.9': { each: {} } } },
    [ENABLE]: { values: { [`0/${BELOW}`]: { value: '1.5 V', keep: { [s.adcs[2]]: 'Older part' } } } },
    [ALTITUDE]: { values: { '0/errors.offset': { value: first, keep: { [s.adcs[2]]: 'Measured on this unit' } } } },
  } }, s.newId);
  expect(done.problems).toEqual([]);
  const p = projectOf(done.design);
  return { ...p, committed: designRead(instancesOf(stored(p))) as Project['committed'] };
}

/** The CSV files of the project, with one cell of one row written anew. `find` picks the row by the cells it has. */
function changed(p: Project, sheet: string, find: Record<string, string>, set: Record<string, string>): Record<string, string> {
  const file = csvFiles(sheetsOf(p)).find((f) => f.name === `${sheet}.csv`)!;
  const [head, ...rows] = csvRows((file.bytes as string).replace(/^\uFEFF/, ''), ',').rows.filter((r) => r.some(Boolean));
  const at = (name: string) => { const i = head.indexOf(name); expect(i, `${name} in ${head.join()}`).toBeGreaterThanOrEqual(0); return i; };
  const row = rows.find((r) => Object.entries(find).every(([k, v]) => r[at(k)] === v));
  expect(row, JSON.stringify(find)).toBeDefined();
  for (const [k, v] of Object.entries(set)) row![at(k)] = v;
  return { [sheet]: toCsv([head, row!]) };
}
const read = async (p: Project, sheet: string, find: Record<string, string>, set: Record<string, string>) => planCsv(p, changed(p, sheet, find, set));
const notes = (x: { notes: { text: string }[] }) => x.notes.map((n) => n.text).join('\n');
const link = (p: Project, i: number) => p.discreteLinks.find((x) => x.bus === `ENABLE-${i}`)!;
const channel = (p: Project, i: number) => p.realizations.flatMap((r) => r.channels ?? [])[i];
const description = (p: Project) => p.records!.interfaces;

describe('an import of a spreadsheet of shared hardware', () => {
  it('of an export that nobody changed changes nothing', async () => {
    const p = shared();
    const got = await planCsv(p, Object.fromEntries(csvFiles(sheetsOf(p)).map((f) => [f.name.replace('.csv', ''), f.bytes as string])));
    expect(notes(got)).toBe('');
    expect(got.rows.filter((r) => r.state !== 'same')).toEqual([]);
    expect(got.project).toBe(p);
  });

  it('refuses a shared value, and says the LRU, the description and what to do', async () => {
    const p = shared();
    const got = await read(p, 'Discrete_settings', { Bus: 'ENABLE-0', Setting: 'Debounce' }, { Value: '20 ms' });
    expect(got.project).toBe(p);
    expect(notes(got)).toMatch(/"Debounce" of ADC-L is said by the description ADC-500 air data 1\.2/);
    expect(notes(got)).toContain('does not let an LRU have its own value');
    expect(got.rows.map((r) => r.state)).toEqual(['same']);
    expect(got.rows[0]).toMatchObject({ refused: 1 });
  });

  it('refuses one that the description allows but the LRU does not set, and says how to set it', async () => {
    const p = shared();
    const got = await read(p, 'Discrete_settings', { Bus: 'ENABLE-0', Setting: BELOW }, { Value: '1.2 V' });
    expect(got.project).toBe(p);
    expect(notes(got)).toMatch(/say that it is for ADC-L only, and give a reason/);
  });

  it('takes a value that the LRU sets for itself, with the reason it has', async () => {
    const p = shared();
    const got = await read(p, 'Discrete_settings', { Bus: 'ENABLE-2', Setting: BELOW }, { Value: '1.4 V' });
    expect(notes(got)).toBe('');
    expect(got.faults).toEqual([]);
    expect(link(got.project, 2).receiverUse!.own).toEqual([{ field: BELOW, value: '1.4 V', reason: 'Older part' }]);
    expect(link(got.project, 2).receiver).toContainEqual([BELOW, '1.4 V']);
    expect(link(got.project, 0).receiver).toContainEqual([BELOW, '1.5 V']);
    expect(description(got.project)).toBe(description(p));
  });

  it('takes back what is set here when the cell says what the description says', async () => {
    const got = await read(shared(), 'Discrete_settings', { Bus: 'ENABLE-2', Setting: BELOW }, { Value: '1.5 V' });
    expect(link(got.project, 2).receiverUse).not.toHaveProperty('own');
  });

  it('takes what is of the LRU from a row whose other cells are shared', async () => {
    const p = shared();
    const got = await read(p, 'Pins', { LRU: 'ADC-L', Contact: '1' }, { Signal: 'CAN_X', Wire: 'W999' });
    const c = got.project.connectors.find((x) => x.dev === 'ADC-L')!;
    expect(c.pins['1']).toEqual(['CAN_H', 'CAN-A', 'Both', 'W999', 'To the bus']);
    expect(notes(got)).toMatch(/"Pin 1 › Signal name" of ADC-L is said by the description/);
    expect(got.rows.map((r) => r.state)).toEqual(['changed']);
    expect(got.rows[0].details.map((x) => x.text).join()).not.toContain('CAN_H → CAN_X');
  });

  it('refuses the type of a shared connector', async () => {
    const p = shared();
    const got = await read(p, 'Connectors', { LRU: 'ADC-C' }, { 'Connector type': 'DE-15' });
    expect(got.project).toBe(p);
    expect(notes(got)).toContain('ADC-C');
  });

  it('refuses the state of a wire that the description says, and takes the pins of the discrete', async () => {
    const p = shared();
    const got = await read(p, 'Discretes', { Name: '[ADC 0 VALID]' }, { 'True is': 'Open', Pins: 'J1-8' });
    const d = got.project.discreteLinks.find((x) => x.bus === 'VALID-0')!.discretes[0];
    expect([d.activeState, d.pins]).toEqual(['Ground', 'J1-8']);
    expect(notes(got)).toContain('ADC-L');
  });

  it('refuses a shared figure of an analog end, and takes the own one of the LRU that has it', async () => {
    const p = shared();
    const figure = (i: number) => ({ 'Channel ID': `ICD-PHY-071${i}-A1`, End: 'Source', Figure: 'Offset' });
    const no = await read(p, 'Analog_figures', figure(0), { Value: '0.07' });
    expect(no.project).toBe(p);
    expect(notes(no)).toMatch(/Errors › Offset" of ADC-L/);
    const yes = await read(p, 'Analog_figures', figure(2), { Value: '0.07' });
    expect(notes(yes)).toBe('');
    expect(channel(yes.project, 2).source.errors!.offset).toMatchObject({ value: 0.07 });
    expect(channel(yes.project, 2).source.use!.own![0].reason).toBe('Measured on this unit');
    expect(channel(yes.project, 0).source.errors!.offset).toEqual(channel(p, 0).source.errors!.offset);
  });

  it('refuses a shared value of an analog end, and takes its description', async () => {
    const p = shared();
    const got = await read(p, 'Analog_ends', { 'Channel ID': 'ICD-PHY-0710-A1', End: 'Source' }, { Description: 'Pressure altitude', 'Range low': '-1' });
    expect(channel(got.project, 0).source.description).toBe('Pressure altitude');
    expect(channel(got.project, 0).source.range).toEqual(channel(p, 0).source.range);
    expect(notes(got)).toContain('ADC-L');
  });

  it('refuses a new setting at an end that the description says, as a whole row', async () => {
    const p = shared();
    const got = await planCsv(p, { Discrete_settings: 'Bus,End,Setting,Value\nENABLE-0,receiver,Hysteresis,1 V' });
    expect(got.project).toBe(p);
    expect(got.rows.map((r) => r.state)).toEqual(['out']);
    expect(notes(got)).toContain('ADC-L');
  });

  it('keeps the hardware of a description whose sheet says something new', async () => {
    const p = shared();
    const name = description(p)[0].revisions[0].name;
    const got = await read(p, 'Interfaces', { Name: name }, { Name: `${name} new` });
    expect(description(got.project)[0].revisions[0].name).toBe(`${name} new`);
    expect(description(got.project)[0].revisions[0].hardware).toEqual(description(p)[0].revisions[0].hardware);
  });

  it('into an empty project gives every LRU the whole values, and the export names what is left out', () => {
    const p = shared();
    const list = omissionsOf(p, 'xlsx');
    const hardware = list.find((o) => o.category === 'hardware')!;
    expect(hardware.records.map((r) => r.in)).toEqual(expect.arrayContaining(['interfaces', 'connectors', 'discreteLinks', 'realizations']));
    // A contact on an analog link is lost with or without a description.
    expect(list.find((o) => o.category === 'other')!.records.filter((r) => r.what.join() !== 'pins.3')).toEqual([]);
  });
});
