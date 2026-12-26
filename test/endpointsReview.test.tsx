import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { named } from '../src/storage/names';
import { Shell } from '../src/webview/App';
import { valueOf } from '../src/webview/lib/bindings/bound';
import { addBindings, addTarget, changeTarget, removeTarget } from '../src/webview/lib/bindings/edit';
import { addEndpoints, copyPlan, startSources, variablesShown } from '../src/webview/lib/bindings/endpoints';
import { pathRows } from '../src/webview/lib/bindings/rows';
import { navigate } from '../src/webview/lib/router';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project, SignalBinding, Target } from '../src/webview/model/types';
import { fromFiles, toFiles } from './present';

/** Found in the review of issue #373, package P2: copies that lost names without a word, and where the focus goes. */

const FSW = 'ICD-TGT-0001';
const [HEALTHY, CONTROL] = ['ICD-DSC-0001', 'ICD-DSC-0002'];
const FCCA = 'ICD-DEV-0004';
const sample = () => named(fromFiles(toFiles(sampleProject())));
const of = (p: Project, id: string) => p.signalBindings?.filter((b) => b.target === id) ?? [];
function having(p: Project, name: string, how: Partial<Target> = {}): { p: Project; id: string } {
  const r = addTarget(p, { name, key: name.toLowerCase(), kind: 'software', names: 'lru', ...how });
  return { p: r.project!, id: r.id! };
}
const at = (p: Project, target: string, lru: string, row: number, path: string, more: Partial<SignalBinding> = {}) => {
  const r = pathRows(p, lru)[row];
  return { target, ...valueOf(p, r), frameId: r.path!.frameId, port: r.path!.port, path, ...more };
};
const discrete = (target: string, discreteId: string, path: string, more: Partial<SignalBinding> = {}) => ({ target, device: FCCA, discreteId, path, ...more }) as Omit<SignalBinding, 'id'>;
const withAll = (p: Project, list: Omit<SignalBinding, 'id'>[]) => {
  const r = addBindings(p, list);
  expect(r.refused).toBeUndefined();
  return r.project;
};
/** Every name of the source is copied, or is in one of the numbers that say what is left out. */
const accounted = (p: Project, from: string) => {
  const { names, noPath, several } = copyPlan(p, from, 'lru');
  return names.length + noPath + several;
};

