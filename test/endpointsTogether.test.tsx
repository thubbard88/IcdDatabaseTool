import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { run } from '../src/cli/run';
import { named } from '../src/storage/names';
import { Shell } from '../src/webview/App';
import { cellReader, rowsOfLru } from '../src/webview/lib/bindings/cells';
import { columnOfTarget } from '../src/webview/lib/bindings/columns';
import { endpointCounts, openInConfiguration } from '../src/webview/lib/bindings/counts';
import { addConfiguration, changeTarget } from '../src/webview/lib/bindings/edit';
import { addEndpoints, type How } from '../src/webview/lib/bindings/endpoints';
import { writeNames } from '../src/webview/lib/bindings/entry';
import { connectionPlan } from '../src/webview/lib/bindings/plan/build';
import { pathRows } from '../src/webview/lib/bindings/rows';
import { designSum } from '../src/webview/lib/commits';
import { removeDevice } from '../src/webview/lib/deviceEdit';
import { deleteSignal } from '../src/webview/lib/editSignal';
import { rename } from '../src/webview/lib/rename';
import { navigate } from '../src/webview/lib/router';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { folderOf } from './cliFolder';
import { manyDevices } from './largeProject';
import { fromFiles, toFiles } from './present';

/* Issue #373, all of it together: the same number everywhere, the case of one user from start to end, and what is lost on the way. */

let store: ReturnType<typeof useProject>;
function Watch() { store = useProject(); return null; }
let faults: ReturnType<typeof vi.spyOn>;
beforeEach(() => { window.location.hash = ''; localStorage.clear(); sessionStorage.clear(); faults = vi.spyOn(console, 'error'); });
// Two siblings with one key, or a tag in a place where it cannot be, are such a fault.
afterEach(() => { const said = faults.mock.calls.map((x: unknown[]) => String(x[0])).filter((x: string) => /key|validateDOMNesting|cannot (be|contain)/.test(x)); faults.mockRestore(); cleanup(); expect(said).toEqual([]); });

const reopened = (p: Project) => named(fromFiles(toFiles(p)));
const uid = (p: Project, name: string) => p.devices.find((d) => d.id === name)!.uid ?? name;
const show = (p: Project, hash: string) => { window.location.hash = hash; return render(<ProjectProvider initial={p}><Watch /><Shell /></ProjectProvider>); };
const go = (...to: Parameters<typeof navigate>) => act(() => navigate(...to));
const press = (el: HTMLElement) => act(() => { el.focus(); fireEvent.click(el); });
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const type = (el: HTMLElement, value: string) => act(() => { fireEvent.change(el, { target: { value } }); });
const enter = (value: string) => { const box = document.activeElement as HTMLInputElement; type(box, value); act(() => { fireEvent.keyDown(box, { key: 'Enter' }); }); };
const pick = (label: string, text: string) => { const s = screen.getByLabelText<HTMLSelectElement>(label); type(s, [...s.options].find((o) => o.textContent === text)!.value); };
/** Everything but what is kept beside the ICD: signals, revisions, approvals, history, all. */
const icd = ({ targets: _t, signalBindings: _b, configurations: _c, ...rest }: Project) => JSON.stringify(rest);

/** Five endpoints, some names, and two configurations. */
function start(base: Project) {
  const p = reopened(base);
  const made = addEndpoints(p, ([['SIL', 'sil', 'lru'], ['SIL, whole aircraft', 'sil_all', 'target'], ['HIL', 'hil', 'target'], ['Iron bird', 'ib', 'lru'], ['Recorder', 'fti', 'recorder']] as [string, string, How][]).map(([name, key, how]) => ({ name, key, how })));
  const [sil, whole, hil, ib, fti] = made.ids!;
  const [first, second] = p.devices.filter((d) => pathRows(p, d.id).some((r) => r.path)).map((d) => d.id);
  let q = addConfiguration(made.project!, { name: 'Desktop', default: sil, lrus: { [uid(p, second)]: whole }, observers: [fti] }).project!;
  q = addConfiguration(q, { name: 'Rig', default: 'hardware', lrus: { [uid(p, first)]: hil } }).project!;
  // One path of each third signal, so that some signals that are sent twice are named by half.
  for (const [t, d] of [[sil, first], [whole, second], [hil, first], [fti, first]]) {
    pathRows(q, d).filter((r, i) => r.path && i % 3 === 0).forEach((r, i) => { q = writeNames(q, [r], columnOfTarget(q, t)!, 'path', `n${i}`, true).project ?? q; });
  }
  return { p: q, sil, whole, hil, ib, fti, first, second };
}

