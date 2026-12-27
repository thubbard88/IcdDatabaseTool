import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { designOfStored, kept } from '../src/storage/records';
import { Shell } from '../src/webview/App';
import { runChecks } from '../src/webview/lib/checks';
import { commitChanges, pendingChanges } from '../src/webview/lib/changes';
import { changeId } from '../src/webview/lib/diff';
import { takeWaiting } from '../src/webview/lib/descriptions/waiting';
import { enterRows, fill, type TableRow } from '../src/webview/lib/descriptions/table/rows';
import { editRecords } from '../src/webview/lib/editRecords';
import { addInterface } from '../src/webview/lib/instances/revisions';
import { navigate } from '../src/webview/lib/router';
import { emptyProject } from '../src/webview/model/empty';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { DeviceType, Project } from '../src/webview/model/types';
import { giver } from './instances/fixtures';
import { fromFiles, toFiles } from './present';
import { planCsv } from './sheetFixture';

/* A supplier's sheet defines a message and does not say who sends it (#381, A1). Nothing of it is lost, and it is no error. */

const TYPE: DeviceType = { id: 'ICD-LRU-0001', name: 'AH-3', partNumber: 'AH-3', revision: 'A', ports: [{ id: 'TX1', protocol: 'ARINC 429', direction: 'Transmit' }] };
const SHEETS = {
  Subsystems: 'Name\nNavigation',
  Signals: 'Name,Type,Unit,Minimum,Maximum\nPitch Angle,Float,deg,-90,90\nRoll Angle,Float,deg,-180,180',
  Messages: 'Name,Subsystem\nAH3_ATTITUDE,Navigation',
  'Message signals': 'Message,Signal\nAH3_ATTITUDE,Pitch Angle\nAH3_ATTITUDE,Roll Angle',
  Frames: 'Message,Bus,Label,Transmit rate (Hz)\nAH3_ATTITUDE,A429-1,324,50\nAH3_ATTITUDE,A429-1,325,50',
};
const start = (): Project => ({ ...emptyProject(), deviceTypes: [TYPE] });
const errors = (p: Project) => runChecks(p).findings.filter((f) => f.level === 'Error');

let store: ReturnType<typeof useProject>;
const Spy = () => { store = useProject(); return null; };
const design = () => designOfStored(kept(store.project));
beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); window.location.hash = ''; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('leaves no error in Checks, and says before Apply what becomes of the message', async () => {
  const got = await planCsv(start(), SHEETS);
  expect(errors(got.project)).toEqual([]);
  expect(got.project.messages).toEqual([]);
  expect(got.unsent).toEqual([{ name: 'AH3_ATTITUDE', signals: 2 }]);
  const [row] = got.rows.filter((r) => r.kind === 'Messages');
  expect(row).toMatchObject({ state: 'new', name: 'AH3_ATTITUDE' });
  expect(row.details.map((x) => x.text).join(' ')).toContain('does not say which LRU sends it');
  // It is in the list of changes, with its signals.
  expect(JSON.stringify(pendingChanges(got.project))).toContain('AH3_ATTITUDE');
  // Nothing of the message is lost.
  const [definition] = designOfStored(kept(got.project)).definitions;
  expect(definition.revisions[0]).toMatchObject({ name: 'AH3_ATTITUDE', signalIds: got.project.signals.map((s) => s.id) });
});

it('changes nothing when the file is read again, and goes on with the message once the file says who sends it', async () => {
  const { project } = await planCsv(start(), SHEETS);
  const again = await planCsv(project, SHEETS);
  expect(again.project).toBe(project);
  expect(again.unsent).toEqual([{ name: 'AH3_ATTITUDE', signals: 2 }]);
  const sent = await planCsv(project, { ...SHEETS, LRUs: 'Name,LRU type\nAHRS-1,AH-3', Routing: 'Message,LRU,Role\nAH3_ATTITUDE,AHRS-1,Publishes' });
  expect(sent.unsent).toEqual([]);
  expect(sent.project.messages.map((m) => m.name)).toEqual(['AH3_ATTITUDE']);
  expect(designOfStored(kept(sent.project)).definitions).toHaveLength(1);
});

const ROUTED = { ...SHEETS, LRUs: 'Name,LRU type\nAHRS-1,AH-3', Routing: 'Message,LRU,Role\nAH3_ATTITUDE,AHRS-1,Publishes' };
const definitions = (p: Project) => designOfStored(kept(p)).definitions;

it('stays as it is when it is saved, opened again and committed, and the file is read once more', async () => {
  const { project } = await planCsv(start(), SHEETS);
  const opened = fromFiles(toFiles(project));
  const committed = fromFiles(toFiles(commitChanges(opened, pendingChanges(opened).map(changeId), { message: 'Read', author: 'A', date: '2026-01-01T00:00:00Z' })));
  expect(pendingChanges(committed)).toEqual([]);
  expect(definitions(committed)).toEqual(definitions(project));
  expect((await planCsv(committed, SHEETS)).project).toBe(committed);
});

