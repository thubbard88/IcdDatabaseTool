import { describe, expect, it } from 'vitest';
import { named } from '../src/storage/names';
import { designOfStored, kept } from '../src/storage/records';
import { FLIGHT } from '../src/webview/lib/bindings/resolve/bind';
import { pathsOfLru } from '../src/webview/lib/bindings/paths';
import { editRecords, projectWith } from '../src/webview/lib/editRecords';
import { editDefinition, editInterface, releaseAll, reviseFrom } from '../src/webview/lib/instances/revisions';
import { trialIds } from '../src/webview/lib/instances/sharedEdit';
import { touchedBy } from '../src/webview/lib/instances/touched';
import type { Edited, InstanceDesign, InterfaceContent, NewId } from '../src/webview/lib/instances/types';
import { upgradeWith } from '../src/webview/lib/instances/upgrade';
import { affectedBy } from '../src/webview/lib/instances/upgradeAffected';
import type { Project, SignalBinding, SoftwareMapping } from '../src/webview/model/types';
import { giver } from './instances/fixtures';
import { ADAHRS_NAMES, CAS, FCC_NAMES, twoPaths } from './lruFirstFixture';

/* What each row of a fleet upgrade says that it reaches (#374). ADAHRS-L reaches FCC-A over two buses. */

const newId = giver(80000);
const designOf = (p: Project) => designOfStored(kept(p));
const run = (p: Project, edit: (d: InstanceDesign, id: NewId) => Edited): Project => {
  const { project, result } = editRecords(p, edit);
  expect(result.problems).toEqual([]);
  return project;
};
const uid = (p: Project, name: string) => p.devices.find((x) => x.id === name)!.uid ?? name;
const bindings = (all: Partial<SignalBinding>[]) => all.map((x, i) => ({ id: `ICD-BND-${i}`, target: FLIGHT, path: `v${i}`, ...x })) as SignalBinding[];
const everyPath = (p: Project) => p.devices.flatMap((x) => pathsOfLru(p, x.id).flatMap((v) => v.paths)).map(({ device, signalId, subscriptionId, frameId, port }) => ({
  device, signalId, frameId, ...(subscriptionId === undefined ? {} : { subscriptionId, port }),
}));

/** `which` interface has a revision 1.1. That of the ADAHRS sends its airspeed at 25 Hz. */
function revised(which: 0 | 1, change?: (c: InterfaceContent) => InterfaceContent) {
  let p = twoPaths();
  const start = designOf(p);
  const old = start.interfaces[which].revisions[0].id;
  p = run(p, (d) => releaseAll(d, [...d.definitions.map((x) => x.revisions[0].id), old], 'A. Reviewer', '2026-12-25'));
  p = run(p, (d) => reviseFrom(d, old, '1.1', newId));
  const own = designOf(p).interfaces[which].revisions[1].id;
  if (which === 0) {
    const air = start.definitions[0].revisions[0].id;
    p = run(p, (d) => reviseFrom(d, air, '1.1', newId));
    const next = designOf(p).definitions[0].revisions[1].id;
    p = run(p, (d) => editDefinition(d, next, (c) => { for (const f of c.encodings.flatMap((e) => e.frames)) if (f.signalIds?.includes(CAS)) f.rateHz = 25; return c; }, newId));
    p = run(p, (d) => editInterface(d, own, (c) => ({ ...c, outputs: c.outputs.map((o) => (o.definition === air ? { ...o, definition: next } : o)) }), newId));
  }
  if (change) p = run(p, (d) => editInterface(d, own, change, newId));
  return { p, own };
}
function reach(p: Project, own: string, names: string[]) {
  const d = designOf(p);
  const ids = names.map((n) => uid(p, n));
  const trial = upgradeWith(d, ids, own, {}, trialIds());
  expect(trial.problems).toEqual([]);
  const all = affectedBy(d, p, ids.map((id) => ({ id, lru: id, messages: d.messages.filter((m) => m.publisher === id).map((m) => m.id) })), trial.design);
  return names.map((n) => all.get(uid(p, n))!);
}