describe('a copy says what it leaves out', () => {
  it('counts the name of a discrete that is set aside', () => {
    const { p, id } = having(sample(), 'HIL');
    const q = withAll(p, [discrete(id, HEALTHY, 'ok'), discrete(id, CONTROL, 'gone')]);
    const cut = { ...q, discreteLinks: q.discreteLinks.map((l) => ({ ...l, discretes: l.discretes.filter((d) => d.id !== CONTROL) })) };
    expect(copyPlan(cut, id, 'lru')).toMatchObject({ names: [{ path: 'ok' }], noPath: 1, several: 0 });
    expect(startSources(cut).find((s) => s.id === id)!.count).toBe(2);
  });

  it('does not copy two names of one discrete, as after a Git merge', () => {
    const { p, id } = having(sample(), 'HIL');
    const q = withAll(p, [discrete(id, HEALTHY, 'mine'), discrete(id, HEALTHY, 'theirs')]);
    expect(copyPlan(q, id, 'lru')).toMatchObject({ names: [], several: 2 });
    expect(accounted(q, id)).toBe(2);
  });

  it('counts every name of a path that has two, in Flight software too', () => {
    const { p, id } = having(sample(), 'SIL');
    const q = withAll(p, [at(p, id, 'ADC-1', 0, 'mine'), at(p, id, 'ADC-1', 0, 'theirs'), at(p, id, 'ADC-1', 1, 'one')]);
    expect(accounted(q, id)).toBe(3);
    const row = pathRows(p, 'FCC-A').find((r) => r.mapping?.variable)!;
    const m = row.mapping!;
    const here = { ...m, frameId: row.path!.frameId, port: row.path!.port, subscriptionId: row.path!.subscriptionId };
    const twice = { ...p, mappings: [...p.mappings.filter((x) => x !== m), here, { ...here, variable: 'theirs' }] };
    const plan = copyPlan(twice, FSW, 'lru');
    expect(accounted(twice, FSW)).toBe(twice.mappings.filter((x) => x.variable).length);
    expect(plan.several).toBe(2);
    expect(plan.names.some((x) => x.path === 'theirs')).toBe(false);
  });

  it('gives a recorder that starts from a recorder how each channel is recorded, and its other names', () => {
    const { p, id } = having(sample(), 'Rec', { kind: 'observer', names: 'target' });
    const says = { point: 'variable', sample: { rateHz: 5 }, optional: true, alternates: ['OLD'] } as const;
    const q = withAll(p, [at(p, id, 'ADC-1', 0, 'CAS', { ...says, alternates: ['OLD'] })]);
    const r = addEndpoints(q, [{ name: 'Second', key: 'second', how: 'recorder', from: id }, { name: 'SIL', key: 'sil', how: 'lru', from: id }]);
    expect(of(r.project!, r.ids![0])).toMatchObject([{ path: 'CAS', ...says }]);
    const [sil] = of(r.project!, r.ids![1]);
    expect(sil).toMatchObject({ path: 'CAS' });
    expect([sil.point, sil.sample, sil.optional, sil.alternates]).toEqual([undefined, undefined, undefined, undefined]);
  });

  it('makes as many as it says, for every source and every way to run', () => {
    let { p, id } = having(sample(), 'HIL');
    p = withAll(p, [discrete(id, HEALTHY, 'a'), at(p, id, 'ADC-1', 0, 'a'), at(p, id, 'FCC-A', 0, 'b')]);
    for (const s of startSources(p)) for (const how of ['lru', 'target', 'recorder'] as const) {
      const r = addEndpoints(p, [{ name: 'New', key: 'new', how, from: s.id }]);
      expect(of(r.project!, r.ids![0]).length, `${s.name} ${how}`).toBe(copyPlan(p, s.id, how).names.length);
    }
  });
});

describe('an endpoint that is retired, or holds what no page shows', () => {
  it('is not deleted with a name that is set aside, of a discrete, or in a configuration, and its key stays taken', () => {
    const { p, id } = having(sample(), 'HIL');
    const lone = withAll(p, [discrete(id, 'ICD-DSC-999999', 'x')]);
    expect(removeTarget(lone, id).refused).toMatch(/a signal binding/);
    expect(variablesShown(lone, id)).toMatchObject({ count: 0, kept: 1 });
    const used: Project = { ...p, configurations: [{ id: 'ICD-CFG-100000', name: 'Desk', default: 'off', lrus: {}, observers: [id] }] };
    expect(removeTarget(used, id).refused).toMatch(/Desk/);
    const retired = changeTarget(p, id, { retired: true }).project!;
    expect(addEndpoints(retired, [{ name: 'X', key: 'HIL', how: 'lru' }]).refused).toBeTruthy();
  });

  it('says beside its variables how many are on no path', () => {
    const { p, id } = having(sample(), 'HIL');
    const q = withAll(p, [at(p, id, 'ADC-1', 0, 'a'), discrete(id, 'ICD-DSC-999999', 'x')]);
    expect(variablesShown(q, id)).toEqual({ count: 1, lrus: 1, kept: 1 });
  });
});

let now: Project;
function Spy() { now = useProject().project; return null; }
const open = (p: Project, hash = '#/endpoints') => {
  window.location.hash = hash;
  return render(<ProjectProvider initial={p}><Spy /><Shell /></ProjectProvider>);
};
const button = (name: string | RegExp) => screen.getByRole('button', { name });
/** As a person does it: the button has the focus. */
const press = (name: string | RegExp) => { const b = button(name); act(() => b.focus()); fireEvent.click(b); };
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });
afterEach(cleanup);

