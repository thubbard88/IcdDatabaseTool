import { placeOf } from '../../src/webview/lib/bindings/paths';
import { describe, expect, it } from 'vitest';
import { storeProblems } from '../../src/storage/storable';
import { named } from '../../src/storage/names';
import { keptDesign, withDesign } from '../../src/storage/records';
import { consolidate } from '../../src/webview/lib/instances/consolidate';
import { toInstances } from '../../src/webview/lib/instances/form';
import { makeHardware, makeInterface, setHardware } from '../../src/webview/lib/instances/fromExisting';
import { pinInterface } from '../../src/webview/lib/instances/installations';
import type { InstanceDesign, NewId } from '../../src/webview/lib/instances/types';
import { readFile } from '../../src/webview/lib/sheets/files';
import { SHEETS } from '../../src/webview/lib/sheets/columns';
import { infoOf } from '../../src/webview/lib/sheets/mapping';
import { heldOf } from '../../src/webview/lib/sheets/held';
import { carriesFrames } from '../../src/webview/lib/protocols';
import type { Plan } from '../../src/webview/lib/sheets/plan';
import { rowsOf } from '../../src/webview/lib/sheets/rows';
import { csvFiles, sheetsOf, template, xlsxFile } from '../../src/webview/lib/sheets/workbook';
import type { OutSheet } from '../../src/webview/lib/sheets/xlsx';
import { emptyProject } from '../../src/webview/model/empty';
import { sampleProject } from '../../src/webview/model/sample';
import { redundantExample } from '../../src/webview/model/sampleRedundant';
import type { Frame, Project } from '../../src/webview/model/types';
import { NOT_SUBSCRIBED, withoutUnavailable } from '../../src/webview/lib/subscribeGuard';
import { plan, planCsv, utf8 } from '../sheetFixture';
import { copy, dice, giver } from './fixtures';
import { starts, step } from './randomEdits';
import { ADC1, ADC2, ADC3, RATES, STATUS, threeCopies } from './threeCopies';

/* Spreadsheets of projects whose LRUs share definitions (#184): version 2 of the format. */

const example = redundantExample();
const sample = sampleProject();
const project = (d: InstanceDesign): Project => named(withDesign(sample, d));
const book = async (sheets: OutSheet[]) => { const f = await xlsxFile('x', sheets); return [await readFile(f.name, f.bytes as Uint8Array)]; };
const csv = (sheets: OutSheet[]) => Promise.all(csvFiles(sheets).map((f) => readFile(f.name, utf8(f.bytes as string))));
/**
 * What a design is, as far as a file can say it: without places on the diagram and titles that are made from the data. A
 * message that is there once is compared by its rows, as it has a definition that nobody sees.
 */
function said(p: Project) {
  const d = copy(keptDesign(p));
  const { why, definitions } = heldOf(p);
  const by = <T,>(xs: T[], key: (x: T) => string) => [...xs].sort((a, b) => (key(a) < key(b) ? -1 : 1));
  return {
    definitions: by(copy(definitions), (x) => x.id), interfaces: by(d.interfaces, (x) => x.id), messages: by(d.messages, (x) => x.id).map((m) => (why.has(m.id) ? m : { ...m, definition: undefined })), subscriptions: by(d.subscriptions, (x) => x.id),
    realizations: by(d.realizations, (x) => x.id).flatMap(({ title: _title, ...r }) => (why.has(r.messageId) ? [r] : [])), devices: by(d.devices, (x) => x.id).map(({ diagram: _diagram, code: _code, ...x }) => x), mappings: by(d.mappings, (x) => JSON.stringify(x)),
    rows: Object.fromEntries(Object.entries(rowsOf(p)).map(([k, rows]) => [k, rows.map((r) => JSON.stringify(r)).sort()])),
  };
}
/**
 * The same without the path, which a variable that said none is given by the one it is read on when a sheet makes it anew,
 * and without the mark that one gets which nothing carries.
 */
function saidAsBefore(fresh: Project, p: Project) {
  const bare = new Set(p.mappings.flatMap((m) => (m.frameId === undefined && !m.unassigned ? [JSON.stringify([m.device, m.signalId, m.subscriptionId])] : [])));
  return said({ ...fresh, mappings: fresh.mappings.map((m) => {
    const { frameId: _f, port: _p, unassigned: _u, subscriptionId, ...rest } = m;
    if (bare.has(JSON.stringify([m.device, m.signalId, subscriptionId]))) return { ...rest, subscriptionId };
    return bare.has(JSON.stringify([m.device, m.signalId, undefined])) ? rest : m;
  }) });
}
const version = (sheets: OutSheet[]) => sheets[0].rows.find((r) => r[0] === 'Format version')![1];
const states = (x: { rows: { state: string }[] }) => [...new Set(x.rows.map((r) => r.state))];

describe('the redundant example', () => {
  it.each([['workbook', book], ['CSV files', csv]] as const)('comes back from a %s without a change, and whole into an empty project', async (_kind, files) => {
    const sheets = sheetsOf(example);
    expect(version(sheets)).toBe(2);
    const got = plan(example, await files(sheets));
    expect(got).toMatchObject({ conflicts: [], notes: [], kept: [], faults: [] });
    expect(states(got)).toEqual(['same']);
    expect(got.project).toBe(example);
    const fresh = plan(emptyProject(), await files(sheets));
    expect(fresh).toMatchObject({ conflicts: [], notes: [], faults: [] });
    expect(states(fresh)).toEqual(['new']);
    // Every ID is kept, so none is said to be of the file only.
    expect(texts(fresh).filter((x) => x.includes('inside the file only'))).toEqual([]);
    expect(saidAsBefore(fresh.project, example)).toEqual(said(example));
  });
});

