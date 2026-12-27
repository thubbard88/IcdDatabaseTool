// @vitest-environment node
import { expect, it } from 'vitest';
import { addBinding } from '../src/core/bindings/edit';
import { placesOf, setAside } from '../src/core/bindings/follow';
import { deleteSignal, formOf, replaceSignal } from '../src/core/editSignal';
import type { Project } from '../src/core/model/types';
import { named, settled } from '../src/core/stored/names';
import { together } from '../src/core/together';
import { sampleProject } from '../src/webview/model/sample';

/** One gives a value its variable while another replaces or deletes its signal. Both go through, and the variable is listed as set aside. Issue #388. */

const base = named(settled({ ...sampleProject(), targets: [{ id: 'ICD-TGT-777777', name: 'Rig', key: 'rig', kind: 'software' }] }));
const place = base.devices.flatMap((d) => [...placesOf(base, d.uid ?? d.id).values()]).find((x) => x.subscriptionId)!;
const signal = base.signals.find((s) => s.id === place.signalId)!;
const { device, signalId, subscriptionId, frameId, port } = place;
const made = addBinding(base, { target: 'ICD-TGT-777777', device, signalId, subscriptionId, frameId, port, path: 'rig.new' });
const bound = made.project!;
const asideIn = (p: Project) => setAside(p).filter((x) => x.binding.path === 'rig.new').map((x) => x.reason);

it.each([
  ['replaces', 'replaced', replaceSignal(base, signal.id, { ...formOf(signal), unit: signal.unit === 'm' ? 'ft' : 'm' })],
  ['deletes', 'signal-gone', deleteSignal(base, signal.id)],
])('one binds a signal that the other %s', (_what, reason, other) => {
  expect(made.refused).toBeUndefined();
  expect(asideIn(bound)).toEqual([]);
  for (const [mine, theirs] of [[bound, other], [other, bound]]) {
    const r = together(base, mine, theirs);
    expect('project' in r && asideIn(named(r.project))).toEqual([reason]);
  }
});
