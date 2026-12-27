import { acceptWarning } from '../src/core/dispositions';
import { checksOf } from '../src/core/shared';
import type { Project } from '../src/core/model/types';
import { asBaseline, storable } from './lostCoverageFixture';
import { CAS, fixture, prioritised } from './timingFixture';

/**
 * The five cases of issue 410. RX-1 gets two signals, each with an end-to-end limit of 100 ms: airspeed, that takes over 120 ms and fails,
 * and altitude, that is verified. So one of two is verified.
 */
export const ALT = 'ICD-SIG-0612';
export function review(latencyMs = 120): Project {
  const p = prioritised(fixture());
  const [air] = p.signals;
  return {
    ...p, history: [], baselines: [], baseline: '',
    signals: [{ ...air, name: 'Airspeed', latencyMs, endToEndMs: 100 }, { ...air, id: ALT, name: 'Altitude', latencyMs: 5, endToEndMs: 100 }],
    devices: p.devices.map((d, i) => ({ ...d, uid: `ICD-DEV-000${i + 1}` })),
    messages: p.messages.map((m) => (m.id === 'M-1' ? { ...m, signalIds: [ALT] } : m)),
    roles: { ...p.roles, 'M-1': { TX: 'P', 'RX-1': 'S' } },
  };
}
/** The same as it is stored, with baseline 1.0 of it. */
export function released(p: Project = review(), label = '1.0'): Project {
  const q = p.records ? p : storable(p);
  const made = asBaseline(q, label);
  // As a release records it.
  const validation = { errors: 0, warnings: 0, accepted: 0, decisions: q.dispositions ?? [] };
  return { ...made, baselines: made.baselines.map((b) => (b.label === label ? { ...b, validation } : b)) };
}
export const change = (p: Project, id: string, to: object): Project => ({ ...p, signals: p.signals.map((s) => (s.id === id ? (Object.fromEntries(Object.entries({ ...s, ...to }).filter(([, v]) => v !== undefined)) as unknown as typeof s) : s)) });
export const corrected = (p: Project) => change(p, CAS, { latencyMs: 5 });
export const limitRemoved = (p: Project) => change(p, CAS, { endToEndMs: undefined });
export const warningsOf = (p: Project) => checksOf(p).findings.filter((f) => f.level === 'Warning');
export const acceptedOne = (p: Project) => acceptWarning(p, warningsOf(p)[0], 'We live with it.', 'Reviewer', '2026-05-07T00:00:00Z');
export { CAS };
