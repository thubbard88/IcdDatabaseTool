import { describe, expect, it } from 'vitest';
import { kept, designOfStored } from '../src/storage/records';
import { addBinding, addTarget } from '../src/webview/lib/bindings/edit';
import { setAside, valuesOf } from '../src/webview/lib/bindings/follow';
import { combine, newCombination, planOf, withPairs, withPorts, withSetting } from '../src/webview/lib/combine';
import { editRecords } from '../src/webview/lib/editRecords';
import { editDefinition, editInterface, release, reviseFrom } from '../src/webview/lib/instances/revisions';
import { toInstances } from '../src/webview/lib/instances/form';
import { upgradeWith } from '../src/webview/lib/instances/upgrade';
import type { Edited, InstanceDesign, NewId } from '../src/webview/lib/instances/types';
import { aroundOf, importPackage } from '../src/webview/lib/library/import';
import { exportPackage, readPackage } from '../src/webview/lib/library/package';
import { redundantExample } from '../src/webview/model/sampleRedundant';
import type { Project } from '../src/webview/model/types';
import { copy, done, giver, threeAdcs } from './instances/fixtures';
import { projectOf } from './instances/project';
import { ADC1, ADC2, ADC3, STATUS, threeCopies } from './instances/threeCopies';
import { inStore } from './instances/withView';
import { made, seeded } from './integrationFixture';
import { planCsv } from './sheetFixture';

/* Issue #287: the edits that no test took through with signal bindings. None of them may lose or strand a binding. */

/** A binding on a bench for every value of every LRU that `of` picks. */
function bound(p: Project, of: (name: string) => boolean = () => true): Project {
  const n = seeded();
  const hil = made(addTarget(p, { key: 'hil', name: 'Bench HIL', kind: 'software', names: 'lru' }, n));
  let q = hil.project;
  for (const d of q.devices.filter((x) => of(x.id))) {
    [...valuesOf(q, d.uid ?? d.id).values()].forEach((v, i) => {
      q = made(addBinding(q, { target: hil.id, device: v.device, signalId: v.signalId, ...(v.subscriptionId ? { subscriptionId: v.subscriptionId } : {}), path: `${d.id}.${i}` }, n)).project;
    });
  }
  return q;
}
const paths = (p: Project) => (p.signalBindings ?? []).map((b) => b.path).sort();
const attached = (before: Project, after: Project) => {
  expect(before.signalBindings!.length).toBeGreaterThan(1);
  expect(paths(after)).toEqual(paths(before));
  expect(setAside(after).map((x) => `${x.binding.path} ${x.reason}`)).toEqual([]);
};
const edited = (p: Project, e: (d: InstanceDesign, newId: NewId) => Edited): Project => {
  const { project, result } = editRecords(p, e);
  expect(result.problems).toEqual([]);
  return project;
};

/** A source can be chosen only where it arrives (#311), and Air data 1 takes it at CAN1 only. */
const wired = (p: Project): Project => ({ ...p, devices: p.devices.map((d) => (d.id === 'FCC-1' ? { ...d, ports: d.ports.map((x) => (x.name === 'CAN1' ? { ...x, bus: 'CAN-C' } : x)) } : d)) });

describe('a source changed by spreadsheet', () => {
  it('leaves the bindings with the source they were for, set aside, and offers the new one', async () => {
    const example = redundantExample();
    const p = wired(bound(example, (name) => name === 'FCC-1'));
    const right = example.messages.filter((m) => m.name.startsWith('AirData')).at(-1)!;
    const file = { Routing: `Message ID,LRU,Role,Interface input\n${right.id},FCC-1,Receives,Air data 1` };
    const asked = await planCsv(p, file);
    const got = await planCsv(p, file, { answers: { [asked.conflicts[0].key]: 'take' } });
    expect(got.project.signalBindings).toEqual(p.signalBindings);
    const aside = setAside(got.project);
    expect(aside.map((x) => [x.reason, x.to.length])).toEqual(p.signalBindings!.map(() => ['source-gone', 1]));
  });
});

describe('a package that is imported, and LRUs that are upgraded to it', () => {
  it('leave the bindings where they are', () => {
    // The supplier sends one signal more in 1.3.
    const s = threeAdcs();
    const extra = { ...copy(s.d.signals[0]), id: 'ICD-SIG-0999', name: '[Total Pressure]' };
    let d: InstanceDesign = { ...s.d, signals: [...s.d.signals, extra] };
    d = done(reviseFrom(d, s.definition, '1.3', s.newId));
    const definition = d.definitions[0].revisions[1].id;
    d = done(editDefinition(d, definition, (c) => { c.signalIds.push(extra.id); return c; }, s.newId));
    d = done(reviseFrom(d, s.interface, '1.3', s.newId));
    const r3 = d.interfaces[0].revisions[1].id;
    d = done(editInterface(d, r3, (c) => ({ ...c, outputs: c.outputs.map((o) => ({ ...o, definition })) }), s.newId));
    for (const id of [definition, r3]) d = done(release(d, id, 'A. Reviewer', '2026-12-24'));
    const pack = readPackage(exportPackage(d, r3, { namespace: 'example-avionics-482137', supplier: 'Example Avionics' }, 'ICD-500 rev C').text).pack!;

    // Somebody who has 1.2 takes in the package of 1.3.
    const before = bound(projectOf(s.d));
    attached(before, edited(before, (x, newId) => importPackage(x, pack, aroundOf(before), newId)));

    // And where the project has 1.3 itself, the ADCs are upgraded to it.
    const p = bound(projectOf(d));
    const adcs = designOfStored(kept(p)).devices.filter((x) => x.interfaceRevision === s.interface).map((x) => x.id);
    expect(adcs).toHaveLength(3);
    const upgraded = edited(p, (x, newId) => upgradeWith(x, adcs, r3, {}, newId));
    expect(designOfStored(kept(upgraded)).devices.filter((x) => x.interfaceRevision === r3)).toHaveLength(3);
    attached(p, upgraded);
  });
});

describe('Combine LRUs', () => {
  it('keeps the bindings of the combined LRUs and of who receives from them', () => {
    const d = toInstances(threeCopies());
    const start = inStore(d);
    const reader = Object.entries(start.roles[STATUS[0]]).find(([, role]) => role === 'S')![0];
    const p = bound(start, (name) => name === reader || name === 'ADC-1' || name === 'ADC-2' || name === 'ADC-3');
    const draft = withSetting(withPairs(d, withPorts(d, { ...newCombination({ model: ADC1 }), others: [ADC2, ADC3], typeName: 'ADC-500', name: 'Air data' })), STATUS[0], 'address', true);
    expect(planOf(d, draft, giver()).design).toBeDefined();
    attached(p, edited(p, combine(draft)));
  });
});
