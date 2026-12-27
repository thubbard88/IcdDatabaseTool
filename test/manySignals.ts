import { named } from '../src/core/stored/names';
import { recordsBehind } from '../src/core/stored/records';
import { emptyProject } from '../src/core/model/empty';
import { sampleProject } from '../src/webview/model/sample';
import type { Project, SoftwareMapping } from '../src/core/model/types';

const no = (kind: string, n: number) => `ICD-${kind}-${String(n).padStart(6, '0')}`;

/** 10,000 signals: ten in a message, each message in a frame on one of the buses from one LRU to two others, and a variable without a path at each end. */
export function big({ signals = 10_000, lrus = 200, buses = 40 } = {}): Project {
  const can = sampleProject().buses.find((b) => b.name === 'CAN-A')!;
  const messages = Array.from({ length: signals / 10 }, (_, i) => i);
  const name = (i: number) => `LRU-${i % lrus}`;
  // The LRUs of one bus are those whose number leaves the same rest.
  const ends = (i: number) => { const bus = i % buses; const at = Math.floor(i / buses); const of = lrus / buses; return { bus, from: name(bus + buses * (at % of)), to: [1, 2].map((k) => name(bus + buses * ((at + k) % of))) }; };
  const holds = (i: number) => Array.from({ length: 10 }, (_, k) => no('SIG', i * 10 + k + 1));
  const mappings = messages.flatMap((i) => [ends(i).from, ...ends(i).to].flatMap((device) => holds(i).map((signalId): SoftwareMapping => ({ device, signalId, variable: `v_${signalId.slice(-6)}`, type: 'float32', requirement: '' }))));
  const p = named({
    ...emptyProject(), subsystems: [{ id: 'air', name: 'Air data' }],
    buses: Array.from({ length: buses }, (_, i) => ({ ...can, id: no('BUS', i + 1), name: `CAN-${i}`, code: `CAN-${i}` })),
    signals: Array.from({ length: signals }, (_, i) => ({ id: no('SIG', i + 1), name: `[Signal ${i + 1}]`, type: 'float', unit: 'kt', min: 0, max: 450 })),
    devices: Array.from({ length: lrus }, (_, i) => ({ id: name(i), uid: no('DEV', i + 1), code: name(i), title: name(i), ports: [{ id: 'P1', name: 'CAN1', bus: `CAN-${i % buses}` }], diagram: { x: 0, y: i * 100 } })),
    messages: messages.map((i) => ({ id: no('MSG', i + 1), name: `M_${i + 1}`, subsystemId: 'air', signalIds: holds(i), requirements: [] })),
    realizations: messages.map((i) => ({ id: no('PHY', i + 1), messageId: no('MSG', i + 1), bus: `CAN-${ends(i).bus}`, title: '', frames: [{ id: `${no('PHY', i + 1)}-F1`, address: `0x${(i + 1).toString(16)}`, rateHz: 50, payloadBytes: 64, signalIds: holds(i) }] })),
    roles: Object.fromEntries(messages.map((i) => { const { from, to } = ends(i); return [no('MSG', i + 1), Object.fromEntries([[from, 'P'], ...to.map((x) => [x, 'S'])])]; })),
    mappings,
  } as unknown as Project);
  return { ...p, records: recordsBehind(p) };
}
