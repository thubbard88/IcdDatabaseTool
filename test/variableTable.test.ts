import { describe, expect, it } from 'vitest';
import { cellReader, cellsOf, rowsOfLru, runOf } from '../src/webview/lib/bindings/cells';
import { columnOfTarget, columnsOf, FLIGHT_SOFTWARE } from '../src/webview/lib/bindings/columns';
import { standingAt } from '../src/webview/lib/bindings/configurations';
import { endpointCounts } from '../src/webview/lib/bindings/counts';
import { addConfiguration, addTarget } from '../src/webview/lib/bindings/edit';
import { copyNameTo, usableHere, writeNames } from '../src/webview/lib/bindings/entry';
import { softwareType } from '../src/webview/lib/bindings/namePattern';
import { resolvedFor } from '../src/webview/lib/bindings/resolved';
import { groupSays, missingSays, tableGroups } from '../src/webview/lib/bindings/table';
import { sampleProject } from '../src/webview/model/sample';
import type { Project, Signal } from '../src/webview/model/types';
import { named } from '../src/storage/names';
import { largeProject } from './largeProject';
import { twoPaths } from './lruFirstFixture';
import { fromFiles, toFiles } from './present';

/* The rows of the table of software variables, and what an entry in one writes (issue 373, B3 and A2). */

const reopened = (p: Project) => named(fromFiles(toFiles(p)));
const uid = (p: Project, name: string) => p.devices.find((d) => d.id === name)!.uid!;
function start(base = sampleProject()) {
  const p = reopened(base);
  const sil = addTarget(p, { key: 'sil', name: 'SIL', kind: 'software', names: 'lru' });
  const fti = addTarget(sil.project!, { key: 'fti', name: 'Recorder', kind: 'observer', names: 'target' });
  return { p: fti.project!, sil: sil.id!, fti: fti.id! };
}
const rowOf = (p: Project, device: string, signal: string, ...targets: string[]) =>
  tableGroups(p, device, targets.map((t) => columnOfTarget(p, t)!)).flatMap((g) => g.rows).find((r) => 'signal' in r.rows[0] && r.rows[0].signal!.name === signal)!;

describe('the rows of the table', () => {
  it('hold every path once, by message, for every LRU', () => {
    for (const { p } of [start(), start(twoPaths())]) for (const d of p.devices) {
      const groups = tableGroups(p, d.id, columnsOf(p));
      expect(groups.flatMap((g) => g.rows).flatMap((r) => r.rows.map((x) => x.key)).sort()).toEqual(rowsOfLru(p, d.id).map((x) => x.key).sort());
      expect(groups.every((g) => g.rows.length > 0)).toBe(true);
      expect(new Set(groups.map((g) => g.key)).size).toBe(groups.length);
      for (const r of groups.flatMap((g) => g.rows)) if (r.rows[0].role !== 'Sends') expect(r.rows).toHaveLength(1);
    }
  });

  it('are one for a signal that is sent, until its paths differ in an endpoint that is shown', () => {
    const { p, sil } = start();
    const fsw = FLIGHT_SOFTWARE.target;
    const row = rowOf(p, 'ADC-1', '[Mach]', fsw, sil);
    expect([row.rows.length, row.lines.length]).toEqual([2, 1]);
    const c = columnOfTarget(p, sil)!;
    const one = writeNames(p, row.rows, c, 'path', 'mach').project!;
    const split = rowOf(one, 'ADC-1', '[Mach]', fsw, sil);
    // Flight software stays one cell over both lines.
    expect(split.lines.map((l) => l.cells.map((x) => x && [x.rows.length, x.span]))).toEqual([[[2, 2], [1, 1]], [undefined, [1, 1]]]);
    // Where the endpoint that differs is not shown, it is one row.
    expect(rowOf(one, 'ADC-1', '[Mach]', fsw).lines).toHaveLength(1);
    const to = split.lines[1].cells[1]!;
    const from = usableHere(one, to.rows[0], split.rows.filter((x) => x !== to.rows[0]), c)!;
    const both = copyNameTo(one, from, to.rows[0], c).project!;
    expect(rowOf(both, 'ADC-1', '[Mach]', fsw, sil).lines).toHaveLength(1);
    // The same name with another type is not the same.
    expect(rowOf(c.write(both, to.rows[0], 'type', 'float64').project!, 'ADC-1', '[Mach]', sil).lines).toHaveLength(2);
  });

  it('say in words what a group holds and what an LRU has none of', () => {
    const { p } = start();
    expect(tableGroups(p, 'ADC-1', []).map(groupSays)).toEqual(['6 signals', '3 signals on CAN-A']);
    expect(missingSays('ADC-1', tableGroups(p, 'ADC-1', []))).toBe('ADC-1 receives no message and has no discrete, so there is nothing under Receives or Discretes.');
    expect(tableGroups(p, 'FCC-A', []).map((g) => g.kind).at(-1)).toBe('discretes');
  });
});

