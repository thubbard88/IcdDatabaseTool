import { addBinding, addConfiguration, addTarget, changeTarget, type Edited } from '../src/webview/lib/bindings/edit';
import { numbers } from '../src/webview/lib/newNumbers';
import type { Project } from '../src/webview/model/types';

/** A HIL bench with two bindings at one LRU and one at another, a recorder, a configuration and a renamed built-in target. */
export function made(e: Edited): { project: Project; id: string } {
  if (e.refused !== undefined) throw new Error(e.refused);
  return e;
}

/** The same numbers for the same test. */
export const seeded = (start = 0) => { let n = start; return numbers(() => (n += 7919) % 900_000); };

export const lru = (p: Project, i: number) => p.devices[i].uid ?? p.devices[i].id;

export function withIntegration(p: Project, n = seeded()): Project {
  const hil = made(addTarget(p, { key: 'hil', name: 'Bench HIL', kind: 'software', names: 'target' }, n));
  const fti = made(addTarget(hil.project, { key: 'fti', name: 'Recorder', kind: 'observer', names: 'target', description: 'On the aircraft' }, n));
  let q = fti.project;
  const bind = (device: number, signal: number, path: string, more = {}) => { q = made(addBinding(q, { target: hil.id, device: lru(q, device), signalId: q.signals[signal].id, path, type: 'float32', unit: 'm/s', ...more }, n)).project; };
  bind(0, 0, 'ADAHRS_L_CAS');
  bind(0, 1, 'a.b[0]::c', { conversion: { scale: 2, offset: -1 }, optional: true, alternates: ['OLD_1', 'OLD_2'] });
  bind(1, 0, 'CAS_IN', { subscriptionId: 'ICD-SUB-0150-0002' });
  q = made(addBinding(q, { target: fti.id, device: lru(q, 0), signalId: q.signals[0].id, path: 'CAS_REC', point: 'wire', sample: { rateHz: 20 } }, n)).project;
  q = made(addConfiguration(q, { name: 'HIL bench 01', default: 'hardware', lrus: { [lru(q, 1)]: 'off', [lru(q, 0)]: hil.id }, observers: [fti.id] }, n)).project;
  return made(changeTarget(q, 'ICD-TGT-0001', { name: 'Embedded' })).project;
}