describe('one number everywhere', () => {
  it.each([['the sample', sampleProject], ['sixty LRUs', () => manyDevices(60, 12, 90)]] as [string, () => Project][])('agrees between the counts, the resolver, the plan and the command line for %s', async (_, make) => {
    const { p } = start(make());
    const folder = folderOf(p);
    try {
      for (const c of p.configurations!) {
        const { open, lrus } = openInConfiguration(p, c.id);
                let paths = 0;
        for (const d of p.devices) {
          const as = c.lrus[uid(p, d.id)] ?? c.default;
          const column = columnOfTarget(p, as);
          if (!column) continue;
          const cellOf = cellReader(p, [column], c.id);
          // What Signal bindings counts at the head of a column.
          const unbound = rowsOfLru(p, d.id).filter((r) => cellOf(r, column).state === 'needed').length;
          const own = endpointCounts(p, as, c.id).lrus.get(uid(p, d.id))!;
          expect(own.openPaths, d.id).toBe(unbound);
          expect(own.open).toBe(lrus.get(uid(p, d.id)));
          paths += own.openPaths;
        }
        // The names of the first LRU can be all that a rig asks for.
        if (c.name === 'Desktop') expect(open).toBeGreaterThan(0);
        const { plan } = connectionPlan(p, c.id);
        expect(plan.diagnostics.filter((d) => d.code === 'unbound')).toHaveLength(paths);
        const said = JSON.parse((await run(['connections', folder, '--configuration', c.name, '--out', join(folder, '..', `${c.id}.json`), '--replace', '--json'])).stdout);
        // A discrete without a name is a warning, a signal an error.
        expect([...said.errors, ...said.warnings].filter((e: { code: string }) => e.code === 'unbound')).toHaveLength(paths);
        rmSync(join(folder, '..', `${c.id}.json`), { force: true });
      }
    } finally { rmSync(folder, { recursive: true, force: true }); }
  });

  it('is on the page of the LRU, the list, the page of the endpoint and Signal bindings', () => {
    const { p, sil, first } = start(sampleProject());
    const [desktop] = p.configurations!;
    const own = endpointCounts(p, sil, desktop.id).lrus.get(uid(p, first))!;
    const all = endpointCounts(p, sil, desktop.id).totals;
    expect(own.openPaths).toBeGreaterThan(own.open);
    show(p, `#/devices/${uid(p, first)}`);
    pick('Configuration', 'Desktop');
    const panel = document.getElementById('lru-variables')!;
    expect(panel.querySelector('.ep-counts')!.textContent).toContain(`SIL: ${own.filled} of ${own.total} signals have a variable. ${own.open} are open.`);
    // The line says it, so the head of the column does not say it again.
    expect(panel.querySelector(`[data-head="${columnOfTarget(p, sil)!.key}"] .ep-of`)!.textContent).toBe('');
    expect(panel.querySelector('.ep-in')!.textContent).toContain(`${first}: ${own.open} signals open. Whole aircraft: ${openInConfiguration(p, desktop.id).open} open.`);
    go('endpoints');
    expect(document.querySelector(`[data-endpoint="${sil}"]`)!.textContent).toContain(`${all.open} in Desktop`);
    go('endpoints', sil);
    expect(document.querySelector('.ep-what')!.textContent).toContain(`${all.open} signals are open in Desktop.`);
    go('software', first);
    const unbound = [...document.querySelectorAll('.bd-count')].map((x) => x.textContent);
    expect(unbound).toContain(`${own.openPaths} unbound, ${own.open} to name`);
  });
});

