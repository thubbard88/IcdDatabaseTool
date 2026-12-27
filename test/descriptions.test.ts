import { describe, expect, it } from 'vitest';
import { named } from '../src/storage/names';
import { descriptionsOf, findDescription, sharing } from '../src/webview/lib/descriptions/list';
import { sentBy } from '../src/webview/lib/descriptions/packings';
import type { InstanceDesign } from '../src/webview/lib/instances/types';
import type { Project } from '../src/webview/model/types';
import { described, FCC, ADAHRS } from './lruFirstFixture';
import { fromFiles, toFiles } from './present';

/* The LRU descriptions of #313: every way a type and an interface can stand to each other has a place. */

const designOf = (p: Project) => ({ ...p, ...p.records! }) as unknown as InstanceDesign;
const base = designOf(described());
const [type] = base.deviceTypes!;
const [owner] = base.interfaces;
const bare = { id: FCC, name: 'Bare part', ports: [] };

const names = (d: InstanceDesign) => descriptionsOf(d).map((x) => [x.type?.id, x.owner?.id]);

describe('what a description is made of', () => {
  it('is a type without an interface, an interface without a type, or both', () => {
    expect(names({ ...base, deviceTypes: [type, bare] })).toEqual([[ADAHRS, owner.id], [FCC, undefined]]);
    expect(names({ ...base, deviceTypes: [] })).toEqual([[undefined, owner.id]]);
  });

  it('is one for each type of an interface that runs on several, and they say so', () => {
    const two = { ...base, deviceTypes: [type, bare], interfaces: [{ ...owner, revisions: [{ ...owner.revisions[0], typeIds: [ADAHRS, FCC] }] }] };
    const all = descriptionsOf(two);
    expect(all.map((x) => x.type?.id)).toEqual([ADAHRS, FCC]);
    expect(sharing(all, all[0]).traffic).toEqual([all[1]]);
  });

  it('is one for each interface on a type', () => {
    const second = { ...owner, id: 'ICD-IFC-0009', revisions: [{ ...owner.revisions[0], id: 'ICD-IFC-0009-R1' }] };
    const all = descriptionsOf({ ...base, interfaces: [owner, second] });
    expect(sharing(all, all[0]).ports).toEqual([all[1]]);
    expect(findDescription(all, { interface: second.id })).toBe(all[1]);
    expect(findDescription(all, { type: ADAHRS })).toBe(all[0]);
    expect(findDescription(all, { type: 'ICD-LRU-0099' })).toBeUndefined();
  });
});

describe('definition complete', () => {
  const sent = (p: Project) => sentBy(p, designOf(p), p.records!.interfaces[0].revisions[0], p.deviceTypes![0]);

  it('holds after save and reopen, with no bus and no end-to-end limit', () => {
    const p = named(fromFiles(toFiles(described())));
    expect(p.buses).toEqual([]);
    expect(p.signals.filter((s) => s.endToEndMs !== undefined)).toEqual([]);
    expect(sent(p).map((s) => [s.complete, s.ports.map((x) => x.id)])).toEqual([[true, ['A429-TX1', 'CAN1']], [true, ['A429-TX2', 'CAN1']]]);
  });

  it('is not given to a message that has no packing for one of its ports', () => {
    const p = described();
    const [first] = p.records!.definitions[0].revisions;
    first.encodings = first.encodings.filter((e) => e.name !== 'CAN');
    const [air] = sent(p);
    expect(air.complete).toBe(false);
    expect(air.unpacked.map((x) => x.id)).toEqual(['CAN1']);
  });
});
