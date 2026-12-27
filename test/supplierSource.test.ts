// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { commitChanges, compareDesigns, pendingChanges, withWords } from '../src/core/changes';
import { historyProblems, mergeProjects } from '../src/core/commits';
import { changeId, conflictId } from '../src/core/diff';
import { projectWith } from '../src/core/editRecords';
import { allRevisions } from '../src/core/instances/edit';
import { instanceFindings } from '../src/core/instances/findings';
import { referencesOf } from '../src/core/instances/references';
import { editInterface, release, removeRevision, reviseFrom } from '../src/core/instances/revisions';
import { asProject, trialIds } from '../src/core/instances/sharedEdit';
import type { InstanceDesign, SupplierSheet } from '../src/core/instances/types';
import { upgradeWith } from '../src/core/instances/upgrade';
import { exportPackage, readPackage } from '../src/core/library/package';
import { importPackage } from '../src/core/library/import';
import type { Project } from '../src/core/model/types';
import { readFile } from '../src/core/sheets/files';
import { compare, NEW, noDecisions, OUT, type Decisions } from '../src/core/supplier/compare';
import { heldOn } from '../src/core/supplier/held';
import { earlierOf, fromWords, rowsText, withSheet } from '../src/core/supplier/kept';
import { designOfStored, kept, keptToShow } from '../src/core/stored/records';
import { needsOf } from '../src/storage/newerForms';
import { EMPTY } from '../src/storage/repository';
import { makeDraft } from '../src/webview/lib/supplier/draft';
import { comparisonCsv } from '../src/webview/lib/supplier/list';
import { readSheet } from '../src/webview/lib/supplier/read';
import { readFolder } from './folder';
import { done, giver } from './instances/fixtures';
import { checked, fromFiles, jsonRepository, toFiles } from './present';
import { csvText, fuel, takingAll, type Line } from './supplierFixture';

/** What the project keeps of a supplier's workbook, and what the next comparison makes of it (issue 407). */

const f = fuel(12);
const base = f.design();
const lines = () => structuredClone(f.lines);
const SUM = (x: string) => x.repeat(64).slice(0, 64);

async function look(d: InstanceDesign, rows: Line[], x: Partial<Decisions> = {}, of: { revision?: string; sum?: string; sheet?: string; text?: string; ids?: number } = {}) {
  const file = await readFile('ICD-FQ7.csv', new TextEncoder().encode(of.text ?? csvText(rows)));
  const type = d.deviceTypes![0];
  const port = type.ports[0];
  const owner = d.interfaces[0];
  const r = owner.revisions.at(-1)!;
  const project = asProject(d);
  const held = heldOn(project, d, r, port);
  const read = readSheet(file.grids[0], port, {}, undefined, held)!;
  const comparison = takingAll((y) => compare(project, port, held, read.rows, y, undefined, earlierOf(owner, r.id, port.id)), { ...noDecisions(), scope: 'full', ...x });
  const source = { document: 'ICD-FQ7', revision: of.revision ?? 'D', file: 'ICD-FQ7.csv', sheet: of.sheet ?? 'ICD-FQ7', sum: of.sum ?? SUM(of.revision ?? 'D'), date: '2026-12-27' };
  const draft = () => { const y = makeDraft(d, { project, revisionId: r.id, type, port, held, comparison, output: held[0].output, bytes: '8', source }, giver(of.ids ?? 9000)); expect(y.problems).toEqual([]); return y.design; };
  return { held, comparison, draft, row: (name: string) => comparison.rows.find((y) => y.row.name === name)! };
}
const sheetsOf = (d: InstanceDesign) => d.interfaces[0].revisions.at(-1)!.supplierSheets;
const from = (d: InstanceDesign, name: string) => {
  const r = d.interfaces[0].revisions.at(-1)!;
  const h = heldOn(asProject(d), d, r, d.deviceTypes![0].ports[0]).find((x) => x.called.replace(/^\[|\]$/g, '') === name)!;
  return earlierOf(d.interfaces[0], r.id, 'CAN1').from.get(h.key);
};
const released = (d: InstanceDesign): InstanceDesign => {
  let next = d;
  for (const id of allRevisions(d).filter((r) => r.state === 'working').map((r) => r.id)) next = done(release(next, id, 'A. Reviewer', '2026-12-28'));
  return next;
};
/** A first workbook with a rate that differs, a signal that is new and one that is left out. */
const first = async () => {
  const x = lines();
  for (const l of x.slice(0, 4)) l.rate = '20';
  x.push({ ...x[20], id: 'FQ-90001', name: 'Water content', can: '0x2001', start: 0 }, { ...x[20], id: 'FQ-90002', name: 'Spare 3', can: '0x2002', start: 0 });
  const spare = (await look(base, x)).row('Spare 3').row.key;
  return { x, d: (await look(base, x, { answers: { [spare]: OUT }, out: { [spare]: 'Not fitted' } })).draft() };
};