it('is no second message where an import of before left it without a sender', async () => {
  const { project } = await planCsv(start(), SHEETS);
  const [r] = definitions(project)[0].revisions;
  const old = editRecords(project, (d) => ({ design: { ...d, messages: [{ id: 'ICD-MSG-000001', definition: r.id }] }, problems: [], notes: [] })).project;
  const again = await planCsv(old, SHEETS);
  expect(again.conflicts).toEqual([]);
  expect(again.project).toBe(old);
  const sent = await planCsv(old, ROUTED);
  expect(sent.conflicts).toEqual([]);
  expect(sent.rows.filter((x) => x.state === 'out' && x.kind !== 'Frames')).toEqual([]);
  expect(designOfStored(kept(sent.project)).messages).toMatchObject([{ id: 'ICD-MSG-000001', publisher: expect.any(String) }]);
});

it('is not made a second time once a description has it, and the rows say so', async () => {
  const { project } = await planCsv(start(), SHEETS);
  const [r] = definitions(project)[0].revisions;
  const taken = editRecords(project, (d, newId) => takeWaiting(project, d, { type: TYPE, port: TYPE.ports[0] }, r.id, newId)!).project;
  const again = await planCsv(taken, SHEETS);
  expect(again.project).toBe(taken);
  expect(again.unsent).toEqual([]);
  const out = again.rows.filter((x) => x.state === 'out');
  expect(out.map((x) => x.kind)).toEqual(['Messages', 'Message signals', 'Message signals', 'Frames', 'Frames']);
  for (const x of out) expect(x.details[0].text).toContain('The description AH-3 has this message already');
});

const open = (p: Project) => {
  render(<ProjectProvider initial={p}><Spy /><Shell /></ProjectProvider>);
  act(() => navigate('descriptions'));
  fireEvent.click(screen.getAllByText(/^AH-3/).at(-1)!);
  fireEvent.click(screen.getByRole('button', { name: /^Sends/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Add word on TX1' }));
};
const form = () => screen.getByRole('form', { name: /^Add a word on/ });
const type = (label: string | RegExp, value: string) => fireEvent.change(within(form()).getByLabelText(label), { target: { value } });

it('is offered in Add word, and taken with one Undo', async () => {
  const { project } = await planCsv(start(), SHEETS);
  open(project);
  const select = within(form()).getByLabelText('Message it belongs to') as HTMLSelectElement;
  const option = within(select).getByRole('option', { name: 'AH3_ATTITUDE' }) as HTMLOptionElement;
  // Its name for a new one leads to it.
  type('Name of the new message', 'AH3_ATTITUDE');
  fireEvent.click(within(form()).getByRole('button', { name: 'Save word' }));
  expect(form().textContent).toContain('nobody sends it yet. Choose it under Message it belongs to');
  fireEvent.change(select, { target: { value: option.value } });
  type('Label, octal', '324');
  type('Rate (Hz)', '50');
  type('First data bit', '14');
  type('Scale, per count', '0.01');
  type('Choose one, or make a new one', project.signals[0].id);
  fireEvent.click(within(form()).getByRole('button', { name: 'Save and add another' }));
  const d = design();
  expect(d.definitions).toHaveLength(1);
  expect(d.messages).toEqual([]);
  const [out] = d.interfaces[0].revisions[0].outputs;
  expect(out).toMatchObject({ definition: d.definitions[0].revisions[0].id, ports: ['TX1'] });
  expect(d.definitions[0].revisions[0].encodings[0].frames.map((f) => f.signalIds)).toEqual([[project.signals[0].id]]);
  // The next word goes into the same message.
  expect((within(form()).getByLabelText('Message it belongs to') as HTMLSelectElement).value).toBe(out.id);
  act(() => store.undo());
  expect(store.project.records).toEqual(project.records);
});

it('is taken once by many pasted rows, also where an import of before left it without a sender', async () => {
  const { project } = await planCsv(start(), SHEETS);
  const [r] = designOfStored(kept(project)).definitions[0].revisions;
  const old = editRecords(project, (d) => ({ design: { ...d, messages: [{ id: 'ICD-MSG-000001', definition: r.id }] }, problems: [], notes: [] })).project;
  expect(errors(old).map((f) => f.text)).toEqual(['No LRU publishes this message.']);
  const newId = giver(500);
  const d = addInterface(designOfStored(kept(old)), { name: 'AH-3', typeIds: [TYPE.id], outputs: [], inputs: [] }, '1.0', newId).design;
  const place = { type: TYPE, port: TYPE.ports[0], revisionId: d.interfaces[0].revisions[0].id };
  const rows: TableRow[] = ['324', '325'].map((label, i) => ({ key: label, output: r.id, signalId: project.signals[i].id, kind: 'add', given: { label, rate: '50', first: '14', scale: '0.01' } }));
  const settings = { message: { output: r.id, name: '', subsystem: '', newSubsystem: '' }, bytes: '8' };
  const got = enterRows(old, d, place, rows, fill(old, d, place, rows, {}, () => true), settings, () => true, newId);
  expect(got.problems).toEqual({});
  expect(got.result.design.messages).toEqual([]);
  expect(got.result.design.definitions).toHaveLength(1);
  expect(got.result.design.interfaces[0].revisions[0].outputs).toHaveLength(1);
  expect(got.result.design.definitions[0].revisions[0].encodings[0].frames).toHaveLength(2);

});
