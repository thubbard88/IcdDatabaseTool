import { sampleProject } from '../src/webview/model/sample';
import type { Device, Project, Realization } from '../src/webview/model/types';

/**
 * The controlled case of issues #17, #20 and #21: airspeed in a 135-bit CAN
 * frame at 50 Hz on a 500 kbit/s bus, with a specified delay of 20 ms. The
 * end-to-end limit of 20 ms leaves nothing for the bus and the receiver, so
 * every receiver is late unless a test gives another. Five other frames bring one
 * pass of the bus to 650 bits, 1.30 ms, and add 8.45 points of load at any
 * airspeed rate. None has a frame ID, so the bus time is an estimate.
 */
export const CAS = 'ICD-SIG-0611';
export const REF = { realization: 'R-CAS', frame: 'R-CAS-F1', signal: CAS, receiver: 'RX-1' };

export function fixture(receivers: Record<string, Device['sampling']> = { 'RX-1': { method: 'zoh', rateHz: 200 } }): Project {
  const p = sampleProject();
  const device = (id: string, sampling?: Device['sampling']): Device => ({ id, title: id, diagram: { x: 0, y: 0 }, ports: [{ name: 'CAN', bus: 'CAN-A' }], ...(sampling ? { sampling } : {}) });
  const other = (n: number, payloadBytes: number, rateHz: number): Realization => ({ id: `R-${n}`, messageId: `M-${n}`, bus: 'CAN-A', title: '', frames: [{ id: `R-${n}-F1`, payloadBytes, rateHz }] });
  const others = [other(1, 8, 40), other(2, 8, 40), other(3, 8, 37), other(4, 0, 240), other(5, 0, 241)];
  return {
    ...p,
    signals: p.signals.filter((s) => s.id === CAS).map((s) => ({ ...s, latencyMs: 20, endToEndMs: 20 })),
    messages: [
      { id: 'M-CAS', name: 'AirData', subsystemId: 'air', signalIds: [CAS], requirements: [] },
      ...others.map((r) => ({ id: r.messageId, name: `Other_${r.messageId}`, subsystemId: 'air', signalIds: [], requirements: [] })),
    ],
    devices: [device('TX'), ...Object.entries(receivers).map(([id, s]) => device(id, s))],
    buses: p.buses.filter((b) => b.name === 'CAN-A'),
    realizations: [{ id: 'R-CAS', messageId: 'M-CAS', bus: 'CAN-A', title: '', frames: [{ id: 'R-CAS-F1', payloadBytes: 8, rateHz: 50 }] }, ...others],
    roles: Object.fromEntries([['M-CAS', { TX: 'P', ...Object.fromEntries(Object.keys(receivers).map((id) => [id, 'S'])) }], ...others.map((r) => [r.messageId, { TX: 'P' }])]) as Project['roles'],
    mappings: [], discreteLinks: [], connectors: [],
  };
}

/** The same bus, slowed down until it cannot carry what it is asked to. */
export const overloaded = (p: Project): Project => ({ ...p, buses: p.buses.map((b) => ({ ...b, bitRate: 20_000 })) });
export const withSignal = (p: Project, change: Partial<Project['signals'][number]>): Project => ({ ...p, signals: p.signals.map((s) => ({ ...s, ...change })) });
/** Frame IDs for every frame, in order, so that priorities are known. Airspeed has the lowest. */
export const prioritised = (p: Project): Project => ({ ...p, realizations: p.realizations.map((r, i) => ({ ...r, frames: r.frames.map((f) => ({ ...f, address: `0x${(0x105 - i).toString(16)}` })) })) });