describe('What a draft keeps of the sheet', () => {
  it('is the row and the ID of each value, by the IDs of frame and signal, also for a signal that is new', async () => {
    const { d, x } = await first();
    const [sheet, ...more] = sheetsOf(d)!;
    expect(more).toEqual([]);
    expect(sheet).toMatchObject({ port: 'CAN1', document: 'ICD-FQ7', revision: 'D', sheet: 'ICD-FQ7', sum: SUM('D') });
    expect(sheet.rows).toHaveLength(49);
    expect(sheet.rows).toEqual([...sheet.rows].sort());
    const frame = d.definitions[0].revisions[1].encodings[0].frames[0];
    expect(sheet.rows).toContain(`${frame.id}/${frame.signalIds![0]}\t4\tFQ-10001`);
    expect(fromWords(from(d, 'Water content')!)).toBe('Row 52 of sheet ICD-FQ7, ICD-FQ7 revision D, ID FQ-90001. Taken in with revision 1.1.');
    expect(sheet.left).toEqual([{ row: 53, id: 'FQ-90002', name: 'Spare 3', says: expect.stringContaining('address 0x2002'), reason: 'Not fitted' }]);
    // The same sheet again.
    expect((await look(d, x)).comparison).toMatchObject({ open: 0, differs: false });
    expect((await look(d, x)).row('Spare 3')).toMatchObject({ state: 'out', left: { reason: 'Not fitted', earlier: '1.1' } });
  });

  it('has the page where the sheet says it, and the saved list has the same', async () => {
    const x = lines();
    x[0].scale = '1';
    const text = csvText(x).split('\n').map((l, i) => (i === 2 ? `${l},Page` : i > 2 ? `${l},4-${i}` : l)).join('\n');
    const got = await look(base, x, {}, { text });
    const d = got.draft();
    expect(from(d, 'Probe 0 of tank 0')).toMatchObject({ row: 4, page: '4-3', id: 'FQ-10001' });
    const csv = comparisonCsv(got.comparison, { ...sheetsOf(d)![0] });
    expect(csv.split(/\r?\n/)[0]).toContain('Row,Page,ID of the supplier');
    expect(csv).toContain(',4,4-3,FQ-10001,');
  });

  it('is left out only with a reason, and the saved list has it too', async () => {
    const x = [...lines(), { ...lines()[20], id: 'FQ-90002', name: 'Spare 3', can: '0x2002' }];
    const { row: { key } } = (await look(base, x)).row('Spare 3');
    expect((await look(base, x, { answers: { [key]: OUT } })).comparison.open).toBe(1);
    const said = await look(base, x, { answers: { [key]: OUT }, out: { [key]: 'Not fitted' } });
    expect(said.comparison).toMatchObject({ open: 0, differs: true });
    expect(comparisonCsv(said.comparison, { ...sheetsOf(said.draft())![0] })).toMatch(/Spare 3,.*Left out,.*Not fitted/);
  });

  it('goes on in the same draft with a second sheet, which takes over what it names', () => {
    const sheet = (more: Partial<SupplierSheet>): SupplierSheet => ({ port: 'CAN1', document: '', revision: '', file: 'a.csv', sheet: 'a', sum: 'a', date: '', rows: rowsText([{ key: 'f/1', row: 1, id: 'A' }, { key: 'f/2', row: 2, id: 'B' }]), ...more });
    const a = sheet({ left: [{ row: 9, id: 'Z', name: 'Z', says: '', reason: 'No' }] });
    const b = sheet({ sum: 'b', rows: rowsText([{ key: 'f/2', row: 7, id: 'B' }]) });
    expect(withSheet([a], b)).toEqual([{ ...a, rows: ['f/1\t1\tA'] }, b]);
    expect(withSheet([b], sheet({}))).toEqual([sheet({})]);
    const other = { ...a, port: 'CAN2' };
    expect(withSheet([other], b)).toEqual([other, b]);
    expect(withSheet([a], { ...a, document: 'X' })).toEqual([{ ...a, document: 'X' }]);
  });
});