it('a file that changes a record leaves alone where a library brought it from, which it does not hold', async () => {
  const d = copy(keptDesign(example));
  d.signals[0].libraryIds = ['example-1/S'];
  d.deviceTypes![0].libraryIds = ['example-1/T'];
  for (const x of [...d.definitions, ...d.interfaces]) for (const r of x.revisions) r.origin = { id: `example-1/${r.id}`, label: '1', supplier: 'Example Avionics', hash: 'a' };
  const library = { namespace: 'example-2', supplier: 'Example Systems' };
  const p = { ...project(d), library };
  const read = (change: (text: string) => string) => Promise.all(csvFiles(sheetsOf(p)).map((f) => readFile(f.name, utf8(change(f.bytes as string)))));
  expect(plan(p, await read((x) => x)).project).toBe(p);
  const got = plan(p, await read((x) => x.replaceAll(d.signals[0].description!, 'In other words')));
  const e = keptDesign(got.project);
  expect(e.signals[0]).toMatchObject({ description: 'In other words', libraryIds: ['example-1/S'] });
  expect([e.deviceTypes, e.definitions, e.interfaces]).toEqual([d.deviceTypes, d.definitions, d.interfaces]);
  expect(got.project.library).toEqual(library);
});

describe('a project of today', () => {
  it('gives a file as simple as before, of version 1', async () => {
    const sheets = sheetsOf(sample);
    expect(version(sheets)).toBe(1);
    const added = SHEETS.flatMap((s) => (s.since ? [s.name] : s.columns.filter((c) => c.since).map((c) => `${s.name} ${c.heading}`)));
    expect(added.length).toBeGreaterThan(20);
    expect(sheets.flatMap((s) => [s.name, ...s.columns.map((c) => `${s.name} ${c.heading}`)]).filter((x) => added.includes(x))).toEqual([]);
    expect(version(template())).toBe(1);
  });
});

/** Everything about a plan that is not as it should be, in short. */
const open = (x: Plan, state: string) => [...x.conflicts.map((c) => c.text), ...x.faults, ...x.notes.map((n) => `${n.place}: ${n.text}`), ...x.rows.filter((r) => r.state !== state).map((r) => `${r.place} ${r.state}: ${r.details.map((y) => y.text).join(' ')}`)];

/** Without what refers to a part that is gone. A file says it, and an import into another project tells that there is nothing of the kind. */
function withoutLoose(d: InstanceDesign): InstanceDesign {
  const parts = new Set(d.interfaces.flatMap((x) => x.revisions).flatMap((r) => [...r.outputs, ...r.inputs].map((o) => o.id)));
  const next = copy(d);
  // An example has an ID of no form that the project gives, so it gets another, as it always did.
  // Nor does a form put a message on a discrete link.
  const buses = new Map(d.buses.map((b) => [b.id, b]));
  next.realizations = next.realizations.filter((r) => /^ICD-PHY-\d+$/.test(r.id) && (r.channels || carriesFrames(buses.get(r.bus)!)));
  for (const s of next.subscriptions) if (s.bindings) { s.bindings = s.bindings.filter((b) => next.realizations.some((r) => r.id === b.realizationId)); if (!s.bindings.length) delete s.bindings; }
  for (const m of next.messages) if (m.output && !parts.has(m.output)) delete m.output;
  for (const s of next.subscriptions) if (s.input && !parts.has(s.input)) delete s.input;
  return next;
}

/* Random projects and random edits of them. Each one goes out, and back into the project it is from, into an empty one, and into the one from before the edits. */
/** Whether every layout and channel is for signals that the message has. A random edit takes them out without looking, which no form does. */
function whole(d: InstanceDesign): boolean {
  const revisions = new Map(d.definitions.flatMap((x) => x.revisions).map((r) => [r.id, r]));
  const signalsOf = (messageId: string) => revisions.get(d.messages.find((m) => m.id === messageId)?.definition ?? '')?.signalIds ?? [];
  const carried = (r: { encodings: { frames: Frame[] }[] }) => r.encodings.flatMap((e) => e.frames).flatMap((f) => f.layout?.fields ?? []).flatMap((x) => (x.signalId ? [x.signalId] : []));
  return [...revisions.values()].every((r) => carried(r).every((id) => r.signalIds.includes(id))) && d.realizations.every((r) => (r.channels ?? []).every((c) => signalsOf(r.messageId).includes(c.signalId)));
}

