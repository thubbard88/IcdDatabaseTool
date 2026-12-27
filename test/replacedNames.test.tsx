import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { designOfStored, kept } from '../src/storage/records';
import { Shell } from '../src/webview/App';
import { replacedWhat } from '../src/webview/lib/bindings/replacedNames';
import { setAside, variablesAside } from '../src/webview/lib/bindings/follow';
import { beforeReplacing, formOf, replaceProblem, replaceSignal } from '../src/webview/lib/editSignal';
import { editRecords } from '../src/webview/lib/editRecords';
import { navigate } from '../src/webview/lib/router';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { puffin } from './puffin';

/* Issue 385: a new delay on a committed signal makes a new signal. That must not cost the names of the old one. */

const NEW = 'ICD-SIG-900001';
let now: ReturnType<typeof useProject>;
function Spy() { now = useProject(); return null; }
beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

/** The committed signal with the most names. */
const busiest = (p: Project) => {
  const n = (id: string) => (p.signalBindings ?? []).filter((b) => b.signalId === id).length;
  return [...p.signals].filter((s) => !s.retiredBy).sort((a, b) => n(b.id) - n(a.id))[0];
};
const delayed = (s: Project['signals'][number]) => ({ ...formOf(s), latencyMs: String((s.latencyMs ?? 0) + 7) });

describe('a committed signal whose specified delay changes', () => {
  it('hands every name of every endpoint and recorder to the new signal', async () => {
    const p = await puffin();
    const s = busiest(p);
    const mine = p.signalBindings!.filter((b) => b.signalId === s.id);
    expect(new Set(mine.map((b) => b.target)).size).toBeGreaterThan(2);
    expect(replaceProblem(p, s.id, delayed(s))).toBeUndefined();
    const q = replaceSignal(p, s.id, delayed(s), NEW);
    expect(q.signalBindings).toEqual(p.signalBindings!.map((b) => (b.signalId === s.id ? { ...b, signalId: NEW } : b)));
    expect(q.mappings).toEqual(p.mappings.map((m) => (m.signalId === s.id ? { ...m, signalId: NEW } : m)));
    expect([setAside(q).length, variablesAside(q).length]).toEqual([setAside(p).length, variablesAside(p).length]);
    // What is committed keeps the old one.
    expect(q.committed).toBe(p.committed);
    const back = beforeReplacing(q, q.signals.find((x) => x.id === s.id)!, NEW);
    expect(back.signalBindings).toEqual(p.signalBindings);
    const said = replacedWhat(p, q);
    expect(said.names).toHaveLength(mine.length + p.mappings.filter((m) => m.signalId === s.id).reduce((n, m) => n + (m.variable ? 1 : 0) + (m.simulation ? 1 : 0), 0));
    expect(said.left.filter((x) => !x.startsWith('The numbers of the generated requirements'))).toEqual([]);
    expect(said.messages.length).toBeGreaterThan(0);
    expect(said.receivers.length).toBeGreaterThan(0);
  });

  it('leaves the names that were made for another unit, and says each', async () => {
    const p = await puffin();
    const s = busiest(p);
    const q = replaceSignal(p, s.id, { ...formOf(s), unit: 'furlong' }, NEW);
    expect(q.signalBindings).toBe(p.signalBindings);
    const mine = p.signalBindings!.filter((b) => b.signalId === s.id);
    expect(replacedWhat(p, q).left.filter((x) => x.includes(`It was made for ${s.unit}. It is kept and set aside.`))).toHaveLength(mine.length);
  });

  it('says which released message keeps the old signal, and which name the new range does not fit', async () => {
    const p = editRecords(await puffin(), (d) => {
      const next = structuredClone(d);
      for (const r of next.definitions.flatMap((x) => x.revisions)) if (r.name === 'PFD_EXPECTS_ATTITUDE') r.state = 'released';
      return { design: next, problems: [], notes: [] };
    }).project;
    const s = p.signals.find((x) => x.name === '[Pitch Angle]' && !x.retiredBy)!;
    const b = p.signalBindings!.find((x) => x.signalId === s.id)!;
    const small = { ...p, signalBindings: p.signalBindings!.map((x) => (x === b ? { ...b, type: 'int8' } : x)) };
    const said = replacedWhat(small, replaceSignal(small, s.id, { ...formOf(s), max: '1000', resolution: '' }, NEW));
    expect(said.left).toContain('Message PFD_EXPECTS_ATTITUDE 1.0. It is released and keeps the old signal. Make a new revision of it.');
    expect(said.names.find((x) => x.startsWith(b.path))).toMatch(/Check it: it ranges from .* which int8 cannot hold/);
  });

  it('is said in the table of requirements before it is applied, and is one edit that Undo takes back', async () => {
    const p = await puffin();
    const d = designOfStored(kept(p));
    const held = new Set(d.definitions.flatMap((x) => x.revisions).filter((r) => r.state === 'released').flatMap((r) => r.signalIds));
    const [owner, s] = d.interfaces.flatMap((x) => x.revisions.at(-1)!.outputs.flatMap((o) => {
      const r = d.definitions.flatMap((y) => y.revisions).find((y) => y.id === o.definition);
      return r ? r.signalIds.filter((id) => !held.has(id)).map((id) => [x, p.signals.find((y) => y.id === id)!] as const) : [];
    })).find(([, y]) => y && !y.retiredBy && p.signalBindings!.some((b) => b.signalId === y.id))!;
    act(() => navigate('descriptions', undefined, { interface: owner.id, tab: 'sends' }));
    render(<ProjectProvider initial={p}><Spy /><Shell /></ProjectProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Edit requirements' }));
    const table = screen.getByRole('table', { name: 'Requirements of the signals' });
    const row = within(table).getAllByRole('row').find((r) => r.textContent!.includes(s.name))!;
    fireEvent.change(row.querySelector('[data-col="latencyMs"] input') ?? within(row).getByRole('textbox', { name: /Specified delay/ }), { target: { value: String((s.latencyMs ?? 0) + 7) } });
    const said = screen.getByRole('group', { name: 'What goes to the new signal' });
    const bound = now.project.signalBindings!.filter((b) => b.signalId === s.id);
    for (const b of bound) expect(said.textContent).toContain(b.path);
    expect(within(said).getByRole('heading', { name: 'Goes to the new signal' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Apply to 1 signal' }));
    // Two LRUs send this message, so its reach is shown first.
    const all = screen.queryByRole('button', { name: /^Change all/ });
    if (all) fireEvent.click(all);
    expect(now.edits).toBe(1);
    const fresh = now.project.signals.find((x) => x.replaces === s.id)!;
    expect(now.project.signalBindings!.filter((b) => b.signalId === fresh.id).map((b) => b.id)).toEqual(bound.map((b) => b.id));
    expect(now.project.signalBindings!.some((b) => b.signalId === s.id)).toBe(false);
    act(() => now.undo());
    expect(now.project.signals.some((x) => x.replaces === s.id)).toBe(false);
    expect(now.project.signalBindings!.filter((b) => b.signalId === s.id)).toEqual(bound);
  });
});
