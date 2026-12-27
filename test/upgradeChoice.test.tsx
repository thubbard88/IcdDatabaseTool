import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { named } from '../src/storage/names';
import { designOfStored, kept } from '../src/storage/records';
import { UpgradeReview } from '../src/webview/components/instances/UpgradeReview';
import { addBinding, addTarget } from '../src/webview/lib/bindings/edit';
import { setAside, valuesOf } from '../src/webview/lib/bindings/follow';
import { install } from '../src/webview/lib/instances/installations';
import { editDefinition, editInterface, release, reviseFrom } from '../src/webview/lib/instances/revisions';
import type { InstanceDesign } from '../src/webview/lib/instances/types';
import { useInstances } from '../src/webview/model/instances';
import { Ctx, ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { done, threeAdcs } from './instances/fixtures';
import { projectOf } from './instances/project';
import { made, seeded } from './integrationFixture';
import { fromFiles, toFiles } from './present';

/* A fleet upgrade is chosen LRU by LRU (#374). */

beforeEach(() => { Element.prototype.scrollIntoView = vi.fn(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

/** Three ADCs of one description, each with a binding for every value it sends or is received from, and a revision 1.3 that changes a rate. */
function fleet() {
  const s = threeAdcs();
  let d: InstanceDesign = done(reviseFrom(s.d, s.definition, '1.3', s.newId));
  const definition = d.definitions[0].revisions[1].id;
  d = done(editDefinition(d, definition, (c) => { c.encodings[0].frames[0].rateHz = 100; return c; }, s.newId));
  d = done(reviseFrom(d, s.interface, '1.3', s.newId));
  const next = d.interfaces[0].revisions[1].id;
  d = done(editInterface(d, next, (c) => ({ ...c, outputs: c.outputs.map((o) => ({ ...o, definition })) }), s.newId));
  for (const id of [definition, next]) d = done(release(d, id, 'A. Reviewer', '2026-12-24'));
  const n = seeded();
  const project = projectOf(d);
  const hil = made(addTarget(project, { key: 'hil', name: 'Bench HIL', kind: 'software', names: 'lru' }, n));
  let p = hil.project;
  for (const x of p.devices) {
    [...valuesOf(p, x.uid ?? x.id).values()].forEach((v, i) => {
      p = made(addBinding(p, { target: hil.id, device: v.device, signalId: v.signalId, ...(v.subscriptionId ? { subscriptionId: v.subscriptionId } : {}), path: `${x.id}.${i}` }, n)).project;
    });
  }
  return { s, p, next };
}

/** What one LRU holds: its revision and wiring, what it sends, who reads that, and the names bound to it. */
function held(p: Project, id: string) {
  const d = designOfStored(kept(p));
  const sent = d.messages.filter((m) => m.publisher === id);
  const read = d.subscriptions.filter((s) => sent.some((m) => m.id === s.messageId));
  return {
    device: d.devices.find((x) => x.id === id), sent, sends: d.realizations.filter((r) => sent.some((m) => m.id === r.messageId)), read,
    bindings: (p.signalBindings ?? []).filter((b) => b.device === id || read.some((s) => s.id === b.subscriptionId)),
  };
}

let now: Project;
let store: ReturnType<typeof useProject>;
let cancelled = 0;
function Screen({ interfaceId, to }: { interfaceId: string; to: string }) {
  store = useProject();
  now = store.project;
  return <UpgradeReview view={useInstances()} interfaceId={interfaceId} to={to} onDone={() => {}} onCancel={() => { cancelled++; }} />;
}
const open = () => {
  const f = fleet();
  render(<ProjectProvider initial={f.p}><Screen interfaceId={f.s.d.interfaces[0].id} to={f.next} /></ProjectProvider>);
  return f;
};
const rows = () => within(screen.getByRole('table', { name: 'LRUs to upgrade' })).getAllByRole('row').slice(1);
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const tick = (name: string) => fireEvent.click(screen.getByRole('checkbox', { name }));
const reopened = () => named(fromFiles(toFiles(now)));

describe('the fleet upgrade', () => {
  it('starts with nothing selected, and says for each LRU what it would reach', () => {
    open();
    expect(screen.getAllByRole<HTMLInputElement>('checkbox').map((x) => x.checked)).toEqual([false, false, false]);
    expect(button('Upgrade 0 LRUs').disabled).toBe(true);
    expect(rows().map((r) => [...r.children].map((c) => c.textContent))).toEqual([
      ['ADC-L', '1.2', '1.3', 'FCC-1 and FCC-2', expect.stringMatching(/^\d+ names at \d+ LRUs?$/)],
      ['ADC-C', '1.2', '1.3', 'FCC-2 and FCC-3', expect.stringMatching(/^\d+ names at \d+ LRUs?$/)],
      ['ADC-R', '1.2', '1.3', 'FCC-3 and FCC-4', expect.stringMatching(/^\d+ names at \d+ LRUs?$/)],
    ]);
    fireEvent.click(button('Select all'));
    expect(button('Upgrade 3 LRUs')).toBeTruthy();
    tick('ADC-C');
    expect(button('Upgrade 2 LRUs')).toBeTruthy();
  });

  it('upgrades one of three, and leaves the other two as they were after saving and reopening', () => {
    const { s, p, next } = open();
    const [left, centre, right] = s.adcs;
    expect(held(p, left).bindings.length).toBeGreaterThan(0);
    tick('ADC-C');
    fireEvent.click(button('Upgrade 1 LRU'));
    const after = reopened();
    expect(held(after, centre).device!.interfaceRevision).toBe(next);
    for (const id of [left, right]) expect(held(after, id)).toEqual(held(named(fromFiles(toFiles(p))), id));
    expect((after.signalBindings ?? []).map((b) => b.path).sort()).toEqual(p.signalBindings!.map((b) => b.path).sort());
    expect(setAside(after)).toEqual([]);
  });

  it('leaves all three untouched when it is cancelled', () => {
    const { s, p } = open();
    fireEvent.click(button('Select all'));
    fireEvent.click(button('Cancel'));
    expect(cancelled).toBe(1);
    expect(now).toBe(p);
    const after = reopened();
    for (const id of s.adcs) expect(held(after, id)).toEqual(held(named(fromFiles(toFiles(p))), id));
  });

  it('is one step to take back, and no button is off under the focus', () => {
    const { p, s } = open();
    fireEvent.click(button('Select all'));
    fireEvent.click(button('Clear selection'));
    expect(button('Upgrade 0 LRUs').disabled).toBe(true);
    fireEvent.click(button('Select all'));
    tick('ADC-R');
    fireEvent.click(button('Upgrade 2 LRUs'));
    expect(s.adcs.map((id) => held(now, id).device!.interfaceRevision === held(p, id).device!.interfaceRevision)).toEqual([false, false, true]);
    expect(store.edits).toBe(1);
    act(() => store.undo());
    expect(now).toBe(p);
  });

  it('can be looked at and not applied in a project that is only read', () => {
    const f = fleet();
    const Reader = ({ children }: { children: ReactNode }) => { const x = useProject(); return <Ctx.Provider value={{ ...x, source: { ...x.source, readOnly: 'You can only read this project.' } }}>{children}</Ctx.Provider>; };
    render(<ProjectProvider initial={f.p}><Reader><Screen interfaceId={f.s.d.interfaces[0].id} to={f.next} /></Reader></ProjectProvider>);
    fireEvent.click(button('Select all'));
    expect(button('Upgrade 3 LRUs').matches(':disabled')).toBe(true);
    expect(button('Cancel').matches(':disabled')).toBe(false);
  });

  it('is quick with 60 LRUs, and gives React a key for each row', () => {
    const f = fleet();
    let d = structuredClone(designOfStored(kept(f.p)));
    const old = d.interfaces[0].revisions[0].id;
    for (let i = 0; i < 57; i++) d = done(install(d, { name: `ADC-${i + 10}`, title: 'Air data computer', typeId: 'ICD-LRU-0500', interfaceRevision: old, diagram: { x: 0, y: 0 } }, f.s.newId));
    const spy = vi.spyOn(console, 'error');
    const start = performance.now();
    render(<ProjectProvider initial={projectOf(d)}><Screen interfaceId={d.interfaces[0].id} to={f.next} /></ProjectProvider>);
    fireEvent.click(button('Select all'));
    expect(performance.now() - start).toBeLessThan(5000);
    expect(rows()).toHaveLength(60);
    expect(button('Upgrade 60 LRUs')).toBeTruthy();
    expect(spy).not.toHaveBeenCalled();
  });
});
