// @vitest-environment node
import { expect, it } from 'vitest';
import { addBinding } from '../src/core/bindings/edit';
import { placesOf, setAside } from '../src/core/bindings/follow';
import { formOf, replaceSignal } from '../src/core/editSignal';
import type { Project } from '../src/core/model/types';
import { named, settled } from '../src/core/stored/names';
import { kept, opened } from '../src/core/stored/records';
import { together } from '../src/core/together';
import { sampleProject } from '../src/webview/model/sample';

/** One gives a value its variable while another replaces its signal. Both go through, and the variable is listed as set aside. Issue #388. */

/** As it is read from storage, where each port has its ID. */
const base = named(opened(kept({ ...sampleProject(), targets: [{ id: 'ICD-TGT-777777', name: 'Rig', key: 'rig', kind: 'software' }] })));
const place = base.devices.flatMap((d) => [...placesOf(base, d.uid ?? d.id).values()]).find((x) => x.subscriptionId)!;
const signal = base.signals.find((s) => s.id === place.signalId)!;
const { device, signalId, subscriptionId, frameId, port } = place;
const made = addBinding(base, { target: 'ICD-TGT-777777', device, signalId, subscriptionId, frameId, port, path: 'rig.new' });
const bound = named(settled(made.project!));
const asideIn = (p: Project) => setAside(p).filter((x) => x.binding.path === 'rig.new').map((x) => x.reason);

it.each([
  ['replaces it', ['replaced'], replaceSignal(base, signal.id, { ...formOf(signal), unit: signal.unit === 'm' ? 'ft' : 'm' })],
  ['edits its text', [], { ...base, signals: base.signals.map((s) => (s === signal ? { ...s, description: 'said better' } : s)) }],
])('one binds a signal while the other %s', (_what, aside, other) => {
  expect(made.refused).toBeUndefined();
  expect(asideIn(bound)).toEqual([]);
  const theirs = named(settled(other));
  for (const [mine, stored] of [[bound, theirs], [theirs, bound]]) {
    const r = together(base, mine, stored);
    expect('project' in r && asideIn(named(r.project))).toEqual(aside);
  }
});
