import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runChecks } from '../src/core/checks';
import { addDevice } from '../src/core/deviceEdit';
import { stopTransmitting } from '../src/core/designEdits';
import { deleteMessage } from '../src/core/editMessage';
import { editRecords } from '../src/core/editRecords';
import { removeDevice } from '../src/core/instances/installations';
import { subscribe } from '../src/core/instances/subscriptions';
import type { InstanceDesign, MessageDefinition } from '../src/core/instances/types';
import type { Project } from '../src/core/model/types';
import { rename } from '../src/core/rename';
import { designOf } from '../src/core/stored/migrate';
import { named, settled as withIds, stored } from '../src/core/stored/names';
import { designOfStored, kept, received, withDesign } from '../src/core/stored/records';
import { sameContent } from '../src/extension/leftEdits';
import { SessionHost } from '../src/extension/session';
import type { ToHost, ToWebview } from '../src/storage/messages';
import { sampleProject } from '../src/webview/model/sample';
import { writeFolder } from './folder';
import { checked, jsonRepository, toFiles } from './present';

/**
 * Two people with one folder, each with an edit of their own. One saves, and then the other presses Save. The page, the host
 * and a real folder together, for each pair of edits, both ways round. Issue #388, section 4 of its analysis.
 *
 * The column `outcome` says what happens at that second person:
 * - "first Save": both are stored at once. The owner decided on 2026-12-26 that two people who edit different things get this.
 * - "asks": nothing is stored until the person has looked: at a question which of two values holds, at one whether to save all
 *   the same, or at what the bar says does not fit. In that last case the next Save stores it.
 * - "second Save": nothing is stored at first, and nothing says why. No pair may do that.
 *
 * `says` is what the bar has to say beside that, where it matters.
 */

type Outcome = 'first Save' | 'second Save' | 'asks';
type Edit = (p: Project) => Project;
interface Pair {
  edits: string;
  outcome: Outcome;
  says?: RegExp;
  one: Edit;
  two: Edit;
  /** What both start with, beside the sample. */
  start?: Edit;
  /** What is stored in the end, where nothing has to be answered. */
  holds?: (p: Project) => unknown;
  want?: unknown;
}

const A = 'ICD-SIG-0611';
const B = 'ICD-SIG-0612';
const SPARE = 'ICD-SIG-777700';
const LRU = 'ICD-DEV-700000';
const MESSAGE = 'ICD-MSG-0142';

