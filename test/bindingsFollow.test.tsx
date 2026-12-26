import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { named } from '../src/storage/names';
import { fromFiles, toFiles } from './present';
import { Shell } from '../src/webview/App';
import { lruGuide } from '../src/webview/lib/addLruSession';
import { endDraft } from '../src/webview/lib/addSignalSession';
import { addBinding, addTarget } from '../src/webview/lib/bindings/edit';
import { asideOf, bindingEffect, carried, setAside, valuesOf, variablesAside } from '../src/webview/lib/bindings/follow';
import { handOver, unsubscribe } from '../src/webview/lib/designEdits';
import { addToMessage } from '../src/webview/lib/editMessage';
import { replaceSignal, formOf } from '../src/webview/lib/editSignal';
import { discardChanges, pendingChanges } from '../src/webview/lib/changes';
import { changeId } from '../src/webview/lib/diff';
import { saveType } from '../src/webview/lib/interfaces';
import { replaceGuide } from '../src/webview/lib/replaceLruSession';
import { navigate } from '../src/webview/lib/router';
import { sampleProject } from '../src/webview/model/sample';
import { redundantExample } from '../src/webview/model/sampleRedundant';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { DeviceType, PortType, Project } from '../src/webview/model/types';
import { hardware } from './addSignalFixture';
import { made, seeded } from './integrationFixture';

/* Issue #284: signal bindings follow edits of the design. They are carried along or set aside, never deleted. */

let now: ReturnType<typeof useProject>;
const Grab = () => { now = useProject(); return null; };
const open = (p: Project, at: Parameters<typeof navigate>[0], param?: string) => {
  act(() => navigate(at, param));
  return render(<ProjectProvider initial={p}><Grab /><Shell /></ProjectProvider>);
};
const go = (at: Parameters<typeof navigate>[0], param?: string) => act(() => navigate(at, param));
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const aside = () => screen.getByRole('region', { name: 'Set aside' });
const text = () => document.body.textContent!;
const bindings = () => now.project.signalBindings!;
const COUNTS = (n: number) => `${n * 2} signal bindings in 2 endpoints will be set aside: Bench HIL ${n}, Desktop SIL ${n}. They are kept.`;

const endAll = () => { endDraft(); lruGuide.end(); replaceGuide.end(); };
beforeEach(() => { endAll(); vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); window.location.hash = ''; });
afterEach(() => { cleanup(); endAll(); vi.restoreAllMocks(); });

/** The sample as it is opened from a folder, with its records. */
const sample = () => named(fromFiles(toFiles(sampleProject())));
const uid = (p: Project, name: string) => { const d = p.devices.find((x) => x.id === name)!; return d.uid ?? d.id; };
/** Bench HIL and Desktop SIL, each with a binding for every value of these LRUs that `of` picks. */
function bound(p: Project, lrus: string[], of: (signal: string) => boolean = () => true): Project {
  const n = seeded();
  const hil = made(addTarget(p, { key: 'hil', name: 'Bench HIL', kind: 'software', names: 'target' }, n));
  const sil = made(addTarget(hil.project, { key: 'sil', name: 'Desktop SIL', kind: 'software', names: 'target' }, n));
  let q = sil.project;
  for (const [t, key] of [[hil.id, 'hil'], [sil.id, 'sil']]) {
    for (const lru of lrus) {
      [...valuesOf(q, uid(q, lru)).values()].filter((v) => of(v.row.signal.name)).forEach((v, i) => {
        q = made(addBinding(q, { target: t, device: v.device, signalId: v.signalId, ...(v.subscriptionId ? { subscriptionId: v.subscriptionId } : {}), path: `${key}.${lru}.${i}` }, n)).project;
      });
    }
  }
  return q;
}