const SEEDS = Number(process.env.SHEET_SEEDS ?? 12);
describe('random edits', () => {
  it.each(starts.filter(([name]) => name !== 'damaged projects'))('of %s come back as they are', async (_name, start) => {
    for (let seed = 1; seed <= SEEDS; seed++) {
      const r = dice(seed);
      const [give, more] = [giver(6000), giver(8000)];
      const newId: NewId = (kind, within) => (kind === 'deviceType' ? more('device').replace('DEV', 'LRU') : give(kind, within));
      let d = start(r);
      for (let n = 1; n <= 25; n++) { const next = step(d, r, newId, n).result.design; if (whole(next)) d = next; }
      // The edits give LRUs names with blanks, which no form takes.
      d = { ...d, devices: d.devices.map((x) => ({ ...x, name: x.name?.replace(/ /g, '-') })) };
      d = withoutLoose(d);
      const p = project(d);
      const files = await csv(sheetsOf(p));
      const got = plan(p, files);
      expect([seed, ...open(got, 'same')]).toEqual([seed]);
      expect(got.project).toBe(p);
      const fresh = plan(emptyProject(), files);
      // Said of a transmission that is still in an encoding which its revision has no more, as Checks does.
      fresh.notes = fresh.notes.filter((x) => !/uses an encoding that .* does not have/.test(x.text));
      // A name from before that could be on several paths is not guessed at, and its row is refused (section 12).
      const lost = new Set(p.mappings.filter((m) => m.frameId === undefined && !m.unassigned && placeOf(p, m).at === 'several'));
      fresh.notes = fresh.notes.filter((x) => x.what !== 'Names that are not assigned');
      // A subscription that is not available is not made in another project, and each is told (#311).
      const told = fresh.notes.filter((x) => x.what === NOT_SUBSCRIBED);
      const at = new Set(told.map((x) => x.place));
      const rest = { ...fresh, notes: fresh.notes.filter((x) => !told.includes(x)), rows: fresh.rows.filter((x) => !(x.state === 'out' && at.has(x.place))) };
      expect([seed, ...open(rest, 'new').filter((x) => !(lost.size && /^Software.*(several paths for it|one for each source)/.test(x)))]).toEqual([seed]);
      const made = withoutUnavailable(emptyProject(), { ...p, mappings: p.mappings.filter((m) => !lost.has(m)) }).project;
      expect(saidAsBefore(fresh.project, made)).toEqual(said(made));
    }
  }, 120_000);
});

/** Whether nothing is taken away. An import does not delete, and an empty cell says nothing, so only then is the result what was edited. */
function grows(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) {
    const idOf = (x: unknown) => (x && typeof x === 'object' ? ((x as { id?: string }).id ?? JSON.stringify(x)) : x);
    const known = new Map(b.map((x) => [idOf(x), x]));
    return a.every((x) => known.has(idOf(x)) && grows(x, known.get(idOf(x))));
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') return Object.entries(a).every(([k, v]) => v === undefined || (Object.hasOwn(b, k) && grows(v, (b as Record<string, unknown>)[k])));
  return b !== undefined && (b !== '' || a === '');
}
const revisionsOf = (d: InstanceDesign) => [...d.definitions.flatMap((x) => x.revisions), ...d.interfaces.flatMap((x) => x.revisions)];
const names = (d: InstanceDesign) => JSON.stringify(d.devices.map((x) => [x.id, x.name]));

describe('an edited project', () => {
  it.each(starts.slice(0, 3))('of %s gives the project from before the edits just those edits', async (_name, start) => {
    let edits = 0;
    for (let seed = 1; seed <= SEEDS; seed++) {
      const r = dice(100 + seed);
      const [give, more] = [giver(6000), giver(8000)];
      const newId: NewId = (kind, within) => (kind === 'deviceType' ? more('device').replace('DEV', 'LRU') : give(kind, within));
      const before = withoutLoose(start(r));
      let d = before;
      for (let n = 1; n <= 25; n++) {
        const { design } = step(d, r, newId, n).result;
        const next = withoutLoose({ ...design, devices: design.devices.map((x) => ({ ...x, name: x.name?.replace(/ /g, '-') })) });
        // A new name of an LRU is asked about, and is tested by itself.
        const [a, b] = [heldOf(project(before)).why, heldOf(project(next)).why];
        // One that has a definition of its own again says no revision, and an empty cell says nothing.
        const held = [...a.keys()].every((id) => b.has(id));
        // Nor does a file release what the project has as working.
        const working = revisionsOf(before).filter((r) => r.state === 'working').every((r) => revisionsOf(next).find((x) => x.id === r.id)?.state === 'working');
        // Two LRUs never have one name in a form.
        const apart = new Set(next.devices.map((x) => x.name?.toLowerCase())).size === next.devices.length;
        if (held && working && apart && whole(next) && grows(before, next) && names({ ...next, devices: next.devices.slice(0, before.devices.length) }) === names(before)) { if (next !== d) edits++; d = next; }
      }
      const [p, q] = [project(before), project(d)];
      const files = await csv(sheetsOf(q));
      const asked = plan(p, files).conflicts.filter((c) => c.kind === 'other');
      const got = plan(p, files, { answers: Object.fromEntries(asked.map((c) => [c.key, 'beside'])) });
      const at = new Set(got.notes.filter((x) => x.what === NOT_SUBSCRIBED).map((x) => x.place));
      const wrong = [...got.conflicts.filter((c) => c.kind !== 'name' && !c.choice).map((c) => c.text), ...got.faults, ...got.rows.filter((x) => x.state === 'out' && !at.has(x.place)).map((x) => `${x.place}: ${x.details[0]?.text}`)];
      expect([seed, ...wrong]).toEqual([seed]);
      if (got.conflicts.every((c) => c.choice)) expect({ seed, ...said(got.project) }).toEqual({ seed, ...said(withoutUnavailable(p, q).project) });
    }
    expect(edits).toBeGreaterThan(SEEDS * 5);
  }, 120_000);
});

