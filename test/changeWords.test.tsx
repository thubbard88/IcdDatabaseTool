import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { EMPTY } from '../src/storage/repository';
import { named } from '../src/storage/names';
import { designOfStored, designRead, kept, keptDesign, withDesign } from '../src/storage/records';
import { ComparedItems } from '../src/webview/components/ComparedItems';
import { baselineDesign, candidateOf, release } from '../src/webview/lib/baselines';
import { commitChanges, compareDesigns, countRows, coupled, designAt, discardChanges, pendingChanges, pendingItems, shownConflict, showValue, withWords, type ChangedItem } from '../src/webview/lib/changes';
import { mergeProjects } from '../src/webview/lib/commits';
import { changeId, conflictId, diff } from '../src/webview/lib/diff';
import * as door from '../src/webview/lib/designEdits';
import { impactOf, impactSummary } from '../src/webview/lib/impact';
import { changeSource } from '../src/webview/lib/instances/subscriptions';
import { install, removeDevice, setValue, upgrade, wire } from '../src/webview/lib/instances/installations';
import { editDefinition, editInterface, release as releaseRevision, reviseFrom } from '../src/webview/lib/instances/revisions';
import type { Edited, InstanceDesign } from '../src/webview/lib/instances/types';
import { recordsOf } from '../src/webview/lib/sharedRecords';
import { redundantExample } from '../src/webview/model/sampleRedundant';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { Changes } from '../src/webview/screens/Changes';
import { done, giver } from './instances/fixtures';
import { jsonRepository } from './present';

/** What the screens say of changes: of a plain message as before format 4, and of shared records by name, revision and LRU. */

const text = (items: ChangedItem[]) => items.flatMap((i) => i.rows.map((r) => `${i.name} | ${r.field}: ${showValue(r.before) || '-'} -> ${showValue(r.after) || '-'}`));
const edited = (p: Project, ...edits: ((d: InstanceDesign) => Edited)[]) => edits.reduce((q, e) => withDesign(q, done(e(keptDesign(q)))), p);
const id = (p: Project, name: string) => keptDesign(p).devices.find((x) => x.name === name)!.id;
const all = (p: Project) => pendingChanges(p).map(changeId);
const ADCS = ['ADC-L', 'ADC-C', 'ADC-R'];

/** Revision 1.3 with twice the rate, and the interface that sends it. */
function next(p: Project) {
  const g = giver();
  p = edited(p, (d) => reviseFrom(d, 'ICD-DEF-0001-R1', '1.3', g));
  const definition = keptDesign(p).definitions[0].revisions[1].id;
  p = edited(p, (d) => editDefinition(d, definition, (c) => { c.encodings[0].frames[0].rateHz = 100; return c; }, g), (d) => reviseFrom(d, 'ICD-IFC-0001-R1', '1.3', g));
  const sends = keptDesign(p).interfaces[0].revisions[1].id;
  p = edited(p, (d) => editInterface(d, sends, (c) => { c.outputs[0].definition = definition; return c; }, g));
  return { p, definition, up: (q: Project) => edited(q, (d) => upgrade(d, ADCS.map((x) => id(q, x)), sends, g)) };
}

