import { describe, expect, it } from 'vitest';
import { storeProblems } from '../../src/storage/storable';
import { named } from '../../src/storage/names';
import { keptDesign, withDesign } from '../../src/storage/records';
import type { InstanceDesign } from '../../src/webview/lib/instances/types';
import { readFile } from '../../src/webview/lib/sheets/files';
import { SHEETS } from '../../src/webview/lib/sheets/columns';
import { csvFiles, sheetsOf, template, xlsxFile } from '../../src/webview/lib/sheets/workbook';
import type { OutSheet } from '../../src/webview/lib/sheets/xlsx';
import { emptyProject } from '../../src/webview/model/empty';
import { sampleProject } from '../../src/webview/model/sample';
import { redundantExample } from '../../src/webview/model/sampleRedundant';
import type { Project } from '../../src/webview/model/types';
import { plan, planCsv, utf8 } from '../sheetFixture';
import { copy, dice, giver, threeAdcs, withConfiguration } from './fixtures';
import { starts, step } from './randomEdits';

/* Spreadsheets of projects whose LRUs share definitions (#184): version 2 of the format. */

const example = redundantExample();
const sample = sampleProject();
const project = (d: InstanceDesign): Project => named(withDesign(sample, d));
const book = async (sheets: OutSheet[]) => { const f = await xlsxFile('x', sheets); return [await readFile(f.name, f.bytes as Uint8Array)]; };
const csv = (sheets: OutSheet[]) => Promise.all(csvFiles(sheets).map((f) => readFile(f.name, utf8(f.bytes as string))));
/** What the sheets say of a design: without places on the diagram, titles made from the data, and other things of NOT_IN_IT. */
function said(p: Project) {
  const d = copy(keptDesign(p));
  const by = <T,>(xs: T[], key: (x: T) => string) => [...xs].sort((a, b) => (key(a) < key(b) ? -1 : 1));
  return {
    definitions: by(d.definitions, (x) => x.id), interfaces: by(d.interfaces, (x) => x.id), messages: by(d.messages, (x) => x.id), subscriptions: by(d.subscriptions, (x) => x.id),
    realizations: by(d.realizations, (x) => x.id).map(({ title: _title, ...r }) => r), devices: by(d.devices, (x) => x.id).map(({ diagram: _diagram, code: _code, ...x }) => x), mappings: by(d.mappings, (x) => JSON.stringify(x)),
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

/* Random projects and random edits of them. Each one goes out, and back into the project it is from, into an empty one, and into the one from before the edits. */
describe('random edits', () => {
  it.each(starts.filter(([name]) => name !== 'damaged projects'))('of %s come back as they are', async (_name, start) => {
    for (let seed = 1; seed <= 12; seed++) {
      const r = dice(seed);
      const newId = giver(6000);
      let d = start(r);
      for (let n = 1; n <= 25; n++) d = step(d, r, newId, n).result.design;
      const p = project(d);
      const files = await csv(sheetsOf(p));
      const got = plan(p, files);
      expect({ seed, conflicts: got.conflicts, faults: got.faults, notes: got.notes, not: got.rows.filter((x) => x.state !== 'same') }).toEqual({ seed, conflicts: [], faults: [], notes: [], not: [] });
      expect(got.project).toBe(p);
      const fresh = plan(emptyProject(), files);
      expect({ seed, conflicts: fresh.conflicts, faults: fresh.faults, notes: fresh.notes, not: fresh.rows.filter((x) => x.state !== 'new') }).toEqual({ seed, conflicts: [], faults: [], notes: [], not: [] });
      expect(said(fresh.project)).toEqual(said(p));
    }
  }, 120_000);
});
export { planCsv, threeAdcs, withConfiguration, storeProblems };
