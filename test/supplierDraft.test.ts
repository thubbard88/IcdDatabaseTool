import { describe, expect, it } from 'vitest';
import { releaseBlockers } from '../src/core/baselines';
import { projectWith } from '../src/core/editRecords';
import { emptyProject } from '../src/core/model/empty';
import { runChecks } from '../src/core/checks';
import { releaseAll } from '../src/core/instances/revisions';
import { compareRevisions, newFrameText } from '../src/core/instances/revisionCompare';
import { changesOf, upgradeWith } from '../src/core/instances/upgrade';
import { trialIds } from '../src/core/instances/sharedEdit';
import type { InstanceDesign } from '../src/core/instances/types';
import { asProject } from '../src/core/instances/sharedEdit';
import { compare, noDecisions, type Decisions } from '../src/core/supplier/compare';
import { heldOn } from '../src/core/supplier/held';
import { sameSource, sourceOf, type Source } from '../src/core/supplier/source';
import { makeDraft } from '../src/webview/lib/supplier/draft';
import { readSheet } from '../src/webview/lib/supplier/read';
import { giver } from './instances/fixtures';
import { readFile } from '../src/core/sheets/files';
import { designOfStored, keptToShow } from '../src/core/stored/records';
import { large } from './largeDescriptionFixture';
import { puffin } from './puffin';
import { portsToCompare } from '../src/webview/lib/supplier/ports';
import { fuel, sheetFile, takingAll, type Line } from './supplierFixture';

/** From a sheet to the draft revision, and back to the same sheet (issue 407). */

const f = fuel(12);
const base = f.design();
const source: Source = { document: 'ICD-FQ7', revision: 'D', file: 'ICD-FQ7.csv', sheet: 'ICD-FQ7', sum: 'a'.repeat(64), date: '2026-12-27' };

async function look(d: InstanceDesign, lines: Line[], x: Partial<Decisions> = {}) {
  const file = await sheetFile(lines);
  const type = d.deviceTypes![0];
  const port = type.ports[0];
  const read = readSheet(file.grids[0], port)!;
  const r = d.interfaces[0].revisions.at(-1)!;
  const project = asProject(d);
  const held = heldOn(project, d, r, port);
  const decided = { ...noDecisions(), scope: 'full' as const, ...x };
  const comparison = takingAll((y) => compare(project, port, held, read.rows, y), decided);
  const draft = () => makeDraft(d, { project, revisionId: r.id, type, port, held, comparison, output: held[0].output, bytes: '8', source, accepted: decided.short }, giver(9000));
  return { read, held, comparison, draft };
}
const lines = () => structuredClone(f.lines);

describe('A sheet of a supplier', () => {
  it('is read with its ID and text, and equals what it was made from', async () => {
    const { read, held, comparison } = await look(base, lines().reverse());
    expect(read.headingRow).toBe(3);
    expect(read.columns).toEqual(['supplierId', 'name', 'address', 'start', 'width', 'scale', 'offset', 'unit', 'min', 'max', 'rate', 'doc'].map((x) => (x === 'start' ? 'first' : x)));
    expect(held).toHaveLength(48);
    expect(comparison.rows.map((r) => r.state).filter((s) => s !== 'same')).toEqual([]);
    expect(comparison).toMatchObject({ open: 0, differs: false });
  });
});

