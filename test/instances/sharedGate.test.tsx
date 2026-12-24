import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useSharedGate, type RecordsOf } from '../../src/webview/components/instances/SharedGate';
import { reviseFrom, editDefinition } from '../../src/webview/lib/instances/revisions';
import { asProject } from '../../src/webview/lib/instances/sharedEdit';
import type { DefinitionContent, InstanceDesign } from '../../src/webview/lib/instances/types';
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
let gate: ReturnType<typeof useSharedGate>;
function Host() { store = useProject(); gate = useSharedGate(store.update, records); return <>{gate.asking}</>; }
const open = (d: InstanceDesign) => { render(<ProjectProvider initial={projectOf(d)}><Host /></ProjectProvider>); return store.project; };
const edit = (change: (p: Project) => Project) => { let made = true; act(() => { made = gate.update(change); }); return made; };
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const now = () => designs.get(store.project)!;
afterEach(cleanup);

describe('an edit of a definition that others share', () => {
  it('waits for the preview, and is one step that Undo takes back', () => {
    const p = open(threeAdcs({ released: false }).d);
    expect(edit(faster)).toBe(false);
    expect(store.project).toBe(p);
    const box = within(screen.getByRole('dialog', { name: 'Change AirData_Status 1.2 (working)' }));
    expect(box.getByText('This changes 3 installations, 3 transmissions and 6 subscriptions.')).toBeTruthy();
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
    expect(screen.getByText(/^0x190 of ADC-L.AirData_Status is already used on CAN-A, by ADC-C.AirData_Status/)).toBeTruthy();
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
