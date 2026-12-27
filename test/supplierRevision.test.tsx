import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { editRecords } from '../src/core/editRecords';
import { designOfStored, kept } from '../src/core/stored/records';
import { heldOn } from '../src/core/supplier/held';
import type { Project } from '../src/core/model/types';
import { Shell } from '../src/webview/App';
import { navigate } from '../src/webview/lib/router';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import { csvText, fuel, type Line } from './supplierFixture';

/* The case of issue 407 on the screen: the next workbook of a supplier with 2,000 rows, two LRUs, and one that has a rate of its own. */

let store: ReturnType<typeof useProject>;
function Page() { store = useProject(); return <Shell />; }
const design = () => designOfStored(kept(store.project));
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const pick = (name: string | RegExp, value: string) => fireEvent.change(screen.getByRole('combobox', { name }), { target: { value } });
const reason = (name: string | RegExp, value: string) => { const box = screen.getByRole('textbox', { name }); fireEvent.change(box, { target: { value } }); fireEvent.blur(box); };
const review = () => screen.getByRole('region', { name: 'Compare with a supplier workbook' });
const row = (name: RegExp) => within(review()).getByRole('row', { name });

async function open(p: Project) {
  const owner = designOfStored(kept(p)).interfaces[0].id;
  act(() => navigate('descriptions', undefined, { interface: owner, tab: 'revisions' }));
  await act(async () => { render(<ProjectProvider initial={p}><Page /></ProjectProvider>); });
}
async function choose(lines: Line[]) {
  press('Compare with a supplier workbook');
  const file = new File([csvText(lines)], 'ICD-FQ7-D.csv');
  await act(async () => { fireEvent.change(screen.getByLabelText('Choose the workbook'), { target: { files: [file] } }); });
  await screen.findByRole('table', { name: 'The sheet and the project' });
}