const signal = (id: string, change: object): Edit => (p) => ({ ...p, signals: p.signals.map((s) => (s.id === id ? { ...s, ...change } : s)) });
const signalOf = (p: Project, id: string) => p.signals.find((s) => s.id === id);
const newSignal = (id: string, name: string): Edit => (p) => ({ ...p, signals: [...p.signals, { id, name, type: 'float' }] });
const dropSignal = (id: string): Edit => (p) => ({ ...p, signals: p.signals.filter((s) => s.id !== id) });
const title = (name: string, words: string): Edit => (p) => ({ ...p, devices: p.devices.map((d) => (d.id === name ? { ...d, title: words } : d)) });
const renamed = (from: string, to: string): Edit => (p) => rename(p, 'devices', from, to);
const newLru = (name: string, uid: string, words = `New ${name}`): Edit => (p) => addDevice(p, name, words, undefined, { uid });
const lrus = (p: Project) => p.devices.filter((d) => ['MINE', 'YOURS', 'SAME'].includes(d.id)).map((d) => d.id).sort();
const spareSignal = newSignal(SPARE, '[Spare]');
const spareLru: Edit = (p) => { const q = addDevice(p, 'GONE-1', 'Spare', undefined, { uid: LRU }); return { ...q, devices: q.devices.map((d) => (d.id === 'GONE-1' ? { ...d, ports: [{ name: 'P1', bus: 'CAN-A' }] } : d)) }; };
const dropLru: Edit = (p) => editRecords(p, (d) => removeDevice(d, LRU)).project;
const useLru: Edit = (p) => editRecords(p, (d) => subscribe(d, { messageId: MESSAGE, device: LRU })).project;
const dropMessage: Edit = (p) => { const off = stopTransmitting(p, (r) => r.messageId === MESSAGE); return deleteMessage({ ...off, roles: { ...off.roles, [MESSAGE]: {} } }, MESSAGE); };
const messageWords: Edit = (p) => editRecords(p, (d) => ({ design: { ...d, definitions: d.definitions.map((x) => (x.id === 'ICD-DEF-0142' ? { ...x, revisions: x.revisions.map((r) => ({ ...r, description: 'Edited' })) } : x)) }, problems: [], notes: [] })).project;
/** A new message with all its records, under an ID that another one can be given too. */
const newMessage = (name: string, publisher: string): Edit => (p) => {
  const d: InstanceDesign = designOfStored(kept(p));
  const like = d.definitions[0].revisions[0];
  const definition = { id: 'ICD-DEF-888881', revisions: [{ ...structuredClone(like), id: 'ICD-DEF-888881-R1', label: '1', name, encodings: [{ id: 'ICD-DEF-888881-E1', frames: [{ ...structuredClone(like.encodings[0].frames[0]), id: 'ICD-DEF-888881-E1-F1' }] }] }] } as MessageDefinition;
  return withDesign(p, {
    ...d, definitions: [...d.definitions, definition], messages: [...d.messages, { id: 'ICD-MSG-888881', definition: 'ICD-DEF-888881-R1', publisher }],
    realizations: [...d.realizations, { id: 'ICD-PHY-888881', messageId: 'ICD-MSG-888881', bus: 'ICD-BUS-0001', title: '', encodingId: 'ICD-DEF-888881-E1', frames: [{ id: 'ICD-PHY-888881-F1', of: 'ICD-DEF-888881-E1-F1' }] } as InstanceDesign['realizations'][number]],
  });
};
const NEW = 'ICD-SIG-777771';
const names = (p: Project, ...of: string[]) => p.signals.filter((s) => of.includes(s.name)).map((s) => s.name).sort();