const [adc, fcc] = [keptDesign(example).interfaces[0].revisions[0], keptDesign(example).interfaces[1].revisions[0]];
const [definition] = keptDesign(example).definitions;
const air = definition.revisions[0];
const [left, centre, right] = example.messages;
const texts = (x: Plan) => x.rows.map((r) => `${r.state}: ${r.details.map((d) => d.text).join(' ')}`);
/** The export with cells changed: by sheet, by a text in the row, by heading. */
function edited(p: Project, ...changes: [sheet: string, row: string, heading: string, value: string][]): OutSheet[] {
  const sheets = structuredClone(sheetsOf(p));
  for (const [name, row, heading, value] of changes) {
    const s = sheets.find((x) => x.name === name)!;
    const [r, c] = [s.rows.find((x) => x.some((v) => String(v) === row)), s.columns.findIndex((x) => x.heading === heading)];
    if (!r || c < 0) throw new Error(`${name} has no ${row} or ${heading}`);
    r[c] = value;
  }
  return sheets;
}
const back = async (p: Project, sheets: OutSheet[], answers: Record<string, string> = {}) => plan(p, await book(sheets), { answers });

describe('a released revision', () => {
  it.each([
    ['its name', ['Message definitions', air.id, 'Name', 'Other']], ['its label', ['Message definitions', air.id, 'Revision', '9.9']], ['its description', ['Message definitions', air.id, 'Description', 'Other']],
    ['a rate', ['Definition frames', air.id, 'Rate (Hz)', '99']], ['the name of an encoding', ['Definition frames', air.id, 'Encoding', 'Other']], ['the length of a layout', ['Definition frames', air.id, 'Layout length', '128']],
    ['a scale', ['Definition fields', air.id, 'Scale', '7']], ['the place of a field', ['Definition fields', air.id, 'Start', '60']], ['a colour', ['Definition fields', air.id, 'Colour', '#000000']],
    ['a description', ['Interfaces', adc.id, 'Name', 'Other']], ['an output', ['Interface outputs', adc.id, 'Required', 'No']], ['what each LRU can set', ['Interface outputs', adc.id, 'Each LRU can set', 'Rate']],
    ['an input', ['Interface inputs', fcc.id, 'Input', 'Other']], ['its checksum with a value', ['Definition frames', air.id, 'Rate (Hz)', '99'], ['Message definitions', air.id, 'Checksum', 'f'.repeat(64)]],
    ['its state', ['Message definitions', air.id, 'State', 'Working']],
  ] as [string, ...[string, string, string, string][]][])('is not changed by a file that changes %s', async (what, ...changes) => {
    const got = await back(example, edited(example, ...changes));
    expect(got.project).toBe(example);
    expect(got.faults).toEqual([]);
    // And it is said, on the row itself.
    if (what === 'its state') expect(texts(got).some((x) => x.includes('It is released in the project, and stays so.'))).toBe(true);
    else expect(got.rows.filter((r) => r.state === 'out').map((r) => r.details.map((d) => d.text).join(' ')).join()).toMatch(/is released, so it is not changed|The layout of .* stays as it was/);
  });
  it('gets no signal, frame, output or input more', async () => {
    const other = sample.signals.find((s) => !example.signals.some((x) => x.id === s.id))!;
    const got = await planCsv(example, {
      Signals: `ID,Name,Type\n${other.id},${other.name},Float`, Definition_signals: `Revision ID,Signal ID\n${air.id},${other.id}`, Definition_frames: `Revision ID,Encoding,Rate (Hz)\n${air.id},Another,5\n${air.id},,7`,
      Definition_requirements: `Revision ID,Requirement ID\n${air.id},REQ-1`, Interface_outputs: `Revision ID,Definition revision ID,Required\n${fcc.id},${air.id},Yes`, Interface_inputs: `Revision ID,Input,Required\n${fcc.id},Air data 3,Yes`,
    });
    expect(got.rows.filter((r) => r.state === 'new').map((r) => r.kind)).toEqual(['Signals']);
    expect(got.rows.filter((r) => r.state === 'out')).toHaveLength(6);
    expect(got.faults).toEqual([]);
    const [a, b] = [keptDesign(example), keptDesign(got.project)];
    expect([b.definitions, b.interfaces]).toEqual([a.definitions, a.interfaces]);
  });
  it('comes in as a working one where the content is not what was released', async () => {
    const got = await back(emptyProject(), edited(example, ['Definition frames', air.id, 'Rate (Hz)', '99']));
    const d = keptDesign(got.project);
    expect(d.definitions[0].revisions[0]).toMatchObject({ id: air.id, state: 'working' });
    expect(d.definitions[0].revisions[0].released).toBeUndefined();
    // An interface cannot be more final than the message definition that it names.
    expect(d.interfaces.map((x) => x.revisions[0].state)).toEqual(['working', 'working']);
    expect(got.notes.filter((n) => n.what === 'Revisions that are not taken as released').map((n) => n.text)).toEqual([
      expect.stringContaining('its content is not what the checksum was made for'), expect.stringContaining('a message definition that it names is not released'), expect.stringContaining('a message definition that it names is not released'),
    ]);
  });
  it('is told by itself when it is new and comes in as released', async () => {
    const files = await book(sheetsOf(example));
    expect(plan(emptyProject(), files).released.map((x) => x.name)).toEqual(['AirData_Status 1.2', `${adc.name} ${adc.label}`, `${fcc.name} ${fcc.label}`]);
    expect(plan(example, files).released).toEqual([]);
  });
  it('is not made of a working one that the project has, however well the checksum fits', async () => {
    // The same revisions, before somebody releases them.
    const d = copy(keptDesign(example));
    for (const r of [...d.definitions.flatMap((x) => x.revisions), ...d.interfaces.flatMap((x) => x.revisions)]) { r.state = 'working'; delete r.released; }
    d.definitions[0].revisions[0].encodings[0].frames[0].rateHz = 20;
    const p = project(d);
    const got = plan(p, await book(sheetsOf(example)));
    expect(got).toMatchObject({ released: [], faults: [], conflicts: [] });
    const now = keptDesign(got.project);
    expect([...now.definitions.flatMap((x) => x.revisions), ...now.interfaces.flatMap((x) => x.revisions)].map((r) => [r.state, r.released])).toEqual([['working', undefined], ['working', undefined], ['working', undefined]]);
    // The content is taken like any other.
    expect(now.definitions[0].revisions[0]).toEqual({ ...air, state: 'working', released: undefined });
    expect(got.notes.map((n) => [n.what, n.text])).toEqual([
      ['Revisions that stay working', 'AirData_Status 1.2 stays working: release it on Messages, at its message definition, with your name.'],
      ...[adc, fcc].map((r) => ['Revisions that stay working', `${r.name} ${r.label} stays working: release it on Descriptions, under Revisions, with your name.`]),
    ]);
    expect(texts(got).filter((x) => x.includes('stays working: release it on'))).toHaveLength(3);
  });
  it('is not made by a file that only says so', async () => {
    const got = await planCsv(sample, { Message_definitions: 'Name,Revision,Subsystem,State,Released by\nBrand_New,1.0,Air data,Released,Me' });
    expect(keptDesign(got.project).definitions.at(-1)!.revisions[0]).toMatchObject({ name: 'Brand_New', label: '1.0', state: 'working' });
    expect(got.notes.map((n) => n.text).join()).toContain('the file has no checksum for it');
  });
});

