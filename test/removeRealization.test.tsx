import { byHand } from './present';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { named, stored } from '../src/storage/names';
import { designOf } from '../src/storage/migrate';
import { applyAssignment, emptyRealization, proposeAssignment } from '../src/webview/lib/autoAssign';
import { commitChanges, pendingChanges, pendingItems } from '../src/webview/lib/changes';
import { runChecks } from '../src/webview/lib/checks';
import { generateHeader } from '../src/webview/lib/codegen';
import { changeId, merge } from '../src/webview/lib/diff';
import { fillNote } from '../src/webview/lib/fillNote';
import { impactOf } from '../src/webview/lib/impact';
import { remove, removalOf } from '../src/webview/lib/removeRealization';
import { projectRequirements } from '../src/webview/lib/requirements';
import { routingIssues } from '../src/webview/lib/routing';
import { timingPaths } from '../src/webview/lib/timing';
import { usedIds } from '../src/webview/lib/usedIds';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { Messages } from '../src/webview/screens/Messages';
import { fromFiles, toFiles } from './present';

const AIR = 'ICD-MSG-0142';
const RATES = 'ICD-MSG-0143';
const A429 = 'ICD-PHY-0302';
const clean = (): Project => { const p = sampleProject(); return { ...p, committed: designOf(stored(p)) }; };
const reopen = (p: Project) => named(fromFiles(toFiles(p)));
const commit = (p: Project) => commitChanges(p, pendingChanges(p).map(changeId), { message: 'why', author: 'reviewer', date: '2026-01-02T03:04:05Z' });
const add = (p: Project, message = RATES, bus = 'A429-TX3'): Project => ({ ...byHand(p), realizations: [...p.realizations, emptyRealization(p, message, bus, 100)] });
const real = (p: Project, id: string) => p.realizations.find((r) => r.id === id);

describe('removing a realization', () => {
  it('takes its entries out of Checks and leaves nothing pending when it was never committed', () => {
    const p = clean();
    const q = add(p);
    const about = (x: Project) => { const r = runChecks(x); return [...r.findings, ...r.unassessed].filter((f) => JSON.stringify(f).includes('ICD-PHY-100000')); };
    expect(about(q).length).toBeGreaterThanOrEqual(2);
    const back = remove(q, 'ICD-PHY-100000');
    expect(runChecks(back)).toEqual(runChecks(p));
    expect(pendingItems(back)).toEqual([]);
  });

  it('shows a committed one as a single removed item, with the receivers it reached', () => {
    const p = remove(commit(add(clean())), 'ICD-PHY-100000');
    expect(pendingItems(p).map((i) => [i.collection, i.id, i.kind, i.name])).toEqual([['realizations', 'ICD-PHY-100000', 'removed', 'AirData_Rates on A429-TX3']]);
    const q = remove(clean(), A429);
    const lost = impactOf(q, pendingItems(q)).rows.filter((r) => r.route === 'Removed' && r.role === 'Subscriber');
    expect(new Set(lost.map((r) => r.device))).toContain('EICAS');
  });

  it('leaves no reference to it once committed and reloaded', () => {
    const p = reopen(commit(remove(clean(), A429)));
    expect(pendingChanges(p)).toEqual([]);
    expect(timingPaths(p).some((t) => t.realization.id === A429)).toBe(false);
    expect(routingIssues(p).filter((i) => i.about === 'EICAS' && i.messageId === AIR).map((i) => i.kind)).toEqual(['undelivered']);
    const uses = [p.realizations, p.committed, runChecks(p), routingIssues(p), timingPaths(p).map((t) => t.realization), projectRequirements(p), generateHeader(p, 'A429-TX3', 'c', 'values')];
    // The LLRs name the bus, so that must be gone from them too.
    expect(JSON.stringify(uses)).not.toContain(A429);
    expect(projectRequirements(p).some((r) => r.id.includes('A429-TX3'))).toBe(false);
  });

  it('says who loses the message and who still gets it', () => {
    const x = removalOf(clean(), A429)!;
    expect(x.lose).toEqual(['EICAS']);
    expect(x.partly).toEqual([]);
    expect(x.dropped).toEqual([]);
    expect(x.frames).toHaveLength(4);
    const can = removalOf(clean(), 'ICD-PHY-0301')!;
    expect(can.lose).toEqual(['FCC-A', 'FCC-B']);
    expect(can.dropped).toEqual(['[Air Data Valid]', '[Source Select]']);
    expect(removalOf(clean(), 'EXAMPLE-ETH')).toMatchObject({ lose: [], partly: [], keep: [], dropped: [] });
  });

  it('knows a receiver that has the message on another bus too', () => {
    // EICAS put on CAN-A as well, where the whole message is sent.
    const p = clean();
    const q = { ...p, devices: p.devices.map((d) => (d.id === 'EICAS' ? { ...d, ports: [...d.ports, { name: 'CAN-9', bus: 'CAN-A' }] } : d)) };
    expect(removalOf(q, A429)).toMatchObject({ lose: [], partly: [], keep: [{ device: 'EICAS', buses: ['CAN-A'] }] });
    expect(removalOf(q, 'ICD-PHY-0301')!.partly).toEqual([{ device: 'EICAS', signals: ['[Air Data Valid]', '[Source Select]'] }]);
  });
});