describe('a message that one LRU sends', () => {
  const s = sampleProject();
  const p: Project = withDesign(s, keptDesign(s.committed));
  const [m, r] = [p.messages[0], p.realizations[0]];
  const cell = { messageId: m.id, device: 'FCC-B' } as Parameters<typeof door.subscribe>[1][number];
  it.each<[string, (p: Project) => Project]>([
    ['another rate', (q) => door.setFrame(q, r.frames[0].id, 'definition', { rateHz: 100 })],
    ['another name', (q) => door.editDefinition(q, m.id, (x) => ({ ...x, name: 'AirData_New', description: 'New' }))],
    ['a signal less', (q) => door.editDefinition(q, m.id, (x) => ({ ...x, signalIds: x.signalIds.slice(1) }))],
    ['a receiver less', (q) => door.unsubscribe(q, [cell])],
    ['a second publisher', (q) => door.publish(q, [cell])],
    ['a message less', (q) => door.removeMessage(q, m.id)],
    ['a message more', (q) => door.addDefinition(q, { ...m, id: 'ICD-MSG-0999', name: 'New_Message' })],
    ['a transmission less', (q) => door.stopTransmitting(q, r.id)],
    ['a frame less', (q) => door.editEncoding(q, q.realizations[1].id, 'definition', (fs) => fs.slice(1))],
  ])('reads as it did before there were definitions: %s', (_what, edit) => {
    const q = edit(p);
    const [a, b] = [p.committed, q].map((x) => { const { messages, roles, realizations } = designRead(keptDesign(x)); return { messages, roles, realizations }; });
    const was = diff(a, b).map((c) => c.path.join('/'));
    const items = pendingItems(q);
    expect(was.length).toBeGreaterThan(0);
    expect(items.flatMap((i) => i.rows.map((x) => [i.collection, i.id, ...x.path.slice(2)].join('/'))).map((x) => q.devices.reduce((t, d) => t.replace(new RegExp(`/${d.id}$`), `/${d.uid}`), x)).sort()).toEqual(was.sort());
    // Nothing is lost on the way: what is ticked is what is stored.
    expect([...new Set(items.flatMap((i) => i.changes.map(changeId)))].sort()).toEqual(all(q).sort());
    expect(items.every((i) => i.rows.every((x) => x.ids.length > 0))).toBe(true);
    expect(pendingChanges(discardChanges(q, all(q)))).toEqual([]);
  });
});

describe('the key of a software mapping', () => {
  const s = sampleProject();
  const start = commitChanges(s, all(s), { message: 'Start', author: 'A', date: '2026-01-01T00:00:00Z' });
  const m = start.mappings[0];
  const signal = start.signals.find((x) => x.id === m.signalId)!;
  const q: Project = { ...start, mappings: start.mappings.map((x) => (x === m ? { ...x, variable: 'other' } : x)), signals: start.signals.map((x) => (x === signal ? { ...x, description: 'Other' } : x)) };
  const items = pendingItems(q);
  const mapping = items.find((i) => i.collection === 'mappings')!;
  const KEY = /\|ICD-/;
  it('is on no screen under the name, while the ID of a signal is', () => {
    expect(mapping.label).toMatch(KEY);
    const made = commitChanges(q, all(q), { message: 'Other', author: 'A', date: '2026-01-02T00:00:00Z' });
    for (const [p, open] of [[q, undefined], [made, 'r2']] as const) {
      const { container, unmount } = render(<ProjectProvider initial={p}><Changes /></ProjectProvider>);
      if (open) fireEvent.click(screen.getByRole('button', { name: made.history[0].rev }));
      expect(container.textContent).toContain(mapping.name);
      expect(container.textContent).toContain(signal.id);
      expect(container.textContent).not.toMatch(KEY);
      unmount();
    }
    const { container } = render(<ComparedItems items={items} />);
    expect(container.textContent).toContain(`${mapping.name}Software mapping`);
    expect(container.textContent).toContain(`Signal ${signal.id}`);
    expect(container.textContent).not.toMatch(KEY);
  });
  it('is not in the review summary, nor in a clash', () => {
    const summary = impactSummary(q, items, impactOf(q, items), 'abc');
    expect(summary).toContain(`- ${mapping.name} (Software mapping), modified`);
    expect(summary).toContain(`(${signal.id}), modified`);
    expect(summary).not.toMatch(KEY);
    const [c] = mapping.changes;
    expect(shownConflict(q, { path: c.path, base: 'a', local: 'b', disk: 'c' })).toEqual({ path: ['mappings', mapping.name, 'variable'], base: 'a', local: 'b', disk: 'c' });
  });
  it('still finds the change, and is what is stored', () => {
    expect(mapping.changes[0].path[1]).toBe(`${start.devices.find((d) => d.id === m.device)!.uid}|${m.signalId}`);
    render(<ProjectProvider initial={q}><Changes param={mapping.label} /></ProjectProvider>);
    expect(screen.getByRole('heading', { name: `${mapping.name} · what changed` })).toBeTruthy();
  });
});