describe('what one LRU of a fleet upgrade reaches', () => {
  it('is as many names as its own upgrade is said to touch, with both paths of a receiver', () => {
    const { p: plain, own } = revised(0);
    const p = { ...plain, signalBindings: bindings(everyPath(plain)) };
    const got = reach(p, own, ADAHRS_NAMES);
    expect(got.map((x) => x.receivers)).toEqual([FCC_NAMES, FCC_NAMES, FCC_NAMES]);
    ADAHRS_NAMES.forEach((name, i) => {
      const alone = projectWith(p, upgradeWith(designOf(p), [uid(p, name)], own, {}, trialIds()).design);
      expect(got[i].bindings).toBe(touchedBy(p, alone, [uid(p, name)]).flatMap((x) => x.bindings).length);
    });
    // Six signals: at itself on two buses, at FCC-A by two ports, and at three more.
    expect(got[0].bindings).toBe(6 * (2 + 2 + 3));
    expect(got[1].bindings).toBe(6 * (1 + 4));
  });

  it('counts a software variable of a receiver that names no source, and one of the LRU itself', () => {
    const { p: plain, own } = revised(0);
    // FCC-B reads ADAHRS-C alone, so its variable needs to name no source.
    const d = designOf(plain);
    const centre = d.messages.find((m) => m.publisher === uid(plain, 'ADAHRS-C'))!.id;
    const fewer = projectWith(plain, { ...d, subscriptions: d.subscriptions.filter((s) => s.device !== uid(plain, 'FCC-B') || s.messageId === centre) });
    const variable = (device: string): SoftwareMapping => ({ device, signalId: CAS, variable: `${device}_cas`, type: 'float', requirement: '' });
    const p = { ...fewer, mappings: [variable('FCC-B'), variable('ADAHRS-C')] };
    const got = reach(p, own, ADAHRS_NAMES);
    expect(got.map((x) => x.bindings)).toEqual([0, 2, 0]);
    expect(got.map((x) => x.receivers.includes('FCC-B'))).toEqual([false, true, false]);
  });

  it('counts a receiver whose port is on no bus, with its names, and once a name that could be on either path', () => {
    const { p: plain, own } = revised(0);
    const d = structuredClone(designOf(plain));
    for (const port of d.devices.find((x) => x.name === 'FCC-D')!.ports) (port as { bus?: string }).bus = '';
    const cut = named(projectWith(plain, d));
    const source = (name: string) => d.subscriptions.find((s) => s.device === uid(plain, name) && s.messageId === d.messages.find((m) => m.publisher === uid(plain, 'ADAHRS-L'))!.id)!.id;
    const p = { ...cut, signalBindings: bindings(['FCC-D', 'FCC-A'].map((n) => ({ device: uid(plain, n), signalId: CAS, subscriptionId: source(n) }))) };
    const [left, centre] = reach(p, own, ADAHRS_NAMES);
    expect(left).toEqual({ receivers: FCC_NAMES, bindings: 2, lrus: 2 });
    expect(centre.bindings).toBe(0);
  });

  it('leaves out a name that is set aside already, and one of a retired target', () => {
    const { p: plain, own } = revised(0);
    const [one, two, three] = everyPath(plain).filter((x) => x.device === uid(plain, 'ADAHRS-C'));
    const p = {
      ...plain, signalBindings: bindings([one, { ...two, frameId: 'ICD-PHY-GONE-F1' }, { ...three, target: 'ICD-TGT-OLD' }]),
      targets: [...(plain.targets ?? []), { id: 'ICD-TGT-OLD', key: 'old', name: 'Old bench', kind: 'software', retired: true }],
    } as Project;
    expect(reach(p, own, ADAHRS_NAMES).map((x) => x.bindings)).toEqual([0, 1, 0]);
  });

  it('counts the names of a receiver that its own new revision takes a path from', () => {
    // From 1.1 on, "Air data L" comes in at RX1 alone, and no longer at CAN1.
    const { p: plain, own } = revised(1, (c) => ({ ...c, inputs: c.inputs.map((i) => ({ ...i, ports: i.ports.filter((x) => x !== 'CAN1') })) }));
    const p = { ...plain, signalBindings: bindings(everyPath(plain)) };
    const got = reach(p, own, FCC_NAMES);
    expect(got).toEqual([{ receivers: [], bindings: 6, lrus: 1 }, { receivers: [], bindings: 0, lrus: 0 }, { receivers: [], bindings: 0, lrus: 0 }, { receivers: [], bindings: 0, lrus: 0 }]);
  });
});
