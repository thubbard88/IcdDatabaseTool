import { describe, expect, it } from 'vitest';
import { objectIndex, type Entry } from '../src/webview/lib/objectIndex';
import { sidebarTree, type Node } from '../src/extension/sidebarTree';
import { stored } from '../src/storage/names';
import { emptyProject } from '../src/webview/model/empty';
import { missingParts } from '../src/webview/lib/targets';
import { rename } from '../src/webview/lib/rename';
import { projectRequirements } from '../src/webview/lib/requirements';
import type { ScreenId } from '../src/webview/lib/checks';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';
import { largeProject } from './largeProject';

const p = sampleProject();
const index = objectIndex(p);
const first = (text: string, i = index) => i.search(text).shown[0];
const of = (kind: Entry['kind'], i = index) => i.search('', Infinity).shown.filter((e) => e.kind === kind);

describe('the object index', () => {
  it('holds every record that has a place', () => {
    expect(of('Signal').map((e) => e.id)).toEqual(p.signals.map((s) => s.id));
    expect(of('Message')).toHaveLength(p.messages.length);
    expect(of('Device').map((e) => e.name)).toEqual(p.devices.map((d) => d.id));
    expect(of('Bus').map((e) => e.name)).toEqual(p.buses.map((b) => b.name));
    expect(of('Frame').map((e) => e.id)).toEqual(p.realizations.flatMap((r) => r.frames.map((f) => f.id)));
    expect(of('Port').length).toBeGreaterThanOrEqual(p.devices.flatMap((d) => d.ports).length);
    expect(of('Discrete')).toHaveLength(p.discreteLinks.flatMap((l) => l.discretes).length);
    expect(of('Requirement').length).toBeGreaterThan(0);
    expect(objectIndex(emptyProject()).size).toBe(0);
  });

  it('leads each entry to a place that exists, and to an item that the side bar has', () => {
    const ids = new Set<string>();
    const walk = (nodes: Node[]) => nodes.forEach((n) => { ids.add(n.id); walk(n.children?.() ?? []); });
    walk(sidebarTree(p));
    for (const e of index.search('', Infinity).shown) {
      if (e.place.screen !== 'software') expect(missingParts(p, { ...e.place, screen: e.place.screen as ScreenId }), e.key).toEqual([]);
      expect(ids.has(e.node!), `${e.key} ${e.node}`).toBe(true);
      expect(index.get(e.key), e.key).toMatchObject({ kind: e.kind, id: e.id });
    }
  });

  it('finds a record by ID, by the end of its ID, by name and by where it is', () => {
    expect(first('ICD-MSG-0142')).toMatchObject({ kind: 'Message', name: 'AirData_Status' });
    expect(first('icd-sig-0613').name).toBe('[Mach]');
    expect(first('mach').id).toBe('ICD-SIG-0613');
    expect(first('CAN-A')).toMatchObject({ kind: 'Bus', place: { screen: 'buses', param: 'CAN-A' } });
    const frames = index.search('can-a airdata_status frame').shown;
    expect(frames[0]).toMatchObject({ kind: 'Frame', id: 'ICD-PHY-0301-F1', place: { screen: 'messages', param: 'ICD-MSG-0142', target: { realization: 'ICD-PHY-0301', frame: 'ICD-PHY-0301-F1' } } });
    expect(index.search('no such thing')).toEqual({ shown: [], total: 0 });
  });

  it('puts the record itself before what only belongs to it', () => {
    const found = index.search('AirData_Status');
    expect(found.shown[0]).toMatchObject({ kind: 'Message' });
    expect(found.shown.slice(1).some((e) => e.kind === 'Signal' && e.parent.includes('AirData_Status'))).toBe(true);
  });

  it('tells records with one name apart by ID and parent', () => {
    const twin: Project = { ...p, signals: [...p.signals, { ...p.signals.find((s) => s.name === '[Mach]')!, id: 'ICD-SIG-9999' }] };
    const [a, b] = objectIndex(twin).search('[Mach]').shown;
    expect([a.name, b.name]).toEqual(['[Mach]', '[Mach]']);
    expect([a.id, b.id]).toEqual(['ICD-SIG-0613', 'ICD-SIG-9999']);
    expect(a.parent).toContain('AirData_Status');
    expect(b.parent).toBe('In no message');
  });

  it('opens neither of two records that share an ID', () => {
    const two = objectIndex({ ...p, signals: [...p.signals, { ...p.signals[0], name: '[Other]' }] });
    expect(two.get(`signal:${p.signals[0].id}`)).toBe('shared');
  });

  it('finds a renamed device and bus under the same key, and under the new name only', () => {
    const adc = first('ADC-1');
    const after = objectIndex(rename(rename(p, 'devices', 'ADC-1', 'ADC-X'), 'buses', 'CAN-A', 'CAN-X'));
    expect(after.get(adc.key)).toMatchObject({ name: 'ADC-X', place: { screen: 'devices', param: 'ADC-X' } });
    expect(after.get(first('CAN-A').key)).toMatchObject({ name: 'CAN-X' });
    expect(after.search('ADC-1').shown.filter((e) => e.kind === 'Device')).toEqual([]);
  });

  it('reads a project in stored form, as the extension holds it, the same way', () => {
    const strip = (es: Entry[]) => es.map(({ key, name, place }) => ({ key, name, place }));
    expect(strip(objectIndex(stored(p)).search('', Infinity).shown)).toEqual(strip(index.search('', Infinity).shown));
  });

  it('finds every generated requirement by its ID, on its signal, with the ID it has in the whole project', () => {
    const all = projectRequirements(p);
    expect(all.length).toBeGreaterThan(50);
    for (const r of all) expect(first(r.id)).toMatchObject({ kind: 'Requirement', id: r.id, place: { screen: 'requirements', param: r.signalId, target: { requirement: r.id } } });
    const { key } = first('HLR-0611-020');
    expect(index.get(key)).toMatchObject({ id: 'HLR-0611-020' });
    expect(objectIndex({ ...p, signals: p.signals.filter((s) => s.id !== 'ICD-SIG-0611') }).get(key)).toBeUndefined();
  });

  it('writes requirements for the signals named, and says when it needs one', () => {
    expect(index.search('hlr calibrated airspeed').shown.map((e) => e.id)).toContain('HLR-0611-020');
    expect(index.search('hlr').partial).toBe(true);
    expect(index.search('hlr-0611').partial).toBeUndefined();
  });

  it('gives a limited list with the full count, and stays quick with 10,000 signals', () => {
    const big = largeProject(556);
    expect(big.signals.length).toBeGreaterThan(10_000);
    const at = performance.now();
    const i = objectIndex(big);
    const built = performance.now() - at;
    const texts = ['', 'm', 'ma', 'mach', 'airdata status', 'ICD-SIG-5550611', 'zzzz', 'hlr airspeed', 'LLR-5550611'];
    const times = texts.map((t) => { const from = performance.now(); i.search(t); return performance.now() - from; });
    expect(i.search('mach')).toMatchObject({ total: 556 });
    expect(i.search('mach').shown).toHaveLength(50);
    expect(i.search('').shown).toHaveLength(50);
    // About 30 ms and 25 ms on a laptop: wide margins, so that only another order of growth fails.
    expect(built).toBeLessThan(1500);
    expect(Math.max(...times)).toBeLessThan(400);
  });
});
