import { describe, expect, it } from 'vitest';
import { cellReader, rowsOfLru } from '../src/webview/lib/bindings/cells';
import { columnOfTarget, columnsOf } from '../src/webview/lib/bindings/columns';
import { endpointCountAt, endpointCounts, openInConfiguration } from '../src/webview/lib/bindings/counts';
import { BUILT_IN_TARGETS } from '../src/webview/lib/bindings/data';
import { discreteRows } from '../src/webview/lib/bindings/discretes';
import { addConfiguration, addTarget, changeBinding, setSymbolList } from '../src/webview/lib/bindings/edit';
import { endpointRows, listStanding } from '../src/webview/lib/bindings/endpointPage';
import { resolve } from '../src/webview/lib/bindings/resolve';
import { withDiscreteName } from '../src/webview/lib/discreteVariables';
import { sampleProject } from '../src/webview/model/sample';
import type { ListedSymbol, Project } from '../src/webview/model/types';
import { made, seeded } from './integrationFixture';

/* The variables of discretes (#338) together with lists of names (#339) and with every count of open variables. */

const [FSW, SIM] = BUILT_IN_TARGETS.map((t) => t.id);
const NAMES = [['FCC-A', 'dout.healthy'], ['FCC-B', 'din.healthy']] as const;

/** One discrete that FCC-A sets and FCC-B reads, named for Flight software, Simulation, a SIL and a recorder. */
function start() {
  const sil = made(addTarget(sampleProject(), { key: 'sil', name: 'SIL', kind: 'software', names: 'lru' }, seeded()));
  const fti = made(addTarget(sil.project, { key: 'fti', name: 'Recorder', kind: 'observer', names: 'target' }, seeded(100)));
  let p = fti.project;
  const healthy = discreteRows(p, 'FCC-A').find((r) => r.discrete.name === '[Channel A Healthy]')!.discrete.id;
  const rowAt = (device: string) => discreteRows(p, device).find((r) => r.discrete.id === healthy)!;
  for (const [device, name] of NAMES) {
    p = withDiscreteName(p, device, healthy, { variable: name, simulation: name });
    p = columnOfTarget(p, sil.id)!.write(p, rowAt(device), 'path', name).project!;
  }
  p = columnOfTarget(p, fti.id)!.write(p, rowAt('FCC-A'), 'path', 'REC').project!;
  const conf = (name: string, target: string, n: number) => { const c = made(addConfiguration(p, { name, default: target, lrus: {}, observers: [fti.id] }, seeded(n))); p = c.project; return c.id; };
  const runs = { [FSW]: conf('Flight', FSW, 500), [SIM]: conf('Sim', SIM, 700), [sil.id]: conf('SIL', sil.id, 900) };
  return { p, sil: sil.id, fti: fti.id, runs, healthy };
}
const withList = (p: Project, id: string, symbols: ListedSymbol[]) => made(setSymbolList(p, { id, file: 'build.csv', read: '2026-01-02', symbols })).project;

describe('the name of a discrete against a list of names', () => {
  const { p, sil, fti, runs, healthy } = start();
  const cell = (q: Project, target: string, device: string, config?: string) => cellReader(q, [columnOfTarget(q, target)!], config)(discreteRows(q, device).find((r) => r.discrete.id === healthy)!, columnOfTarget(q, target)!);

  it.each([['Flight software', FSW], ['Simulation', SIM], ['a SIL', sil]])('is judged for %s in the cell, the page and the resolver', (_name, target) => {
    const q = withList(p, target, [{ name: 'other' }, { name: 'din.healthy', access: 'read' }]);
    for (const config of [undefined, runs[target]]) {
      expect(cell(q, target, 'FCC-A', config)).toMatchObject({ state: 'problem', note: 'not in the list of names' });
      expect(cell(q, target, 'FCC-B', config).say).toContain('read-only');
    }
    const found = resolve(q, q, runs[target]).diagnostics.filter((d) => d.discrete === healthy && d.name);
    expect(found.map((d) => `${d.code} ${d.name} ${d.level}`).sort()).toEqual(['name-not-listed dout.healthy warning', 'name-read-only din.healthy warning']);
    const [all, listed] = [listStanding(q, columnOfTarget(q, target)!, q.symbolLists![0]), listStanding(q, columnOfTarget(q, target)!, { ...q.symbolLists![0], symbols: NAMES.map(([, name]) => ({ name })) })];
    expect([all.found, all.readOnly, listed.found, listed.missing]).toEqual([1, 1, 2, all.variables - 2]);
  });

  it('is judged for a recorder, which only reads and may have an earlier name in the list', () => {
    const q = withList(p, fti, [{ name: 'REC_OLD', access: 'read' }]);
    const said = (x: Project) => resolve(x, x, runs[FSW]).diagnostics.filter((d) => d.discrete === healthy && d.target === fti && d.name).map((d) => [d.code, d.level, d.observer]);
    expect(said(q)).toEqual([['name-not-listed', 'warning', true]]);
    expect(cell(q, fti, 'FCC-A').note).toBe('not in the list of names');
    const id = q.signalBindings!.find((b) => b.path === 'REC')!.id;
    const old = changeBinding(q, id, { alternates: ['REC_OLD'] }).project!;
    expect(said(old)).toEqual([]);
    expect(cell(old, fti, 'FCC-A').note).not.toBe('not in the list of names');
  });
});

it('every count of open variables is the same, at each LRU and for each endpoint, with and without a configuration', () => {
  const { p, runs } = start();
  let open = 0;
  for (const config of [undefined, ...Object.values(runs)]) {
    for (const c of columnsOf(p)) {
      const cellOf = cellReader(p, columnsOf(p), config);
      const totals = endpointCounts(p, c.target, config).totals;
      let [onGrid, onPage] = [0, 0];
      for (const d of p.devices) {
        // What the head of the column on Signal bindings counts, and what the page of the LRU says.
        const needed = rowsOfLru(p, d.id).filter((r) => cellOf(r, c).state === 'needed').length;
        expect([c.name, d.id, endpointCountAt(p, c.target, d.uid ?? d.id, config)!.openPaths]).toEqual([c.name, d.id, needed]);
        onGrid += needed;
      }
      // The page of the endpoint.
      for (const { row } of endpointRows(p, c)) onPage += row.rows.filter((r) => cellOf(r, c).state === 'needed').length;
      expect([c.name, onGrid, onPage]).toEqual([c.name, totals.openPaths, totals.openPaths]);
      open += onGrid;
      if (config && runs[c.target] === config) expect(openInConfiguration(p, config).open).toBe(totals.open);
    }
  }
  expect(open).toBeGreaterThan(20);
});