describe('The next workbook', () => {
  it('finds everything in another order, and only the rows are others', async () => {
    const { d, x } = await first();
    const now = [...x].reverse();
    const got = await look(d, now, {}, { revision: 'E' });
    expect(got.comparison).toMatchObject({ open: 0, differs: false });
    const next = got.draft();
    const [was, is] = [d, next].map((y) => sheetsOf(y)![0].rows.map((r) => r.split('\t')));
    expect(is.map(([key, , id]) => [key, id])).toEqual(was.map(([key, , id]) => [key, id]));
    expect(is.map(([, row]) => row)).not.toEqual(was.map(([, row]) => row));
    expect(sheetsOf(next)).toHaveLength(1);
  });

  it('proposes the signal that had the ID, whatever its name and place, and takes it only after a yes', async () => {
    const { d, x } = await first();
    x[8].name = 'Quantity left wing';
    x[9].name = 'Quantity right wing';
    x[9].can = '0x3000';
    const got = await look(d, x, {}, { revision: 'E' });
    expect(got.comparison.open).toBe(2);
    const [here, away] = [got.row('Quantity left wing'), got.row('Quantity right wing')];
    expect(here).toMatchObject({ state: 'open', question: { rename: got.held[8].key, text: 'The ID FQ-10009 was that of [Probe 0 of tank 2] in revision 1.1. The name is another. Is it the same signal?' } });
    expect(away.question).toMatchObject({ text: expect.stringContaining('and so is the place') });
    expect(away.question).not.toHaveProperty('rename');
    expect(away.question!.options.map((o) => o.value)).toEqual([got.held[9].key, NEW, OUT]);
    // Nothing is called removed while it waits.
    expect(got.comparison.gone).toEqual([]);
    const yes = await look(d, x, { answers: { [here.row.key]: got.held[8].key, [away.row.key]: got.held[9].key } }, { revision: 'E' });
    expect(yes.comparison.open).toBe(0);
    expect(yes.row('Quantity right wing')).toMatchObject({ how: 'person', was: { id: 'FQ-10010', label: '1.1' }, differences: [{ field: 'name' }, { field: 'address' }] });
    const next = yes.draft();
    // It moved into another frame, and its row went along.
    expect(from(next, 'Quantity right wing')).toMatchObject({ row: 13, id: 'FQ-10010' });
    expect((await look(next, x, {}, { revision: 'E' })).comparison).toMatchObject({ open: 0, differs: false });
  });

  it('asks where the ID and the name lead to two signals, and not for a number that only counts the rows', async () => {
    const { d, x } = await first();
    [x[8].id, x[9].id] = [x[9].id, 'FQ-77777'];
    expect((await look(d, x)).row('Probe 0 of tank 2').question!.text).toBe('The ID FQ-10010 was that of [Probe 1 of tank 2] in revision 1.1, and the name is that of [Probe 0 of tank 2].');
    const counted = lines().map((l, i) => ({ ...l, id: String(i + 1) }));
    counted[0].rate = counted[1].rate = counted[2].rate = counted[3].rate = '20';
    const had = (await look(base, counted)).draft();
    const more = [{ ...counted[20], name: 'Water content', can: '0x2001', start: 0 }, ...lines().map((l, i) => ({ ...l, rate: i < 4 ? '20' : l.rate }))].map((l, i) => ({ ...l, id: String(i + 1) }));
    const next = await look(had, more);
    expect(next.comparison.open).toBe(0);
    expect(next.row('Water content').state).toBe('new');
  });

  it('asks again about a row that was left out once it says something else', async () => {
    const { d, x } = await first();
    const spare = x.at(-1)!;
    x.unshift(x.pop()!);
    expect((await look(d, x)).row('Spare 3')).toMatchObject({ state: 'out', row: { n: 4 } });
    for (const change of [{ rate: '50' }, { id: 'FQ-5' }, { name: 'Spare 4' }, { text: 'Now fitted' }]) {
      const other = [{ ...spare, ...change }, ...x.slice(1)];
      expect((await look(d, other)).row(change.name ?? 'Spare 3').state, JSON.stringify(change)).toBe('new');
    }
    // A person can take it all the same.
    const key = (await look(d, x)).row('Spare 3').row.key;
    expect((await look(d, x, { answers: { [key]: NEW } })).row('Spare 3').state).toBe('new');
  });

  it('knows it through a revision that was made by hand in between', async () => {
    const { d, x } = await first();
    const r = released(d);
    const next = done(reviseFrom(r, r.interfaces[0].revisions.at(-1)!.id, '1.2', giver(9500)));
    expect(sheetsOf(next)).toBeUndefined();
    expect(from(next, 'Probe 0 of tank 0')).toMatchObject({ row: 4, label: '1.1' });
    expect((await look(next, x)).comparison).toMatchObject({ open: 0, differs: false });
  });
});

