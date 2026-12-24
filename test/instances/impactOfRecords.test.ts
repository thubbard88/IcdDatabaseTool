// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { keptDesign, readDesign, withDesign } from '../../src/storage/records';
import { namedDesign, namesOf, stored } from '../../src/storage/names';
import { pendingItems } from '../../src/webview/lib/changes';
import { pathsTo, sentBy } from '../../src/webview/lib/connections';
import { editRecords } from '../../src/webview/lib/editRecords';
import { impactOf, impactSummary, versionOf } from '../../src/webview/lib/impact';
import { upgrade } from '../../src/webview/lib/instances/installations';
import { editDefinition, editInterface, reviseFrom } from '../../src/webview/lib/instances/revisions';
import { bindPaths } from '../../src/webview/lib/instances/subscriptions';
import type { Edited, InstanceDesign } from '../../src/webview/lib/instances/types';
import { redundantExample } from '../../src/webview/model/sampleRedundant';
import type { Project } from '../../src/webview/model/types';
import { dice, done, giver } from './fixtures';
import { projectOf } from './project';
import { starts, step } from './randomEdits';

/** Which LRUs a changed shared record reaches. "None" said wrongly is the worst that a review can say. */

const edited = (p: Project, ...edits: ((d: InstanceDesign) => Edited)[]) => edits.reduce((q, e) => withDesign(q, done(e(keptDesign(q)))), p);
const id = (p: Project, name: string) => keptDesign(p).devices.find((x) => x.name === name)!.id;
const reached = (p: Project, items = pendingItems(p)) => impactOf(p, items).devices.filter((d) => d.action !== 'None').map((d) => d.id).sort();

describe('ADC-C goes on to a revision that sends at 100 Hz in place of 50', () => {
  const g = giver();
  let p = edited(redundantExample(), (d) => reviseFrom(d, 'ICD-DEF-0001-R1', '1.3', g), (d) => reviseFrom(d, 'ICD-IFC-0001-R1', '1.3', g));
  const [definition, sends] = [keptDesign(p).definitions[0].revisions[1].id, keptDesign(p).interfaces[0].revisions[1].id];
  p = edited(p, (d) => editDefinition(d, definition, (c) => { c.encodings[0].frames[0].rateHz = 100; return c; }, g), (d) => editInterface(d, sends, (c) => { c.outputs[0].definition = definition; return c; }, g));
  const q = edited(p, (d) => upgrade(d, [id(p, 'ADC-C')], sends, g));
  it('changes nothing for anybody until then, and says why', () => {
    for (const i of pendingItems(p)) {
      const found = impactOf(p, [i]);
      expect(found).toMatchObject({ devices: [], untraced: [], unused: [`No LRU uses what changed in ${i.name} yet.`] });
      expect(impactSummary(p, [i], found, 'x')).toContain('No LRU uses what changed');
    }
  });
  it('reaches ADC-C and both that read it, by each of the changes', () => {
    const items = pendingItems(q);
    expect(items.map((i) => i.collection).sort()).toEqual(['definitions', 'devices', 'interfaces']);
    for (const i of items) {
      const found = impactOf(q, [i]);
      expect(found.rows.filter((r) => r.natures.includes('Rate and timing')).map((r) => r.device).filter((x, n, all) => all.indexOf(x) === n).sort(), i.collection).toEqual(['ADC-C', 'FCC-2', 'FCC-3']);
      expect(found.devices.filter((d) => d.action === 'None').map((d) => d.id).sort()).toEqual(['FCC-1', 'FCC-4']);
    }
  });
});

describe('what delivery goes by', () => {
  const p = redundantExample();
  const g = giver();
  it('names an LRU of which an input takes other ports', () => {
    const open = edited(p, (d) => reviseFrom(d, 'ICD-IFC-0002-R1', '1.1', g));
    const reads = keptDesign(open).interfaces[1].revisions[1].id;
    const q = edited(open, (d) => editInterface(d, reads, (c) => { c.inputs[0].ports = ['CAN2']; return c; }, g), (d) => upgrade(d, [id(p, 'FCC-1')], reads, g));
    expect(impactOf(q, pendingItems(q).filter((i) => i.collection === 'interfaces')).rows.find((r) => r.device === 'FCC-1')).toMatchObject({ route: expect.stringMatching(/Removed|Added/) });
  });
  it('names the LRU for which a path is chosen, and no other', () => {
    const s = keptDesign(p).subscriptions[0];
    const q = edited(p, (d) => bindPaths(d, s.id, [{ realizationId: d.realizations.find((r) => r.messageId === s.messageId)!.id, port: 'P1' }]));
    expect(impactOf(q, pendingItems(q)).rows.filter((r) => r.natures.length).map((r) => r.device)).toEqual(expect.arrayContaining(['FCC-1']));
    expect(new Set(impactOf(q, pendingItems(q)).rows.filter((r) => r.natures.length).map((r) => r.device)).size).toBe(1);
  });
  it('names the LRU of a variable that is for one source', () => {
    const m = keptDesign(p).mappings.find((x) => x.device === id(p, 'FCC-2'))!;
    const q = withDesign(p, { ...keptDesign(p), mappings: keptDesign(p).mappings.map((x) => (x === m ? { ...x, variable: 'other' } : x)) });
    expect(impactOf(q, pendingItems(q)).rows.filter((r) => r.natures.length).map((r) => [r.device, r.messageId, r.natures])).toEqual([['FCC-2', keptDesign(p).subscriptions.find((s) => s.id === m.subscriptionId)!.messageId, ['Software']]]);
  });
});

