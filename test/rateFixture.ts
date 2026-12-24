import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';
import { CAS, fixture, REF, withSignal } from './timingFixture';

export const OTHER = 'ICD-SIG-7001';
export const CAN = REF.frame;
export const ETH = 'R-CAS-ETH-F1';
/** Airspeed shares its frame with another signal, and is sent on Ethernet as well. */
export function shared(change: Parameters<typeof withSignal>[1] = {}): Project {
  const p = withSignal(fixture({ 'RX-1': { method: 'zoh', rateHz: 200 }, 'RX-2': { method: 'zoh', rateHz: 50 } }), { latencyMs: 20, endToEndMs: 60, rateHz: 50, ...change });
  const eth = sampleProject().buses.find((b) => b.name === 'ETH-AV1')!;
  return {
    ...p, baselines: [], committed: { ...p.committed, signals: [] },
    signals: [...p.signals, { ...p.signals[0], id: OTHER, name: '[Static_Pressure]', rateHz: 25 }],
    messages: p.messages.map((m) => (m.id === 'M-CAS' ? { ...m, signalIds: [CAS, OTHER] } : m)),
    buses: [...p.buses, eth],
    devices: [...p.devices.map((d) => (d.id === 'TX' ? { ...d, ports: [...d.ports, { name: 'ETH', bus: eth.name }] } : d)), { id: 'RX-3', title: 'RX-3', diagram: { x: 0, y: 0 }, ports: [{ name: 'ETH', bus: eth.name }], sampling: { method: 'zoh', rateHz: 100 } }],
    realizations: [...p.realizations, { id: 'R-CAS-ETH', messageId: 'M-CAS', bus: eth.name, title: '', frames: [{ id: ETH, payloadBytes: 8, rateHz: 50 }] }],
    roles: { ...p.roles, 'M-CAS': { ...p.roles['M-CAS'], 'RX-3': 'S' } },
  };
}