describe('The record', () => {
  it('stays through an edit of the draft, is in the checksum, and moves no LRU', async () => {
    const { d } = await first();
    const id = d.interfaces[0].revisions.at(-1)!.id;
    const edited = done(editInterface(d, id, (y) => ({ ...y, name: 'Fuel unit 2' }), giver(9500)));
    expect(sheetsOf(edited)).toEqual(sheetsOf(d));
    const r = released(d);
    expect(instanceFindings(r).filter((y) => y.rule === 'released')).toEqual([]);
    const changed = structuredClone(r);
    sheetsOf(changed)![0].left![0].reason = 'Other';
    expect(instanceFindings(changed).filter((y) => y.rule === 'released')).toHaveLength(1);
    const up = upgradeWith(r, [r.devices.find((y) => y.interfaceRevision)!.id], id, {}, trialIds());
    expect(up.problems).toEqual([]);
    expect(up.design.interfaces).toEqual(r.interfaces);
    expect(JSON.stringify(up.design.devices)).not.toContain('FQ-10001');
  });

  it('goes with a draft that is deleted, and leads nowhere that has to exist', async () => {
    const { d } = await first();
    const without = done(removeRevision(d, d.interfaces[0].revisions.at(-1)!.id));
    expect(JSON.stringify(without)).not.toContain('supplierSheets');
    const gone = structuredClone(d);
    sheetsOf(gone)![0].rows.push('ICD-DEF-9999-E1-F1/ICD-SIG-9999\t99\tFQ-9');
    expect(referencesOf(gone, 'dangling')).toEqual(referencesOf(d, 'dangling'));
    expect(from(gone, 'Probe 0 of tank 0')).toBeTruthy();
  });

  it('is not in a library package, which comes back without a conflict', async () => {
    const r = released((await first()).d);
    const id = r.interfaces[0].revisions.at(-1)!.id;
    const library = { namespace: 'example-fuel-482137', supplier: 'Example Fuel' };
    const { text, problems } = exportPackage(r, id, library);
    expect(problems).toEqual([]);
    const plain = structuredClone(r);
    delete plain.interfaces[0].revisions.at(-1)!.supplierSheets;
    expect(exportPackage(plain, id, library).text).toBe(text);
    const back = importPackage(r, readPackage(text).pack!, { used: new Set(), namespace: library.namespace, subsystemId: (x: string) => x } as Parameters<typeof importPackage>[2], giver(9700));
    expect(back.problems).toEqual([]);
    expect(back.rows.every((x) => x.state === 'same')).toBe(true);
    expect(back.design).toEqual(r);
  });
});

/* ---------- In a project, with several people ---------- */

const START = (() => { const p = fromFiles(toFiles(f.p)); return fromFiles(toFiles({ ...p, committed: projectWith(p, base).committed })); })();
const start: Project = commitChanges(START, pendingChanges(START).map(changeId), { message: 'Start', author: 'Zoe', date: '2026-01-01T08:00:00.000Z' });
const put = (p: Project, d: InstanceDesign): Project => projectWith(p, d);
const designIn = (p: Project) => designOfStored(keptToShow(p));