describe('an entry', () => {
  it('states the type of the ICD for a new name, and leaves one that is stated', () => {
    const { p, sil } = start();
    const c = columnOfTarget(p, sil)!;
    const { rows } = rowOf(p, 'ADC-1', '[Mach]', sil);
    const typed = writeNames(p, rows, c, 'path', 'mach', true).project!;
    expect(typed.signalBindings!.map((b) => [b.path, b.type])).toEqual([['mach', 'float32']]);
    const changed = writeNames(typed, rows, c, 'type', 'float64').project!;
    expect(writeNames(changed, rows, c, 'path', 'mach_no', true).project!.signalBindings!.map((b) => [b.path, b.type])).toEqual([['mach_no', 'float64']]);
    // Signal bindings states none, as before.
    expect(writeNames(p, rows, c, 'path', 'mach').project!.signalBindings![0].type).toBeUndefined();
  });

  it('takes a type that holds the range', () => {
    const of = (x: Partial<Signal>) => softwareType({ id: 'S', name: 'S', type: 'uint', unit: '', min: 0, max: 100, rateHz: 1, latencyMs: 1, ...x } as Signal);
    expect([of({}), of({ max: 100_000 }), of({ type: 'bool', max: 1 }), of({ type: 'enum', max: 3 }), of({ type: 'enum', enumValues: [{ value: 0, name: 'OFF', meaning: '' }, { value: 1000, name: 'ON', meaning: '' }] }), of({ type: 'float' })])
      .toEqual(['uint16', 'uint32', 'boolean', 'uint8', 'uint16', 'float32']);
  });

  it('offers the name of another path only to a sender, and not for a recorder', () => {
    const { p, sil, fti } = start(twoPaths());
    const c = columnOfTarget(p, sil)!;
    const { rows } = rowOf(p, 'ADAHRS-L', '[Mach]', sil);
    const q = writeNames(p, rows, c, 'path', 'mach').project!;
    expect(usableHere(q, rows[1], [rows[0]], c)).toBe(rows[0]);
    const r = columnOfTarget(q, fti)!;
    expect(usableHere(writeNames(q, rows, r, 'path', 'MACH').project!, rows[1], [rows[0]], r)).toBeUndefined();
    const read = rowsOfLru(q, 'FCC-A').filter((x) => 'signal' in x && x.signal!.name === '[Mach]' && x.role === 'Receives');
    expect(usableHere(c.write(q, read[0], 'path', 'mach').project!, read[1], [read[0]], c)).toBeUndefined();
  });
});

describe('how an endpoint stands to an LRU', () => {
  it('is unused before a configuration has it, and then what the configurations say', () => {
    const { p, sil, fti } = start();
    expect(standingAt(p, sil, uid(p, 'ADC-1'))).toBe('unused');
    const q = addConfiguration(p, { name: 'Desktop', default: 'hardware', lrus: { [uid(p, 'ADC-1')]: sil, [uid(p, 'DCU')]: 'off' } }).project!;
    expect(['ADC-1', 'EICAS', 'DCU'].map((d) => standingAt(q, sil, uid(q, d)))).toEqual(['runs', 'hardware', 'off']);
    expect([standingAt(q, FLIGHT_SOFTWARE.target, uid(q, 'EICAS')), standingAt(q, fti, uid(q, 'EICAS'))]).toEqual(['runs', 'runs']);
  });
});

describe('the cells for many LRUs', () => {
  it('are those of Signal bindings', () => {
    const { p, sil } = start();
    const made = addConfiguration(p, { name: 'Desktop', default: sil, lrus: {} });
    const q = made.project!;
    const columns = columnsOf(q);
    const read = cellReader(q, columns, made.id);
    for (const d of q.devices) {
      const rows = rowsOfLru(q, d.id);
      const all = cellsOf(q, d.id, rows, columns, runOf(resolvedFor(q, made.id!), d.uid!));
      for (const r of rows) expect(columns.map((c) => read(r, c))).toEqual(all.get(r.key));
    }
  });

  it('of a large project are worked out fast, once for each version', () => {
    const { p, sil } = start(largeProject(40));
    const t = performance.now();
    const columns = columnsOf(p).filter((c) => c.shown(p));
    for (const d of p.devices) tableGroups(p, d.id, columns);
    const counted = endpointCounts(p, sil);
    const took = performance.now() - t;
    console.log(`rows and counts of ${p.signals.length} signals: ${Math.round(took)} ms`);
    expect(endpointCounts(p, sil)).toBe(counted);
    expect(took).toBeLessThan(5000);
  });
});
