import { describe, expect, it } from 'vitest';
import { storeProblems } from '../../src/storage/storable';
import { named } from '../../src/storage/names';
import { keptDesign, withDesign } from '../../src/storage/records';
import type { InstanceDesign, NewId } from '../../src/webview/lib/instances/types';
import { readFile } from '../../src/webview/lib/sheets/files';
import { SHEETS } from '../../src/webview/lib/sheets/columns';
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
import { plan, planCsv, utf8 } from '../sheetFixture';
import { copy, dice, giver, threeAdcs, withConfiguration } from './fixtures';
import { starts, step } from './randomEdits';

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
    expect(said(fresh.project)).toEqual(said(example));
  });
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
      expect([seed, ...open(fresh, 'new')]).toEqual([seed]);
      expect(said(fresh.project)).toEqual(said(p));
    }
  }, 120_000);
});
export { planCsv, threeAdcs, withConfiguration, storeProblems };