describe('The draft', () => {
  it('is one new revision with the messages that differ, and leaves the rest', async () => {
    const x = lines();
    x[0].rate = x[1].rate = x[2].rate = x[3].rate = '20';
    x[5].scale = '1';
    x[5].text = 'Corrected for density';
    x[6].max = '30000';
    const { comparison, draft } = await look(base, x);
    expect(comparison.rows.filter((r) => r.state === 'changed')).toHaveLength(5);
    expect(comparison.rows[6]).toMatchObject({ state: 'same', read: { notes: [expect.stringContaining('The signal keeps 0 to 20000')] } });
    const made = draft();
    expect(made.problems).toEqual([]);
    const d = made.design;
    expect(d.interfaces[0].revisions.map((r) => [r.label, r.state])).toEqual([['1.0', 'released'], ['1.1', 'working']]);
    expect(d.definitions.map((y) => y.revisions.length)).toEqual([2, 1]);
    // What is released, installed or required is as it was.
    expect(d.interfaces[0].revisions[0]).toEqual(base.interfaces[0].revisions[0]);
    for (const k of ['devices', 'messages', 'realizations', 'subscriptions', 'mappings', 'signals'] as const) expect(d[k]).toEqual(base[k]);
    const [first, second, third] = d.definitions[0].revisions[1].encodings[0].frames;
    expect(first).toMatchObject({ rateHz: 20, address: '0x1000' });
    expect(first.id).toBe(base.definitions[0].revisions[0].encodings[0].frames[0].id);
    expect(second.layout!.fields[1]).toMatchObject({ name: '[Probe 1 of tank 1]', detail: expect.stringMatching(/1 kg\/LSB.* · Supplier: Corrected for density$/), code: { name: 'probe_1' } });
    expect(third).toEqual(base.definitions[0].revisions[0].encodings[0].frames[2]);
    expect(sameSource(sourceOf(d.interfaces[0].revisions[1].description, 'CAN1'), source)).toBe(true);
    // The same sheet again finds nothing.
    expect((await look(d, x)).comparison).toMatchObject({ open: 0, differs: false });
  });

  it('renames, moves, adds, removes and keeps, and the same sheet then changes nothing', async () => {
    const x = lines();
    x[4].name = 'Main probe left';
    x.slice(8, 12).forEach((y) => { y.can = '0x2000'; });
    x[12].can = '0x2001'; x[12].start = 0;
    x.push({ ...x[20], id: 'FQ-90001', name: 'Water content', can: '0x2001', start: 16, max: '100' });
    x[17].rate = x[16].rate = x[18].rate = x[19].rate = '50';
    const gone = x.splice(40, 2);
    const { held, comparison } = await look(base, x);
    expect(comparison.open).toBe(3);
    const key = (n: number) => held[n].key;
    const said: Partial<Decisions> = {
      answers: { [comparison.rows[4].row.key]: key(4) },
      gone: { [key(40)]: { how: 'remove', reason: '' }, [key(41)]: { how: 'keep', reason: 'Still used by the display' } },
      keep: Object.fromEntries([16, 17, 18, 19].map((n) => [`${key(n)} rate`, 'Bus load'])),
    };
    const { comparison: c, draft } = await look(base, x, said);
    expect(c.open).toBe(0);
    const made = draft();
    expect(made.wrong).toEqual([]);
    const d = made.design;
    expect(d.signals).toHaveLength(49);
    // The figures of the supplier did not become requirements.
    expect(d.signals.at(-1)).toMatchObject({ name: '[Water content]', max: 100 });
    expect(d.signals.at(-1)).not.toHaveProperty('rateHz');
    expect(d.signals.at(-1)).not.toHaveProperty('resolution');
    expect(d.signals.find((s) => s.id === held[4].signal.id)!.name).toBe('[Probe 0 of tank 1]');
    const after = heldOn(asProject(d), d, d.interfaces[0].revisions[1], d.deviceTypes![0].ports[0]);
    const at = (id: string) => after.find((h) => h.signal.id === id)!;
    expect(at(held[4].signal.id).called).toBe('Main probe left');
    expect(at(held[8].signal.id)).toMatchObject({ frame: held[8].frame, cells: { address: '0x2000' } });
    expect(at(held[12].signal.id).cells).toMatchObject({ address: '0x2001', start: '0' });
    expect(at(d.signals.at(-1)!.id).frame).toBe(at(held[12].signal.id).frame);
    expect(at(held[17].signal.id)).toMatchObject({ cells: { rate: '10' }, deviations: ['Supplier states rate 50, kept 10: Bus load'] });
    expect(after.some((h) => h.signal.id === held[40].signal.id)).toBe(false);
    expect(gone).toHaveLength(2);
    expect((await look(d, x)).comparison).toMatchObject({ open: 0, differs: false });
    // One of the two LRUs moves by the upgrade that exists. The other keeps what it has.
    const [one, two] = base.devices.filter((y) => y.interfaceRevision);
    const up = upgradeWith(d, [one.id], made.revision!, {}, trialIds());
    expect(up.problems).toEqual([]);
    expect(up.design.devices.find((y) => y.id === two.id)).toEqual(two);
    expect(up.design.messages.filter((m) => m.publisher === two.id)).toEqual(base.messages.filter((m) => m.publisher === two.id));
    // The upgrade names the rename that a person confirmed, and calls no layout another for it (review point 15).
    const [was, is] = d.interfaces[0].revisions;
    const says = compareRevisions(d, was, is);
    expect(says.meaning).toContainEqual(expect.stringMatching(/, frame 0x[0-9A-F]+: \[Probe 0 of tank 1\] is renamed Main probe left in this description\. The signal keeps its name in the project\.$/i));
    expect(says.packing.join()).not.toContain('its layout or other settings differ');
    const told = changesOf(d, up.design, one.id);
    expect(told.filter((x) => x.includes('is renamed'))).toEqual([expect.stringMatching(/: \[Probe 0 of tank 1\] is renamed Main probe left in the description\.$/)]);
    const frame = told.find((x) => x.includes('is renamed'))!.split(': ')[0];
    expect(told).not.toContain(`${frame}: another layout.`);
    expect(told).toContainEqual(expect.stringMatching(/ also carries \[Water content\]\.$/));
    expect(told.join()).not.toContain('[[');
    expect([newFrameText({ label: '331', address: '0331', layout: { origin: 1, total: 32 } as never }), newFrameText({ address: '0x2001' })]).toEqual(['word, label 331', 'frame 0x2001']);
  });

  it('refuses all of it where one row cannot be laid out, and says which', async () => {
    const x = lines();
    x[1].start = 8;
    x[8].rate = '40';
    const made = (await look(base, x)).draft();
    expect(made.design).toBe(base);
    expect(made.wrong.map((w) => w.name)).toEqual(expect.arrayContaining(['[Probe 0 of tank 2]']));
    expect(made.wrong.some((w) => /tank 0/.test(w.name))).toBe(true);
    expect(made.wrong.find((w) => /tank 2/.test(w.name))!.text).toContain('It is one frame with');
  });
});

