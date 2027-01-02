import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { subscribersOf } from '../../src/core/routing';
import { Shell } from '../../src/webview/App';
import { currentRoute } from '../../src/webview/lib/router';
import { sampleProject } from '../../src/webview/model/sample';
import { ProjectProvider, useProject } from '../../src/webview/model/store';
import type { Project } from '../../src/core/model/types';

/* Issue 452: a port of a root block is bound on the screen Blocks, and the top diagram names the signal. */

const base = sampleProject();
const arrives = (id: string) => Math.max(0, ...base.messages.filter((m) => m.signalIds.includes(id)).flatMap((m) => base.realizations.filter((r) => r.messageId === m.id).flatMap((r) => r.frames.map((f) => f.rateHz))));
const signal = base.signals.find((s) => s.type === 'float' && s.unit && arrives(s.id) > 0 && base.messages.some((m) => m.signalIds.includes(s.id) && subscribersOf(base, m).length))!;
const message = base.messages.find((m) => m.signalIds.includes(signal.id) && subscribersOf(base, m).length)!;
const [lru, other] = [subscribersOf(base, message)[0], base.devices.find((d) => !subscribersOf(base, message).includes(d.id))!.id].map((name) => base.devices.find((d) => d.id === name)!);
const EXEC = 'ICD-BLK-200001';
const IN = `${EXEC}-P200001`;

const program = (): Project => ({
  ...base,
  blocks: [{ id: EXEC, name: 'exec', kind: 'parent', rateHz: arrives(signal.id) * 2, lrus: [lru.uid!], ports: [{ id: IN, name: 'value', place: 1, direction: 'in', type: { base: 'double', unit: signal.unit } }] }],
});

let store: ReturnType<typeof useProject>;
function Spy() { store = useProject(); return null; }
const open = (hash: string, project = program()) => {
  act(() => { window.location.hash = hash; window.dispatchEvent(new HashChangeEvent('hashchange')); });
  return render(<ProjectProvider initial={project}><Spy /><Shell /></ProjectProvider>);
};
const main = () => within(screen.getByRole('main'));
const choose = (box: HTMLElement, value: string) => fireEvent.change(box, { target: { value } });
const choice = (name: string | RegExp) => main().getByRole('combobox', { name }) as HTMLSelectElement;
const check = (name: string | RegExp) => main().getByRole('checkbox', { name }) as HTMLInputElement;
const port = () => store.project.blocks![0].ports[0];
const at = `#/blocks?item=${IN}`;

beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('the field of the binding', () => {
  it('binds the port in one step of Undo, and says the software variable', () => {
    open(at);
    choose(choice(`Signal at ${lru.id}`), `s:${signal.id}`);
    expect(port().icd).toMatchObject([{ signal: signal.id }]);
    expect(port().icd![0].lru).toBeUndefined();
    expect(store.edits).toBe(1);
    expect(main().getAllByText(new RegExp(`(Software variable|The variable) in ${lru.id}`)).length).toBeGreaterThan(0);
    choose(choice(`Signal at ${lru.id}`), '');
    expect(port().icd).toBeUndefined();
  });

  it('marks a rate change, and says how the newest value is read', () => {
    open(at);
    expect(main().queryByRole('checkbox', { name: /^Rate change/ })).toBeNull();
    choose(choice(`Signal at ${lru.id}`), `s:${signal.id}`);
    fireEvent.click(check(/^Rate change/));
    expect(port().rateChange).toBe(true);
    expect(main().getByText('yes, the newest value that arrived is read: hold')).toBeTruthy();
  });

  it('keeps the binding of an LRU that no longer runs the block, where it can be taken away', () => {
    open(at);
    choose(choice(`Signal at ${lru.id}`), `s:${signal.id}`);
    cleanup();
    const bound = store.project;
    open(`#/blocks?item=${EXEC}`, bound);
    fireEvent.click(main().getByRole('button', { name: `Take away ${lru.id}` }));
    choose(choice('Add an LRU'), other.uid!);
    expect(store.project.blocks![0].lrus).toEqual([other.uid]);
    expect(port().icd).toMatchObject([{ signal: signal.id }]);
  });

  it('says at the block which LRU is bound and does not run it', () => {
    const p = program();
    p.blocks![0].ports[0].icd = [{ id: `${IN}-B200001`, lru: lru.uid!, signal: signal.id }];
    open(`#/blocks?item=${EXEC}`, p);
    expect(main().queryByText(/is still bound at/)).toBeNull();
    fireEvent.click(main().getByRole('button', { name: `Take away ${lru.id}` }));
    expect(main().getByText(new RegExp(`^${lru.id} does not run it, and is still bound at value\\.`))).toBeTruthy();
    expect(port().icd).toHaveLength(1);
  });

  it('says what a root loses before it is moved into a parent, and after it is copied', () => {
    const p = program();
    p.blocks![0].ports[0].icd = [{ id: `${IN}-B200001`, signal: signal.id }];
    p.blocks!.push({ id: 'ICD-BLK-200008', name: 'above', kind: 'parent', ports: [] });
    open(`#/blocks?item=${EXEC}`, p);
    fireEvent.contextMenu(main().getByRole('button', { name: /^exec, parent block/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: /^Move to/ }));
    expect(main().getByText('Port exec.value loses what it is in the ICD.')).toBeTruthy();
    expect(main().getByText(`Block exec loses the LRU ${lru.id}.`)).toBeTruthy();
    expect(port().icd).toHaveLength(1);
    fireEvent.click(main().getByRole('button', { name: 'Cancel' }));
    fireEvent.contextMenu(main().getByRole('button', { name: /^exec, parent block/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Duplicate' }));
    expect(main().getByText(/The copy of port exec.value is not bound in the ICD/)).toBeTruthy();
    expect(main().getByText(/The copy of exec runs on no LRU/)).toBeTruthy();
    expect(store.project.blocks!.find((b) => b.id === EXEC)!.ports[0].icd).toHaveLength(1);
  });

  it('is not there for a block without LRUs, which says what to do', () => {
    const p = program();
    p.blocks![0].lrus = undefined;
    open(at, p);
    expect(main().queryByRole('combobox', { name: /^Signal at/ })).toBeNull();
    expect(main().getByText(/Say first which LRUs run block exec/)).toBeTruthy();
  });
});

describe('the top diagram', () => {
  const bound = (): Project => {
    const p = program();
    p.blocks![0].ports[0] = { ...p.blocks![0].ports[0], rateChange: true, icd: [{ id: `${IN}-B200001`, signal: signal.id }] };
    return p;
  };
  const diagram = () => main().getByRole('group', { name: /^Diagram/ });

  it('names the signal at the edge, with hold, and opens it', () => {
    open(`#/blocks?block=${EXEC}`, bound());
    expect(within(diagram()).getByRole('button', { name: `value, in port of exec, in the ICD ${signal.name}, hold` })).toBeTruthy();
    const link = [...diagram().querySelectorAll('.bk-icd a')].find((x) => x.textContent === signal.name)!;
    expect(link.getAttribute('tabindex')).toBe('-1');
    fireEvent.click(link);
    expect(currentRoute()).toMatchObject({ screen: 'signals', param: signal.id });
  });

  it('shows no name where nothing is bound', () => {
    open(`#/blocks?block=${EXEC}`);
    expect(diagram().querySelector('.bk-icd')).toBeNull();
  });
});