describe('from the first endpoint to the exported plan', () => {
  it('names one signal in five endpoints, changes no ICD, survives saving, and goes back act by act', () => {
    const s = sampleProject();
    const sent = s.signals.find((x) => x.name === '[Air Data Valid]')!.id;
    // It goes out on both buses, in a label of its own.
    const p = reopened({ ...s, realizations: s.realizations.map((x) => (x.id === 'ICD-PHY-0302' ? { ...x, frames: [...x.frames, { id: 'ICD-PHY-0302-F5', label: '270', address: '0270', rateHz: 25, signalIds: [sent] }] } : x)) });
    const before = [icd(p), designSum(p)];
    show(p, `#/devices/${uid(p, 'ADC-1')}`);
    /** The projects after each act, to be gone back through with Undo. */
    const acts: Project[] = [store.project];
    const did = () => { expect(store.project).not.toBe(acts.at(-1)); acts.push(store.project); expect([icd(store.project), designSum(store.project)]).toEqual(before); };

    press(button('+ Add endpoint…'));
    for (const name of ['+ SIL', '+ SIL, whole aircraft', '+ HIL', '+ Iron bird', '+ Recorder']) press(within(screen.getByRole('group', { name: 'Common ones' })).getByRole('button', { name }));
    press(button(/^Add 5 endpoints/));
    did();
    const made = store.project.targets!;
    expect(made).toHaveLength(5);

    for (const [i, t] of made.entries()) {
      go('endpoints', t.id, { device: uid(p, 'ADC-1') });
      press(button(`+ Add variable, ${t.name} for [Air Data Valid]`));
      enter(`v${i}.valid`);
      did();
      // A recorder has a channel for each path, and a program one variable for both.
      if (t.kind === 'observer') { press(button(/^\+ Add variable, Recorder for \[Air Data Valid\] by A429/)); enter(`v${i}.valid_429`); } else press(button(new RegExp(`^Use v${i}\\.valid here too`)));
      did();
    }
    expect(store.project.signalBindings).toHaveLength(10);

    const sil = made.find((t) => t.name === 'SIL')!;
    act(() => store.update((q) => addConfiguration(q, { name: 'Desk', default: 'hardware', lrus: { [uid(q, 'ADC-1')]: sil.id } }).project!));
    did();
    const again = reopened(store.project);
    const plan = connectionPlan(again, again.configurations![0].id).plan;
    const valid = again.signals.find((s) => s.name === '[Air Data Valid]')!;
    expect(pathRows(again, 'ADC-1').filter((r) => r.signal.id === valid.id)).toHaveLength(2);
    expect(plan.variables.map((v) => v.path)).toEqual([`v${made.indexOf(sil)}.valid`, `v${made.indexOf(sil)}.valid`]);
    expect([again.targets, again.signalBindings, again.configurations]).toEqual([store.project.targets, store.project.signalBindings, store.project.configurations]);

    for (const was of acts.slice(0, -1).reverse()) { act(() => store.undo()); expect(store.project).toEqual(was); }
    expect(store.dirty).toBe(false);
  });
});

describe('with every fold open', () => {
  it('has one key for each sibling on the page of an LRU and of an endpoint', () => {
    const { p, sil, whole, hil, ib, fti, first, second } = start(sampleProject());
    const unfold = () => {
      for (let i = 0; i < 40; i += 1) {
        const b = [...document.querySelectorAll<HTMLElement>('main [aria-expanded="false"], #lru-variables [aria-expanded="false"]')].find((x) => !x.dataset.seen && !(x as HTMLButtonElement).disabled);
        if (!b) break;
        b.dataset.seen = 'yes';
        press(b);
      }
      document.querySelectorAll('details').forEach((x) => act(() => { x.open = true; fireEvent(x, new Event('toggle')); }));
    };
    show(p, `#/devices/${uid(p, first)}`);
    for (const lru of [first, second]) { go('devices', uid(p, lru)); unfold(); expect(document.getElementById('lru-variables')).toBeTruthy(); }
    for (const t of [sil, whole, hil, ib, fti, 'ICD-TGT-0001']) for (const by of ['LRU', 'Message', 'None']) {
      go('endpoints', t);
      pick('Group by', by);
      unfold();
    }
  });
});

