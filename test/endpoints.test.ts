import { describe, expect, it } from 'vitest';
import { named } from '../src/storage/names';
import { designSum } from '../src/webview/lib/commits';
import { allTargets } from '../src/webview/lib/bindings/data';
import { addBinding, addTarget, changeTarget } from '../src/webview/lib/bindings/edit';
import { valueOf } from '../src/webview/lib/bindings/bound';
import {
  addEndpoints, COMMON_ENDPOINTS, copyPlan, howOf, keyFor, listedEndpoints, movedInList, problemsOf, runsIn, startSources, variablesOf, type NewEndpoint,
} from '../src/webview/lib/bindings/endpoints';
import { pathRows } from '../src/webview/lib/bindings/rows';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';
import { fromFiles, toFiles } from './present';

/** Saved once, so that the ports have their IDs. */
const sample = () => named(fromFiles(toFiles(sampleProject())));
const [FSW, SIM] = ['ICD-TGT-0001', 'ICD-TGT-0002'];
const one = (name: string, how: NewEndpoint['how'] = 'lru', from?: string): NewEndpoint => ({ name, key: keyFor(name, []), how, from });
const of = (p: Project, id: string) => p.signalBindings?.filter((b) => b.target === id) ?? [];

describe('keys', () => {
  it('is made from the name, of letters, digits and _, and is not one that is taken', () => {
    expect(keyFor('SIL, whole aircraft', [])).toBe('sil_whole_aircraft');
    expect(keyFor('Iron bird', [])).toBe('iron_bird');
    expect(keyFor('Établi № 2', [])).toBe('etabli_no_2');
    expect(keyFor('SIL', ['fsw', 'sil', 'SIL_2'])).toBe('sil_3');
    expect(keyFor(' — ', [])).toBe('endpoint');
  });
  it('says why a name or a key cannot be used, also twice in one list', () => {
    const p = addTarget(sample(), { name: 'HIL', key: 'hil', kind: 'software', names: 'target' }).project!;
    expect(problemsOf(p, [one('HIL'), { name: 'Bench', key: 'FSW', how: 'lru' }, { name: 'A', key: 'a b', how: 'lru' }, one('SIL'), one('SIL'), one(' ')]).map(Boolean)).toEqual([true, true, true, false, true, true]);
  });
});

describe('adding endpoints', () => {
  it('has the common ones, each with how it runs', () => {
    expect(COMMON_ENDPOINTS.map((x) => `${x.name}:${x.how}`)).toEqual(['SIL:lru', 'SIL, whole aircraft:target', 'HIL:target', 'Iron bird:lru', 'Integration bench:target', 'Recorder:recorder']);
  });

  it('adds several in one edit, and copies names, types and units without changing the design or the source', () => {
    const p = sample();
    const sum = designSum(p);
    const r = addEndpoints(p, [one('SIL', 'lru', FSW), one('Bench', 'lru', SIM), one('HIL', 'target')]);
    const next = r.project!;
    const [sil, bench, hil] = r.ids!;
    expect(designSum(next)).toBe(sum);
    expect(next.mappings).toBe(p.mappings);
    expect(allTargets(next).filter((t) => r.ids!.includes(t.id)).map((t) => [t.name, t.key, howOf(t)])).toEqual([['SIL', 'sil', 'lru'], ['Bench', 'bench', 'lru'], ['HIL', 'hil', 'target']]);
    const fsw = startSources(p).find((x) => x.id === FSW)!;
    expect(of(next, sil).length).toBe(copyPlan(p, FSW, 'lru').names.length);
    expect(of(next, sil).length + copyPlan(p, FSW, 'lru').noPath).toBe(fsw.count);
    expect(of(next, sil).length).toBeGreaterThan(4);
    expect(of(next, sil).some((b) => b.type)).toBe(true);
    expect(of(next, sil).every((b) => b.frameId && b.requirement === undefined)).toBe(true);
    expect(of(next, bench).length).toBe(copyPlan(p, SIM, 'lru').names.length);
    expect(of(next, hil)).toEqual([]);
    // What was copied is read as the names of the new endpoint.
    expect(startSources(next).find((x) => x.id === sil)!.count).toBe(of(next, sil).length);
  });

  it('leaves out a name used in two LRUs where one program holds all, and a recorder uses a name once', () => {
    let p = addTarget(sample(), { name: 'SIL', key: 'sil', kind: 'software', names: 'lru' }).project!;
    const sil = p.targets![0].id;
    const add = (lru: string, at: number, path: string) => {
      const row = pathRows(p, lru)[at];
      p = addBinding(p, { target: sil, ...valueOf(p, row), frameId: row.path!.frameId, port: row.path!.port, path, type: 'float32', unit: 'kt' }).project!;
    };
    add('ADC-1', 0, 'own');
    add('ADC-1', 1, 'both');
    add('FCC-A', 0, 'both');
    expect(copyPlan(p, sil, 'lru')).toMatchObject({ twice: 0 });
    expect(copyPlan(p, sil, 'target')).toMatchObject({ twice: 2 });
    expect(copyPlan(p, sil, 'target').names.map((x) => x.path)).toEqual(['own']);
    const r = addEndpoints(p, [one('Whole', 'target', sil), one('Rec', 'recorder', sil)]);
    expect(of(r.project!, r.ids![0])).toMatchObject([{ path: 'own', type: 'float32', unit: 'kt' }]);
    expect(of(r.project!, r.ids![1])).toMatchObject([{ path: 'own', point: 'wire', sample: 'update' }]);
  });

  it('leaves out and counts a name with no path', () => {
    const p = sample();
    const m = p.mappings.find((x) => x.variable)!;
    const lost = { ...p, mappings: [...p.mappings, { ...m, variable: 'lost.one', frameId: 'gone', port: undefined, subscriptionId: undefined }] };
    expect(copyPlan(lost, FSW, 'lru').noPath).toBe(copyPlan(p, FSW, 'lru').noPath + 1);
    expect(copyPlan(lost, FSW, 'lru').names.some((x) => x.path === 'lost.one')).toBe(false);
  });

  it('adds nothing where one of them cannot be added', () => {
    expect(addEndpoints(sample(), [one('SIL'), one('SIL')]).refused).toBe('Another endpoint has the key sil.');
  });
});

describe('the list of endpoints', () => {
  it('counts variables and LRUs, keeps a retired one, and moves past what it leaves out', () => {
    let p: Project = { ...sample(), mappings: sample().mappings.map(({ simulation: _s, ...m }) => m) };
    const r = addEndpoints(p, [one('SIL', 'lru', FSW)]);
    p = r.project!;
    const sil = r.ids![0];
    expect(listedEndpoints(p).map((t) => t.id)).toEqual([FSW, sil]);
    const had = variablesOf(p).get(sil)!;
    expect(had.count).toBe(of(p, sil).length);
    expect(had.lrus).toBeGreaterThan(0);
    p = changeTarget(p, sil, { retired: true }).project!;
    expect(listedEndpoints(p)).toHaveLength(2);
    expect(variablesOf(p).get(sil)).toEqual(had);
    p = movedInList(p, sil, -1).project!;
    expect(listedEndpoints(p).map((t) => t.id)).toEqual([sil, FSW]);
  });

  it('says in which configurations one runs', () => {
    const p: Project = { ...sample(), configurations: [{ id: 'ICD-CFG-100000', name: 'Desk', default: 'off', lrus: { 'ICD-DEV-0001': FSW } }] };
    expect(runsIn(p, FSW).map((c) => c.name)).toEqual(['Desk']);
    expect(runsIn(p, SIM)).toEqual([]);
  });
});