const PAIRS: Pair[] = [
  { edits: 'two signals', outcome: 'first Save', one: signal(A, { description: 'one' }), two: signal(B, { description: 'two' }), holds: (p) => [signalOf(p, A)!.description, signalOf(p, B)!.description], want: ['one', 'two'] },
  { edits: 'a signal and an LRU', outcome: 'first Save', one: signal(A, { description: 'one' }), two: title('FCC-A', 'two'), holds: (p) => [signalOf(p, A)!.description, p.devices.find((d) => d.id === 'FCC-A')!.title], want: ['one', 'two'] },
  { edits: 'two fields of one signal', outcome: 'first Save', says: /both edited the signal/, one: signal(A, { description: 'one' }), two: signal(A, { unit: 'm/s' }), holds: (p) => [signalOf(p, A)!.description, signalOf(p, A)!.unit], want: ['one', 'm/s'] },
  { edits: 'one field of one signal, with two values', outcome: 'asks', one: signal(A, { description: 'one' }), two: signal(A, { description: 'two' }) },
  { edits: 'one field of one signal, with the same value', outcome: 'first Save', one: signal(A, { description: 'same' }), two: signal(A, { description: 'same' }), holds: (p) => signalOf(p, A)!.description, want: 'same' },
  { edits: 'the name of an LRU, and its title', outcome: 'first Save', says: /both edited the LRU/, one: renamed('FCC-A', 'FLIGHT-1'), two: title('FCC-A', 'two'), holds: (p) => p.devices.find((d) => d.id === 'FLIGHT-1')!.title, want: 'two' },
  { edits: 'two new names for one LRU', outcome: 'asks', one: renamed('FCC-A', 'X1'), two: renamed('FCC-A', 'X2') },
  // There is nothing to choose, so the bar says what does not fit. Stored all the same, Checks gives an error for each.
  { edits: 'one new name for two LRUs', outcome: 'asks', says: /SAME/, one: renamed('FCC-A', 'SAME'), two: renamed('FCC-B', 'SAME'), holds: (p) => p.devices.filter((d) => d.id.startsWith('SAME')).map((d) => d.uid).sort(), want: ['ICD-DEV-0004', 'ICD-DEV-0005'] },
  { edits: 'a signal removed, and edited', outcome: 'asks', start: spareSignal, one: dropSignal(SPARE), two: signal(SPARE, { description: 'two' }) },
  { edits: 'an LRU removed, and edited', outcome: 'asks', start: spareLru, one: dropLru, two: title('GONE-1', 'two') },
  { edits: 'a message removed, and edited', outcome: 'asks', one: dropMessage, two: messageWords },
  { edits: 'one signal removed by both', outcome: 'first Save', start: spareSignal, one: dropSignal(SPARE), two: dropSignal(SPARE), holds: (p) => signalOf(p, SPARE), want: undefined },
  { edits: 'two new signals with one name', outcome: 'asks', says: /New/, one: newSignal('ICD-SIG-777771', '[New]'), two: newSignal('ICD-SIG-777772', '[New]'), holds: (p) => names(p, '[New]'), want: ['[New]', '[New]'] },
  { edits: 'two new LRUs with one name', outcome: 'asks', one: newLru('SAME', 'ICD-DEV-800001', 'Mine'), two: newLru('SAME', 'ICD-DEV-800002', 'Yours') },
  { edits: 'two new signals with one ID', outcome: 'first Save', says: /ICD-/, one: newSignal(NEW, '[Mine]'), two: newSignal(NEW, '[Yours]'), holds: (p) => names(p, '[Mine]', '[Yours]'), want: ['[Mine]', '[Yours]'] },
  { edits: 'two new LRUs with one ID', outcome: 'first Save', says: /ICD-/, one: newLru('MINE', 'ICD-DEV-800000'), two: newLru('YOURS', 'ICD-DEV-800000'), holds: lrus, want: ['MINE', 'YOURS'] },
  { edits: 'two new messages with one ID', outcome: 'first Save', says: /ICD-/, one: newMessage('Mine', 'ICD-DEV-0004'), two: newMessage('Yours', 'ICD-DEV-0002'), holds: (p) => p.messages.filter((m) => m.name === 'Mine' || m.name === 'Yours').map((m) => m.name).sort(), want: ['Mine', 'Yours'] },
  { edits: 'an LRU removed, and made a receiver', outcome: 'asks', start: spareLru, one: dropLru, two: useLru },
];

let dir: string;
let asked: string[];
let running: Promise<unknown>[];
let leave: () => void;
let now: ReturnType<typeof import('../src/webview/model/store').useProject>;

const settled = async () => { await act(async () => { while (running.length) await running.shift(); }); };
const save = async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); await settled(); };
const onDisk = async () => named((await jsonRepository(dir).load())!.project);
const host = (post: (m: ToWebview) => void, ask: (message: string) => string | undefined, who: string) => new SessionHost(() => checked(jsonRepository(dir, { settleMs: 5 })), {
  post, ask: async (message, _detail, ...choices) => ask(message) && choices[0], error: () => {}, show: () => {}, reopen: () => {},
}, { known: who, need: async () => who });

/** The other person: a workbench of their own, which opens the folder, saves and is closed. Asked whether to save all the same, they do. */
async function other(change: Edit) {
  const posts: ToWebview[] = [];
  const h = host((m) => posts.push(m), () => 'yes', 'Ben');
  await h.start({ kind: 'folder', path: dir });
  const shown = posts.find((m) => m.type === 'project')!;
  if (shown.type !== 'project') throw new Error('Not opened.');
  await h.receive({ type: 'save', session: shown.session, version: 1, base: shown.revision, project: withIds(change(named(received(shown.project!)))) });
  expect(posts.at(-1)).toMatchObject({ type: 'saved' });
  await h.closed();
}

