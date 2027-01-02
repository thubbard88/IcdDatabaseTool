import { describe, expect, it } from 'vitest';
import { candidateOf, release } from '../src/core/baselines';
import { commitChanges, pendingChanges } from '../src/core/changes';
import { changeId } from '../src/core/diff';
import { emptyProject } from '../src/core/model/empty';
import type { Project } from '../src/core/model/types';
import { readFile, type ReadFile } from '../src/core/sheets/files';
import { CATEGORIES, losesSomething, omissionsCsv, omissionsOf, type Omission, type SheetFormat } from '../src/core/sheets/omissions';
import { csvFiles, sheetsOf, xlsxFile } from '../src/core/sheets/workbook';
import { kept } from '../src/core/stored/records';
import { sampleProject } from '../src/webview/model/sample';
import { redundantExample } from '../src/webview/model/sampleRedundant';
import { analogProject } from './analogFixture';
import { withIntegration } from './integrationFixture';
import { everything } from './omissionsFixture';
import { puffin } from './puffin';
import { plan, planCsv, utf8 } from './sheetFixture';

/* What the list says a spreadsheet will not hold (#409), against what a real file really does not hold. */

async function filesOf(p: Project, format: SheetFormat): Promise<ReadFile[]> {
  if (format === 'csv') return Promise.all(csvFiles(sheetsOf(p)).map((f) => readFile(f.name, utf8(f.bytes as string))));
  const f = await xlsxFile('x', sheetsOf(p));
  return [await readFile(f.name, f.bytes as Uint8Array)];
}

type Obj = Record<string, unknown>;
const blank = (x: unknown) => x === undefined || x === '' || (typeof x === 'object' && x !== null && !Object.keys(x).length);
/** Whether all of `a` is in `b`. */
const holds = (b: unknown, a: unknown): boolean => a === b || blank(a) || (typeof a === 'object' && a !== null && typeof b === 'object' && b !== null
  && (Array.isArray(a) ? a.every((x) => (b as unknown[]).some((y) => holds(y, x))) : Object.entries(a).every(([k, x]) => holds((b as Obj)[k], x))));

/** Written again here, so that the test does not go by the code that it tests. */
const idOf = (list: string, x: Obj): string => String(
  list === 'mappings' ? [x.device, x.discreteId ?? x.signalId, x.subscriptionId, x.frameId].filter(Boolean).join(' ')
    : list === 'connectors' ? `${x.dev} ${x.ref}` : list === 'discreteLinks' ? `${x.bus} ${x.from} ${x.to}` : list === 'approvalRecords' ? [x.role, x.name, x.date].join(' ')
      : list === 'history' ? x.rev : list === 'baselines' ? x.label : list === 'dispositions' ? x.finding : list === 'busTypes' ? x.name : x.id);

/** Every record of a project of which something is not in the other one. */
function reallyLost(p: Project, q: Project): string[] {
  const [a, b] = [kept(p) as unknown as Obj, kept(q) as unknown as Obj];
  const out = new Set<string>();
  const untitled = (x: unknown, list: string) => (list === 'realizations' && !(x as Obj).example ? { ...(x as Obj), title: undefined } : x);
  for (const [key, value] of Object.entries(a)) {
    if (['oldNames', 'committed', 'records'].includes(key) || blank(value)) continue;
    if (Array.isArray(value)) {
      for (const x of value) {
        if (typeof x !== 'object') { if (!((b[key] ?? []) as unknown[]).includes(x)) out.add(`${key}:${x}`); continue; }
        const others = (b[key] ?? []) as Obj[];
        const same = ['mappings', 'connectors', 'discreteLinks', 'history', 'baselines', 'dispositions', 'approvalRecords', 'busTypes'].includes(key) ? others : others.filter((y) => y.id === (x as Obj).id);
        if (!same.some((y) => holds(y, untitled(x, key)))) out.add(`${key}:${idOf(key, x as Obj)}`);
      }
    } else if (key === 'lastChanged' || key === 'removedIds') {
      for (const [id, x] of Object.entries(value as Obj)) if (!holds((b[key] as Obj | undefined)?.[id], x)) out.add(`${key}:${id}`);
    } else if (!holds(b[key], value)) out.add(`project:${key}`);
  }
  if (!p.requirementIds && p.messages.length) out.add('project:requirementIds');
  return [...out].sort();
}
const listed = (list: Omission[]) => [...new Set(list.flatMap((o) => o.records.map((r) => `${r.in}:${r.id}`)))].sort();
const of = (list: Omission[], category: keyof typeof CATEGORIES) => list.find((o) => o.category === category)!.records;
const FORMATS: SheetFormat[] = ['xlsx', 'csv'];

/** A project that a spreadsheet holds whole: it came from one. */
const clean = async () => (await planCsv(emptyProject(), { Signals: 'Name,Type\nSpeed,Float', Subsystems: 'Name\nAir data', Buses: 'Name,Bus type\nCAN-A,CAN', LRUs: 'Name\nADC' })).project;