describe('a new revision', () => {
  it('begins as a copy of the one it is based on, and takes what the file says', async () => {
    const got = await planCsv(example, {
      Message_definitions: 'Name,Revision,Subsystem,Based on\nAirData_Status,1.3,Air data,1.2',
    });
    expect(got).toMatchObject({ conflicts: [], notes: [], faults: [] });
    const [old, made] = keptDesign(got.project).definitions[0].revisions;
    expect(old).toEqual(air);
    const { id: _a, label: _b, state: _c, released: _d, ...content } = air;
    expect(made).toEqual({ ...content, id: `${definition.id}-R2`, label: '1.3', state: 'working', basedOn: air.id });
    // Then it can be changed by its name, and the released one is as it was.
    const next = await planCsv(got.project, { Definition_frames: 'Revision ID,Rate (Hz)\nAirData_Status 1.3,100' });
    expect(next).toMatchObject({ conflicts: [], notes: [], faults: [] });
    const now = keptDesign(next.project).definitions[0].revisions;
    expect(now[0]).toEqual(air);
    expect(now[1].encodings[0].frames[0].rateHz).toBe(100);
  });
  it('moves one LRU to it, with its frames', async () => {
    const { project: p } = await planCsv(example, { Message_definitions: 'Name,Revision,Subsystem,Based on\nAirData_Status,1.3,Air data,1.2' });
    const next = await planCsv(p, { Messages: `ID,Definition revision ID\n${left.id},AirData_Status 1.3` });
    expect(next).toMatchObject({ conflicts: [], notes: [], faults: [] });
    const [a, b] = [keptDesign(p), keptDesign(next.project)];
    expect(b.messages.map((m) => m.definition)).toEqual([`${definition.id}-R2`, air.id, air.id]);
    expect(b.realizations).toEqual(a.realizations);
  });
  it('does not take the label of another', async () => {
    const got = await planCsv(example, { Message_definitions: `Definition ID,Revision ID,Name,Revision,Subsystem\n${definition.id},${definition.id}-R7,AirData_Status,1.2,Air data` });
    expect(texts(got)).toEqual([expect.stringMatching(/^out: The project has a revision 1\.2 of it with another ID/)]);
    expect(got.project).toBe(example);
  });
});