describe('A scale that does not hold the required range', () => {
  const short = (d: InstanceDesign) => runChecks(projectWith(emptyProject(), d)).findings.filter((y) => y.rule === 'encoding');
  const text = 'it needs 20000 kg but the highest it can hold is 6553.5 kg';

  it('is taken into a draft only when the row is chosen, and Checks shows it there and on the bus', async () => {
    const x = lines();
    x[5].scale = '0.1';
    x.push({ ...x[20], id: 'FQ-90001', name: 'Water content', can: '0x2001', scale: '0.01', max: '1000' });
    const first = await look(base, x);
    const [row, fresh] = [first.comparison.rows[5].row.key, first.comparison.rows.at(-1)!.row.key];
    const held = first.draft();
    expect(held.design).toBe(base);
    expect(held.short).toEqual(expect.arrayContaining([
      { key: row, reaches: '0 to 6553.5 kg', required: '0 to 20000 kg' },
      { key: fresh, reaches: '0 to 655.35 kg', required: '0 to 1000 kg' },
    ]));
    expect(held.wrong.map((w) => w.key).sort()).toEqual([row, fresh].sort());
    // One tick takes one row, and the other is still held back.
    expect((await look(base, x, { short: { [row]: true } })).draft().wrong.map((w) => w.key)).toEqual([fresh]);

    const made = (await look(base, x, { short: { [row]: true, [fresh]: true } })).draft();
    expect(made.problems).toEqual([]);
    const d = made.design;
    expect(d.signals.slice(0, base.signals.length)).toEqual(base.signals);
    expect(short(base)).toEqual([]);
    // No LRU uses the draft, so no bus carries it.
    expect(short(d).map((y) => [y.level, y.where, y.text.includes('No bus carries this message yet.')])).toEqual([['Error', 'descriptions', true], ['Error', 'descriptions', true]]);
    expect(short(d).map((y) => y.text).join(' ')).toContain(text);
    expect((await look(d, x)).comparison).toMatchObject({ open: 0, differs: false });

    // Releasing the revision is not held back by it, and the finding stays.
    const revision = d.interfaces[0].revisions[1].id;
    const released = releaseAll(d, [...d.definitions.map((y) => y.revisions.at(-1)!).filter((y) => y.state === 'working').map((y) => y.id), revision], 'A. Reviewer', '2026-12-27');
    expect(released.problems).toEqual([]);
    expect(short(released.design)).toHaveLength(2);
    expect(releaseBlockers(projectWith(emptyProject(), released.design)).join(' ')).toContain('error');

    for (const from of [d, released.design]) {
      const up = upgradeWith(from, [base.devices.find((y) => y.interfaceRevision)!.id], made.revision!, {}, trialIds());
      expect(up.problems).toEqual([]);
      const found = short(up.design);
      expect(found.some((y) => y.where === 'messages' && y.text.includes(text))).toBe(true);
      // Told once, by the bus that carries it.
      expect(found.filter((y) => y.where === 'descriptions')).toEqual([]);
    }
  });

  it('is asked about only where the sheet changes what the field reaches', async () => {
    const x = lines();
    x[5].scale = '0.1';
    const first = await look(base, x);
    const d = (await look(base, x, { short: { [first.comparison.rows[5].row.key]: true } })).draft().design;
    x[5].rate = x[4].rate = x[6].rate = x[7].rate = '20';
    const again = (await look(d, x)).draft();
    expect(again).toMatchObject({ problems: [], short: [] });
  });
});