describe('several changes together', () => {
  const g = giver();
  const start = redundantExample();
  const open = edited(start, (d) => reviseFrom(d, 'ICD-IFC-0002-R1', '1.1', g));
  const reads = keptDesign(open).interfaces[1].revisions[1].id;
  const ports = (p: Project) => edited(p, (d) => editInterface(d, reads, (c) => { c.inputs[0].ports = ['CAN2']; return c; }, g));
  /** Its signal reaches LRUs. */
  const traced = (p: Project): Project => ({ ...p, signals: p.signals.map((s, i) => (i ? s : { ...s, max: 999 })) });
  it('say of a revision that nobody has that it reaches nobody, beside the LRUs that another change reaches', () => {
    const p = traced(ports(open));
    const found = impactOf(p, pendingItems(p));
    expect(found.devices.length).toBeGreaterThan(0);
    expect(found.unused).toEqual(['No LRU uses what changed in FCC-700 air data yet.']);
    expect(impactSummary(p, pendingItems(p), found, 'x')).toContain('No LRU uses what changed in FCC-700 air data yet.');
  });
  it('say of one that cannot be traced that its effect is not known, beside the LRUs that another change reaches', () => {
    const p = traced({ ...start, subsystems: start.subsystems.map((x, i) => (i ? x : { ...x, name: 'Other' })), deviceTypes: start.deviceTypes!.map((x, i) => (i ? x : { ...x, manufacturer: 'Other' })) });
    const found = impactOf(p, pendingItems(p));
    expect(found.devices.length).toBeGreaterThan(0);
    expect(found.untraced).toHaveLength(2);
    // An old value that nothing here reads, in a record that is traced otherwise.
    const q = traced(withDesign(start, { ...keptDesign(start), messages: keptDesign(start).messages.map((m, i) => (i ? m : { ...m, someday: 1 })) }));
    expect(pendingItems(q)).toHaveLength(2);
    expect(impactOf(q, pendingItems(q)).rows.length).toBeGreaterThan(0);
  });
  it('find the LRU of an input whose ports change, in the revision it has', () => {
    const had = withDesign(open, done(upgrade(keptDesign(open), [id(open, 'FCC-1')], reads, g)));
    const base: Project = { ...had, committed: stored(had) };
    const p = ports(base);
    const items = pendingItems(p);
    expect(items.map((i) => i.collection)).toEqual(['interfaces']);
    const found = impactOf(p, items);
    expect(found.untraced).toEqual([]);
    expect(found.rows.filter((r) => r.natures.length).map((r) => r.device)).toContain('FCC-1');
    // It gets nothing by CAN1 any more.
    expect(found.rows.filter((r) => r.device === 'FCC-1' && r.route === 'Removed').length).toBeGreaterThan(0);
  });
  it('say it is not known when that LRU has no message at all', () => {
    const bare = { ...keptDesign(open), subscriptions: [], mappings: [], devices: keptDesign(open).devices.map((d) => (d.name === 'FCC-1' ? { ...d, interfaceRevision: reads } : d)) };
    const had = withDesign(open, bare);
    const p = ports({ ...had, committed: stored(had) });
    expect(impactOf(p, pendingItems(p))).toMatchObject({ rows: [], untraced: [expect.stringMatching(/^FCC-1: .*not known\.$/)] });
  });
});

describe('random edits', () => {
  /** What reaches each LRU, and what it sends, as delivery has it. */
  const delivered = (p: Project): Map<string, string> => {
    const out = new Map<string, string[]>();
    const add = (device: string, x: unknown) => out.set(device, [...(out.get(device) ?? []), JSON.stringify(x)]);
    // Paths are those of signals. A message without any is said to be not known.
    for (const m of p.messages) if (m.signalIds.length) for (const [device, role] of Object.entries(p.roles[m.id] ?? {})) {
      const by = role === 'P' ? sentBy(p, m.id, device) : role === 'S' ? pathsTo(p, m.id, device).map((x) => x.realization) : [];
      for (const r of new Set(by)) add(device, [m.id, m.signalIds, r.id, r.bus, r.frames.map((f) => [f.id, f.rateHz, f.address, f.payloadBytes, f.priority])]);
    }
    return new Map([...out].map(([k, v]) => [k, v.sort().join('\n')]));
  };
  it.each(starts)('of %s: every LRU that gets or sends something else is named', (_name, make) => {
    let named = 0;
    for (let seed = 1; seed <= 8; seed++) {
      const r = dice(seed * 4099);
      let p = projectOf(make(r));
      for (let i = 1; i <= 8; i++) p = editRecords(p, (d, newId) => step(d, r, newId, i).result).project;
      const items = pendingItems(p);
      if (!items.length) continue;
      const names = namesOf(stored(p), stored(p));
      const [a, b] = [delivered(versionOf(p, namedDesign(readDesign(p.committed), names))), delivered(p)];
      const other = [...new Set([...a.keys(), ...b.keys()])].filter((d) => a.get(d) !== b.get(d));
      named += other.length;
      const found = reached(p, items);
      expect(other.filter((d) => !found.includes(d)), `seed ${seed}`).toEqual([]);
      for (const i of items) { const x = impactOf(p, [i]); expect(x.rows.length + x.untraced.length + (x.unused?.length ?? 0), `${i.collection} ${i.name}`).toBeGreaterThan(0); }
    }
    expect(named).toBeGreaterThan(0);
  }, 60_000);
});
