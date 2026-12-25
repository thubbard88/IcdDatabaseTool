import { applyAssignment, proposeAssignment } from '../src/webview/lib/autoAssign';
import { addBus } from '../src/webview/lib/busEdit';
import { setFrameAddress } from '../src/webview/lib/frames';
import { sampleProject } from '../src/webview/model/sample';
import type { Layout, Project, Signal } from '../src/webview/model/types';
import { byHand } from './present';

/** A message that is defined in both layers, for the tests of issue #307. */
export const M = 'ICD-MSG-NEW';
export const [NUMBER, COUNT, STATE, FLAG] = ['ICD-SIG-91', 'ICD-SIG-92', 'ICD-SIG-93', 'ICD-SIG-94'];
export const signals: Signal[] = [
  { id: NUMBER, name: '[Speed]', type: 'float', unit: 'kt', min: 0, max: 400, range: '0 to 400', resolution: '0.1', rateHz: 50 },
  { id: COUNT, name: '[Count]', type: 'uint', min: 0, max: 255, range: '0 to 255', resolution: '1', rateHz: 50 },
  { id: STATE, name: '[State]', type: 'enum', enumValues: [{ value: 0, name: 'Off', meaning: '' }, { value: 1, name: 'On', meaning: '' }], onChange: true },
  { id: FLAG, name: '[Flag]', type: 'bool', rateHz: 50 },
];

const ADDRESS: Record<string, string> = { CAN: '0x123', 'CAN FD': '0x123', 'ARINC 429': '', Ethernet: '0x0010', 'RS-422': '0x21', FlexRay: '12, 0/2, A' };
/** A message of every kind of signal, sent on one bus with everything stated. */
export function sent(protocol: string): Project {
  let p = addBus(byHand(sampleProject()), 'NEW-1', protocol);
  p = {
    ...p, signals: [...p.signals, ...structuredClone(signals)],
    messages: [...p.messages, { id: M, name: 'New_Message', subsystemId: p.subsystems[0].id, signalIds: signals.map((s) => s.id), requirements: [] }],
    devices: p.devices.map((d) => (d.id === 'ADC-1' ? { ...d, ports: [...d.ports, { name: 'NEW', bus: 'NEW-1', role: 'Transmitter' as const }] } : d.id === 'FCC-A' ? { ...d, ports: [...d.ports, { name: 'NEW', bus: 'NEW-1', role: 'Receiver' as const }] } : d)),
    roles: { ...p.roles, [M]: { 'ADC-1': 'P', 'FCC-A': 'S' } },
  };
  p = applyAssignment(p, proposeAssignment(p, M));
  own(p).frames.forEach((f, i) => { p = setFrameAddress(p, f.id, ADDRESS[protocol] || String(210 + i)); });
  return p;
}
export const own = (p: Project) => p.realizations.find((r) => r.messageId === M)!;

const bytes = (own: [id: string, name: string][]): Layout => ({
  unit: 'bit', total: own.length * 8, perRow: 8, major: 8, reversed: true, origin: 0, byteOrder: 'little', bitNumbering: 'lsb0', colLeft: 'bit 7', colRight: 'bit 0', tickNote: '',
  fields: own.map(([signalId, name], i) => ({ tag: `F${i}`, name, start: i * 8, len: 8, color: '#6cb0ff', detail: '', signalId, code: { name: `f${i}`, value: 'float', raw: 'u8', scale: 1 } })),
});
/** The same project with one message defined in both layers, on every bus it is sent on. */
export function stated(p: Project, messageId: string): Project {
  const own = p.messages.find((m) => m.id === messageId)!;
  const ids = own.signalIds.length ? own.signalIds : [FLAG];
  let q: Project = {
    ...p,
    messages: p.messages.map((m) => (m === own ? { ...m, signalIds: ids } : m)),
    // Eight bits for each signal, in a frame that has no layout yet.
    realizations: p.realizations.map((r) => (r.messageId !== messageId ? r : { ...r, frames: r.frames.map((f, n) => (f.layout || n ? f : { ...f, layout: bytes(ids.map((id) => [id, p.signals.find((x) => x.id === id)?.name ?? id])) })) })),
    signals: [...p.signals, ...(ids[0] === FLAG ? signals.filter((s) => s.id === FLAG) : [])].map((s) => (!ids.includes(s.id) ? s : {
      ...s, ...(s.onChange || s.rateHz ? {} : { rateHz: 10 }),
      ...(s.type === 'enum' ? { enumValues: s.enumValues ?? [{ value: 0, name: 'Off', meaning: '' }, { value: 1, name: 'On', meaning: '' }] } : s.type === 'bool' ? {} : { min: s.min ?? 0, max: s.max ?? 100, range: s.range ?? '0 to 100', resolution: s.resolution ?? '1' }),
    })),
  };
  q.realizations.filter((r) => r.messageId === messageId).flatMap((r) => r.frames).forEach((f, i) => { if (!f.address) q = setFrameAddress(q, f.id, `0x${(0x200 + i).toString(16)}`); });
  return q;
}