describe('deleting a signal', () => {
  const NAME = '[Spare Probe]';
  const project = () => {
    const base = sample();
    const signal = { ...base.signals[0], id: 'ICD-SIG-0999', name: NAME };
    const p = addToMessage({ ...base, signals: [...base.signals, signal] }, 'ICD-MSG-0142', signal.id);
    return bound(p, ['ADC-1', 'FCC-A'], (s) => s === NAME);
  };

  it('counts them in the previews, lists them, and Undo attaches them again', () => {
    const p = project();
    const before = p.signalBindings;
    expect(before).toHaveLength(4);
    open(p, 'messages', 'ICD-MSG-0142');
    press('Change signals');
    press(`Take ${NAME} out`);
    expect(text()).toContain(COUNTS(2));
    press('Confirm');
    expect(text()).toContain('4 signal bindings were set aside. Show');
    go('signals', 'ICD-SIG-0999');
    press('Delete signal');
    expect(text()).toContain('4 signal bindings in 2 endpoints are for this signal and will be set aside: Bench HIL 2, Desktop SIL 2. They are kept.');
    press('Confirm deletion');
    fireEvent.click(screen.getByRole('link', { name: 'Show' }));
    expect(within(aside()).getByRole('heading', { name: 'The signal is gone (4)' })).toBeTruthy();
    // Nothing of the integration data is touched: the same records, to the letter.
    expect(bindings()).toBe(before);
    act(() => now.undo());
    act(() => now.undo());
    expect(setAside(now.project)).toEqual([]);
    expect(screen.queryByRole('region', { name: 'Set aside' })).toBeNull();
    expect(text()).not.toContain('were set aside');
    expect(now.project.signalBindings).toBe(before);
  });
});

describe('deleting a frame', () => {
  it('says which names it sets aside, keeps them with their path, and Undo attaches them again', () => {
    const p = bound(sample(), ['ADC-1', 'FCC-A']);
    const before = p.signalBindings;
    open(p, 'messages', 'ICD-MSG-0142');
    const frames = () => now.project.realizations.filter((r) => r.messageId === 'ICD-MSG-0142').length;
    const had = frames();
    const said: string[] = [];
    for (let i = 0; i < had; i += 1) {
      press(/^Take off /);
      said.push(screen.getByRole('alertdialog').textContent!);
      press(/^(Confirm removal|Remove frame)$/);
    }
    expect(frames()).toBe(0);
    // The names are as they were, and each says its path now, or that it waits for one: a frame that comes later takes none of them.
    expect(bindings()!.map(({ frameId: _f, port: _p, unassigned: _u, ...b }) => b)).toEqual(before);
    const ofMessage = p.messages.find((m) => m.id === 'ICD-MSG-0142')!.signalIds;
    expect(bindings()!.filter((b) => ofMessage.includes(b.signalId)).every((b) => b.frameId !== undefined || b.unassigned)).toBe(true);
    // Whatever had a path is set aside, and it was said before, with the number.
    const lost = setAside(now.project).filter((x) => x.reason === 'frame-gone');
    expect(lost.length).toBeGreaterThan(0);
    expect(said.join(' ')).toMatch(/\d+ signal bindings in 2 endpoints will be set aside: .*They are kept\./);
    go('software', 'FCC-A');
    expect(aside().textContent).toContain(`The frame is gone, or no longer carries the signal (${lost.length + variablesAside(now.project).filter((x) => x.reason === 'frame-gone').length})`);
    for (let i = 0; i < had; i += 1) act(() => now.undo());
    expect(now.project).toBe(p);
    expect(setAside(now.project)).toEqual([]);
  });
});

const can = (id: string): PortType => ({ id, protocol: 'CAN', variant: 'CAN 2.0B', direction: 'Bidirectional', rates: [250_000, 500_000] });
const NEXT: DeviceType = { id: 'ICD-LRU-0090', name: 'ADC mark two', ports: [can('X1'), can('X2'), { id: 'OUT-7', protocol: 'ARINC 429', direction: 'Transmit', rates: [100_000] }] };