describe('a file of version 1', () => {
  it('leaves what several LRUs share as it is, and says why', async () => {
    const r = example.realizations.find((x) => x.messageId === left.id)!;
    const got = await planCsv(example, {
      Messages: `ID,Name,Subsystem,Description\n${left.id},${left.name},Air data,Other`, Message_signals: `Message ID,Signal\n${left.id},Brand New`, Signals: 'Name,Type\nBrand New,Float', Requirements: `Message or signal ID,Requirement ID\n${left.id},REQ-1`,
      Frames: `Frame record ID,Rate (Hz)\n${r.frames[0].id},4`, Frame_fields: `Frame ID,Signal,Start,Length\n${r.frames[0].id},Calibrated Airspeed,40,8`,
    });
    expect(got.rows.map((x) => `${x.kind} ${x.state}`).sort()).toEqual(['Frame fields out', 'Frames out', 'Message signals out', 'Messages out', 'Requirements out', 'Signals new']);
    for (const x of got.rows.filter((y) => y.state === 'out')) expect(x.details[0].text).toBe('Several LRUs send this message definition, so it is not changed for one message. Change it on the sheets for message definitions.');
    expect(keptDesign(got.project).definitions).toEqual(keptDesign(example).definitions);
  });
  it('finds no difference where it says the same', async () => {
    const r = example.realizations.find((x) => x.messageId === left.id)!;
    const got = await planCsv(example, { Messages: `ID,Name,Subsystem\n${left.id},${left.name},Air data`, Frames: `Frame record ID,ID on the bus,Rate (Hz)\n${r.frames[0].id},399,50`, Message_signals: `Message ID,Signal\n${left.id},Calibrated Airspeed` });
    expect(states(got)).toEqual(['same']);
    expect(got.project).toBe(example);
  });
  it('still takes everything else, and keeps the variables of every source', async () => {
    const got = await planCsv(example, {
      Signals: 'Name,Type\nBrand New,Float', LRUs: 'Name,Title,Subsystem\nNEW-1,New one,Air data', Messages: 'Name,Subsystem\nBrand_New,Air data', Message_signals: 'Message,Signal\nBrand_New,Brand New', Software: 'LRU,Signal,Variable\nNEW-1,Brand New,fresh\nFCC-2,Calibrated Airspeed,other',
    });
    expect(got.rows.filter((r) => r.state === 'out').map((r) => r.details[0].text)).toEqual(['FCC-2 has 2 variables for it, one for each source. Give the Source message ID.']);
    expect(got.project.mappings.slice(0, example.mappings.length)).toEqual(example.mappings);
    expect(got.project.mappings).toHaveLength(example.mappings.length + 1);
  });
});

describe('what one LRU has for itself', () => {
  const r = keptDesign(example).realizations.find((x) => x.messageId === left.id)!;
  const own = (p: Project) => keptDesign(p).realizations.find((x) => x.id === r.id)!.frames[0];
  it('is set in its row, and taken back with (none)', async () => {
    const set = await planCsv(example, { Frames: `ID,Definition frame ID,ID on the bus\n${r.frames[0].id},${r.frames[0].of},0x190` });
    expect(set).toMatchObject({ conflicts: [], notes: [], faults: [] });
    expect(own(set.project)).toEqual({ ...r.frames[0], address: '0x190' });
    expect(keptDesign(set.project).definitions).toEqual(keptDesign(example).definitions);
    const again = plan(set.project, await book(sheetsOf(set.project)));
    expect(again.project).toBe(set.project);
    const gone = await planCsv(set.project, { Frames: `ID,Definition frame ID,ID on the bus\n${r.frames[0].id},${r.frames[0].of},(none)` });
    expect(own(gone.project)).toEqual(r.frames[0]);
  });
  it('can be a layout, which comes back whole', async () => {
    const d = copy(keptDesign(example));
    const f = air.encodings[0].frames[0];
    d.realizations.find((x) => x.id === r.id)!.frames[0] = { ...r.frames[0], layout: { ...f.layout!, fields: [...f.layout!.fields].reverse(), tickNote: 'Its own.' }, payloadBytes: 8 };
    const p = project(d);
    expect(plan(p, await book(sheetsOf(p))).project).toBe(p);
    expect(own(plan(emptyProject(), await book(sheetsOf(p))).project)).toEqual(own(p));
  });
  it('is its port, its group and its interface', async () => {
    const got = await planCsv(example, { LRUs: `Name,Redundancy group,Redundancy channel,Interface revision ID\nADC-L,ADCS,1,(none)\nFCC-1,Only a group,(none),` });
    expect(got.project.devices.find((x) => x.id === 'ADC-L')).toMatchObject({ redundancy: { group: 'ADCS', channel: '1' } });
    expect(got.project.devices.find((x) => x.id === 'ADC-L')!.interfaceRevision).toBeUndefined();
    expect(got.project.devices.find((x) => x.id === 'FCC-1')).toEqual(example.devices.find((x) => x.id === 'FCC-1'));
    expect(got.notes.map((n) => n.text)).toEqual(['FCC-1: a group and a channel are needed together.']);
  });
});