const PROJECTS: [string, () => Project | Promise<Project>][] = [
  ['the example', sampleProject], ['the redundant example', redundantExample], ['the analog example', analogProject],
  ['the sample aircraft', puffin], ['the example with endpoints', () => withIntegration(sampleProject())], ['a project with something of every kind', everything], ['a project from a spreadsheet', clean],
];

describe.each(PROJECTS)('the list for %s', (_name, make) => {
  it.each(FORMATS)('names what a %s file loses, and nothing else', async (format) => {
    const p = await make();
    const files = await filesOf(p, format);
    const list = omissionsOf(p, format);
    expect(listed(list)).toEqual(reallyLost(p, plan(emptyProject(), files).project));
    // Into the project that it came from nothing is lost, which is what every category says.
    expect(plan(p, files).project).toBe(p);
    expect(list.every((o) => o.updating === 'The project keeps it.')).toBe(true);
  }, 30_000);
});

describe('what the list says', () => {
  it('has every category, and tells an empty one from one with records', async () => {
    const list = omissionsOf(await clean(), 'xlsx');
    expect(list.map((o) => o.category)).toEqual(Object.keys(CATEGORIES));
    expect(losesSomething(list)).toBe(false);
    expect(losesSomething(omissionsOf(sampleProject(), 'xlsx'))).toBe(true);
  });

  it('puts each thing under its category, with a name and an ID', async () => {
    const list = omissionsOf(await everything(), 'xlsx');
    expect(list.filter((o) => !o.records.length).map((o) => o.category)).toEqual(['hardware', 'receivers', 'unsent', 'newIds', 'other']);
    const names = (c: keyof typeof CATEGORIES) => of(list, c).map((r) => r.name);
    expect(names('types')).toEqual(expect.arrayContaining(['Own bus', 'Own 4', 'Own mean', 'OWN-1', 'J1 of ADU-L', 'PFD-1']));
    expect(names('discreteVariables')).toEqual([expect.stringContaining('gear_down at ')]);
    expect(of(list, 'discreteVariables')[0].id).toMatch(/^ICD-DEV-\d+ ICD-DSC-\d+$/);
    expect(of(list, 'unitNeeds').flatMap((r) => r.what).join()).toMatch(/minRateHz.*timeoutMs/);
    expect(of(list, 'unitNeeds').flatMap((r) => r.what).join()).toContain('strapped');
    expect(of(list, 'unitNeeds').flatMap((r) => r.what).join()).toContain('portChanges');
    expect(names('sources')).toEqual([expect.stringMatching(/ at PFD-1$/)]);
    expect(new Set(of(list, 'software').map((r) => r.in))).toEqual(new Set(['blocks', 'blockTypes', 'blockPlaces', 'project']));
    expect(names('software')).toEqual(expect.arrayContaining(['exec', 'Settings of the software']));
    expect(of(list, 'provenance').length).toBeGreaterThanOrEqual(4);
    expect(of(list, 'oldLayouts')).toHaveLength(1);
    expect(of(list, 'endpoints').map((r) => r.in)).toEqual(expect.arrayContaining(['targets', 'signalBindings', 'configurations', 'symbolLists']));
    expect(of(list, 'review').map((r) => r.in)).toEqual(expect.arrayContaining(['history', 'baselines', 'approvals', 'approvalRecords', 'dispositions']));
    expect(of(list, 'receivers')).toEqual([]);
    const sample = omissionsOf(sampleProject(), 'csv');
    expect(of(sample, 'receivers')).toHaveLength(9);
    expect(of(sample, 'newIds').map((r) => r.id)).toContain('EXAMPLE-ETH');
  }, 30_000);

  it('is for a baseline what the baseline holds and its file does not', async () => {
    const made = await clean();
    const done = commitChanges(made, pendingChanges(made).map(changeId), { message: 'First', author: 'me', date: '2026-01-01' });
    const { project } = release(done, candidateOf(done), '1.0', 'me', '2026-01-02');
    const list = omissionsOf({ ...project, commitDraft: 'Later' }, 'xlsx', project.baselines[0]);
    expect(listed(list)).toEqual(['baselines:1.0']);
  });

  it('leaves the project as it was', async () => {
    const p = await everything();
    const before = JSON.stringify(p);
    omissionsOf(p, 'csv');
    expect(JSON.stringify(p)).toBe(before);
  }, 30_000);

  it('can be saved as CSV, one row for each record', () => {
    const list = omissionsOf(sampleProject(), 'xlsx');
    const rows = omissionsCsv(list).split(/\r?\n/).filter(Boolean);
    expect(rows[0]).toContain('Category,Record,ID');
    expect(rows.length).toBeGreaterThanOrEqual(1 + listed(list).length);
  });
});