async function mount(p: Project) {
  writeFolder(dir, toFiles(stored(p)));
  let here = true;
  leave = () => { here = false; };
  // No to every question, so that what is asked about is not stored.
  const h = host((m) => { if (here) act(() => void window.dispatchEvent(new MessageEvent('message', { data: structuredClone(m) }))); }, (message) => { asked.push(message); return undefined; }, 'Ann');
  vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage: (m: ToHost) => { running.push(m.type === 'ready' ? h.start({ kind: 'folder', path: dir }) : h.receive(structuredClone(m))); } }));
  vi.resetModules();
  const { ProjectProvider, useProject } = await import('../src/webview/model/store');
  const { SaveBar } = await import('../src/webview/components/SaveBar');
  const Spy = () => { now = useProject(); return null; };
  render(<ProjectProvider><Spy /><SaveBar /></ProjectProvider>);
  await settled();
  await waitFor(() => expect(now?.project.devices.length).toBeTruthy());
}

/** Presses Save, and says what came of it, and what the bar said. */
async function pressed(theirs: Project): Promise<{ outcome: Outcome; said: string }> {
  await save();
  if (now.blocked) {
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    expect(await onDisk()).toEqual(theirs);
    return { outcome: 'asks', said: '' };
  }
  const said = now.notice!;
  if (!now.dirty) {
    expect(said).toMatch(/^Saved\. Ben stored changes meanwhile: .+\. They are in your project now\./);
    act(() => now.undo?.());
    expect(now.dirty).toBe(false);
    // What the page shows as saved is what is in the folder.
    expect(sameContent(now.project, await onDisk())).toBe(true);
    return { outcome: 'first Save', said };
  }
  expect(said).toMatch(/^Nothing was saved yet(\. Save again to store your edits\.|, because the two versions do not fit together\. Mend what is named here, or save again to store it as it is\.)/);
  expect(await onDisk()).toEqual(theirs);
  const more = said.split('Undo goes back to the stored version.')[1]!.trim();
  await save();
  if (asked.length) {
    expect(await onDisk()).toEqual(theirs);
    return { outcome: 'asks', said };
  }
  expect(now.dirty).toBe(false);
  return { outcome: more ? 'asks' : 'second Save', said };
}

beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'icd-two-edits-')); [asked, running] = [[], []]; });
afterEach(() => { leave(); cleanup(); vi.unstubAllGlobals(); rmSync(dir, { recursive: true, force: true, maxRetries: 20 }); });

const errors = (p: Project) => runChecks(p).findings.filter((f) => f.level === 'Error').map((f) => f.id);
const WAYS = PAIRS.flatMap((x) => [[x.edits, 'as written', x.outcome, x, x.two, x.one], [x.edits, 'the other way round', x.outcome, x, x.one, x.two]] as const);

it.each(WAYS)('%s, %s: %s', async (_edits, _way, outcome, pair, mine, theirs) => {
  const sample = sampleProject();
  const clean: Project = { ...sample, committed: designOf(stored(sample)), commitDraft: '' };
  const made = pair.start ? named(withIds(pair.start(clean))) : clean;
  const base = { ...made, committed: designOf(stored(made)) };
  await mount(base);
  act(() => void now.update(mine));
  expect(now.dirty).toBe(true);
  await other(theirs);
  const came = await pressed(await onDisk());
  expect(came.outcome, came.said).toBe(outcome);
  if (pair.says) expect(came.said).toMatch(pair.says);
  if (pair.holds) {
    const after = await onDisk();
    expect(pair.holds(after)).toEqual(pair.want);
    // Where two things with one name are stored, Checks says so. Otherwise nothing leads nowhere and nothing is there twice.
    const wrong = errors(after).filter((x) => !errors(base).includes(x) && /^(reference|unique|repeated)/.test(x));
    if (/new name for two LRUs|signals with one name/.test(pair.edits)) expect(wrong).not.toEqual([]);
    else expect(wrong).toEqual([]);
  }
});
