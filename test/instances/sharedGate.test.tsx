import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useSharedGate, type RecordsOf } from '../../src/webview/components/instances/SharedGate';
import { reviseFrom, editDefinition } from '../../src/webview/lib/instances/revisions';
import { asProject } from '../../src/webview/lib/instances/sharedEdit';
import { inWork } from '../../src/webview/lib/instances/sharedChange';
import type { DefinitionContent, DefinitionRevision, InstanceDesign } from '../../src/webview/lib/instances/types';
import { ProjectProvider, useProject } from '../../src/webview/model/store';
import type { Project } from '../../src/webview/model/types';
import { copy, done, giver, threeAdcs } from './fixtures';

/* Edits that are made for one message anywhere in the workbench, and reach a definition that others share. */

const designs = new WeakMap<Project, InstanceDesign>();
const projectOf = (d: InstanceDesign): Project => { const p = asProject(d); designs.set(p, d); return p; };
const newId = giver(90000);
const records: RecordsOf = {
  read: (p) => designs.get(p)!,
  edit: (p, edit) => { const result = edit(designs.get(p)!, newId); return { project: result.problems.length ? p : projectOf(result.design), result }; },
};
/** An edit as the forms of today make it: it does not ask whether the revision is released. */
const direct = (change: (c: DefinitionContent) => void, d2?: (d: InstanceDesign) => void) => (p: Project): Project => {
  const d = copy(designs.get(p)!);
  change(d.definitions[0].revisions[0]);
  d2?.(d);
  return projectOf(d);
};
const faster = direct((c) => { c.encodings[0].frames[0].rateHz = 100; });

let store: ReturnType<typeof useProject>;
let shown: string | undefined;
let gate: ReturnType<typeof useSharedGate>;
function Host() { store = useProject(); gate = useSharedGate(store.update, records, (_, revision) => { shown = revision; }); return <>{gate.asking}</>; }
const open = (d: InstanceDesign) => { render(<ProjectProvider initial={projectOf(d)}><Host /></ProjectProvider>); return store.project; };
const edit = (change: (p: Project) => Project) => { let made = true; act(() => { made = gate.update(change); }); return made; };
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const now = () => designs.get(store.project)!;
beforeEach(() => { shown = undefined; });
afterEach(cleanup);

describe('an edit of a definition that others share', () => {
  it('waits for the preview, and is one step that Undo takes back', () => {
    const p = open(threeAdcs({ released: false }).d);
    expect(edit(faster)).toBe(false);
    expect(store.project).toBe(p);
    const box = within(screen.getByRole('dialog', { name: 'Change AirData_Status 1.2 (working)' }));
    expect(box.getByText('This changes 3 installations, 3 messages on a bus and 6 subscriptions.')).toBeTruthy();
    expect(box.getAllByText('1.4% → 2.7%')).toHaveLength(3);
    press('Change all 3');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(store.project.realizations.map((r) => r.frames[0].rateHz)).toEqual([100, 100, 100]);
    expect(store.edits).toBe(1);
    act(() => store.undo());
    expect(store.project).toBe(p);
  });
  it('is not made when it was not meant', () => {
    const p = open(threeAdcs({ released: false }).d);
    edit(faster);
    press('Do not change');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect([store.project, store.edits]).toEqual([p, 0]);
  });
  it('is made on what there is when it is confirmed, not on what there was when it was asked', () => {
    open(threeAdcs({ released: false }).d);
    edit(faster);
    act(() => store.update((p) => { const d = copy(designs.get(p)!); d.devices[0].title = 'Changed meanwhile'; return projectOf(d); }));
    press('Change all 3');
    expect(now().devices[0].title).toBe('Changed meanwhile');
    expect(store.project.realizations[0].frames[0].rateHz).toBe(100);
  });
  it('says when a frame ID is then used twice', () => {
    const s = threeAdcs({ released: false, shared: true });
    s.d.realizations[1].frames[0].address = '0x190';
    s.d.realizations[2].frames[0].address = '0x191';
    open(s.d);
    edit(direct((c) => { c.encodings[0].frames[0].address = '0x190'; }));
    expect(screen.getAllByText(/0x190 is already used by/).length).toBeGreaterThan(0);
  });
});

describe('an edit that needs no word', () => {
  it('goes straight through: of one LRU, and of a way of sending that nobody else uses', () => {
    open(threeAdcs({ released: false }).d);
    expect(edit(direct(() => {}, (d) => { d.realizations[0].frames[0].address = '0x190'; }))).toBe(true);
    expect(edit(direct((c) => { c.encodings.push({ id: `${c.encodings[0].id}9`, frames: [] }); }))).toBe(true);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(store.edits).toBe(2);
  });
});

