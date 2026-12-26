import { describe, expect, it } from 'vitest';
import { candidateOf, release } from '../src/webview/lib/baselines';
import { commitChanges, pendingChanges } from '../src/webview/lib/changes';
import { changeId } from '../src/webview/lib/diff';
import { cryptoRandom, NUMBERS, numbers } from '../src/webview/lib/newNumbers';
import { NONE, SHEETS } from '../src/webview/lib/sheets/columns';
import { readFile } from '../src/webview/lib/sheets/files';
import { newImport, withFiles, withUses } from '../src/webview/lib/sheets/draft';
import { infoOf, missingColumns, openColumns, openUnits, propose, readAs, sourcesOf, unread, withColumn } from '../src/webview/lib/sheets/mapping';
import { rowsOf } from '../src/webview/lib/sheets/rows';
import { csvFiles, sheetsOf, template, xlsxFile } from '../src/webview/lib/sheets/workbook';
import { NOT_SUBSCRIBED, withoutUnavailable } from '../src/webview/lib/subscribeGuard';
import { emptyProject } from '../src/webview/model/empty';
import { sampleProject } from '../src/webview/model/sample';
import { designOf } from '../src/storage/migrate';
import { stored } from '../src/storage/names';
import type { Project } from '../src/webview/model/types';
import { storeProblems } from '../src/storage/storable';
import { csvOf, legacyUses, plan, planCsv, sheetBytes, utf8 } from './sheetFixture';

/* What an import makes of a project (#184): the way out and back, and every rule by which a row is taken or not. */

const p = sampleProject();
const frozen = <T>(x: T): T => { if (x && typeof x === 'object' && !Object.isFrozen(x)) { Object.freeze(x); Object.values(x).forEach(frozen); } return x; };
frozen(p);
const states = (x: { rows: { state: string }[] }) => x.rows.reduce<Record<string, number>>((n, r) => ({ ...n, [r.state]: (n[r.state] ?? 0) + 1 }), {});
const texts = (x: { rows: { details: { text: string }[] }[] }) => x.rows.flatMap((r) => r.details.map((d) => d.text));
const book = async (q: Project, name = 'x') => { const f = await xlsxFile(name, sheetsOf(q)); return [await readFile(f.name, f.bytes as Uint8Array)]; };