describe('Words of ARINC 429', () => {
  it('take a short BNR scale only when the row is chosen, and Checks shows it in the draft', async () => {
    const d = designOfStored(keptToShow(large(2)));
    const q = asProject(d);
    const type = d.deviceTypes![0];
    const port = type.ports[0];
    const r = d.interfaces[0].revisions[0];
    const held = heldOn(q, d, r, port);
    const file = await readFile('w.csv', new TextEncoder().encode('Label,Parameter,Bits,Scale,Units\n001,Sensor 0 of group 0,11-28,0.001,kt'));
    const { rows } = readSheet(file.grids[0], port)!;
    const comparison = takingAll((y) => compare(q, port, held, rows, y), { ...noDecisions(), scope: 'partial' });
    const order = { project: q, revisionId: r.id, type, port, held, comparison, output: held[0].output, bytes: '8', source };
    const first = makeDraft(d, order, giver(9000));
    expect(first.short).toEqual([{ key: comparison.rows[0].row.key, reaches: '−262.144 to 262.143 kt', required: '0 to 500 kt' }]);
    expect(first.design).toBe(d);
    const made = makeDraft(d, { ...order, accepted: { [comparison.rows[0].row.key]: true } }, giver(9000));
    expect(made.problems).toEqual([]);
    const found = runChecks(projectWith(emptyProject(), made.design)).findings.filter((y) => y.rule === 'encoding');
    expect(found.map((y) => y.text)).toEqual([expect.stringContaining('it needs 500 kt but the highest it can hold is 262.143 kt')]);
  });


  it('get a new scale, a new label, an SDI and flags that join, and equal the sheet afterwards', async () => {
    const p = large(2);
    const d = designOfStored(keptToShow(p));
    const type = d.deviceTypes![0];
    const port = type.ports[0];
    const held = heldOn(p, d, d.interfaces[0].revisions[0], port);
    const head = 'Label,Parameter,Bits,Scale,Units,Min,Max,Rate (Hz),SDI,Type,Comment';
    const row = (n: number, x: Partial<Record<'label' | 'scale' | 'rate' | 'sdi' | 'text', string>> = {}) => [x.label ?? (n + 1).toString(8).padStart(3, '0'), `Sensor ${n} of group 0`, '11-28', x.scale ?? '0.5', 'kt', '0', '500', x.rate ?? '20', x.sdi ?? '', 'float', x.text ?? ''].join(',');
    const flag = (name: string, bit: number) => ['270', name, `${bit}-${bit}`, '', '', '', '', '5', '', 'bool', ''].join(',');
    const text = [head, row(0, { scale: '0.25' }), row(1, { label: '301' }), row(2, { sdi: '01', text: 'Left at 1 kt/LSB' }), flag('Heater on', 11), flag('Heater failed', 12)].join('\n');
    const file = await readFile('words.csv', new TextEncoder().encode(text));
    const against = (now: InstanceDesign) => {
      const q = asProject(now);
      const r = now.interfaces[0].revisions.at(-1)!;
      const mine = heldOn(q, now, r, port);
      const c = takingAll((y) => compare(q, port, mine, readSheet(file.grids[0], port)!.rows, y), { ...noDecisions(), scope: 'partial' });
      return { c, mine, made: () => makeDraft(now, { project: q, revisionId: r.id, type, port, held: mine, comparison: c, output: mine[0].output, bytes: '8', source }, giver(9000)) };
    };
    const first = against(d);
    expect(first.c).toMatchObject({ open: 0, unlisted: 7 });
    const made = first.made();
    expect(made.problems).toEqual([]);
    const next = against(made.design);
    expect(next.mine).toHaveLength(12);
    expect(next.mine.find((h) => h.key === held[1].key)!.cells.label).toBe('301');
    expect(next.mine.find((h) => h.key === held[2].key)).toMatchObject({ source: '01', doc: 'Left at 1 kt for one LSB' });
    expect(new Set(next.mine.slice(-2).map((h) => h.frame)).size).toBe(1);
    expect(next.c).toMatchObject({ open: 0, differs: false });
  });
});