describe('an edit of a released revision', () => {
  it('is refused with the reason, and can go into a new revision that nobody uses yet', () => {
    const s = threeAdcs();
    const p = open(s.d);
    // With a frame that the old one does not have, so its ID is new as well.
    expect(edit(direct((c) => {
      const [f] = c.encodings[0].frames;
      f.rateHz = 100;
      c.encodings[0].frames.push({ id: `${f.id}7`, label: 'B', rateHz: 5, payloadBytes: 1 });
    }))).toBe(false);
    expect(screen.getByRole('dialog', { name: 'AirData_Status 1.2 is released and cannot be changed' })).toBeTruthy();
    expect(store.project).toBe(p);
    press('Make revision 1.3 with this change');
    const [old, made] = now().definitions[0].revisions;
    expect(old).toEqual(s.d.definitions[0].revisions[0]);
    expect(made).toMatchObject({ label: '1.3', state: 'working', basedOn: old.id });
    expect(made.encodings[0].id).toBe(old.encodings[0].id);
    expect(made.encodings[0].frames.map((f) => f.rateHz)).toEqual([100, 5]);
    expect(now().messages.map((m) => m.definition)).toEqual([old.id, old.id, old.id]);
    expect(store.edits).toBe(1);
  });
  it('takes a signal along that the edit made for it, and nothing else of the edit', () => {
    const s = threeAdcs();
    open(s.d);
    edit(direct((c) => { c.signalIds.push('ICD-SIG-7001'); }, (d) => {
      d.signals.push({ ...d.signals[0], id: 'ICD-SIG-7001', name: '[New]' }, { ...d.signals[0], id: 'ICD-SIG-7002', name: '[Other]' });
      d.devices[0].title = 'Something else';
    }));
    press('Make revision 1.3 with this change');
    expect(now().signals.map((x) => x.id)).toEqual([...s.d.signals.map((x) => x.id), 'ICD-SIG-7001']);
    expect(now().definitions[0].revisions[1].signalIds).toContain('ICD-SIG-7001');
    expect(now().devices[0].title).toBe(s.d.devices[0].title);
  });
  it('changes nothing when it is closed', () => {
    const p = open(threeAdcs().d);
    edit(faster);
    press('Close');
    expect(store.project).toBe(p);
  });
  it('takes the next free label', () => {
    const s = threeAdcs();
    open(done(reviseFrom(s.d, s.definition, '1.3', newId)));
    edit(faster);
    press('Make revision 1.4 with this change');
    expect(now().definitions[0].revisions.map((r) => r.label)).toEqual(['1.2', '1.3', '1.4']);
    // The gate and the edits of the records judge alike.
    expect(editDefinition(now(), s.definition, (c) => c, newId).problems).toHaveLength(1);
  });
});