describe('out and back', () => {
  it('changes nothing in the project it came from', async () => {
    const got = plan(p, await book(p));
    expect(states(got)).toEqual({ same: got.rows.length });
    expect(got.rows.length).toBeGreaterThan(200);
    expect(got).toMatchObject({ conflicts: [], notes: [], kept: [], faults: [] });
    expect(got.project).toBe(p);
  });

  it.each(['workbook', 'CSV files'])('brings every supported field into an empty project from a %s', async (kind) => {
    const files = kind === 'workbook' ? await book(p) : await Promise.all(csvFiles(sheetsOf(p)).map((f) => readFile(f.name, utf8(f.bytes as string))));
    const got = plan(emptyProject(), files);
    // Nine LRUs receive a message that the example does not define wholly. Those subscriptions are not made anew (#307).
    expect(states(got)).toEqual({ new: got.rows.length - 9, out: 9 });
    expect(got).toMatchObject({ conflicts: [], faults: [] });
    expect([got.notes.length, ...new Set(got.notes.map((n) => n.what))]).toEqual([9, NOT_SUBSCRIBED]);
    // Transmissions with an ID that is not of the form the project gives get a new one, and their frames with them. Routing has publishers first.
    const [a, b] = [rowsOf(withoutUnavailable(emptyProject(), p).project), rowsOf(got.project)];
    const renamed = new Map(p.realizations.flatMap((r, i) => [[r.id, got.project.realizations[i].id], ...r.frames.map((f, j) => [f.id, got.project.realizations[i].frames[j].id])] as [string, string][]));
    const changed = [...renamed].filter(([x, y]) => x !== y).map(([x]) => x);
    expect(changed.every((x) => !/^ICD-PHY-\d+(-F\d+)?$/.test(x))).toBe(true);
    const plain = (rows: object[], move: boolean) => rows.map((r) => JSON.stringify(Object.fromEntries(Object.entries(r).map(([k, v]) => [k, move && typeof v === 'string' ? renamed.get(v) ?? v : v])))).sort();
    // A variable that said no path is given the one it is read on.
    const read = b.software.map((r, i) => { const { frameId, port, sourceId, source, ...rest } = r; return 'frameId' in a.software[i] ? r : rest; });
    for (const s of SHEETS) expect(plain(s.key === 'software' ? read : b[s.key], false), s.name).toEqual(plain(a[s.key], true));
  });

  it('exports a baseline with its revision, and not what came after it', async () => {
    const { project: made } = await planCsv(emptyProject(), { Signals: 'Name,Type,Description\nSpeed,Float,Airspeed' });
    const done = commitChanges(made, pendingChanges(made).map(changeId), { message: 'First', author: 'me', date: '2026-01-01' });
    const { project, error } = release(done, candidateOf(done), '1.0', 'me', '2026-01-02');
    expect(error).toBeUndefined();
    const [b] = project.baselines;
    const later: Project = { ...project, signals: project.signals.map((s, i) => (i ? s : { ...s, description: 'Changed after the release' })) };
    const f = await xlsxFile('b', sheetsOf(later, b));
    const file = await readFile(f.name, f.bytes as Uint8Array);
    expect(infoOf([file])).toMatchObject({ baseline: b.label, revision: b.revision });
    expect(JSON.stringify(file.grids)).not.toContain('Changed after the release');
    expect(plan(project, [file]).project).toBe(project);
    expect(infoOf(await book(p))?.baseline).toBeUndefined();
    expect(() => sheetsOf(p, { ...b, snapshot: undefined })).toThrow(/nothing can be exported/);
  });

  it('refuses a file of a newer format, and knows its own template', async () => {
    const sheets = sheetsOf(p);
    sheets[0] = { ...sheets[0], rows: sheets[0].rows.map((r) => (r[0] === 'Format version' ? ['Format version', 3] : r)) };
    const f = await xlsxFile('x', sheets);
    const file = await readFile(f.name, f.bytes as Uint8Array);
    expect(() => infoOf([file])).toThrow(/newer|version/i);
    const t = await xlsxFile('t', template());
    const got = plan(p, [await readFile(t.name, t.bytes as Uint8Array)]);
    expect(got.rows).toEqual([]);
    expect(got.project).toBe(p);
  });
});

const S = 'ICD-SIG-0001';
const small = (): Project => ({
  ...emptyProject(), subsystems: [{ id: 'air', name: 'Air data' }],
  signals: [{ id: S, name: '[Speed]', description: 'Airspeed', type: 'float', unit: 'kt', min: 0, max: 500, range: '0 to 500', rateHz: 20 }] as Project['signals'],
});