describe('shared records', () => {
  const p = redundantExample();
  it('say which revision changed how, and for whom', () => {
    const { p: q, up } = next(p);
    expect(text(pendingItems(q))).toContain('AirData_Status | 1.3 · Rate, not used yet: 50 Hz -> 100 Hz');
    const said = text(pendingItems(up(q)));
    expect(said).toContain('AirData_Status | 1.3 · Rate, for ADC-L, ADC-C, ADC-R: 50 Hz -> 100 Hz');
    expect(said).toContain('ADC-C | sends: AirData_Status 1.2 -> AirData_Status 1.3');
    // Said once, by the revision that brings it.
    expect(said.filter((x) => x.includes('100 Hz'))).toHaveLength(1);
  });
  it('say what an upgrade brings when the revision was committed before', () => {
    const { p: q, up } = next(p);
    const made = commitChanges(q, all(q), { message: 'Revision 1.3', author: 'A', date: '2026-01-01T00:00:00Z' });
    expect(text(pendingItems(up(made))).filter((x) => x.startsWith('ADC-L'))).toEqual([
      'ADC-L | sends: AirData_Status 1.2 -> AirData_Status 1.3', 'ADC-L | AirData_Status · Rate: 50 Hz -> 100 Hz', 'ADC-L | interface: ADC-500 air data 1.2 -> ADC-500 air data 1.3',
    ]);
  });
  it('say another source as one change of one input', () => {
    const sub = keptDesign(p).subscriptions.find((x) => x.device === id(p, 'FCC-2') && x.messageId === 'ICD-MSG-0202')!;
    expect(text(pendingItems(edited(p, (d) => changeSource(d, sub.id, 'ICD-MSG-0203'))))).toEqual(['FCC-2: Air data 2 | source: ADC-C.AirData_Status -> ADC-R.AirData_Status']);
  });
  it('say what is set for one LRU, and what it stands over', () => {
    expect(text(pendingItems(edited(p, (d) => setValue(d, 'ICD-PHY-0402-F1', 'address', { address: '0x190' }))))).toEqual(['ADC-C.AirData_Status on CAN-B | ID on the bus, set here: 0x18F, from the definition -> 0x190']);
    expect(text(pendingItems(edited(p, (d) => wire(d, id(p, 'ADC-C'), 'P1', ''))))).toEqual(['ADC-C | ports › CAN1 › bus: CAN-B -> (blank)']);
  });
  it('say a release with who made it', () => {
    const { p: q, definition } = next(p);
    const made = commitChanges(q, all(q), { message: 'Revision 1.3', author: 'A', date: '2026-01-01T00:00:00Z' });
    expect(text(pendingItems(edited(made, (d) => releaseRevision(d, definition, 'Sam', '2026-02-03T00:00:00Z'))))).toEqual(['AirData_Status | 1.3 · state: working -> released by Sam, 2026-02-03']);
  });
  it('never show an ID in place of a name', () => {
    const { p: q, up } = next(p);
    const g = giver();
    const more = [
      up(q), edited(p, (d) => removeDevice(d, id(p, 'ADC-C'))),
      edited(p, (d) => install(d, { name: 'ADC-S', title: 'Air data computer', typeId: 'ICD-LRU-0001', interfaceRevision: 'ICD-IFC-0001-R1', diagram: { x: 0, y: 0 } }, g)),
    ];
    for (const x of more) {
      for (const i of pendingItems(x)) {
        expect(i.name).not.toMatch(/ICD-/);
        for (const row of i.rows) {
          expect(row.field).not.toMatch(/ICD-/);
          for (const v of [row.before, row.after]) if (typeof v === 'string') expect(v).not.toMatch(/ICD-/);
          expect(showValue(row.before) + showValue(row.after)).not.toMatch(/ICD-(DEF|IFC)-/);
        }
      }
    }
  });
  it('are ticked, committed and discarded as they are stored', () => {
    const { p: q, up } = next(p);
    const r = up(q);
    expect([...new Set(pendingItems(r).flatMap((i) => i.rows.flatMap((x) => x.ids)))].sort()).toEqual(all(r).sort());
    const lru = pendingItems(r).find((i) => i.name === 'ADC-C')!.changes.map(changeId);
    // The new revision has to go with an LRU that sends it.
    expect(coupled(r, lru, 'commit').extra.length).toBeGreaterThan(0);
    expect(pendingChanges(discardChanges(r, all(r)))).toEqual([]);
  });
  it('say the same in the history, against a baseline and in a clash', () => {
    const { p: q, up } = next(p);
    const info = { message: 'Start', author: 'A', date: '2026-01-01T00:00:00Z' };
    const first = commitChanges(edited(p, (d) => wire(d, id(p, 'ADC-R'), 'P1', 'ICD-BUS-0003')), [], info);
    const base = release(first, candidateOf(first), 'Rev A', 'A', info.date, first);
    expect(base.error).toBeUndefined();
    const now = up({ ...q, baselines: base.project.baselines, baseline: 'Rev A' });
    expect(text(compareDesigns(baselineDesign(now, 'Rev A')!, now))).toEqual(text(pendingItems(now)));
    const made = commitChanges(now, all(now), { ...info, message: 'Faster' });
    render(<ProjectProvider initial={made}><Changes /></ProjectProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'r1' }));
    expect(screen.getByRole('rowheader', { name: '1.3 · Rate, for ADC-L, ADC-C, ADC-R' }).closest('tr')!.textContent).toContain('50 Hz100 Hz');
    expect(designAt(made, 'r1')).toBeDefined();
    const at = ['definitions', 'ICD-DEF-0001', 'revisions', keptDesign(made).definitions[0].revisions[1].id, 'encodings', 'ICD-DEF-0001-E1', 'frames', 'ICD-DEF-0001-E1-F1', 'rateHz'];
    expect(shownConflict(made, { path: at, base: 50, local: 100, disk: 25 })).toEqual({ path: ['Message definition', 'AirData_Status', '1.3 · Rate, for ADC-L, ADC-C, ADC-R'], base: '50 Hz', local: '100 Hz', disk: '25 Hz' });
  });
  it('say of a variable under another source only what else is different', () => {
    const sub = keptDesign(p).subscriptions.find((x) => x.id === 'ICD-SUB-0202-0005')!;
    const q = edited(p, (d) => changeSource(d, sub.id, 'ICD-MSG-0203'), (d) => ({ design: { ...d, mappings: d.mappings.map((m) => (m.variable === 'air_2.valid' && m.device === sub.device ? { ...m, variable: 'air_r.valid' } : m)) }, problems: [], notes: [] }));
    expect(text(pendingItems(q))).toEqual(['FCC-2: Air data 2 | source: ADC-C.AirData_Status -> ADC-R.AirData_Status', expect.stringMatching(/^\[Air Data Valid\] in FCC-2 \| variable: air_2\.valid -> air_r\.valid$/)]);
    // The variables are behind the line, so they are committed and discarded with it.
    expect(new Set(pendingItems(q).flatMap((i) => i.changes.map(changeId)))).toEqual(new Set(all(q)));
  });
  it('say from which source a variable is, once it names one', () => {
    const d = keptDesign(p);
    const x = d.mappings.find((m) => m.variable === 'air_2.valid' && m.device === id(p, 'FCC-2'))!;
    const before = { ...d, mappings: d.mappings.map((m) => { if (m !== x) return m; const { subscriptionId: _s, ...rest } = m; return rest; }) };
    const sub = d.subscriptions.find((s) => s.id === x.subscriptionId)!;
    const after = { ...d, subscriptions: d.subscriptions.map((s) => (s === sub ? { ...s, bindings: [] } : s)) };
    expect(text(compareDesigns(before, after))).toContain('[Air Data Valid] in FCC-2, from ADC-C | source: - -> ADC-C.AirData_Status');
  });
  it('say in a clash which input each of two people gave the same source', () => {
    const [mine, theirs] = ['ICD-SUB-0201-0005', 'ICD-SUB-0202-0005'].map((s) => edited(p, (d) => changeSource(d, s, 'ICD-MSG-0203')));
    const { conflicts } = mergeProjects(p, mine, theirs);
    // One choice: an input takes one source, and the variables go along with it.
    expect(conflicts).toHaveLength(1);
    expect(withWords(p, conflicts[0], [mine, theirs]).said).toEqual([
      { path: ['Receiver', 'FCC-2: Air data 1', 'source'], base: 'ADC-L.AirData_Status', local: 'ADC-R.AirData_Status', disk: 'ADC-L.AirData_Status' },
      { path: ['Receiver', 'FCC-2: Air data 2', 'source'], base: 'ADC-C.AirData_Status', local: 'ADC-C.AirData_Status', disk: 'ADC-R.AirData_Status' },
    ]);
    const of = (x: Project) => { const d = designOfStored(kept(x)); return [d.subscriptions, d.mappings].map((xs) => xs.map((y) => JSON.stringify(y)).sort()); };
    for (const [pick, from] of [['local', mine], ['disk', theirs]] as const) expect(of(mergeProjects(p, mine, theirs, { [conflictId(conflicts[0])]: pick }).merged)).toEqual(of(from));
  });
  it('are on the Changes screen, with the counts of what is shown', () => {
    const { p: q, up } = next(p);
    const r = up(q);
    render(<ProjectProvider initial={r}><Changes /></ProjectProvider>);
    expect(screen.getByRole('checkbox', { name: 'Include 1.3 · Rate, for ADC-L, ADC-C, ADC-R' })).toBeTruthy();
    expect(screen.getByRole('button', { name: `Commit ${countRows(pendingItems(r))} changes` })).toBeTruthy();
    expect(within(screen.getByRole('group', { name: 'Changed items' })).getByRole('checkbox', { name: 'Include LRU ADC-C' })).toBeTruthy();
  });
});