describe('Two people', () => {
  it('who take in two ports of one draft keep both, and one sheet in two versions is asked about as a whole', async () => {
    const draft = put(start, (await first()).d);
    const own = sheetsOf(designIn(draft))![0];
    const withSheets = (sheets: SupplierSheet[]) => { const d = structuredClone(designIn(draft)); d.interfaces[0].revisions.at(-1)!.supplierSheets = sheets; return put(draft, d); };
    const [two, three] = ['CAN2', 'CAN3'].map((port) => ({ ...own, port }));
    const both = mergeProjects(draft, withSheets([own, two]), withSheets([own, three]));
    expect(both.conflicts).toEqual([]);
    expect(sheetsOf(designIn(both.merged))!.map((s) => s.port).sort()).toEqual(['CAN1', 'CAN2', 'CAN3']);
    const clash = mergeProjects(draft, withSheets([{ ...own, rows: own.rows.slice(1) }]), withSheets([{ ...own, left: [{ ...own.left![0], reason: 'Other' }] }]));
    expect(clash.conflicts).toHaveLength(1);
    expect(clash.conflicts[0].path.slice(4)).toEqual(['supplierSheets', `CAN1|${own.sum}|${own.sheet}`]);
  });

  it('who take in two issues of one sheet are asked which of them holds, and keep one of the two', async () => {
    const draft = put(start, (await first()).d);
    const own = sheetsOf(designIn(draft))![0];
    const withSheets = (sheets: SupplierSheet[], from = draft) => { const d = structuredClone(designIn(from)); d.interfaces[0].revisions.at(-1)!.supplierSheets = sheets; return put(from, d); };
    // Another issue is another file, with another checksum. The first names every row, the second leaves two to issue D.
    const e: SupplierSheet = { ...own, revision: 'E', sum: SUM('e') };
    const g: SupplierSheet = { ...own, revision: 'G', sum: SUM('f'), rows: own.rows.slice(2), left: [{ ...own.left![0], reason: 'Other' }] };
    const commit = (p: Project, author: string) => commitChanges(p, pendingChanges(p).map(changeId), { message: author, author, date: '2026-01-02T08:00:00.000Z' });
    const said = (p: Project) => sheetsOf(designIn(p))!.map((s) => [s.port, s.sheet, s.revision, s.rows.length]);
    // The same where issue E names not every row either, and where there is a sheet of another port or another name beside it.
    for (const mine of [e, { ...e, rows: own.rows.slice(1) }]) for (const beside of [[], [{ ...own, port: 'CAN2' }, { ...own, sheet: 'Second' }]]) {
      const base = beside.length ? withSheets([own, ...beside]) : draft;
      const [a, b] = [withSheets(withSheet([own], mine).concat(beside), base), withSheets(withSheet([own], g).concat(beside), base)];
      for (const [x, y] of [[a, b], [commit(a, 'Ann'), commit(b, 'Ben')]]) {
        const asked = mergeProjects(base, x, y);
        expect(asked.conflicts.map((c) => c.path.slice(4))).toEqual([['supplierSheets', `CAN1|${e.sum}|${own.sheet}`]]);
        for (const [side, of] of [['local', x], ['disk', y]] as const) {
          const { merged } = mergeProjects(base, x, y, { [conflictId(asked.conflicts[0])]: side });
          expect(said(merged).sort()).toEqual(said(of).sort());
          const one = (p: Project) => earlierOf(designIn(p).interfaces[0], designIn(p).interfaces[0].revisions.at(-1)!.id, 'CAN1');
          expect([...one(merged).from].map(([k, v]) => [k, v.sheet.revision]).sort()).toEqual([...one(of).from].map(([k, v]) => [k, v.sheet.revision]).sort());
          expect(historyProblems(merged)).toEqual([]);
        }
      }
    }
  });

  it('see both issues in the question', async () => {
    const draft = put(start, (await first()).d);
    const own = sheetsOf(designIn(draft))![0];
    const [a, b] = [['E', 'e', 49], ['G', 'f', 40]].map(([revision, sum, n]) => { const d = structuredClone(designIn(draft)); d.interfaces[0].revisions.at(-1)!.supplierSheets = [{ ...own, file: `ICD-FQ7-${revision}.csv`, revision: String(revision), sum: SUM(String(sum)), rows: own.rows.slice(0, Number(n)) }]; return put(draft, d); });
    const { conflicts } = mergeProjects(draft, a, b);
    const { said } = withWords(draft, conflicts[0], [a, b]);
    expect(said.map((x) => [x.local, x.disk])).toEqual([[expect.stringContaining('ICD-FQ7-E.csv'), expect.stringContaining('ICD-FQ7-G.csv')]]);
  });

  it('who work on other things beside an import lose nothing', async () => {
    const mine = put(start, (await first()).d);
    const d = structuredClone(designIn(start));
    d.devices[0].title = 'Display, left';
    const { merged, conflicts } = mergeProjects(start, mine, put(start, d));
    expect(conflicts).toEqual([]);
    expect(sheetsOf(designIn(merged))).toEqual(sheetsOf(designIn(mine)));
    expect(designIn(merged).devices[0].title).toBe('Display, left');
  });

  it('see in the changes how many rows came, and not each of them', async () => {
    const draft = put(start, (await first()).d);
    const less = structuredClone(designIn(draft));
    delete sheetsOf(less)![0].left;
    sheetsOf(less)![0].rows.pop();
    const text = JSON.stringify([compareDesigns(start, draft), compareDesigns(put(draft, less), draft)].map((all) => all.flatMap((x) => x.rows.map((r) => [r.field, r.before, r.after]))));
    expect(text).toContain('49 rows, 1 left out');
    expect(text).toContain('48 rows');
    expect(text).not.toContain('FQ-10001');
  });
});