describe('replacing an LRU', () => {
  it('carries the bindings to the new one, and the review says so', () => {
    const p = bound(saveType(hardware(), NEXT), ['ADC-1']);
    const n = p.signalBindings!.length / 2;
    expect(n).toBeGreaterThan(0);
    open(p, 'devices', 'ADC-1');
    press('Replace ADC-1');
    type('Replacement hardware', NEXT.id); fireEvent.click(screen.getByRole('radio', { name: /a new LRU takes its place/ })); type('Name of the new LRU', 'ADC-9');
    press('Continue'); press('Continue');
    type('New port for CAN1 on CAN-A', 'X1'); type('New port for CAN2 on CAN-B', 'X2');
    press('Continue');
    fireEvent.click(screen.getByRole('checkbox', { name: /I have looked these values/ })); press('Continue to review');
    expect(text()).toContain(`${n * 2} signal bindings in 2 endpoints go along to the new place: Bench HIL ${n}, Desktop SIL ${n}.`);
    const box = screen.queryByRole('checkbox', { name: /^Apply with th/ }); if (box) fireEvent.click(box);
    press('Apply to working copy');
    const now9 = uid(now.project, 'ADC-9');
    expect(bindings().map((b) => b.device)).toEqual(bindings().map(() => now9));
    expect(bindings().map((b) => [b.id, b.path])).toEqual(p.signalBindings!.map((b) => [b.id, b.path]));
    expect(setAside(now.project)).toEqual([]);
    act(() => now.undo());
    expect(now.project.signalBindings).toBe(p.signalBindings);
  });

  it('counts them in the preview when the replacement is discarded, and moves all back at once', () => {
    const before = bound(saveType(hardware(), NEXT), ['ADC-1']);
    // All that is there is committed, so that the replacement is all that is pending.
    const p = { ...before, committed: { ...before, signalBindings: undefined, targets: undefined } as unknown as Project['committed'] };
    const n = p.signalBindings!.length / 2;
    open(p, 'devices', 'ADC-1');
    press('Replace ADC-1');
    type('Replacement hardware', NEXT.id); fireEvent.click(screen.getByRole('radio', { name: /a new LRU takes its place/ })); type('Name of the new LRU', 'ADC-9');
    press('Continue'); press('Continue');
    type('New port for CAN1 on CAN-A', 'X1'); type('New port for CAN2 on CAN-B', 'X2');
    press('Continue');
    fireEvent.click(screen.getByRole('checkbox', { name: /I have looked these values/ })); press('Continue to review');
    const box = screen.queryByRole('checkbox', { name: /^Apply with th/ }); if (box) fireEvent.click(box);
    press('Apply to working copy');
    go('changes');
    press('Discard selected');
    expect(screen.getByRole('alertdialog', { name: 'Confirm discard' }).textContent).toContain(COUNTS(n));
    fireEvent.click(within(screen.getByRole('alertdialog', { name: 'Confirm discard' })).getByRole('button', { name: 'Confirm discard' }));
    go('software', 'ADC-1');
    expect(within(aside()).getByRole('heading', { name: new RegExp(`^The LRU ADC-9 \\(ICD-DEV-\\d+\\) is gone \\(${n * 2}\\)$`) })).toBeTruthy();
    const select = within(aside()).getByLabelText('Move to another LRU') as HTMLSelectElement;
    expect(select.options[1].textContent).toBe(`ADC-1: ${n * 2} of ${n * 2}`);
    fireEvent.change(select, { target: { value: uid(now.project, 'ADC-1') } });
    press(`Move ${n * 2}`);
    expect(setAside(now.project)).toEqual([]);
    expect(bindings().map((b) => [b.id, b.device, b.path])).toEqual(p.signalBindings!.map((b) => [b.id, b.device, b.path]));
  });

  it('carries received values and the entries of configurations with it', () => {
    const p = bound(sample(), ['FCC-A']);
    const [old, next] = [uid(p, 'FCC-A'), 'ICD-DEV-9999'];
    const configured = { ...p, configurations: [{ id: 'ICD-CFG-000001', name: 'Bench', default: 'off', lrus: { [old]: 'hardware' } }] };
    const q = handOver({ ...configured, devices: configured.devices.map((d) => ((d.uid ?? d.id) === old ? { ...d, uid: next } : d)) }, old, next);
    expect(q.signalBindings!.some((b) => b.subscriptionId?.endsWith('-9999'))).toBe(true);
    expect(setAside(q)).toEqual([]);
    expect(q.configurations![0].lrus).toEqual({ [next]: 'hardware' });
  });
});

/** A source can be chosen only where it arrives (#311), and Air data 1 takes it at CAN1 only. */
const wired = (p: Project): Project => ({ ...p, devices: p.devices.map((d) => (d.id === 'FCC-1' ? { ...d, ports: d.ports.map((x) => (x.name === 'CAN1' ? { ...x, bus: 'CAN-C' } : x)) } : d)) });