describe('the source of an input', () => {
  /** A source is taken only where it arrives (#311), and Air data 1 takes it at CAN1 only. */
  const rewired = (p: Project): Project => ({ ...p, devices: p.devices.map((d) => (d.id === 'FCC-1' ? { ...d, ports: d.ports.map((x) => (x.name === 'CAN1' ? { ...x, bus: 'CAN-C' } : x)) } : d)) });
  const file = { Routing: `Message ID,LRU,Role,Interface input\n${right.id},FCC-1,Receives,Air data 1` };
  const sources = (p: Project, lru: string) => { const d = keptDesign(p); const { id } = d.devices.find((x) => x.name === lru)!; return d.subscriptions.filter((s) => s.device === id).map((s) => [s.messageId, s.input]); };
  it('is asked about when the input has another', async () => {
    const from = rewired(example);
    const got = await planCsv(from, file);
    expect(got.conflicts).toMatchObject([{ kind: 'source', text: 'FCC-1 takes Air data 1 from ADC-L, and the file says ADC-R' }]);
    expect(got.project).toBe(from);
    const key = got.conflicts[0].key;
    expect((await planCsv(from, file, { answers: { [key]: 'keep' } })).project).toBe(from);
    const taken = await planCsv(from, file, { answers: { [key]: 'take' } });
    expect(sources(taken.project, 'FCC-1')).toEqual([[right.id, fcc.inputs[0].id]]);
    // The variables stay with the source they were for.
    expect(taken.project.mappings).toEqual(from.mappings);
    expect(taken.faults).toEqual([]);
  });
  it('leaves the variables with the source before, also when the file has them for it', async () => {
    const from = rewired(example);
    const sheets = structuredClone(sheetsOf(from));
    const s = sheets.find((x) => x.name === 'Routing')!;
    const [lru, input, message] = ['LRU', 'Interface input', 'Message ID'].map((h) => s.columns.findIndex((c) => c.heading === h));
    s.rows.find((x) => x[lru] === 'FCC-1' && x[input])![message] = right.id;
    const files = await book(sheets);
    const got = plan(from, files, { answers: { [plan(from, files).conflicts[0].key]: 'take' } });
    expect(got.rows.filter((r) => r.state === 'out')).toEqual([]);
    expect(texts(got).filter((x) => x === 'same: FCC-1 takes it from ADC-R now. The variable stays with the source it was for, and is set aside.')).toHaveLength(3);
    const mine = (p: Project) => p.mappings.filter((m) => m.device === 'FCC-1').map((m) => m.variable);
    expect(mine(got.project)).toEqual(mine(from));
    expect(got.project.mappings).toEqual(from.mappings);
  });
  it('can change places with another without a question', async () => {
    const got = await back(example, (() => {
      const sheets = sheetsOf(example);
      const s = sheets.find((x) => x.name === 'Routing')!;
      const [l, i] = ['LRU', 'Interface input'].map((h) => s.columns.findIndex((c) => c.heading === h));
      for (const x of s.rows) if (x[l] === 'FCC-2') x[i] = x[i] === 'Air data 1' ? 'Air data 2' : 'Air data 1';
      return sheets;
    })());
    expect(got.conflicts).toEqual([]);
    expect(sources(got.project, 'FCC-2')).toEqual([[left.id, fcc.inputs[1].id], [centre.id, fcc.inputs[0].id]]);
  });
  it('has to be an input of the receiver, and the source of a variable a message it receives', async () => {
    const got = await planCsv(example, { Routing: `Message ID,LRU,Role,Interface input\n${left.id},FCC-1,Receives,Nothing like it`, Software: `LRU,Signal,Source message ID,Variable\nFCC-1,Calibrated Airspeed,${right.id},x` });
    expect(got.project).toBe(example);
    expect(got.notes.map((n) => n.text)).toEqual([expect.stringContaining('the description of FCC-1 has no need of this name'), expect.stringContaining(`FCC-1 does not receive ${right.id}`)]);
  });
  it('can be one path of several', async () => {
    const d = keptDesign(example);
    const real = d.realizations.find((x) => x.messageId === left.id)!;
    const got = await planCsv(example, { Receiver_paths: `Message ID,LRU,Transmission ID,Port\n${left.id},FCC-1,${real.id},CAN1\n${left.id},FCC-1,ICD-PHY-9999,CAN1\n${left.id},FCC-4,${real.id},CAN1` });
    expect(got.rows.map((x) => x.state)).toEqual(['new', 'out', 'out']);
    expect(keptDesign(got.project).subscriptions.filter((s) => s.bindings).map((s) => s.bindings)).toEqual([[{ realizationId: real.id, port: 'P1' }]]);
    expect(plan(got.project, await book(sheetsOf(got.project))).project).toBe(got.project);
  });
});

describe('a file of version 2', () => {
  it('says so, so that an older workbench refuses it', async () => {
    const [file] = await book(sheetsOf(example));
    expect(infoOf([file])).toBeDefined();
    expect(file.grids[0].rows.some((r) => r.cells[0]?.value === 'Format version' && Number(r.cells[1]?.value) === 2)).toBe(true);
  });
  it('makes no IDs its own that something else had', async () => {
    // The project had another definition under these IDs once.
    const p: Project = { ...sample, removedIds: { ...sample.removedIds, [definition.id]: 'old', [air.id]: 'old' } as Project['removedIds'] };
    const got = plan(p, await book(sheetsOf(example)), {});
    const made = keptDesign(got.project).definitions.filter((x) => !keptDesign(p).definitions.some((y) => y.id === x.id));
    expect(made).toHaveLength(1);
    expect(made[0].id).not.toBe(definition.id);
    expect(storeProblems(got.project)).toEqual([]);
  });
});