describe('removing one frame', () => {
  it('reports its signals as not carried', () => {
    const p = remove(clean(), A429, `${A429}-F3`);
    expect(real(p, A429)!.frames.map((f) => f.id)).toEqual([1, 2, 4].map((n) => `${A429}-F${n}`));
    expect(removalOf(clean(), A429, `${A429}-F3`)).toMatchObject({ lose: [], partly: [{ device: 'EICAS', signals: ['[Mach]'] }], dropped: [] });
    expect(runChecks(p).findings.find((f) => f.id === `not-carried:${A429}`)!.text).toMatch(/^No frame carries .*\[Mach\]/);
    const [item, ...rest] = pendingItems(p);
    expect(rest).toEqual([]);
    expect(item.rows.map((r) => [r.path.slice(2).join('/'), r.after, r.nature])).toEqual([[`frames/${A429}-F3`, undefined, 'Added or removed']]);
    // The definition has it no more, and so this message does not send it.
    expect(item.changes.map((c) => c.path[0])).toEqual(['definitions', 'realizations']);
  });

  it('does not let the last frame left take over the signals of the others', () => {
    let p = clean();
    const only = real(p, A429)!.frames[0];
    // Frame 1 lists nothing itself; its layout says what it carries.
    const { signalIds: _said, ...silent } = only;
    p = { ...p, realizations: p.realizations.map((r) => (r.id === A429 ? { ...r, frames: [silent, r.frames[1]] } : r)) };
    const q = remove(p, A429, `${A429}-F2`);
    expect(real(q, A429)!.frames).toEqual([{ ...silent, signalIds: ['ICD-SIG-0611'] }]);
    expect(runChecks(q).findings.find((f) => f.id === `not-carried:${A429}`)!.text).toContain('[Baro Altitude]');
  });

  it('is refused where what is left would be a guess, or nothing', () => {
    let p = clean();
    p = { ...p, realizations: p.realizations.map((r) => (r.id === A429 ? { ...r, frames: [r.frames[0], { id: `${A429}-F2`, label: '203', rateHz: 50 }] } : r)) };
    expect(removalOf(p, A429, `${A429}-F1`)!.problem).toMatch(/^Only label 203 would be left, and the data does not say/);
    expect(remove(p, A429, `${A429}-F1`)).toBe(p);
    expect(remove(p, 'ICD-PHY-0303', 'ICD-PHY-0303-F1')).toBe(p);
  });
});

