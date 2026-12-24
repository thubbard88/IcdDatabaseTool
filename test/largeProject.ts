import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';

/** The sample with its signals, messages and realizations repeated under new IDs on the same devices and buses. 60 copies hold 1080 signals. */
export function largeProject(copies: number): Project {
  const s = sampleProject();
  const renamed = <T,>(value: T, i: number): T => (i === 0 ? value
    : JSON.parse(JSON.stringify(value).replace(/(ICD-SIG-|ICD-MSG-|ICD-PHY-)(\d+)/g, `$1${i}$2`).replace(/"EXAMPLE-/g, `"EXAMPLE${i}-`)) as T);
  const every = <T,>(pick: (p: Project) => T): T[] => Array.from({ length: copies }, (_, i) => renamed(pick(s), i));
  return {
    ...s, signals: every((p) => p.signals).flat(), messages: every((p) => p.messages).flat(), realizations: every((p) => p.realizations).flat(),
    mappings: every((p) => p.mappings).flat(), roles: Object.assign({}, ...every((p) => p.roles)),
  };
}

/** An invented project of a whole aircraft: every device on one to four buses, every message published once and received by up to four others. */
export function manyDevices(devices = 400, buses = 60, messages = 1500): Project {
  const s = sampleProject();
  const pad = (n: number, w = 4) => String(n + 1).padStart(w, '0');
  const KINDS = [['ADC', 'Air data computer'], ['FCC', 'Flight control computer'], ['RDC', 'Remote data concentrator'], ['ACE', 'Actuator control electronics'], ['PDU', 'Power distribution unit']];
  const deviceTypes = KINDS.map(([name, title], i) => ({ id: `ICD-LRU-${pad(i)}`, name: title, partNumber: `${name}-3000`, revision: 'A', ports: [] }));
  const name = (i: number) => `${KINDS[i % 5][0]}-${Math.floor(i / 5) + 1}`;
  const bus = (i: number) => `CAN-${i + 1}`;
  const can = s.buses.find((b) => b.name === 'CAN-A')!;
  // Neighbours share a bus, so that what they publish arrives.
  const on = (i: number) => (i % 40 === 39 ? [] : [...new Set([i % buses, ...(i % 3 === 0 ? [(i + 7) % buses, (i + 21) % buses] : [])])]);
  const signals = Array.from({ length: messages }, (_, i) => ({ id: `ICD-SIG-${pad(i)}`, name: `Value ${i + 1}`, type: 'float' as const, unit: 'V', min: 0, max: 10, rateHz: 10, latencyMs: 200 }));
  const publisher = (m: number) => { const d = m % devices; return d % 40 === 39 ? d - 1 : d; };
  const receivers = (m: number) => Array.from({ length: 1 + (m % 4) }, (_, k) => (publisher(m) % buses) + buses * ((m + k) % Math.floor(devices / buses))).filter((d) => d % 40 !== 39 && d !== publisher(m));
  return {
    ...s, deviceTypes, signals, discreteLinks: [], connectors: [], history: [], baselines: [],
    buses: Array.from({ length: buses }, (_, i) => ({ ...can, name: bus(i), id: `ICD-BUS-${pad(i)}`, diagram: { kind: 'bar' as const, x: 128, y: 200 + i * 160, w: 912 } })),
    devices: Array.from({ length: devices }, (_, i) => ({
      id: name(i), uid: `ICD-DEV-${pad(i)}`, title: `${KINDS[i % 5][1]} ${Math.floor(i / 5) + 1}`, ...(i % 7 ? { typeId: deviceTypes[i % 5].id } : {}),
      ports: on(i).map((b, k) => ({ name: `CAN${k + 1}`, bus: bus(b) })), ...(i % 4 ? { sampling: { method: 'zoh', rateHz: 50 } } : {}),
      diagram: { x: 160 + (i % 20) * 240, y: 12000 + Math.floor(i / 20) * 160 },
    })),
    messages: signals.map((x, i) => ({ id: `ICD-MSG-${pad(i)}`, name: `Message_${i + 1}`, subsystemId: s.subsystems[i % s.subsystems.length].id, signalIds: [x.id], requirements: [] })),
    realizations: signals.map((_, i) => ({ ...s.realizations.find((r) => r.id === 'ICD-PHY-0303')!, id: `ICD-PHY-${pad(i)}`, messageId: `ICD-MSG-${pad(i)}`, bus: bus(publisher(i) % buses), frames: [{ id: `ICD-PHY-${pad(i)}-F1`, address: `0x${(i + 1).toString(16).toUpperCase().padStart(3, '0')}`, rateHz: 10, payloadBytes: 8 }] })),
    roles: Object.fromEntries(signals.map((_, i) => [`ICD-MSG-${pad(i)}`, { ...Object.fromEntries(receivers(i).map((d) => [name(d), 'S' as const])), [name(publisher(i))]: 'P' as const }])),
    mappings: signals.flatMap((x, i) => (i % 2 ? [] : [{ device: name(publisher(i)), signalId: x.id, variable: `v_${i}`, type: 'float', requirement: '' }])),
  };
}
