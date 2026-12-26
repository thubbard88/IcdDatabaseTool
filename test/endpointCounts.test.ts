import { describe, expect, it } from 'vitest';
import { cellsOf, rowsOfLru, runOf } from '../src/webview/lib/bindings/cells';
import { columnOfTarget, type Column } from '../src/webview/lib/bindings/columns';
import { countText, endpointCounts, openInConfiguration } from '../src/webview/lib/bindings/counts';
import { addConfiguration, addTarget, changeTarget } from '../src/webview/lib/bindings/edit';
import { resolvedFor } from '../src/webview/lib/bindings/resolved';
import { pathRows } from '../src/webview/lib/bindings/rows';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';
import { fromFiles, toFiles } from './present';
import { named } from '../src/storage/names';

const FSW = 'ICD-TGT-0001';
const uid = (p: Project, name: string) => p.devices.find((d) => d.id === name)!.uid!;

/** The sample with SIL, a recorder, and a configuration that runs ADC-1 and FCC-A as SIL. */
function start() {
  const base = named(fromFiles(toFiles(sampleProject())));
  const sil = addTarget(base, { key: 'sil', name: 'SIL', kind: 'software', names: 'lru' });
  const fti = addTarget(sil.project!, { key: 'fti', name: 'Recorder', kind: 'observer', names: 'target' });
  const desktop = addConfiguration(fti.project!, { name: 'Desktop SIL', default: FSW, lrus: { [uid(base, 'ADC-1')]: sil.id!, [uid(base, 'FCC-A')]: sil.id!, [uid(base, 'EICAS')]: 'hardware', [uid(base, 'DCU')]: 'off' }, observers: [fti.id!] });
  return { p: desktop.project!, sil: sil.id!, fti: fti.id!, desktop: desktop.id! };
}
const name = (p: Project, target: string, device: string, signal: string, path: string, only = (_: number) => true) => {
  const c = columnOfTarget(p, target)!;
  return pathRows(p, device).filter((r) => r.signal.name === signal).filter((_, i) => only(i)).reduce((q, r) => c.write(q, r, c.fields[0].key, path).project!, p);
};
/** What the head of a column says on Signal bindings. */
function unbound(p: Project, device: string, c: Column, configuration?: string): number {
  const run = configuration === undefined ? undefined : runOf(resolvedFor(p, configuration), uid(p, device));
  if (!(run ? c.target === run.target : c.needed)) return 0;
  return [...cellsOf(p, device, rowsOfLru(p, device), [c], run).values()].filter(([x]) => x.state === 'needed').length;
}

describe('the variables of an endpoint, counted', () => {
  it('counts a signal that is sent once, and it is filled when each of its paths has a name', () => {
    const { p, sil, desktop } = start();
    const adc = (q: Project) => endpointCounts(q, sil, desktop).lrus.get(uid(q, 'ADC-1'))!;
    expect(adc(p)).toMatchObject({ name: 'ADC-1', unit: 'signals', total: 9, filled: 0, open: 9, openPaths: 13, variables: 0, noPath: 0, runs: 'here' });
    expect(countText(adc(p))).toBe('0 of 9 signals');
    const one = name(p, sil, 'ADC-1', '[Mach]', 'sil.mach', (i) => i === 0);
    expect(adc(one)).toMatchObject({ filled: 0, open: 9, openPaths: 12, variables: 1 });
    const both = name(p, sil, 'ADC-1', '[Mach]', 'sil.mach');
    expect(adc(both)).toMatchObject({ filled: 1, open: 8, openPaths: 11, variables: 1 });
    const apart = name(one, sil, 'ADC-1', '[Mach]', 'sil.mach_429', (i) => i === 1);
    expect(adc(apart)).toMatchObject({ filled: 1, open: 8, variables: 2 });
    expect(endpointCounts(both, sil, desktop).totals).toMatchObject({ filled: 1, variables: 1, lrus: 1 });
  });

  it('counts what is received in paths, and a signal that nothing carries apart', () => {
    const { p, desktop } = start();
    const at = (d: string, c?: string) => endpointCounts(p, FSW, c).lrus.get(uid(p, d))!;
    expect(at('EICAS')).toMatchObject({ unit: 'paths', total: 4, filled: 0, open: 4, noPath: 4, runs: 'none' });
    expect(countText(at('EICAS'))).toBe('0 of 4 paths');
    expect(at('EICAS', desktop)).toMatchObject({ total: 4, open: 0, runs: 'hardware' });
    expect(at('DCU', desktop)).toMatchObject({ open: 0, runs: 'off' });
    expect(at('ADC-1', desktop)).toMatchObject({ open: 0, runs: 'other' });
    expect(at('FCC-A').unit).toBe('both');
    expect(countText(at('FCC-A'))).toMatch(/^\d+ of \d+ signals sent and \d+ of \d+ paths received$/);
  });

  it('agrees with Signal bindings at every LRU, with and without a configuration', () => {
    const { p: base, sil, desktop } = start();
    const p = name(name(base, sil, 'ADC-1', '[Mach]', 'sil.mach', (i) => i === 0), sil, 'FCC-A', '[Mach]', 'in.mach');
    for (const target of [FSW, sil]) {
      for (const c of [undefined, desktop]) {
        const { lrus, totals } = endpointCounts(p, target, c);
        for (const x of lrus.values()) expect([x.name, target, c, x.openPaths]).toEqual([x.name, target, c, unbound(p, x.name, columnOfTarget(p, target)!, c)]);
        expect(totals.openPaths).toBe([...lrus.values()].reduce((n, x) => n + x.openPaths, 0));
      }
    }
    // Without a configuration only Flight software is open.
    expect(endpointCounts(p, sil).totals.open).toBe(0);
    const all = openInConfiguration(p, desktop);
    expect(all.open).toBe(endpointCounts(p, sil, desktop).totals.open + endpointCounts(p, FSW, desktop).totals.open);
    expect(all.lrus.get(uid(p, 'ADC-1'))).toBe(9);
  });

  it('never counts a recorder or a retired endpoint as open, and keeps their variables', () => {
    const { p, sil, fti, desktop } = start();
    const recorded = name(p, fti, 'ADC-1', '[Air Data Valid]', 'ADV');
    expect(endpointCounts(recorded, fti, desktop)).toMatchObject({ totals: { open: 0, openPaths: 0, variables: 1, lrus: 1 } });
    expect(endpointCounts(recorded, fti, desktop).lrus.get(uid(p, 'ADC-1'))!.runs).toBe('here');
    const retired = changeTarget(name(p, sil, 'ADC-1', '[Mach]', 'sil.mach'), sil, { retired: true }).project!;
    expect(endpointCounts(retired, sil, desktop).totals).toMatchObject({ open: 0, variables: 1 });
  });

  it('is worked out once for each version of the project', () => {
    const { p, sil, desktop } = start();
    expect(endpointCounts(p, sil, desktop)).toBe(endpointCounts(p, sil, desktop));
    expect(endpointCounts(p, 'ICD-TGT-999999').lrus.size).toBe(0);
  });
});
