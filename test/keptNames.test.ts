// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { Project } from '../src/core/model/types';
import { rename, renameProblem } from '../src/core/rename';
import { named, stored } from '../src/core/stored/names';
import { kept, opened } from '../src/core/stored/records';
import { sampleProject } from '../src/webview/model/sample';

/*
 * The stored form is remembered for each record, so that a record nobody touched stays what it is. A version of a project whose
 * names do not fit its references shares nearly all records with the version before it, and must leave nothing behind for that.
 */

const open = (): Project => named(opened(structuredClone(kept(sampleProject()))));
/** Another object with the same records, as an edit of something else makes it. */
const again = (p: Project): Project => ({ ...p, signals: [...p.signals] });
/** An LRU that has roles, connectors and a text that names it. */
const lruOf = (p: Project) => p.devices.find((d) => p.connectors.some((c) => c.dev === d.id) && Object.values(p.roles).some((row) => d.id in row))!.id;
/** Every pin says that it goes to this LRU, also those of a connector of another one. */
const withText = (p: Project, lru: string): Project => {
  const [first] = p.connectors;
  const other = p.devices.find((d) => d.id !== lru)!.id;
  return { ...p, connectors: [...p.connectors, { ...first, dev: other, ref: 'J9' }].map((c) => ({ ...c, pins: Object.fromEntries(Object.entries(c.pins).map(([n, x]) => [n, [x[0], x[1], x[2], x[3], `to ${lru} J1`]])) as typeof c.pins })) };
};
/** The LRU has the name of a bus, and all that refers to it still says the old name. */
const damaged = (p: Project, lru: string): Project => ({ ...p, devices: p.devices.map((d) => (d.id === lru ? { ...d, id: p.buses[0].name } : d)) });
const asFresh = (p: Project) => expect(kept(p)).toEqual(kept(structuredClone(p)));

describe('a version whose names do not fit its references', () => {
  it('cannot be stored, and the one before it can, by ID as before', () => {
    const p = open();
    const lru = lruOf(p);
    expect(() => kept(damaged(p, lru))).toThrow('was changed without the record behind it');
    asFresh(again(p));
    expect(JSON.stringify(kept(again(p)).connectors)).not.toContain(`"${lru}"`);
  });

  it('leaves nothing behind for records that were never stored before', () => {
    const p = open();
    const lru = lruOf(p);
    const edited = withText(p, lru);
    expect(() => kept(damaged(edited, lru))).toThrow('was changed without the record behind it');
    for (const c of kept(edited).connectors) for (const pin of Object.values(c.pins)) expect(pin[4]).toMatch(/^to \{ICD-DEV-\d+\} J1$/);
    asFresh(edited);
  });

  // Without the records nothing tells that such a version is damaged.
  it('leaves no name in the place of an ID where it can be stored', () => {
    const p = open();
    const lru = lruOf(p);
    const file = named(opened(structuredClone(kept(withText(p, lru)))));
    kept({ ...damaged(file, lru), records: undefined });
    asFresh(again(file));
    const edited: Project = { ...p, connectors: p.connectors.map((c) => ({ ...c })), realizations: p.realizations.map((r) => ({ ...r })), mappings: p.mappings.map((m) => ({ ...m })), roles: Object.fromEntries(Object.entries(p.roles).map(([m, row]) => [m, { ...row }])) };
    kept({ ...damaged(edited, lru), records: undefined });
    asFresh(edited);
  });

  it('is nothing that a rename makes: a name that another one has is refused', () => {
    const p = open();
    const [a, b] = p.devices;
    expect(renameProblem(p, 'devices', a.id, b.id)).toContain('already exists');
    expect(rename(p, 'devices', a.id, b.id)).toBe(p);
    // Here a pin names the bus.
    const lru = lruOf(p);
    expect(renameProblem(p, 'devices', lru, p.buses[0].name)).toContain('already uses the name');
    const q = rename(p, 'devices', lru, 'OTHER-1');
    expect(q).not.toBe(p);
    asFresh(again(q));
    asFresh(again(p));
    expect(kept(again(p)).connectors).toEqual(kept(p).connectors);
  });
});

it('keeps a plain name of a file as it is when another LRU is renamed', () => {
  const s = structuredClone(kept(sampleProject()));
  const [c] = s.connectors;
  const d = s.devices.find((x) => x.id === c.dev)!;
  c.dev = d.name!;
  const p = named(opened(s));
  const other = p.devices.find((x) => x.id !== d.name)!.id;
  const renamed = { ...p, devices: p.devices.map((x) => (x.id === other ? { ...x, title: 'Other' } : x)), buses: [...p.buses, { ...p.buses[0], id: 'ICD-BUS-9999', name: 'NEW-1', code: 'NEW-1' }] };
  expect(stored(renamed).connectors[0]).toBe(stored(p).connectors[0]);
});