describe('giving an input another source', () => {
  it('sets the names aside, says so before it is done, and moves none by itself', () => {
    const p = wired(bound(redundantExample(), ['FCC-1', 'FCC-2']));
    const mine = () => bindings().filter((b) => b.device === uid(now.project, 'FCC-1')).map((b) => `${b.path} ${b.subscriptionId}`);
    open(p, 'devices', 'FCC-1');
    const before = mine();
    expect(before).toHaveLength(6);
    press(/^Change source of Air data 1/);
    const select = screen.getByLabelText(/^Source for /) as HTMLSelectElement;
    fireEvent.change(select, { target: { value: [...select.options].find((o) => o.value)!.value } });
    expect(text()).toContain(COUNTS(3));
    expect(text()).toMatch(/3 software variables will be set aside: air_1\.\S+ of FCC-1, .* and air_1\.\S+ of FCC-1\. They are kept\./);
    press('Use this source');
    expect(mine()).toEqual(before);
    const aside = setAside(now.project);
    // The new source arrives, so there is a path to move to. Nothing is moved without being asked.
    expect(aside.map((x) => [x.reason, x.to.length])).toEqual(before.map(() => ['source-gone', 1]));
    act(() => now.undo());
    expect(setAside(now.project)).toEqual([]);
  });

  it('that takes a source off counts at once, and says afterwards how many it set aside', () => {
    open(bound(redundantExample(), ['FCC-1', 'FCC-2']), 'devices', 'FCC-1');
    fireEvent.click(screen.getAllByRole('button', { name: /^Take .* off$/ })[0]);
    expect(setAside(now.project)).toHaveLength(6);
    expect(text()).toMatch(/3 [a-z ]+ were set aside: /);
    expect(text()).toMatch(/3 software variables were set aside: air_1\.\S+ of FCC-1, .*\. They are kept\./);
    expect(screen.getByRole('link', { name: 'Set aside' })).toBeTruthy();
    act(() => now.undo());
    expect(screen.queryByRole('link', { name: 'Set aside' })).toBeNull();
  });
});

describe('a subscription that is removed', () => {
  it('sets its bindings aside, also when nobody previewed it, and attaches nothing to another source', () => {
    const p = bound(redundantExample(), ['FCC-2']);
    // FCC-2 reads Air data from two. One ends by files that were edited outside the workbench.
    const [first] = p.records!.subscriptions.filter((s) => s.device === uid(p, 'FCC-2'));
    const q = unsubscribe(p, [{ messageId: first.messageId, device: 'FCC-2' }]);
    expect(q.signalBindings).toBe(p.signalBindings);
    const gone = setAside(q);
    expect(gone).toHaveLength(6);
    expect(gone.every((x) => x.binding.subscriptionId === first.id && (x.reason === 'taken'))).toBe(true);
    open(q, 'software', 'FCC-2');
    expect(within(aside()).getByRole('heading', { name: `Another name is in its place (${6 + variablesAside(q).length})` })).toBeTruthy();
  });

  it('offers the other source by name, and chooses none', () => {
    const p = bound(redundantExample(), ['FCC-2']);
    const [first, second] = p.records!.subscriptions.filter((s) => s.device === uid(p, 'FCC-2'));
    const only = { ...p, signalBindings: p.signalBindings!.filter((b) => b.subscriptionId === first.id) };
    const q = unsubscribe(only, [{ messageId: first.messageId, device: 'FCC-2' }]);
    expect(new Set(setAside(q).map((x) => x.reason))).toEqual(new Set(['source-gone']));
    open(q, 'software', 'FCC-2');
    expect(bindings().every((b) => b.subscriptionId === first.id)).toBe(true);
    fireEvent.click(within(aside()).getAllByRole('button', { name: /^Use the one from ADC-/ })[0]);
    expect(bindings().filter((b) => b.subscriptionId === second.id)).toHaveLength(1);
    expect(setAside(now.project)).toHaveLength(5);
  });

  it('swaps the two where another binding is in its place', () => {
    const p = bound(redundantExample(), ['FCC-2']);
    const [first] = p.records!.subscriptions.filter((s) => s.device === uid(p, 'FCC-2'));
    const q = unsubscribe(p, [{ messageId: first.messageId, device: 'FCC-2' }]);
    open(q, 'software', 'FCC-2');
    const [x] = setAside(q);
    const other = x.occupied[0].by;
    expect(within(aside()).getByText(`Another binding is in its place: ${other.path}`)).toBeTruthy();
    fireEvent.click(within(aside()).getAllByRole('button', { name: new RegExp(`^Use this one instead of ${other.path}:`) })[0]);
    expect(bindings().find((b) => b.id === x.binding.id)!.subscriptionId).toBe(other.subscriptionId);
    expect(bindings().find((b) => b.id === other.id)!.subscriptionId).toBe(first.id);
    act(() => now.undo());
    expect(now.project.signalBindings).toBe(p.signalBindings);
  });

  it('does not move a binding onto one that is there, when the source of an input changes', () => {
    const p = bound(redundantExample(), ['FCC-1']);
    const b = p.signalBindings![0];
    const left = { ...b, id: 'ICD-BND-000001', subscriptionId: 'ICD-SUB-9999-0004', path: 'left.over' };
    const q = carried({ ...p, signalBindings: [...p.signalBindings!, left] }, { subscriptions: new Map([[b.subscriptionId!, left.subscriptionId]]) });
    expect(q.signalBindings!.find((x) => x.id === b.id)!.subscriptionId).toBe(b.subscriptionId);
  });
});