/** Sorted by another column, and not by chance. */
const shuffled = (x: Line[]) => x.map((l, i) => [(i * 7919) % 2003, l] as const).sort((a, b) => a[0] - b[0]).map(([, l]) => l);

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('A revised workbook of a supplier', () => {
  it('with 2,000 rows is settled, cancelled, applied, taken back, and changes nothing the second time', { timeout: 120_000 }, async () => {
    const made = fuel(500);
    // FQU-2 sends one frame at a rate of its own.
    const p = editRecords(made.p, (d) => {
      const next = structuredClone(d);
      const two = next.devices.find((x) => x.name === 'FQU-2')!.id;
      const m = next.messages.find((x) => x.publisher === two)!.id;
      next.realizations.find((x) => x.messageId === m)!.frames[0].rateHz = 25;
      return { design: next, problems: [], notes: [] };
    }).project;
    const lines = structuredClone(made.lines);
    lines[4].name = 'Main probe';
    for (const i of [0, 1, 2, 3]) lines[i].rate = '20';
    lines[9].text = 'Corrected for density';
    lines[13].scale = '1';
    // The ID of the project that another name has, and one signal in two rows that differ.
    lines[20].id = 'ICD-SIG-10022';
    const twice = { ...lines[30], scale: '1' };
    const sheet = shuffled([...lines, twice]);
    expect(sheet).toHaveLength(2001);

    await open(p);
    const before = store.project;
    const was = design();
    await choose(sheet);
    expect(within(review()).getByText(/^2001 rows in the sheet, 2000 signals on CAN1/)).toBeTruthy();
    expect(within(review()).getAllByRole('row').length).toBeLessThanOrEqual(101);
    const apply = () => within(review()).getByRole('button', { name: 'Make draft revision' });
    expect(apply()).toHaveProperty('disabled', true);
    pick('What the sheet lists', 'full');
    // Four questions of what a row is, and six rows with a value that is another: none is answered for the person.
    expect(screen.getByText('10 to settle')).toBeTruthy();

    // Cancel leaves the project as it was.
    press('Cancel');
    expect(store.project).toBe(before);

    const enter = async () => {
      await choose(sheet);
      pick('What the sheet lists', 'full');
      fireEvent.change(screen.getByRole('textbox', { name: 'Document number of the supplier' }), { target: { value: 'ICD-FQ7' } });
      fireEvent.change(screen.getByRole('textbox', { name: 'Revision of the document' }), { target: { value: 'D' } });
      answer();
      expect(screen.getByText('6 to settle')).toBeTruthy();
      press('Take the supplier’s for all 6 changed values');
      expect(screen.queryByText(/ to settle$/)).toBeNull();
      // A local deviation: the scale stays, with a reason.
      press(/^Encoding 1/);
      pick(`Which scale of ${lines[13].name}`, 'keep');
      expect(screen.getByText('1 to settle')).toBeTruthy();
      reason(`Reason to keep the scale of ${lines[13].name}`, 'The display reads 0.5 kg');
      await waitFor(() => expect(apply()).toHaveProperty('disabled', false), { timeout: 20_000 });
    };
    const held = heldOn(p, was, was.interfaces[0].revisions[0], was.deviceTypes![0].ports[0]);
    const answer = () => {
      const n = (l: Line) => sheet.indexOf(l) + 4;
      pick(`What row ${n(lines[4])}, Main probe, is`, held[4].key);
      pick(`What row ${n(lines[20])}, ${lines[20].name}, is`, held[20].key);
      pick(`What row ${n(lines[30])}, ${lines[30].name}, is`, held[30].key);
      pick(`What row ${n(twice)}, ${twice.name}, is`, 'out');
    };
    await enter();
    expect(row(/Probe 1 of tank 3/).textContent).toContain('0.5 → 1');
    // What a move of the two LRUs would touch is said before anything is applied.
    await screen.findByRole('heading', { name: 'If FQU-1 and FQU-2 moved to the draft' });
    await waitFor(() => expect(screen.getByText(/^Routes: 2/)).toBeTruthy(), { timeout: 20_000 });
    expect(screen.getByText(/^Flight software variables: /)).toBeTruthy();
    await waitFor(() => expect(apply()).toHaveProperty('disabled', false), { timeout: 20_000 });
    expect(store.project).toBe(before);
    press('Make draft revision');

    const now = design();
    expect(now.interfaces[0].revisions.map((r) => [r.label, r.state])).toEqual([['1.0', 'released'], ['1.1', 'working']]);
    expect(now.definitions.map((x) => x.revisions.length).filter((n) => n > 1)).toHaveLength(1);
    for (const k of ['devices', 'messages', 'realizations', 'subscriptions', 'signals', 'mappings'] as const) expect(now[k]).toEqual(was[k]);
    expect(now.interfaces[0].revisions[0]).toEqual(was.interfaces[0].revisions[0]);
    expect(now.interfaces[0].revisions[1].description).toMatch(/^Supplier document ICD-FQ7, revision D, for CAN1: ICD-FQ7-D\.csv, sheet ICD-FQ7-D, SHA-256 [0-9a-f]{64}, read on \d{4}-\d\d-\d\d\.$/);
    expect(screen.getByText(/1\.1 is a draft from ICD-FQ7-D\.csv/)).toBeTruthy();

    // One Undo takes back all of it, and the same answers make the same draft again.
    act(() => store.undo());
    expect(design()).toEqual(was);
    await enter();
    press('Make draft revision');
    expect(design()).toEqual(now);

    // The same workbook again: only the two ambiguous rows are asked about, and nothing is left to apply.
    await choose(sheet);
    pick('What the sheet lists', 'full');
    expect(screen.getByRole('textbox', { name: 'Revision of the document' })).toHaveProperty('value', 'D');
    const n = (l: Line) => sheet.indexOf(l) + 4;
    pick(`What row ${n(lines[20])}, ${lines[20].name}, is`, held[20].key);
    pick(`What row ${n(lines[30])}, ${lines[30].name}, is`, held[30].key);
    pick(`What row ${n(twice)}, ${twice.name}, is`, 'out');
    expect(screen.getByText(/^Nothing differs, and 1\.1 names this sheet already/)).toBeTruthy();
    expect(within(review()).getByRole('button', { name: 'Change draft 1.1' })).toHaveProperty('disabled', true);
    expect(design()).toEqual(now);
    press('Cancel');

    // One LRU moves by the upgrade that exists. The other, with its own rate, keeps all it has.
    press('Upgrade LRUs to 1.1');
    fireEvent.click(await screen.findByRole('checkbox', { name: /FQU-1/ }));
    const go = await screen.findByRole('button', { name: 'Upgrade 1 LRU' });
    await waitFor(() => expect(go).toHaveProperty('disabled', false), { timeout: 20_000 });
    fireEvent.click(go);
    const after = design();
    const own = (d: typeof was, name: string) => { const id = d.devices.find((x) => x.name === name)!.id; const ms = d.messages.filter((m) => m.publisher === id); return { device: d.devices.find((x) => x.id === id), ms, sent: d.realizations.filter((r) => ms.some((m) => m.id === r.messageId)) }; };
    expect(own(after, 'FQU-2')).toEqual(own(was, 'FQU-2'));
    expect(own(after, 'FQU-2').sent[0].frames[0].rateHz).toBe(25);
    expect(own(after, 'FQU-1').device!.interfaceRevision).toBe(now.interfaces[0].revisions[1].id);
  });

  it('asks what to do with all that is not listed, and needs a reason to keep it', async () => {
    const { p, lines } = fuel(4);
    await open(p);
    await choose(lines.slice(0, 12));
    pick('What the sheet lists', 'partial');
    expect(within(review()).getByText(/4 signals are not in the sheet and stay\./)).toBeTruthy();
    pick('What the sheet lists', 'full');
    expect(screen.getByText('4 to settle')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Keep all 4' })).toHaveProperty('disabled', true);
    press('Remove all 4');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Make draft revision' })).toHaveProperty('disabled', false), { timeout: 20_000 });
    press('Make draft revision');
    const d = design();
    expect(d.definitions[0].revisions[1].signalIds).toHaveLength(12);
    expect(d.definitions[0].revisions[1].encodings[0].frames).toHaveLength(3);
    expect(d.definitions[0].revisions[0].signalIds).toHaveLength(16);
  });

  it('is not taken into a working revision that an LRU has, which is released beside the button', async () => {
    const { p, lines } = fuel(1);
    await open(editRecords(p, (d) => { const next = structuredClone(d); next.interfaces[0].revisions[0].state = 'working'; delete next.interfaces[0].revisions[0].released; return { design: next, problems: [], notes: [] }; }).project);
    lines[0].rate = lines[1].rate = lines[2].rate = lines[3].rate = '50';
    await choose(lines);
    pick('What the sheet lists', 'partial');
    expect(within(review()).getByText(/so release 1\.0 first/)).toBeTruthy();
    press('Take the supplier’s for all 4 changed values');
    expect(within(review()).getByRole('button', { name: 'Change draft 1.0' })).toHaveProperty('disabled', true);
    expect(within(review()).getByText('Release 1.0 first')).toBeTruthy();
    // Escape in the form of the release closes that one alone.
    fireEvent.click(within(review()).getByRole('button', { name: 'Release revision 1.0' }));
    fireEvent.keyDown(within(review()).getByRole('textbox', { name: 'Released by' }), { key: 'Escape' });
    expect(within(review()).queryByRole('textbox', { name: 'Released by' })).toBeNull();
    fireEvent.click(within(review()).getByRole('button', { name: 'Release revision 1.0' }));
    fireEvent.change(within(review()).getByRole('textbox', { name: 'Released by' }), { target: { value: 'A. Reviewer' } });
    fireEvent.click(within(review()).getByRole('button', { name: 'Confirm release' }));
    expect(await within(review()).findByText(/^Released Fuel unit 1\.0/)).toBe(document.activeElement);
    // The answers are still there.
    await waitFor(() => expect(within(review()).getByRole('button', { name: 'Make draft revision' })).toHaveProperty('disabled', false), { timeout: 20_000 });
  });
});

describe('What differs', () => {
  it('waits for the person, and one act settles all that is left of a kind and can be undone', async () => {
    const { p, lines } = fuel(3);
    lines[0].rate = lines[1].rate = lines[2].rate = lines[3].rate = '20';
    lines[5].name = 'Main probe';
    lines[9].text = lines[10].text = 'Corrected for density';
    for (const i of [1, 2]) lines.push({ ...lines[8], id: `FQ-9000${i}`, name: `Spare ${i}`, start: 16 * i, can: '0x3000' });
    await open(p);
    await choose(lines);
    pick('What the sheet lists', 'partial');
    expect(screen.getByText('9 to settle')).toBeTruthy();
    const make = () => within(review()).getByRole('button', { name: 'Make draft revision' });
    const which = (name: string) => screen.getByRole<HTMLSelectElement>('combobox', { name });
    expect(which('Which rate of Probe 0 of tank 0').selectedOptions[0].textContent).toBe('Choose');
    expect(which('What row 16, Spare 1, is').selectedOptions[0].textContent).toBe('Choose');
    // A name at the same place is one question, and the name is settled with it.
    pick('What row 9, Main probe, is', which('What row 9, Main probe, is').options[1].value);
    expect(which('Which name of Main probe').value).toBe('take');
    expect(screen.getByText('8 to settle')).toBeTruthy();
    pick('Which text of Probe 2 of tank 2', 'keep');
    reason('Reason to keep the text of Probe 2 of tank 2', 'Bus load');
    press('Take the supplier’s for all 5 changed values');
    expect(screen.getByText('The supplier’s value is taken for 5 changed values.')).toBe(document.activeElement);
    expect(which('Which text of Probe 2 of tank 2').value).toBe('keep');
    expect(screen.getByText('2 to settle')).toBeTruthy();
    press('Undo this for all 5');
    expect(screen.getByText('7 to settle')).toBeTruthy();
    expect(which('Which text of Probe 2 of tank 2').value).toBe('keep');
    expect(make()).toHaveProperty('disabled', true);
    press('Take the supplier’s for all 5 changed values');
    press('All 2 are new signals');
    expect(screen.queryByText(/ to settle$/)).toBeNull();
    // The answers stay in the list, so that they can be changed.
    expect(which('What row 16, Spare 1, is').value).toBe('new');
  });
});

describe('A scale that does not hold the required range', () => {
  it('is said before Apply, and is taken by a tick at its row only', async () => {
    const made = fuel(1);
    const lines = structuredClone(made.lines);
    lines[1].scale = '0.1';
    await open(made.p);
    await choose(lines);
    pick('What the sheet lists', 'partial');
    const apply = () => within(review()).getByRole('button', { name: 'Make draft revision' });
    pick('Which scale of Probe 1 of tank 0', 'take');
    const said = await within(review()).findByText(/The supplier’s scale reaches 0 to 6553.5 kg. Required: 0 to 20000 kg./);
    expect(said.textContent).toContain('Checks shows an error, and the project cannot be released until this is settled.');
    const tick = () => within(review()).getByRole('checkbox', { name: /Take the scale of row .*, Probe 1 of tank 0, / });
    expect(tick()).toHaveProperty('checked', false);
    expect(apply()).toHaveProperty('disabled', true);
    fireEvent.click(tick());
    expect(tick()).toHaveProperty('checked', true);
    await waitFor(() => expect(apply()).toHaveProperty('disabled', false));
    act(() => { fireEvent.click(apply()); });
    expect(design().interfaces[0].revisions.map((r) => r.state)).toEqual(['released', 'working']);
    expect(design().signals.every((s) => s.max === 20000)).toBe(true);
  });
});

describe('What the sheet has and the comparison does not take', () => {
  it('is said: other sheets, columns, rows without a name, and another range', async () => {
    const { p, lines } = fuel(1);
    await open(p);
    lines[0].max = '30000';
    press('Compare with a supplier workbook');
    const text = csvText(lines).split('\n').map((l, i) => (i === 2 ? `${l},Status` : i > 2 ? `${l},${i === 4 ? 'Deleted' : 'Valid'}` : l)).join('\n');
    const file = new File([`${text}\nFQ-9,,0x1000,,,,,,,,,,`], 'x.csv');
    await act(async () => { fireEvent.change(screen.getByLabelText('Choose the workbook'), { target: { files: [file] } }); });
    await screen.findByRole('table', { name: 'The sheet and the project' });
    expect(within(review()).getByText(/^Columns that are not used: Status\./)).toBeTruthy();
    expect(within(review()).getByText('Not compared, as it has no name: row 8.')).toBeTruthy();
    press('Not taken over 1');
    expect(row(/Probe 0 of tank 0/).textContent).toContain('The signal keeps 0 to 20000');
  });
  it('is said of a port that sends the same message', async () => {
    const { p, lines } = fuel(1);
    const two = editRecords(p, (d) => {
      const next = structuredClone(d);
      next.deviceTypes![0].ports.push({ ...next.deviceTypes![0].ports[0], id: 'CAN2' });
      next.interfaces[0].revisions[0].outputs[0].ports.push('CAN2');
      return { design: next, problems: [], notes: [] };
    }).project;
    await open(two);
    for (const x of lines) x.rate = '20';
    await act(async () => { press('Compare with a supplier workbook'); });
    await act(async () => { fireEvent.change(screen.getByLabelText('Choose the workbook'), { target: { files: [new File([csvText(lines)], 'x.csv')] } }); });
    await screen.findByRole('combobox', { name: 'Port that the sheet is about' });
    pick('Port that the sheet is about', 'CAN1');
    press('Take the supplier’s for all 4 changed values');
    expect(await within(review()).findByText(/^CAN2 sends the same messages/)).toBeTruthy();
  });
});

describe('A project that changes while the comparison is open', () => {
  it('keeps the answers, and the draft is made from what is there now', async () => {
    const { p, lines } = fuel(1);
    await open(p);
    lines[0].name = 'Main probe';
    await choose(lines);
    pick('What the sheet lists', 'full');
    pick('What row 4, Main probe, is', heldOn(p, design(), design().interfaces[0].revisions[0], design().deviceTypes![0].ports[0])[0].key);
    act(() => store.update((q) => ({ ...q, devices: q.devices.map((x) => ({ ...x, title: `${x.title}, moved` })) })));
    const edited = design();
    await waitFor(() => expect(within(review()).getByRole('button', { name: 'Make draft revision' })).toHaveProperty('disabled', false), { timeout: 20_000 });
    press('Make draft revision');
    expect(design().devices).toEqual(edited.devices);
    expect(design().definitions[0].revisions[1].encodings[0].frames[0].layout!.fields[0].name).toBe('Main probe');
    expect(design().interfaces[0].revisions[0]).toEqual(edited.interfaces[0].revisions[0]);
    act(() => store.undo());
    expect(design()).toEqual(edited);
  });
});

describe('What the project keeps of the workbook', () => {
  it('is asked for in the review, shown at the signal, and proposed with the next workbook', async () => {
    const made = fuel(3);
    const lines = structuredClone(made.lines);
    lines[0].rate = lines[1].rate = lines[2].rate = lines[3].rate = '20';
    lines.push({ ...lines[4], id: 'FQ-90002', name: 'Spare 3', can: '0x2002' });
    await open(made.p);
    await choose(lines);
    pick('What the sheet lists', 'full');
    expect(screen.queryByText(/Taken in with revision/)).toBeNull();
    press('Take the supplier’s for all 4 changed values');
    // Left out, but not yet with a reason.
    press(/^All /);
    pick('What row 16, Spare 3, is', 'out');
    const make = () => within(review()).getByRole('button', { name: /^(Make draft revision|Change )/ });
    expect(make()).toHaveProperty('disabled', true);
    reason('Reason to leave out row 16, Spare 3', 'Not fitted');
    expect(make()).toHaveProperty('disabled', false);
    await act(async () => { fireEvent.click(make()); });
    const owner = design().interfaces[0];
    const r = owner.revisions.at(-1)!;
    expect(r.supplierSheets).toMatchObject([{ port: 'CAN1', left: [{ row: 16, name: 'Spare 3', reason: 'Not fitted' }] }]);

    await act(async () => { navigate('descriptions', undefined, { interface: owner.id, revision: r.id, tab: 'sends' }); });
    expect((await screen.findAllByText(/^Row 4 of sheet .*ID FQ-10001/)).length).toBeGreaterThan(0);

    // The next one: another name with a known ID, and the same row to leave out.
    await act(async () => { navigate('descriptions', undefined, { interface: owner.id, revision: r.id, tab: 'revisions' }); });
    lines[1].name = 'Quantity left wing';
    await choose(lines);
    pick('What the sheet lists', 'full');
    expect(within(review()).getByText(/The ID FQ-10002 was that of/)).toBeTruthy();
    expect(make()).toHaveProperty('disabled', true);
    press(/^All /);
    expect(within(review()).getByText(/^Left out in revision .*the row says the same\.$/)).toBeTruthy();
    expect(within(review()).getByRole('textbox', { name: 'Reason to leave out row 16, Spare 3' })).toHaveProperty('value', 'Not fitted');
  });
});