describe('an edit of a released revision that has one in work after it', () => {
  const CHANGE = 'Change 1.3, which is in work';
  /** 1.3 is made from 1.2, with a jitter of its own and one signal less. */
  const inHand = (change: (c: DefinitionContent) => void = (c) => { c.encodings[0].frames[0].jitterMs = 3; c.signalIds.pop(); }) => {
    const s = threeAdcs();
    s.d = done(reviseFrom(s.d, s.definition, '1.3', newId));
    const id = s.d.definitions[0].revisions[1].id;
    s.d = done(editDefinition(s.d, id, (c) => { change(c); return c; }, newId));
    return { ...s, id };
  };
  const revisions = () => now().definitions[0].revisions;
  const names = () => screen.getAllByRole('button').map((b) => b.textContent);

  it('is offered for that one first, and changes there only what the edit changed', () => {
    const s = inHand();
    open(s.d);
    edit(faster);
    expect(names()).toEqual([CHANGE, 'Make revision 1.4 with this change', 'Close']);
    expect(screen.getByText('Nothing was changed. 1.3 is in work, and can take the change. No LRU has it yet.')).toBeTruthy();
    expect(screen.getByText('Or make a new revision, 1.4, from 1.2. It would not have what is new in 1.3.')).toBeTruthy();
    press(CHANGE);
    expect(screen.queryByRole('dialog')).toBeNull();
    const was = s.d.definitions[0].revisions;
    expect(revisions()).toHaveLength(2);
    expect(revisions()[0]).toEqual(was[0]);
    expect(revisions()[1]).toEqual({ ...was[1], encodings: [{ ...was[1].encodings[0], frames: [{ ...was[1].encodings[0].frames[0], rateHz: 100 }] }] });
    expect(revisions()[1].encodings[0].frames[0].jitterMs).toBe(3);
    expect([shown, store.edits]).toEqual([s.id, 1]);
  });
  it('names the LRUs that have it, and shows what it does to them before it is made', () => {
    const s = inHand();
    s.d.messages[2].definition = s.id;
    const p = open(s.d);
    edit(faster);
    expect(screen.getByText(/ADC-R has it already and changes too, after a preview\.$/)).toBeTruthy();
    // A click with the mouse or a key leaves the focus on the button.
    screen.getByRole('button', { name: CHANGE }).focus();
    press(CHANGE);
    expect(store.project).toBe(p);
    expect(within(screen.getByRole('dialog', { name: 'Change AirData_Status 1.3 (working)' })).getByText(/^This changes 1 installation, 1 message on a bus/)).toBeTruthy();
    // It is read out like the question before it.
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Change AirData_Status 1.3 (working)' }));
    press('Change');
    expect(revisions()[1].encodings[0].frames[0].rateHz).toBe(100);
    expect([shown, store.edits]).toEqual([s.id, 1]);
  });
  it('says which value of it the edit replaces, and when there is nothing left to change', () => {
    open(inHand((c) => { c.encodings[0].frames[0].rateHz = 20; }).d);
    edit(faster);
    expect(screen.getByText(/1\.3 has another rate, which your edit replaces\.$/)).toBeTruthy();
    press(CHANGE);
    expect(revisions()[1].encodings[0].frames[0].rateHz).toBe(100);
    edit(faster);
    expect(screen.getByText(/^Nothing was changed\. 1\.3 is in work and has this change already\./)).toBeTruthy();
    shown = undefined;
    press('Open 1.3');
    expect([shown, store.edits]).toEqual([revisions()[1].id, 1]);
  });
  it('takes a new signal along, and one that both added is there once', () => {
    const s = inHand((c) => { c.signalIds.push('ICD-SIG-7003', 'ICD-SIG-7001'); });
    open(s.d);
    edit(direct((c) => { c.signalIds.push('ICD-SIG-7001', 'ICD-SIG-7002'); c.signalIds.shift(); }, (d) => { d.signals.push(...['1', '2'].map((n) => ({ ...d.signals[0], id: `ICD-SIG-700${n}`, name: `[N${n}]` }))); }));
    press(CHANGE);
    expect(revisions()[1].signalIds).toEqual([...revisions()[0].signalIds.slice(1), 'ICD-SIG-7003', 'ICD-SIG-7001', 'ICD-SIG-7002']);
    expect(now().signals.map((x) => x.id)).toEqual(expect.arrayContaining(['ICD-SIG-7001', 'ICD-SIG-7002']));
  });
  it('gives a frame that the edit added an ID of its own, also where the one in work added one', () => {
    const add = (label: string) => (c: DefinitionContent) => { const [f] = c.encodings[0].frames; c.encodings[0].frames.push({ id: `${f.id}7`, label, rateHz: 5, payloadBytes: 1 }); };
    const s = inHand();
    add('A')(s.d.definitions[0].revisions[1]);
    open(s.d);
    edit(direct(add('B')));
    press(CHANGE);
    const frames = revisions()[1].encodings[0].frames;
    expect(frames.map((f) => f.label).filter(Boolean).sort()).toEqual(expect.arrayContaining(['A', 'B']));
    expect(new Set(frames.map((f) => f.id)).size).toBe(3);
  });
  it('is not offered there when the two do not go together, and says why', () => {
    const field = (name: string, start: number) => (c: DefinitionContent) => { c.encodings[0].frames[0].layout!.fields.push({ tag: name, name, start, len: 1, color: '', detail: '' }); };
    const free = (c: DefinitionContent) => { const l = c.encodings[0].frames[0].layout!; l.total += 8; return l.total - 8; };
    const s = inHand((c) => field('Own', free(c))(c));
    open(s.d);
    edit(direct((c) => field('Mine', free(c))(c)));
    expect(names()).toEqual(['Make revision 1.4 with this change', 'Close']);
    expect(screen.getByText(/^1\.3 is in work, but cannot take the change: (Own and Mine|Mine and Own) would lie on each other\./)).toBeTruthy();
    expect(screen.getByText(/They? would not have what is new in 1\.3\.$|It would not have what is new in 1\.3\.$/)).toBeTruthy();
    press('Close');
    edit(direct((c) => { const at = free(c); field('Mine', at + 1)(c); }));
    press(CHANGE);
    expect(revisions()[1].encodings[0].frames[0].layout!.fields.slice(-2).map((f) => f.name).sort()).toEqual(['Mine', 'Own']);
  });
  it('is not offered there when both changed one part, such as the size', () => {
    open(inHand((c) => { c.encodings[0].frames[0].payloadBytes = 7; }).d);
    edit(direct((c) => { c.encodings[0].frames[0].payloadBytes = 6; }));
    expect(screen.queryByRole('button', { name: CHANGE })).toBeNull();
    expect(screen.getByText(/cannot take the change: it has a change of its own of the size of a frame\./)).toBeTruthy();
  });
  it('says what a new revision lacks when the newer one is released as well', () => {
    const s = inHand();
    s.d.definitions[0].revisions[1].state = 'released';
    open(s.d);
    edit(faster);
    expect(names()).toEqual(['Make revision 1.4 with this change', 'Close']);
    expect(screen.getByText(/It would not have what is new in 1\.3\.$/)).toBeTruthy();
  });
  it('looks only at what was made from the released one', () => {
    const s = inHand();
    const [before, made] = s.d.definitions[0].revisions;
    const x = { before, after: before };
    const line = (...revisions: DefinitionRevision[]) => inWork({ ...x, definition: { ...s.d.definitions[0], revisions } })?.revision.label;
    expect(line(before, made)).toBe('1.3');
    expect(line(before, { ...made, basedOn: undefined })).toBeUndefined();
    expect(line(before, { ...made, state: 'released' }, { ...made, id: 'x', label: '1.4', basedOn: made.id })).toBe('1.4');
  });
});