it('the example keeps its definitions and interfaces after saving and opening again', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'icd-'));
  try {
    const p = redundantExample();
    await jsonRepository(dir).save(p, EMPTY);
    const back = named((await jsonRepository(dir).load())!.project);
    expect(recordsOf(back)).toEqual(recordsOf(p));
    expect(recordsOf(back)!.interfaces.map((x) => x.revisions[0].name)).toEqual(['ADC-500 air data', 'FCC-700 air data']);
    expect(back.devices).toEqual(p.devices);
    expect(pendingChanges(back)).toEqual([]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

describe('a new revision of an interface, with one LRU upgraded to it', () => {
  const g = giver();
  const made = edited(redundantExample(), (d) => reviseFrom(d, 'ICD-IFC-0001-R1', '1.3', g));
  const sends = keptDesign(made).interfaces[0].revisions[1].id;
  const up = (q: Project) => edited(q, (d) => upgrade(d, [id(q, 'ADC-C')], sends, g));
  let store: ReturnType<typeof useProject>;
  const Held = () => { store = useProject(); return <Changes />; };
  const show = (p: Project) => { render(<ProjectProvider initial={p}><Held /></ProjectProvider>); };
  const pin = () => keptDesign(store.project).devices.find((d) => d.name === 'ADC-C')!.interfaceRevision;
  const untick = (name: string) => fireEvent.click(screen.getByRole('checkbox', { name }));
  it('is discarded only with the LRU, which is said first', () => {
    show(up(made));
    untick('Include LRU ADC-C');
    fireEvent.click(screen.getByRole('button', { name: /^Discard selected/ }));
    expect(screen.getByText(/These have to be discarded as well/).parentElement!.textContent).toMatch(/LRU ADC-C/);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm discard' }));
    expect(pin()).toBe('ICD-IFC-0001-R1');
    expect(pendingItems(store.project)).toEqual([]);
  });
  it('is asked about again when something was edited in between', () => {
    show(made);
    fireEvent.click(screen.getByRole('button', { name: /^Discard selected/ }));
    expect(screen.getByRole('button', { name: 'Confirm discard' })).toBeTruthy();
    act(() => { store.update(up); });
    expect(screen.queryByRole('button', { name: 'Confirm discard' })).toBeNull();
  });
});