describe('A folder', () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'icd-origin-')); });
  afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const repo = () => checked(jsonRepository(dir));
  const save = async (p: Project) => { const had = await repo().load(); await repo().save(p, had?.revision ?? EMPTY); };
  const load = async () => (await repo().load())!.project;
  const head = () => { const x = JSON.parse(readFileSync(join(dir, 'project.json'), 'utf8')) as { formatVersion: number; needs?: string[] }; return [x.formatVersion, x.needs]; };

  it('without a workbook stays the same to the byte, and needs the name from the first one on', async () => {
    await save(start);
    const before = readFolder(dir);
    expect(head()[1]).toBeUndefined();
    expect(JSON.stringify(before)).not.toMatch(/supplierSheets|supplier-source/);
    await save(await load());
    expect(readFolder(dir)).toEqual(before);
    const with1 = put(await load(), (await first()).d);
    expect(await repo().conversion!(with1)).toMatch(/which row of a supplier’s workbook/);
    await save(with1);
    expect(head()).toEqual([7, ['supplier-source']]);
    expect(sheetsOf(designIn(await load()))).toEqual(sheetsOf(designIn(with1)));
    // Of the descriptions, only the file of the new revision is another.
    const after = readFolder(dir);
    expect(Object.keys(after).filter((n) => n.startsWith('interfaces/') && after[n] !== before[n])).toHaveLength(1);
  });

  it('needs the name wherever the record is: in the design, in what is committed, and in a commit', async () => {
    const p = kept(put(start, (await first()).d));
    const bare = kept(start);
    const [owner] = p.interfaces;
    const revision = owner.revisions.at(-1)!;
    const change = (path: string[], after: unknown) => ({ ...bare, history: [{ rev: '9', message: '', changes: [{ path, after }] }] });
    expect(needsOf(bare)).toEqual([]);
    for (const x of [
      p, { ...bare, committed: p }, change(['interfaces'], [owner]), change(['interfaces', owner.id], owner), change(['interfaces', owner.id, 'revisions'], owner.revisions),
      change(['interfaces', owner.id, 'revisions', revision.id], revision), change(['interfaces', owner.id, 'revisions', revision.id, 'supplierSheets'], []), change(['interfaces', owner.id, 'revisions', revision.id, 'supplierSheets', 'x', 'rows'], []),
    ]) expect(needsOf(x)).toEqual(['supplier-source']);
    expect(needsOf(change(['interfaces', owner.id, 'revisions', revision.id, 'description'], 'supplierSheets'))).toEqual([]);
  });

  it('is merged by Git with an import on one branch and another edit on the other', async () => {
    const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' } });
    const commit = async (p: Project) => { await save(p); git('add', '-A'); git('commit', '-qm', 'x'); };
    git('init', '-q', '-b', 'main'); git('config', 'user.name', 'test'); git('config', 'user.email', 'test@example.invalid');
    await commit(start);
    git('checkout', '-qb', 'ann');
    const { d, x } = await first();
    await commit(put(await load(), d));
    git('checkout', '-q', 'main');
    const other = structuredClone(designIn(await load()));
    other.devices[0].title = 'Display, left';
    await commit(put(await load(), other));
    git('merge', '-q', '--no-edit', 'ann');
    const merged = designIn(await load());
    expect(head()).toEqual([7, ['supplier-source']]);
    expect(merged.devices[0].title).toBe('Display, left');
    expect(sheetsOf(merged)).toEqual(sheetsOf(d));
    expect((await look(merged, x)).comparison).toMatchObject({ open: 0, differs: false });
  });
});
