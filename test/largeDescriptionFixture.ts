import { named } from '../src/storage/names';
import { addDefinition, addInterface } from '../src/webview/lib/instances/revisions';
import type { Edited, InstanceDesign } from '../src/webview/lib/instances/types';
import { projectWith } from '../src/webview/lib/editRecords';
import { emptyProject } from '../src/webview/model/empty';
import type { DeviceType, Frame, Project, Signal } from '../src/webview/model/types';
import { done, giver } from './instances/fixtures';
import { fromFiles, toFiles } from './present';

/**
 * One description with 300 ARINC 429 words, made up: 30 messages of 10 words on two ports, and one CAN message of two frames
 * on a third port. The signals "Sensor 7 of group 3" and "Sensor 1 of group 20" have no range, so two words are incomplete.
 */
export const LARGE = 'ICD-LRU-0009';

const type: DeviceType = {
  id: LARGE, name: 'Sensor concentrator', partNumber: 'SC-300', revision: 'A',
  ports: [
    { id: 'A429-TX1', protocol: 'ARINC 429', direction: 'Transmit', rates: [100_000] },
    { id: 'A429-TX2', protocol: 'ARINC 429', direction: 'Transmit', rates: [100_000] },
    { id: 'CAN1', protocol: 'CAN', variant: 'CAN 2.0B', direction: 'Bidirectional', rates: [500_000] },
  ],
};
const signal = (n: number, name: string, ranged = true): Signal => ({
  id: `ICD-SIG-${String(n).padStart(4, '0')}`, name: `[${name}]`, type: 'float', unit: 'kt', resolution: '0.5', rateHz: 20,
  ...(ranged ? { min: 0, max: 500, range: '0 to 500' } : {}),
});
const word = (label: string, s: Signal): Omit<Frame, 'id'> => ({
  label, address: `0${label}`, rateHz: 20, signalIds: [s.id], code: { name: `Label_${label}`, bytes: 4 },
  layout: {
    unit: 'bit', total: 32, perRow: 32, major: 8, reversed: true, origin: 1, colLeft: '', colRight: '', tickNote: '', fields: [
      { tag: 'LBL', name: 'Label', start: 0, len: 8, color: '#4ea1d3', detail: 'bits 1–8', code: { name: `label_${label}`, value: 'u8', raw: 'u8' } },
      { tag: 'SDI', name: 'SDI', start: 8, len: 2, color: '#4ea1d3', detail: 'bits 9–10 · 00 = all receivers' },
      { tag: 'VAL', name: s.name.slice(1, -1), start: 10, len: 19, color: '#4ea1d3', detail: 'bits 11–29', signalId: s.id, code: { name: 'value', unit: 'kt', value: 'float', raw: 'i32', bitLength: 19, scale: 0.5 } },
    ],
  },
});

export function large(groups = 30): Project {
  const newId = giver(0);
  const signals: Signal[] = [];
  for (let g = 0; g < groups; g++) for (let i = 0; i < 10; i++) signals.push(signal(g * 10 + i + 1, `Sensor ${i} of group ${g}`, !((g === 3 && i === 7) || (g === 20 && i === 1))));
  const extra = [signal(9001, 'Cabin pressure'), signal(9002, 'Duct temperature')];
  let d = {
    ...structuredClone(emptyProject().committed), signals: [...signals, ...extra], subsystems: [{ id: 'air', name: 'Sensors' }], deviceTypes: [type],
    definitions: [], interfaces: [], messages: [], subscriptions: [], realizations: [], devices: [], mappings: [],
  } as unknown as InstanceDesign;
  delete (d as { roles?: unknown }).roles;
  const change = (next: Edited) => { d = done(next); };
  const outputs: { definition: string; port: string; encoding: string }[] = [];
  const add = (name: string, ids: string[], protocol: string, port: string, frames: Omit<Frame, 'id'>[]) => {
    change(addDefinition(d, { name, subsystemId: 'air', signalIds: ids, requirements: [], encodings: [{ id: '', name: protocol, frames: frames.map((f) => ({ ...f, id: '' })) }] }, '1.0', newId));
    const r = d.definitions.at(-1)!.revisions[0];
    outputs.push({ definition: r.id, port, encoding: r.encodings[0].id });
  };
  for (let g = 0; g < groups; g++) {
    const mine = signals.slice(g * 10, g * 10 + 10);
    // Labels 001 upwards, for each port by itself.
    add(`Group_${g}`, mine.map((s) => s.id), 'ARINC 429', g % 2 ? 'A429-TX2' : 'A429-TX1', mine.map((s, i) => word((Math.floor(g / 2) * 10 + i + 1).toString(8).padStart(3, '0'), s)));
  }
  add('Cabin', extra.map((s) => s.id), 'CAN', 'CAN1', extra.map((s, i) => ({
    address: `0x18${i}`, rateHz: 10, payloadBytes: 8, signalIds: [s.id],
    layout: { unit: 'bit', total: 64, perRow: 8, major: 8, reversed: true, origin: 0, byteOrder: 'little', colLeft: '', colRight: '', tickNote: '', fields: [{ tag: 'VAL', name: s.name.slice(1, -1), start: 0, len: 16, color: '#4ea1d3', detail: 'bits 0–15', signalId: s.id, code: { name: 'value', value: 'float', raw: 'u16', scale: 0.5 } }] },
  })));
  change(addInterface(d, {
    name: 'Concentrator interface', typeIds: [LARGE], inputs: [],
    outputs: outputs.map((o) => ({ id: '', definition: o.definition, required: true, ports: [o.port], encodings: [o.encoding], configurable: [] })),
  }, '1.0', newId));
  return named(fromFiles(toFiles(projectWith(emptyProject(), d))));
}
