import { designOf } from '../src/core/stored/migrate';
import { named, stored } from '../src/core/stored/names';
import { kept, keptToShow, opened } from '../src/core/stored/records';
import { candidateOf } from '../src/core/baselines';
import type { Project } from '../src/core/model/types';
import { CAS, fixture, prioritised } from './timingFixture';

/**
 * GPS velocity, that comes to RX-1 after 120 ms on CAN-A and on CAN-B, against a limit of 100 ms. Every frame has an ID, so the delay is
 * a bound. RX-2 gets it too, by CAN-A only.
 */
export { CAS };
export const MSG = 'M-CAS';
export const [TX, RX1, RX2] = ['ICD-DEV-0001', 'ICD-DEV-0002', 'ICD-DEV-0003'];
export function twoRoutes({ alone = false, latencyMs = 113.7 } = {}): Project {
  const p = prioritised(fixture({ 'RX-1': { method: 'zoh', rateHz: 200 }, ...(alone ? {} : { 'RX-2': { method: 'zoh' as const, rateHz: 400 } }) }));
  const a = p.buses[0];
  const route = p.realizations.find((r) => r.id === 'R-CAS')!;
  return {
    ...p, history: [], baselines: [], baseline: '',
    signals: p.signals.map((s) => ({ ...s, name: 'GPS velocity', latencyMs, endToEndMs: 100 })),
    buses: [a, { ...a, id: 'ICD-BUS-0902', name: 'CAN-B' }],
    devices: p.devices.map((d, i) => ({ ...d, uid: [TX, RX1, RX2][i], ports: [...d.ports, ...(d.id === 'RX-2' ? [] : [{ name: 'CAN2', bus: 'CAN-B' }])] })),
    realizations: [...p.realizations, { ...route, id: 'R-CAS-B', bus: 'CAN-B', frames: [{ ...route.frames[0], id: 'R-CAS-B-F1' }] }],
    mappings: [{ device: 'RX-1', signalId: CAS, variable: 'gps_vel', type: 'float', requirement: '' }, { device: 'TX', signalId: CAS, variable: 'vel_out', type: 'float', requirement: '' }],
  };
}
export const signal = (p: Project, change: object): Project => ({ ...p, signals: p.signals.map((s) => (s.id === CAS ? (Object.fromEntries(Object.entries({ ...s, ...change }).filter(([, v]) => v !== undefined)) as unknown as typeof s) : s)) });
export const committed = (p: Project): Project => ({ ...p, committed: designOf(stored(p)) as Project['committed'] });
/** With it as baseline 1.0. A failure is an error of the checks, so the baseline is made without asking them. */
export function asBaseline(p: Project, label = '1.0'): Project {
  const q = committed(p);
  const c = candidateOf(q);
  return { ...q, baseline: label, baselines: [{ label, format: 4, state: 'Released', date: '2026-05-06T07:08:09Z', revision: c.revision, checksum: c.checksum, id: `${label}-x`, snapshot: structuredClone(keptToShow(q).committed) }, ...q.baselines] };
}
/** The same as it is read from a folder, with a definition for every message, so that it can be stored. */
export const storable = (p: Project): Project => named(opened(kept(stored({ ...p, committed: designOf(stored(p)) as Project['committed'] }))));