describe('what a cell says', () => {
  it('keeps a value for an empty cell and an absent column, and takes it away for (none)', async () => {
    const q = frozen((await planCsv(emptyProject(), { Signals: 'Name,Description,Type,Unit,Minimum,Maximum\nSpeed,Airspeed,Float,kt,0,500' })).project);
    const id = q.signals[0].id;
    const absent = await planCsv(q, { Signals: `ID,Name\n${id},Speed` });
    expect(absent.project).toBe(q);
    expect(texts(absent)).toEqual([]);
    const empty = await planCsv(q, { Signals: `ID,Name,Description\n${id},Speed,` });
    expect(empty.project).toBe(q);
    expect(texts(empty)).toEqual(['Description is empty in the file and stays Airspeed.']);
    const none = await planCsv(q, { Signals: `ID,Name,Description\n${id},Speed,${NONE}` });
    expect(none.project.signals[0].description ?? '').toBe('');
    expect(texts(none)).toEqual(['Description: Airspeed → nothing']);
    const other = await planCsv(q, { Signals: `ID,Name,Description\n${id},Speed,Calibrated airspeed` });
    expect(other.project.signals[0].description).toBe('Calibrated airspeed');
    expect(states(other)).toEqual({ changed: 1 });
  });

  it('leaves out a new record without what it needs, and says so with sheet, row and column', async () => {
    const got = await planCsv(emptyProject(), { Signals: 'Name,Type,Minimum\nA,,1\nB,BCD,1\nC,Float,"1,5"' });
    expect(got.project.signals.map((s) => s.name)).toEqual(['[C]']);
    expect(got.project.signals[0].min).toBeUndefined();
    expect(got.rows.filter((r) => r.state === 'out').map((r) => r.id)).toEqual([undefined, undefined]);
    expect(got.notes.map((n) => n.place)).toEqual(expect.arrayContaining(['Signals, row 2', 'Signals, row 3', 'Signals, row 3, Type', 'Signals, row 4, Minimum']));
  });

  it('reads units in a cell or a heading, and never assumes one', async () => {
    const files = await csvOf({ Signals: 'Name,Type,Required rate\nA,Float,50 ms\nB,Float,20 Hz\nC,Float,20' });
    const [use] = propose(files);
    expect(openUnits(use, files[0].grids[0]).map((c) => c.key)).toEqual(['rateHz']);
    const got = plan(emptyProject(), files, {}, [{ ...use, units: { rateHz: 'ms' } }]);
    expect(got.project.signals.map((s) => s.rateHz)).toEqual([20, 20, 50]);
    const named = await csvOf({ Signals: 'Name,Type,Required rate [ms]\nA,Float,50' });
    expect(openUnits(propose(named)[0], named[0].grids[0])).toEqual([]);
    expect(plan(emptyProject(), named).project.signals[0].rateHz).toBe(20);
  });

  it('does not take the number behind a date for a value', async () => {
    const { f, use } = await (async () => { const f = await readFile('legacy.xlsx', sheetBytes('legacy.xlsx')); const { grid, from } = sourcesOf([f])[0]; return { f, use: readAs(grid, from, 'signals') }; })();
    const got = plan(emptyProject(), [f], {}, [{ ...use, columns: { '0': 'name', '1': 'type', '14': 'max' } }]);
    expect(got.project.signals[0].max).toBeUndefined();
    expect(got.notes.find((n) => n.place === 'Interface Control, row 5, Maximum')?.text).toContain('holds a date');
  });

  it('tells a text that is (none) from no text', async () => {
    const q = { ...small(), signals: [{ ...small().signals[0], description: NONE }] };
    expect(plan(q, await book(q)).project).toBe(q);
    expect(plan(emptyProject(), await book(q)).project.signals[0].description).toBe(NONE);
  });

  it('takes no name that belongs to every object', async () => {
    for (const name of ['__proto__', 'constructor', 'toString']) {
      const got = await planCsv(emptyProject(), { Signals: `Name,Type\n${name},Float`, LRUs: `Name,${name}\n${name},1`, Subsystems: `ID,Name\n${name},${name}` });
      expect([got.project.signals, got.project.devices, got.project.subsystems].flat().map((x) => (x as { name?: string; id: string }).name ?? x.id)).not.toContain(name);
      expect(Object.getPrototypeOf(got.project)).toBe(Object.prototype);
    }
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe('which record a row is', () => {
  const q = frozen(small());
  const sig = (rows: string, choices = {}) => planCsv(q, { Signals: `ID,Name,Type,Unit\n${rows}` }, choices);
  const conflict = async (rows: string) => { const got = await sig(rows); expect(got.conflicts).toHaveLength(1); expect(got.project).toBe(q); expect(states(got).conflict).toBe(1); return got.conflicts[0]; };

  it('takes the permanent ID first, and the name without one', async () => {
    expect((await sig(`${S},,Float,`)).project).toBe(q);
    const named = await sig(',speed,Float,');
    expect(named.rows[0]).toMatchObject({ id: S, state: 'same' });
    const fresh = await sig('ICD-SIG-0777,Mach,Float,');
    expect(fresh.project.signals.map((s) => s.id)).toEqual([S, 'ICD-SIG-0777']);
    const foreign = await sig('P-12,Mach,Float,');
    expect(foreign.project.signals[1].id).toMatch(/^ICD-SIG-\d+$/);
    expect(texts(foreign)).toEqual(['P-12 is not an ID of this project. It is used inside the file only.']);
  });

  it('asks when the ID has another name, and never renames a signal', async () => {
    const c = await conflict(`${S},Mach,Float,`);
    expect(c.kind).toBe('name');
    const kept = await sig(`${S},Mach,Float,`, { answers: { [c.key]: 'keep' } });
    expect(kept.project.signals.map((s) => s.name)).toEqual(['[Speed]']);
    expect(kept.conflicts[0].choice).toBe('keep');
  });

  it('asks when the name has another ID', async () => {
    const c = await conflict('ICD-SIG-0777,Speed,Float,');
    expect(c.kind).toBe('other');
    const same = await sig('ICD-SIG-0777,Speed,Float,', { answers: { [c.key]: S } });
    expect(same.project.signals.map((s) => s.id)).toEqual([S]);
  });

  it('asks which row holds when two differ, and takes two that agree as one', async () => {
    const c = await conflict(',Mach,Float,\n,Mach,Boolean,');
    expect(c.kind).toBe('twice');
    expect(c.text).toContain('Type');
    const got = await sig(',Mach,Float,\n,Mach,Boolean,', { answers: { [c.key]: c.options[1].value } });
    expect(got.project.signals[1].type).toMatch(/BOOL/i);
    expect((await sig(',Mach,Float,\n,Mach,Float,')).project.signals).toHaveLength(2);
    expect((await sig(',Mach,Float,\n,Mach,Boolean,', { answers: { [c.key]: 'omit' } })).project).toBe(q);
  });

  it('asks before another unit, and does not take an answer that is not offered', async () => {
    const c = await conflict(`${S},Speed,Float,m/s`);
    expect(c.kind).toBe('unit');
    expect((await sig(`${S},Speed,Float,m/s`, { answers: { [c.key]: 'whatever' } })).project).toBe(q);
  });

  it('asks which of several with one name is meant', async () => {
    const two = frozen({ ...small(), signals: [...small().signals, { ...small().signals[0], id: 'ICD-SIG-0002' }] });
    const got = await planCsv(two, { Signals: 'Name,Description\nSpeed,New text' });
    expect(got.conflicts[0].kind).toBe('several');
    const next = await planCsv(two, { Signals: 'Name,Description\nSpeed,New text' }, { answers: { [got.conflicts[0].key]: 'ICD-SIG-0002' } });
    expect(next.project.signals.map((s) => s.description)).toEqual(['Airspeed', 'New text']);
    const member = await planCsv(two, { Messages: 'Name,Subsystem\nM,Air data', Message_signals: 'Message,Signal\nM,Speed' });
    expect(member.notes.some((n) => /More than one signal is called/.test(n.text))).toBe(true);
  });

  it('does not give an ID that was used before to something else', async () => {
    const [first] = p.signals;
    const cut = { ...p, signals: p.signals.filter((s) => s.id !== first.id) };
    const got = await planCsv(cut, { Signals: `ID,Name,Type\n${first.id},Never seen,Float` });
    expect(got.conflicts[0]?.kind).toBe('gone');
    const next = await planCsv(cut, { Signals: `ID,Name,Type\n${first.id},Never seen,Float` }, { answers: { [got.conflicts[0].key]: 'new' } });
    expect(next.project.signals.find((s) => s.name === '[Never seen]')?.id).not.toBe(first.id);
  });

  it('asks before a signal that is fixed is replaced, and about another publisher', async () => {
    const files = await book(p);
    const grid = files[0].grids.find((g) => g.name === 'Signals')!;
    const headings = grid.rows[0].cells.map((c) => c?.value);
    const [max] = [headings.indexOf('Maximum')];
    const changed = { ...files[0], sum: 'other', grids: files[0].grids.map((g) => (g !== grid ? g : { ...g, rows: g.rows.map((r) => (r.n > 1 && typeof r.cells[max]?.value === 'number' ? { ...r, cells: r.cells.map((c, i) => (i === max ? { kind: 'number' as const, value: Number(c!.value) + 1 } : c)) } : r)) })) };
    const got = plan(p, [changed]);
    expect(got.conflicts.length).toBeGreaterThan(0);
    expect(new Set(got.conflicts.map((c) => c.kind))).toEqual(new Set(['fixed']));

    const m = p.messages.find((x) => rowsOf(p).routing.some((r) => r.messageId === x.id && r.role === 'P'))!;
    const pub = String(rowsOf(p).routing.find((r) => r.messageId === m.id && r.role === 'P')!.lru);
    const other = p.devices.find((d) => d.id !== pub && !rowsOf(p).routing.some((r) => r.messageId === m.id && r.lru === d.id))!.id;
    const pubs = await planCsv(p, { Routing: `Message ID,LRU,Role\n${m.id},${other},Publishes` });
    expect(pubs.conflicts.map((c) => c.kind)).toEqual(['publisher']);
    expect(pubs.project).toBe(p);
  });

  it('checks that the ID and the name of a reference agree', async () => {
    const [a, b] = p.messages;
    const got = await planCsv(p, { Message_signals: `Message ID,Message,Signal ID\n${a.id},${b.name},${p.signals[0].id}` });
    expect(got.project).toBe(p);
    expect(got.notes[0].text).toContain(`${a.id} is not the message called ${b.name}`);
  });

  it('deletes nothing, and says what the file does not have', async () => {
    const got = await sig(',Mach,Float,');
    expect(got.project.signals).toHaveLength(2);
    expect(got.kept).toEqual(['Signals: [Speed]']);
  });

  it('leaves history and baselines alone', async () => {
    const got = await planCsv(p, { Signals: 'Name,Type\nNever seen,Float' });
    expect(got.project).not.toBe(p);
    expect(got.project.history).toBe(p.history);
    expect(got.project.baselines).toBe(p.baselines);
  });
});

describe('a legacy workbook', () => {
  const read = async () => { const f = await readFile('legacy.xlsx', sheetBytes('legacy.xlsx')); return { f, uses: legacyUses(f) }; };

  it('finds the headings below a title, and one table for several kinds of record', async () => {
    const { f, uses } = await read();
    expect(infoOf([f])).toBeUndefined();
    expect(propose([f]).map((u) => [u.to, u.heading])).toEqual([['signals', 4], ['members', 4], ['fields', 4], ['', 1]]);
    expect(uses.flatMap(missingColumns)).toEqual([]);
    const { grid, from } = sourcesOf([f])[0];
    // Its period could be what is required or what is sent, so a person says which. Then what its numbers are in.
    const signals = readAs(grid, from, 'signals');
    const [open] = openColumns(propose([f]), signals, grid, false);
    expect([open.heading, openUnits(signals, grid)]).toEqual(['Refresh Period', []]);
    expect(openUnits(withColumn(signals, grid, open.at, 'rateHz'), grid).map((c) => c.key)).toEqual(['rateHz']);
    expect(unread([f], uses).map((n) => n.what)).toEqual(expect.arrayContaining(['Columns that are not read', 'Rows above the headings', 'Sheets that are not read']));
  });

  it('makes up nothing for what is missing, twice, in conflict or impossible', async () => {
    const { f, uses } = await read();
    const base = frozen(emptyProject());
    const got = plan(base, [f], {}, uses);
    expect(got.faults).toEqual([]);
    const names = got.project.signals.map((s) => s.name);
    expect(names).toEqual(['[Fuel Quantity Left]', '[Fuel Flow Left]', '[Fuel Pressure]', '[Pump On]', '[Pump Fault]', '[Fuel Density]']);
    expect(got.project.signals.map((s) => s.max)).toEqual([4000, undefined, undefined, undefined, undefined, 0.9]);
    expect(got.conflicts.map((c) => [c.kind, c.text])).toEqual([['twice', 'Fuel Temp is in 2 rows that differ in Unit, Minimum and Maximum']]);
    const at = (place: string) => got.notes.filter((n) => n.place.startsWith(`Interface Control, ${place}`)).map((n) => n.text).join('\n');
    expect(at('row 6')).toContain('Type is missing');
    expect(at('row 7, Maximum')).toContain('a comma in a number can mean two things');
    expect(at('row 10, Maximum')).toContain('no result');
    expect(at('row 10, Length')).toContain('cannot be below 1');
    expect(at('row 12')).toContain('at the same place');
    expect(at('row 13')).toContain('bits 60–75, and the frame has 64 bits');
    // Only the one layout with nothing against it is there. The other frames are, without fields.
    const layouts = Object.fromEntries(got.project.realizations.map((r) => [got.project.messages.find((m) => m.id === r.messageId)!.name, r.frames[0].layout!.fields.length]));
    expect(layouts).toEqual({ FUEL_QTY: 0, FUEL_FLOW: 1, FUEL_TEMP: 0, FUEL_PRESS: 0, PUMP: 0, FUEL_DENS: 0, SELECT: 0 });
    // Nothing in the file says how bytes and bits are counted.
    for (const r of got.project.realizations) for (const x of r.frames) expect([x.layout!.byteOrder, x.layout!.bitNumbering]).toEqual([undefined, undefined]);
    expect(storeProblems(got.project)).toEqual([]);

    const decided = plan(base, [f], { answers: { [got.conflicts[0].key]: got.conflicts[0].options[1].value } }, uses);
    expect(decided.project.signals.find((s) => s.name === '[Fuel Temp]')).toMatchObject({ unit: 'K', min: 218, max: 393 });
  });
});

it('drops what was decided about rows that are read in another way', async () => {
  const files = await csvOf({ Signals: 'Name,Type\nA,Float' });
  const d = { ...withFiles(newImport(), files), answers: { 'twice:0/signals/2': 'omit' }, without: ['0/signals/2'] };
  expect(withFiles(d, files)).toMatchObject({ answers: d.answers, without: d.without });
  expect(withUses(d, (u) => u)).toMatchObject({ answers: {}, without: [] });
  expect(withFiles(d, await csvOf({ Signals: 'Name,Type\nB,Float' }))).toMatchObject({ answers: {}, without: [] });
});

describe('a large file', () => {
  it('imports 10,000 signals in 500 messages in reasonable time', async () => {
    // As in the product. Counting up from one number, as tests do, goes past all given before for each new one.
    Object.assign(NUMBERS, numbers(cryptoRandom));
    const signals = ['Name,Description,Type,Unit,Minimum,Maximum,Resolution,Rate'];
    const messages = ['Name,Subsystem'];
    const members = ['Message,Signal'];
    const routing = ['Message,LRU,Role'];
    const sent = ['Message,Bus'];
    const frames = ['Message,Bus,Address,Rate,Payload bytes'];
    const fields = ['Message,Bus,Address,Signal,Start,Length,Raw type,Scale'];
    for (let m = 0; m < 500; m++) {
      messages.push(`MSG_${m},Bulk`);
      routing.push(`MSG_${m},LRU-${m % 20},Publishes`, `MSG_${m},LRU-${(m + 1) % 20},Receives`);
      sent.push(`MSG_${m},FD-${m % 10}`);
      frames.push(`MSG_${m},FD-${m % 10},0x${(m + 16).toString(16)},10 Hz,64`);
      for (let i = 0; i < 20; i++) {
        signals.push(`Signal ${m} ${i},A value,Float,V,0,100,0.01,10 Hz`);
        members.push(`MSG_${m},Signal ${m} ${i}`);
        fields.push(`MSG_${m},FD-${m % 10},0x${(m + 16).toString(16)},Signal ${m} ${i},${i * 16},16,uint16,0.01`);
      }
    }
    const text = (xs: string[]) => xs.join('\n');
    const buses = ['Name,Protocol,Bit rate', ...Array.from({ length: 10 }, (_, i) => `FD-${i},CAN FD,500 kbit/s`)];
    const lrus = ['Name', ...Array.from({ length: 20 }, (_, i) => `LRU-${i}`)];
    const files = await csvOf({ Subsystems: 'Name\nBulk', Signals: text(signals), Buses: text(buses), LRUs: text(lrus), Messages: text(messages), Message_signals: text(members), Routing: text(routing), Transmissions: text(sent), Frames: text(frames), Frame_fields: text(fields) });
    const t = performance.now();
    const got = plan(emptyProject(), files);
    const took = performance.now() - t;
    console.log(`10,000 signals into an empty project: ${Math.round(took)} ms`);
    expect(got.faults).toEqual([]);
    // The files wire nothing, so no receiver can be made, and each is told (#311).
    expect(got.notes.map((n) => n.what)).toEqual(Array(500).fill(NOT_SUBSCRIBED));
    expect(got.project.signals).toHaveLength(10_000);
    expect(got.project.realizations.flatMap((r) => r.frames.flatMap((f) => f.layout!.fields))).toHaveLength(10_000);
    const t2 = performance.now();
    const again = await book(got.project);
    const back = plan(got.project, again);
    console.log(`Export, read and compare again: ${Math.round(performance.now() - t2)} ms`);
    expect(back.project).toBe(got.project);
    // Generous, for a slow machine in CI. Locally it is a few seconds.
    expect(took).toBeLessThan(30_000);
  }, 120_000);
});

it('changes nothing with its own export of a fixed boolean that has no range in words', async () => {
  const base = sampleProject();
  const signals = base.signals.map((s) => (s.type === 'bool' ? (({ range: _range, ...rest }) => rest)(s) : s));
  const bare = { ...base, signals };
  const p = { ...bare, committed: designOf(stored(bare)) };
  const got = plan(p, await book(p));
  expect(got.conflicts).toEqual([]);
  expect(got.project.signals).toEqual(p.signals);
});