describe('what changes while it is looked at', () => {
  const at = () => start(sampleProject());

  it('can be read and not changed where the project was made by a newer version', () => {
    // As it is read: what the newer version made is left on the disk, and is not in the project.
    const { targets: _t, signalBindings: _b, configurations: _c, ...rest } = at().p;
    show({ ...rest, integrationNewer: 99 }, `#/devices/${uid(rest, 'ADC-1')}`);
    const panel = within(document.getElementById('lru-variables')!);
    expect(panel.getByText(/made by a newer version of ICD Workbench/)).toBeTruthy();
    expect(panel.queryByRole('button', { name: '+ Add endpoint…' })).toBeNull();
    // Flight software is in the ICD, and can be named.
    expect(panel.getAllByRole('button', { name: /Flight software for/ }).length).toBeGreaterThan(0);
    go('endpoints');
    expect((button('+ Add endpoint…') as HTMLButtonElement).disabled).toBe(true);
  });

  it('follows an LRU that is renamed, and goes on without one that is taken out and without a signal', () => {
    const { p, sil, first } = at();
    const id = uid(p, first);
    show(p, `#/devices/${id}`);
    act(() => store.update((q) => rename(q, 'devices', first, 'RENAMED')));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('RENAMED');
    act(() => store.undo());
    const gone = p.signalBindings!.find((b) => b.target === sil)!.signalId!;
    go('endpoints', sil);
    act(() => store.update((q) => deleteSignal(q, gone)));
    expect(document.querySelector('.ep-what')).toBeTruthy();
    // No name goes with the signal: it is set aside.
    expect(store.project.signalBindings).toHaveLength(p.signalBindings!.length);
    act(() => store.update((q) => removeDevice(q, first)));
    expect(document.querySelector('.ep-what')).toBeTruthy();
  });

  it('takes a retired endpoint off the page of the LRU, and has it back with its names', () => {
    const { p, sil, first } = at();
    show(p, `#/devices/${uid(p, first)}`);
    const heads = () => [...document.querySelectorAll('#lru-variables [data-head]')].map((x) => x.querySelector('a')!.textContent);
    expect(heads()).toContain('SIL');
    act(() => store.update((q) => changeTarget(q, sil, { retired: true }).project!));
    expect(heads()).not.toContain('SIL');
    act(() => store.undo());
    expect(heads()).toContain('SIL');
    expect(store.project.signalBindings).toEqual(p.signalBindings);
  });
});

describe('two places to type one name', () => {
  it('keeps what was typed in the table for Signal bindings', () => {
    const { p, first } = start(sampleProject());
    show(p, `#/devices/${uid(p, first)}`);
    press(screen.getAllByRole('button', { name: /^\+ Add variable, SIL for/ })[0]);
    type(document.activeElement as HTMLElement, 'half typed');
    go('software', first);
    expect(document.body.textContent).toContain('half typed');
  });

  it('asks before names that were typed or pasted in Fill many go, on every way out of it', () => {
    const { p, first } = start(sampleProject());
    show(p, `#/devices/${uid(p, first)}`);
    const pasted = () => screen.queryByLabelText<HTMLTextAreaElement>(/^Names, one on each line/)?.value;
    const kept = (leave: () => void) => {
      leave();
      const ask = screen.getByRole('alertdialog');
      expect(ask.textContent).toContain('“Fill many” is not applied and would be lost');
      press(within(ask).getByRole('button', { name: 'Keep editing' }));
      expect(pasted()).toBe('one\ntwo');
    };
    press(button('Fill many…'));
    press(button('A pasted column'));
    type(screen.getByLabelText(/^Names, one on each line/), 'one\ntwo');
    kept(() => press(button('Fill many…')));
    kept(() => press(button('A pattern')));
    kept(() => go('software', first));
    press(button(/^Apply/));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    go('software', first);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Signal bindings');
  });
});