describe('by keyboard', () => {
  it('goes into the form, back to the button after Close and after adding, and never to nothing', () => {
    open(sample());
    press('+ Add endpoint…');
    expect(document.activeElement).toBe(screen.getByRole('region', { name: 'Add software endpoints' }));
    press('Close');
    expect(document.activeElement).toBe(button('+ Add endpoint…'));
    press('+ Add endpoint…');
    press('+ SIL');
    press('+ HIL');
    press('Remove new endpoint 1');
    expect(document.activeElement).toBe(button('Remove new endpoint 1'));
    press('Remove new endpoint 1');
    expect(document.activeElement).toBe(screen.getByLabelText('Or a name of your own'));
    press('+ SIL');
    press('Add 1 endpoint and show it');
    expect(document.activeElement).toBe(button('+ Add endpoint…'));
  });

  it('keeps the focus on the row that is moved, also to the end of the list', () => {
    open(having(sample(), 'SIL').p);
    press('Move SIL earlier');
    expect(document.activeElement).toBe(button('Move SIL earlier'));
    press('Move SIL earlier');
    expect(document.activeElement).toBe(button('Move SIL later'));
  });

  it('is at the title of the list after Delete', () => {
    const { p, id } = having(sample(), 'SIL');
    open(p, `#/endpoints/${id}`);
    press('Details of SIL');
    press('Delete');
    expect(now.targets).toBeUndefined();
    expect(document.activeElement?.textContent).toBe('Software endpoints');
  });
});

describe('on the page', () => {
  it('says at the key that it is used, by a retired one and by one that is built in too', () => {
    const { p, id } = having(sample(), 'HIL');
    open(changeTarget(p, id, { retired: true }).project!);
    press('+ Add endpoint…');
    press('+ Iron bird');
    const key = screen.getByLabelText('Key of new endpoint 1');
    for (const taken of ['Hil', 'FSW', 'sim']) {
      fireEvent.change(key, { target: { value: taken } });
      expect(key.closest('td')!.querySelector('[role=alert]')!.textContent).toBe(`The key ${taken} is used already.`);
      expect(key.getAttribute('aria-invalid')).toBe('true');
    }
    expect(screen.getByLabelText('Name of new endpoint 1').getAttribute('aria-invalid')).toBeNull();
  });

  it('does not drop a name that is typed and not on the list yet', () => {
    open(sample());
    press('+ Add endpoint…');
    press('+ SIL');
    fireEvent.change(screen.getByLabelText('Or a name of your own'), { target: { value: 'Bench 7' } });
    expect((button('Add 1 endpoint and show it') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Bench 7 is not on the list yet/)).toBeTruthy();
    press('Put on the list');
    press('Add 2 endpoints and show them');
    expect(now.targets!.map((t) => t.name).sort()).toEqual(['Bench 7', 'SIL']);
  });

  it('says that a common one is retired, and which configuration still runs one', () => {
    const { p, id } = having(sample(), 'HIL');
    open({ ...p, configurations: [{ id: 'ICD-CFG-100000', name: 'Desk', default: id, lrus: {} }] }, `#/endpoints/${id}`);
    press('Details of HIL');
    press('Retire');
    expect(screen.getByText(/Desk still uses it/)).toBeTruthy();
    act(() => navigate('endpoints'));
    press('+ Add endpoint…');
    expect(within(screen.getByRole('group', { name: 'Common ones' })).getByRole('button', { name: /HIL is retired/ })).toBeTruthy();
  });

  it('says the names that are on no path, in the list and at Retire', () => {
    const { p, id } = having(sample(), 'HIL');
    open(withAll(p, [at(p, id, 'ADC-1', 0, 'a'), discrete(id, 'ICD-DSC-999999', 'x')]));
    expect(document.querySelector(`[data-endpoint="${id}"]`)!.textContent).toContain('1 at 1 LRU1 without a path or set aside');
    act(() => navigate('endpoints', id));
    press('Details of HIL');
    expect(button('Retire, keeps 2 variables')).toBeTruthy();
  });
});