describe('A second port', () => {
  it('goes into the draft that the first has made, and both files are named', async () => {
    const p = large(2);
    let d = designOfStored(keptToShow(p));
    const released = structuredClone(d);
    for (const r of [...released.definitions, ...released.interfaces].flatMap((o): { state: string }[] => o.revisions)) r.state = 'released';
    d = released;
    const type = d.deviceTypes![0];
    for (const [i, port] of type.ports.slice(0, 2).entries()) {
      const q = asProject(d);
      const r = d.interfaces[0].revisions.at(-1)!;
      const held = heldOn(q, d, r, port);
      const file = await readFile('w.csv', new TextEncoder().encode(`Label,Parameter,Rate (Hz)\n001,Sensor 0 of group ${i},50`));
      const { rows } = readSheet(file.grids[0], port)!;
    const comparison = takingAll((y) => compare(q, port, held, rows, y), { ...noDecisions(), scope: 'partial' });
      const made = makeDraft(d, { project: q, revisionId: r.id, type, port, held, comparison, output: held[0].output, bytes: '8', source }, giver(9000 + i * 100));
      expect(made.problems).toEqual([]);
      d = made.design;
    }
    expect(d.interfaces[0].revisions.map((r) => r.label)).toEqual(['1.0', '1.1']);
    expect(type.ports.slice(0, 2).map((port) => sourceOf(d.interfaces[0].revisions[1].description, port.id)?.sum)).toEqual([source.sum, source.sum]);
    expect(d.definitions.map((x) => x.revisions.length)).toEqual([2, 2, 1]);
  });
});

describe('The sample aircraft', () => {
  it('equals a sheet of what it sends, and takes another rate on every port', async () => {
    const p = await puffin();
    let compared = 0;
    for (const x of designOfStored(keptToShow(p)).interfaces) {
      const d = structuredClone(designOfStored(keptToShow(p)));
      // Released, and with no LRU, so that each can be revised here.
      for (const r of [...d.definitions, ...d.interfaces].flatMap((o): { state: string }[] => o.revisions)) r.state = 'released';
      const r = d.interfaces.find((o) => o.id === x.id)!.revisions.at(-1)!;
      const { type, ports } = portsToCompare(p, d, r);
      for (const port of ports) {
        const held = heldOn(p, d, r, port);
        const cols = ['label', 'address', 'sdi', 'first', 'last', 'start', 'width', 'scale', 'offset', 'rate'] as const;
        const words = held[0].cells.label !== undefined;
        const heads: Record<string, string> = { label: 'Label', address: 'CAN ID', sdi: 'SDI', first: 'First bit', last: 'Last bit', start: 'Start bit', width: 'Length (bits)', scale: 'Scale', offset: 'Offset', rate: 'Rate (Hz)' };
        const sheet = async (rate?: string) => readFile('x.csv', new TextEncoder().encode([['Signal', ...cols.filter((c) => (words ? ['label', 'sdi', 'first', 'last', 'scale', 'rate'] : ['address', 'start', 'width', 'scale', 'offset', 'rate']).includes(c)).map((c) => heads[c])], ...held.map((h) => [h.signal.name, ...cols.filter((c) => (words ? ['label', 'sdi', 'first', 'last', 'scale', 'rate'] : ['address', 'start', 'width', 'scale', 'offset', 'rate']).includes(c)).map((c) => (c === 'rate' && rate) || (h.cells[c] ?? ''))])].map((l) => l.map((t) => `"${t}"`).join(',')).join('\n')));
        const against = async (rate?: string) => { const { rows } = readSheet((await sheet(rate)).grids[0], port, {}, words ? 1 : 0)!; return takingAll((y) => compare(p, port, held, rows, y), { ...noDecisions(), scope: 'full' }); };
        expect(await against(), `${r.name} ${port.id}`).toMatchObject({ open: 0, differs: false });
        const comparison = await against('100');
        const made = makeDraft(d, { project: p, revisionId: r.id, type: type!, port, held, comparison, output: held[0].output, bytes: '8', source }, giver(9000));
        expect(made.problems, `${r.name} ${port.id}`).toEqual([]);
        const after = heldOn(p, made.design, made.design.interfaces.find((o) => o.id === x.id)!.revisions.at(-1)!, port);
        expect(after.map((h) => ({ ...h, definition: '', cells: { ...h.cells, rate: '' } }))).toEqual(held.map((h) => ({ ...h, definition: '', cells: { ...h.cells, rate: '' } })));
        expect(new Set(after.map((h) => h.cells.rate))).toEqual(new Set(['100']));
        compared += 1;
      }
    }
    expect(compared).toBeGreaterThan(4);
  });
});