describe('IDs are never reused', () => {
  it('after a removal, a save and a reload, committed or not', () => {
    for (const step of [(p: Project) => p, commit]) {
      const p = reopen(step(remove(reopen(step(add(clean()))), 'ICD-PHY-100000')));
      expect(emptyRealization(p, RATES, 'A429-TX3', 100).id).toBe('ICD-PHY-100001');
    }
  });

  it('nor one that only a baseline or the history remembers', () => {
    const p = commit(add(clean()));
    const gone = { ...p, realizations: p.realizations.filter((r) => r.id !== 'ICD-PHY-100000') };
    const { removedIds: _none, ...later } = commit(gone);
    expect(usedIds(later)).toContain('ICD-PHY-100000-F1');
    expect(usedIds({ ...later, history: [] })).not.toContain('ICD-PHY-100000');
    const frozen = { ...later, history: [], baselines: [{ label: '9', state: 'Released' as const, snapshot: p.committed }] };
    expect(emptyRealization(frozen, RATES, 'A429-TX3', 100).id).toBe('ICD-PHY-100001');
  });

  it('for a frame, when auto-assign makes the realization again', () => {
    const p = remove(clean(), A429, `${A429}-F2`);
    const q = applyAssignment(p, proposeAssignment(p, AIR, { replace: true }));
    const ids = real(q, A429)!.frames.map((f) => f.id);
    expect(ids.length).toBeGreaterThan(1);
    expect(ids).not.toContain(`${A429}-F2`);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('when two people remove different records at the same time', () => {
    const base = reopen(clean());
    const { merged, conflicts } = merge(base, remove(base, A429), remove(base, 'ICD-PHY-0303'));
    expect(conflicts).toEqual([]);
    expect(Object.keys(merged.removedIds!)).toEqual(expect.arrayContaining([A429, `${A429}-F4`, 'ICD-PHY-0303']));
  });

  it('loads a folder written before removed IDs were kept', () => {
    const files = toFiles(clean());
    const { removedIds: _new, ...old } = JSON.parse(files['project.json']) as Record<string, unknown>;
    expect(named(fromFiles({ ...files, 'project.json': JSON.stringify(old) })).removedIds).toEqual({});
  });
});

describe('what can become of an empty realization', () => {
  it('says when auto-assign would leave it empty, and what else filling it redoes', () => {
    expect(fillNote(clean(), RATES, 'A429-TX3')).toMatchObject({ fills: false, text: expect.stringMatching(/would not use A429-TX3 for AirData_Rates: it picks CAN-A\. The word on A429-TX3 would stay empty\.$/) });
    const p = remove(clean(), A429);
    expect(fillNote(p, AIR, 'A429-TX3')).toMatchObject({ fills: true, text: expect.stringMatching(/That also redoes ICD-PHY-0301 on CAN-A\.$/) });
  });

  it('is true: auto-assign with replace fills the one and not the other', () => {
    const filled = (p: Project, message: string) => {
      const q = add(p, message);
      const id = q.realizations.at(-1)!.id;
      return !!real(applyAssignment(q, proposeAssignment(q, message, { replace: true })), id)!.frames[0].layout;
    };
    expect(filled(clean(), RATES)).toBe(false);
    expect(filled(remove(clean(), A429), AIR)).toBe(true);
  });
});

describe('on the Messages screen', () => {
  let store: ReturnType<typeof useProject>;
  const Probe = () => { store = useProject(); return null; };
  const open = (param: string) => render(<ProjectProvider initial={clean()}><Probe /><Messages param={param} /></ProjectProvider>);
  const button = (name: string | RegExp) => screen.getByRole('button', { name });

  it('names what goes, does nothing when refused, and gives the focus back', () => {
    open(AIR);
    fireEvent.click(button('A429-TX3'));
    const ask = button(/^Take off A429-TX3 \(\d+ words\)$/);
    fireEvent.click(ask);
    const box = screen.getByRole('alertdialog', { name: 'Take AirData_Status off A429-TX3?' });
    expect(box.textContent).toContain('EICAS will no longer receive AirData_Status.');
    expect(box.textContent).toContain(`label 213 (${A429}-F4, 0213)`);
    expect(document.activeElement).toBe(within(box).getByRole('button', { name: 'Keep it' }));
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(document.activeElement).toBe(ask);
    expect(store.edits).toBe(0);
  });

  it('removes in one edit, and Undo restores it exactly', () => {
    open(AIR);
    const before = store.project;
    fireEvent.click(button('A429-TX3'));
    fireEvent.click(button(/^Take off A429-TX3 \(\d+ words\)$/));
    fireEvent.click(button('Confirm removal'));
    expect(real(store.project, A429)).toBeUndefined();
    expect(store.edits).toBe(1);
    const said = screen.getByRole('status');
    expect(said.textContent).toBe(`Removed AirData_Status from A429-TX3 (${A429}). Undo brings it back until you save.`);
    expect(document.activeElement).toBe(said);
    expect(screen.queryByRole('alert')).toBeNull();
    act(() => store.undo());
    expect(store.project).toEqual(before);
  });

  it('removes one frame, and offers that only where there are several', () => {
    open(AIR);
    expect(screen.queryByRole('button', { name: /^Remove frame/ })).toBeNull();
    fireEvent.click(button('A429-TX3'));
    fireEvent.click(button('Remove word 205'));
    const box = screen.getByRole('alertdialog', { name: 'Remove label 205 from AirData_Status on A429-TX3?' });
    expect(box.textContent).toContain('EICAS will no longer receive [Mach].');
    fireEvent.click(within(box).getByRole('button', { name: 'Remove word' }));
    expect(real(store.project, A429)!.frames).toHaveLength(3);
    expect(store.edits).toBe(1);
    expect(button('A429-TX3').getAttribute('aria-pressed')).toBe('true');
    act(() => store.undo());
    expect(real(store.project, A429)!.frames).toHaveLength(4);
  });

  it('says in Add realization that this one cannot be filled', () => {
    open(RATES);
    fireEvent.click(button('Put on a bus'));
    expect(screen.getByText(/Only auto-assign can give it one, and it would not use A429-TX3/)).toBeTruthy();
  });
});
