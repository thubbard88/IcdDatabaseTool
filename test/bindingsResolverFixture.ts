import { named } from '../src/storage/names';
import { recordsBehind } from '../src/storage/records';
import type { Integration } from '../src/webview/lib/bindings/data';
import { subscriptionOf } from '../src/webview/lib/sources';
import { emptyProject } from '../src/webview/model/empty';
import { sampleProject } from '../src/webview/model/sample';
import type { Configuration, Layout, Project, SignalBinding, SoftwareMapping, Target } from '../src/webview/model/types';

/**
 * The reference case of issue #276: ADAHRS-L sends air data to FCC-A, and here to FCC-B as well, on one CAN frame.
 * ADAHRS-C and ADAHRS-R, when asked for, send the airspeed to FCC-A too.
 */

export const CAS = 'ICD-SIG-0611';
export const SAT = 'ICD-SIG-0620';
export const [ADL, FCCA, FCCB, ADC, ADR] = [1, 2, 3, 4, 5].map((n) => `ICD-DEV-000${n}`);
const NAMES = ['ADAHRS-L', 'FCC-A', 'FCC-B', 'ADAHRS-C', 'ADAHRS-R'];
export const [FSW, SIMU, SIL, HIL, FTI] = ['ICD-TGT-0001', 'ICD-TGT-0002', 'ICD-TGT-100001', 'ICD-TGT-100002', 'ICD-TGT-100003'];
export const [DESKTOP, BENCH, AIRCRAFT] = ['ICD-CFG-000001', 'ICD-CFG-000002', 'ICD-CFG-000003'];

/** One float of 32 bits for each signal, so that the file for simulation has an encoding for the frame. */
const layoutOf = (signals: string[]): Layout => ({
  unit: 'byte', total: 8, perRow: 8, major: 0, reversed: false, origin: 0, byteOrder: 'little', colLeft: '', colRight: '', tickNote: '',
  fields: signals.map((signalId, i) => ({ tag: `V${i}`, name: `v${i}`, start: 4 * i, len: 4, color: '', detail: 'float32', signalId, code: { name: `v${i}`, value: 'float', raw: 'float' } })),
});

export function airData({ sources = 1, mappings = [] as SoftwareMapping[] } = {}): Project {
  const can = sampleProject().buses.find((b) => b.name === 'CAN-A')!;
  const sent = [{ from: 'ADAHRS-L', signals: [CAS, SAT], to: ['FCC-A', 'FCC-B'] }, { from: 'ADAHRS-C', signals: [CAS], to: ['FCC-A'] }, { from: 'ADAHRS-R', signals: [CAS], to: ['FCC-A'] }].slice(0, sources);
  const p = named({
    ...emptyProject(), buses: [can], subsystems: [{ id: 'air', name: 'Air data' }],
    signals: [
      { id: CAS, name: '[Calibrated Airspeed]', type: 'float', unit: 'kt', min: 0, max: 450 },
      { id: SAT, name: '[Static Air Temp]', type: 'float', unit: '°C', min: -70, max: 70 },
    ],
    devices: NAMES.slice(0, sources === 1 ? 3 : 2 + sources).map((id, i) => ({ id, uid: `ICD-DEV-000${i + 1}`, title: id, ports: [{ id: 'P1', name: 'CAN1', bus: 'CAN-A' }], diagram: { x: 0, y: i * 100 } })),
    messages: sent.map((m, i) => ({ id: `ICD-MSG-000${i + 1}`, name: `AirData_${i + 1}`, subsystemId: 'air', signalIds: m.signals, requirements: [] })),
    realizations: sent.map((_, i) => ({ id: `ICD-PHY-000${i + 1}`, messageId: `ICD-MSG-000${i + 1}`, bus: 'CAN-A', title: '', frames: [{ id: `ICD-PHY-000${i + 1}-F1`, address: `0x10${i}`, rateHz: 50, payloadBytes: 8, layout: layoutOf(sent[i].signals), code: { bytes: 8 } }] })),
    roles: Object.fromEntries(sent.map((m, i) => [`ICD-MSG-000${i + 1}`, Object.fromEntries([[m.from, 'P'], ...m.to.map((x) => [x, 'S'])])])),
    mappings,
  } as Project);
  return { ...p, records: recordsBehind(p) };
}

/** The subscription of an LRU, by name, to the message of the nth source. */
export const sub = (p: Project, receiver = 'FCC-A', n = 1): string => subscriptionOf(p, `ICD-MSG-000${n}`, receiver)!;

let last = 200000;
export const bind = (target: string, device: string, signalId: string, path: string, more: Partial<SignalBinding> = {}): SignalBinding =>
  ({ id: `ICD-BND-${++last}`, target, device, signalId, path, type: 'float32', unit: signalId === SAT ? '°C' : 'kt', ...more });

export const TARGETS: Target[] = [
  { id: SIL, key: 'sil', name: 'Desktop SIL', kind: 'software', names: 'lru', place: 3 },
  { id: HIL, key: 'hil', name: 'Bench HIL', kind: 'software', names: 'target', place: 4 },
  { id: FTI, key: 'fti', name: 'Recorder', kind: 'observer', names: 'target', place: 5 },
];

export const configurations = (): Configuration[] => [
  { id: DESKTOP, name: 'Desktop SIL', default: 'hardware', lrus: { [ADL]: SIL, [FCCA]: FSW } },
  { id: BENCH, name: 'HIL bench 01', default: 'hardware', lrus: { [ADL]: HIL } },
  { id: AIRCRAFT, name: 'Aircraft', default: 'hardware', lrus: {} },
];

/** The names of the table of the issue. Static air temp has none on the bench. */
export function reference(p: Project): { project: Project; data: Integration } {
  const mappings: SoftwareMapping[] = [
    { device: 'ADAHRS-L', signalId: CAS, variable: 'air.cas', type: 'float32', requirement: '' },
    { device: 'FCC-A', signalId: CAS, variable: 'calibratedAirspeed_mps', type: 'float32', requirement: '' },
    { device: 'FCC-A', signalId: SAT, variable: 'staticAirTemp', type: 'float32', requirement: '' },
  ];
  const signalBindings = [
    bind(SIL, ADL, CAS, 'model.cas_mps', { type: 'float64', unit: 'm/s' }),
    bind(SIL, ADL, SAT, 'model.sat_k', { type: 'float64', unit: 'K' }),
    bind(HIL, ADL, CAS, 'ADAHRS_L_CAS', { unit: 'm/s' }),
    bind(SIL, FCCA, CAS, 'inputs.cas_mps', { type: 'float64', unit: 'm/s', subscriptionId: sub(p) }),
  ];
  return { project: { ...p, mappings }, data: { targets: TARGETS, signalBindings, configurations: configurations() } };
}
