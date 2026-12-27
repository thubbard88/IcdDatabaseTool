import { emptyLayout } from '../src/core/dbc/bits';
import { projectWith } from '../src/core/editRecords';
import { install, transmit, wire } from '../src/core/instances/installations';
import { addDefinition, addInterface, releaseAll } from '../src/core/instances/revisions';
import { subscribe } from '../src/core/instances/subscriptions';
import type { InstanceDesign } from '../src/core/instances/types';
import { emptyProject } from '../src/core/model/empty';
import type { Comparison, Decisions } from '../src/core/supplier/compare';
import { takeAll } from '../src/webview/lib/supplier/settle';
import type { DeviceType, Frame, Project, Signal } from '../src/core/model/types';
import { readFile } from '../src/core/sheets/files';
import { designOfStored, keptToShow } from '../src/core/stored/records';
import { done, giver } from './instances/fixtures';
import { fromFiles, toFiles } from './present';
import { named } from '../src/core/stored/names';

/**
 * A fuel unit of a supplier, made up: messages of ten CAN frames, each frame with four values of 16 bits. It is released, and
 * two of it are installed, each on a bus of its own. A display reads the first message of both.
 */
export const UNIT = 'ICD-LRU-0700';
const type: DeviceType = { id: UNIT, name: 'Fuel unit', partNumber: 'FQ-7', revision: 'A', ports: [{ id: 'CAN1', protocol: 'CAN', variant: 'CAN 2.0B', direction: 'Bidirectional', rates: [500_000] }] };
export interface Line { id: string; name: string; can: string; start: number; length: number; scale: string; offset: string; unit: string; min: string; max: string; rate: string; text: string }

export function fuel(frames: number): { p: Project; design: () => InstanceDesign; lines: Line[] } {
  const newId = giver(0);
  const lines: Line[] = Array.from({ length: frames * 4 }, (_, i) => ({
    id: `FQ-${10_001 + i}`, name: `Probe ${i % 4} of tank ${Math.floor(i / 4)}`, can: `0x${(0x1000 + Math.floor(i / 4)).toString(16).toUpperCase()}`, start: (i % 4) * 16, length: 16,
    scale: '0.5', offset: '0', unit: 'kg', min: '0', max: '20000', rate: '10', text: '',
  }));
  const signals: Signal[] = lines.map((x, i) => ({ id: `ICD-SIG-${10_001 + i}`, name: `[${x.name}]`, type: 'float', unit: 'kg', min: 0, max: 20000, range: '0 to 20000', resolution: '1', rateHz: 5 }));
  const frame = (n: number): Omit<Frame, 'id'> => ({
    address: lines[n * 4].can, rateHz: 10, payloadBytes: 8, signalIds: signals.slice(n * 4, n * 4 + 4).map((s) => s.id), code: { name: `Tank_${n}`, bytes: 8 },
    layout: { ...emptyLayout(8, true), fields: signals.slice(n * 4, n * 4 + 4).map((s, k) => ({
      tag: `P${k}`, name: s.name, start: k * 16, len: 16, color: '#4ea1d3', detail: `bits ${k * 16}–${k * 16 + 15} · unsigned · 0.5 kg/LSB`, signalId: s.id, code: { name: `probe_${k}`, unit: 'kg', value: 'float', raw: 'u16', scale: 0.5 },
    })) },
  });
  const can = { ...structuredClone(emptyBus) };
  let d = {
    ...structuredClone(emptyProject().committed), signals, subsystems: [{ id: 'fuel', name: 'Fuel' }], deviceTypes: [type], buses: ['A', 'B'].map((x, i) => ({ ...can, id: `ICD-BUS-070${i}`, name: `CAN-${x}` })),
    definitions: [], interfaces: [], messages: [], subscriptions: [], realizations: [], mappings: [],
    devices: [{ id: 'ICD-DEV-0790', name: 'DISPLAY', title: 'Display', diagram: { x: 0, y: 0 }, ports: ['A', 'B'].map((x, i) => ({ id: `P${i + 1}`, name: `CAN${i + 1}`, bus: `ICD-BUS-070${i}` })) }],
  } as unknown as InstanceDesign;
  delete (d as { roles?: unknown }).roles;
  for (let g = 0; g * 10 < frames; g++) {
    const mine = Array.from({ length: Math.min(10, frames - g * 10) }, (_, i) => g * 10 + i);
    d = done(addDefinition(d, { name: `Fuel_${g}`, subsystemId: 'fuel', signalIds: mine.flatMap((n) => signals.slice(n * 4, n * 4 + 4).map((s) => s.id)), requirements: [], encodings: [{ id: '', name: 'CAN', frames: mine.map((n) => ({ ...frame(n), id: '' })) }] }, '1.0', newId));
  }
  d = done(addInterface(d, { name: 'Fuel unit', typeIds: [UNIT], inputs: [], outputs: d.definitions.map((x) => ({ id: '', definition: x.revisions[0].id, required: true, ports: ['CAN1'], encodings: [x.revisions[0].encodings[0].id], configurable: ['rate'] })) }, '1.0', newId));
  const own = d.interfaces[0].revisions[0].id;
  d = done(releaseAll(d, [...d.definitions.map((x) => x.revisions[0].id), own], 'A. Reviewer', '2026-01-10'));
  for (const i of [0, 1]) {
    d = done(install(d, { name: `FQU-${i + 1}`, title: 'Fuel unit', typeId: UNIT, interfaceRevision: own, diagram: { x: 100 * i, y: 100 } }, newId));
    const device = d.devices.at(-1)!;
    d = done(wire(d, device.id, 'P1', `ICD-BUS-070${i}`));
    const first = d.messages.find((m) => m.publisher === device.id)!;
    d = done(transmit(d, first.id, { bus: `ICD-BUS-070${i}`, port: 'P1' }, newId));
    d = done(subscribe(d, { messageId: first.id, device: 'ICD-DEV-0790' }));
  }
  d.mappings.push({ device: 'ICD-DEV-0790', signalId: signals[0].id, variable: 'fuel_probe_0', type: 'float', requirement: '' } as unknown as InstanceDesign['mappings'][number]);
  const p = named(fromFiles(toFiles(projectWith(emptyProject(), d))));
  return { p, design: () => designOfStored(keptToShow(p)), lines };
}
const emptyBus = { protocol: 'CAN', kind: 'CAN', settings: [['Bit rate', '500 kbit/s'], ['Identifier length', '29-bit']], color: '#4ea1d3', fill: '#123', diagram: { kind: 'link', route: 'straight' } };

const HEAD = 'Parameter ID,Signal name,CAN ID,Start bit,Length (bits),Scale,Offset,Unit,Minimum,Maximum,Rate (Hz),Description';
/** The workbook of the supplier, with a title above the table. */
export const csvText = (lines: Line[]): string => ['Fuel unit FQ-7 interface control document', '', HEAD, ...lines.map((x) => [x.id, x.name, x.can, x.start, x.length, x.scale, x.offset, x.unit, x.min, x.max, x.rate, x.text].join(','))].join('\n');
export const sheetFile = (lines: Line[], name = 'ICD-FQ7.csv') => readFile(name, new TextEncoder().encode(csvText(lines)));

/** The comparison once a person has taken the supplier's value for all that is left, and said that each new row is a new signal. */
export const takingAll = (at: (x: Decisions) => Comparison, said: Decisions): Comparison => at(takeAll(said, at(said)));