describe('a project in which every LRU still has a definition of its own', () => {
  it('takes over what was combined in the file, and keeps every ID', async () => {
    const newId = giver();
    const done = (x: { design: InstanceDesign; problems: string[] }) => { expect(x.problems).toEqual([]); return x.design; };
    const before = toInstances(threeCopies());
    let d = done(makeHardware(before, ADC1, 'ADC-500', newId));
    for (const id of [ADC2, ADC3]) d = done(setHardware(d, id, d.devices.find((x) => x.id === ADC1)!.typeId!));
    d = done(makeInterface(d, ADC1, { name: 'Air data', label: '1', configurable: { [STATUS[0]]: ['address'] } }, newId));
    for (const all of [STATUS, RATES]) d = done(consolidate(d, { into: all[0], messages: all }, newId));
    for (const id of [ADC2, ADC3]) d = done(pinInterface(d, id, d.interfaces[0].revisions[0].id, newId));
    const [p, q] = [project(before), project(d)];
    const files = await book(sheetsOf(q));
    const got = plan(p, files);
    // The name is that of the definition, so it is not asked about either.
    expect(got.conflicts).toEqual([]);
    expect(got.faults).toEqual([]);
    expect(got.rows.filter((r) => r.state === 'out').map((r) => `${r.place}: ${r.details[0]?.text}`)).toEqual([]);
    const [a, b] = [keptDesign(got.project), keptDesign(q)];
    const by = <T extends { id: string }>(x: T[]) => [...x].sort((m, n) => m.id.localeCompare(n.id));
    expect(by(a.messages).map((m) => [m.id, m.definition, m.output])).toEqual(by(b.messages).map((m) => [m.id, m.definition, m.output]));
    expect(by(a.realizations).map((r) => [r.id, r.encodingId, r.frames])).toEqual(by(b.realizations).map((r) => [r.id, r.encodingId, r.frames]));
    expect(storeProblems(got.project)).toEqual([]);
  });
});

describe('what a file cannot mix up', () => {
  const real = (id: string) => keptDesign(example).realizations.find((x) => x.messageId === id)!;
  it('gives a part another ID when a part that is gone had it', async () => {
    const { project: p } = await planCsv(example, { Message_definitions: 'Name,Revision,Subsystem,Based on\nAirData_Status,1.3,Air data,1.2' });
    const gone = `${definition.id}-E77`;
    const file = { Definition_frames: `Revision ID,Encoding ID,Encoding,Rate (Hz)\nAirData_Status 1.3,${gone},Slow,5` };
    const ids = (x: Project) => keptDesign(x).definitions[0].revisions[1].encodings.map((e) => e.id);
    expect(ids((await planCsv(p, file)).project)).toContain(gone);
    const got = await planCsv({ ...p, removedIds: { ...p.removedIds, [gone]: 'an encoding' } }, file);
    expect(ids(got.project)).toHaveLength(air.encodings.length + 1);
    expect(ids(got.project)).not.toContain(gone);
  });
  it('takes no path over the transmission of another message', async () => {
    const got = await planCsv(example, { Receiver_paths: `Message ID,LRU,Transmission ID,Port\n${left.id},FCC-1,${real(right.id).id},CAN1` });
    expect(texts(got)).toEqual([`out: ${real(right.id).id} does not carry this message.`]);
    expect(got.project).toBe(example);
  });
  it('takes no frame that the encoding does not have', async () => {
    const { project: p } = await planCsv(example, { Message_definitions: 'Name,Revision,Subsystem\nOther,1,Air data', Definition_frames: 'Revision ID,Encoding,Rate (Hz)\nOther 1,CAN,5' });
    const other = keptDesign(p).definitions[1].revisions[0].encodings[0].frames[0].id;
    const got = await planCsv(p, { Frames: `ID,Definition frame ID\n${real(left.id).frames[0].id},${other}` });
    expect(texts(got)).toEqual([expect.stringMatching(new RegExp(`^out: The encoding that .* is sent in has no frame ${other}`))]);
    expect(got.project).toBe(p);
  });
  it('adds a message beside others of its name only when that is chosen', async () => {
    const file = { Messages: 'ID,Name,Subsystem\nICD-MSG-7777,AirData_Status,Air data' };
    const asked = await planCsv(example, file);
    expect(asked.conflicts.map((c) => c.kind)).toEqual(['other']);
    expect(asked.conflicts[0].options.map((o) => o.value)).toContain('beside');
    const got = await planCsv(example, file, { answers: { [asked.conflicts[0].key]: 'beside' } });
    expect(got.faults).toEqual([]);
    // The file does not say who sends it, so it is added as a definition that a description can take (issue 381).
    expect(got.unsent.map((m) => m.name)).toEqual(['AirData_Status']);
    expect(got.project.messages.map((m) => m.id)).toEqual(example.messages.map((m) => m.id));
    const defined = (p: Project) => keptDesign(p).definitions.filter((x) => x.revisions[0].name === 'AirData_Status').length;
    expect(defined(got.project)).toBe(defined(example) + 1);
  });
  it('keeps a value set at the only transmission of a message apart from its definition', async () => {
    const d = copy(keptDesign(sample));
    const r = d.realizations.find((x) => x.frames.some((f) => f.of) && !x.example)!;
    r.frames[0].address = '0x155';
    const p = project(d);
    const sheets = sheetsOf(p);
    expect(version(sheets)).toBe(2);
    expect(plan(p, await book(sheets)).project).toBe(p);
    const fresh = keptDesign(plan(emptyProject(), await book(sheets)).project);
    expect(fresh.realizations.find((x) => x.id === r.id)!.frames[0]).toEqual(r.frames[0]);
  });
});