describe('a replaced signal', () => {
  const project = () => {
    const p = bound(sample(), ['ADC-1', 'FCC-A'], (s) => s === '[Calibrated Airspeed]');
    const s = p.signals.find((x) => x.name === '[Calibrated Airspeed]')!;
    return { p, q: replaceSignal(p, s.id, { ...formOf(s), unit: 'm/s' }, 'ICD-SIG-0998') };
  };

  it('sets the bindings aside and moves them all to the successor, which Undo takes back', () => {
    const { p, q } = project();
    const n = p.signalBindings!.length;
    expect(bindingEffect(p, q)).toEqual([COUNTS(n / 2)]);
    expect(q.signalBindings).toBe(p.signalBindings);
    open(q, 'software', 'ADC-1');
    press(`Move all ${n} to [Calibrated Airspeed]`);
    expect(within(screen.getByRole('alertdialog')).getByRole('heading').textContent).toBe(`Move ${n} signal bindings to [Calibrated Airspeed]?`);
    press(`Move ${n}`);
    expect(setAside(now.project)).toEqual([]);
    expect(bindings().map((b) => [b.id, b.signalId])).toEqual(p.signalBindings!.map((b) => [b.id, 'ICD-SIG-0998']));
    expect(now.edits).toBe(1);
    act(() => now.undo());
    expect(now.project.signalBindings).toBe(p.signalBindings);
  });

  it('asks once before it removes many', () => {
    const { q } = project();
    const n = q.signalBindings!.length;
    open(q, 'software', 'ADC-1');
    press(`Remove all ${n}`);
    expect(bindings()).toHaveLength(n);
    press(`Remove ${n}`);
    expect(now.project.signalBindings).toBeUndefined();
    act(() => now.undo());
    expect(now.project.signalBindings).toBe(q.signalBindings);
  });
});

describe('a deleted LRU', () => {
  it('counts them in the preview, and moves them all to another LRU', () => {
    const p = bound(redundantExample(), ['FCC-2']);
    open(p, 'devices', 'FCC-2');
    press(/^Delete (LRU|FCC-2)/);
    expect(text()).toContain(COUNTS(6));
    press('Confirm delete');
    // Each says the path it had.
    expect(bindings()!.map(({ frameId: _f, port: _p, ...b }) => b)).toEqual(p.signalBindings);
    expect(bindings()!.every((b) => b.frameId !== undefined)).toBe(true);
    const deleted = bindings();
    go('software');
    expect(within(aside()).getByRole('heading', { name: /^The LRU FCC-2 \(ICD-DEV-\d+\) is gone \(12\)$/ })).toBeTruthy();
    // FCC-3 reads from one of the two sources that FCC-2 read from.
    const select = within(aside()).getByLabelText('Move to another LRU') as HTMLSelectElement;
    expect(select.value).toBe('');
    const offered = [...select.options].slice(1).map((o) => o.textContent);
    expect(offered[0]).toBe('FCC-1: 6 of 12');
    fireEvent.change(select, { target: { value: uid(now.project, 'FCC-3') } });
    expect(text()).toContain('6 of 12 find their value on FCC-3. 6 stay set aside.');
    press('Move 6');
    expect(setAside(now.project)).toHaveLength(6);
    act(() => now.undo());
    expect(now.project.signalBindings).toBe(deleted);
    act(() => now.undo());
    expect(now.project.signalBindings).toBe(p.signalBindings);
  });
});

describe('a discard', () => {
  it('that takes a change of source back carries the bindings, and its preview counts what it sets aside', () => {
    const p = bound(redundantExample(), ['FCC-1']);
    const committed = { ...p, committed: { ...p, signalBindings: undefined } as unknown as Project['committed'] };
    expect(pendingChanges(committed)).toEqual([]);
    const q = unsubscribe(committed, [{ messageId: p.records!.subscriptions.find((s) => s.device === uid(p, 'FCC-1'))!.messageId, device: 'FCC-1' }]);
    const back = discardChanges(q, pendingChanges(q).map(changeId));
    expect(setAside(back)).toEqual([]);
    expect(back.signalBindings).toBe(p.signalBindings);
  });
});

describe('a retired target', () => {
  it('keeps its bindings hidden', () => {
    const p = bound(sample(), ['FCC-A']);
    const q = { ...p, targets: p.targets!.map((t) => ({ ...t, retired: true as const })), devices: p.devices.filter((d) => d.id !== 'FCC-A') };
    expect(setAside(q)).toEqual([]);
    expect(asideOf(q, q.signalBindings![0])!.reason).toBe('lru-gone');
  });
});
