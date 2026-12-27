import { createHash } from 'node:crypto';
import { settled } from '../src/storage/names';
import { addAnalogLink, addChannel, addReceiver, deleteAnalogLink, removeAnalogLink, removeChannel, removeReceiver, setAnalogField } from '../src/webview/lib/analogEdit';
import { withLogical } from '../src/webview/lib/addSignal';
import { candidateOf as withSignal, withProposals } from '../src/webview/lib/addSignalFrames';
import { newDraft } from '../src/webview/lib/addSignalReview';
import { checkMessage, mapMessage, newMessage, withPlans } from '../src/webview/lib/addMessage';
import { applyAssignment, proposeAssignment } from '../src/webview/lib/autoAssign';
import { removeBus } from '../src/webview/lib/busEdit';
import { candidateOf as withRate, newRate } from '../src/webview/lib/changeRate';
import { editSent, sentOf } from '../src/webview/lib/deliveredEdit';
import { addDevice, removeDevice } from '../src/webview/lib/deviceEdit';
import { addMessage, addToMessage, deleteMessage, editMessage, takeOut } from '../src/webview/lib/editMessage';
import { editSignal, formOf, replaceSignal } from '../src/webview/lib/editSignal';
import { candidateOf as withFix } from '../src/webview/lib/fixLatency';
import { draftOf, editFrame } from '../src/webview/lib/frameSettings';
import { setFrameAddress } from '../src/webview/lib/frames';
import { withBusTypes } from '../src/webview/lib/protocols';
import { remove } from '../src/webview/lib/removeRealization';
import { rename } from '../src/webview/lib/rename';
import { connectionsOf, newReplacement, replaced, withType } from '../src/webview/lib/replaceLru';
import { addLink, removeLink } from '../src/webview/lib/requirementLinks';
import { subscribe } from '../src/webview/lib/designEdits';
import { setRole, setRoles } from '../src/webview/lib/roleEdit';
import { withCandidate } from '../src/webview/lib/timingCandidate';
import type { DeviceType, Project } from '../src/webview/model/types';
import { hardware } from './addSignalFixture';

/**
 * Every kind of edit that changes messages, roles or what a message is sent on, and what each of them makes of the
 * sample. editAnswers.json holds what they made before they all went through lib/designEdits.ts.
 */

type Edit = (p: Project) => Project;
const [AIR, RATES] = ['ICD-MSG-0142', 'ICD-MSG-0143'];
const [CAS, ALT, SPARE] = ['ICD-SIG-0611', 'ICD-SIG-0612', 'ICD-SIG-0650'];
const [CAN, WORD] = ['ICD-PHY-0301', 'ICD-PHY-0302'];
const RATES_CAN = 'ICD-PHY-0303';
const [LINK, ANALOG] = ['ICD-PHY-0308-A1', 'ICD-SIG-0670'];
const after = (...edits: Edit[]): Edit => (p) => edits.reduce((q, e) => e(q), p);
const last = <T,>(xs: T[]): T => xs[xs.length - 1];
const signal = (p: Project, id: string) => formOf(p.signals.find((s) => s.id === id)!);
const frame = (p: Project, id: string) => p.realizations.flatMap((r) => r.frames).find((f) => f.id === id)!;
const cell = (messageId: string, device: string) => ({ messageId, device });
const form = { name: 'Brand_New', description: 'Words', subsystem: 'air', newSubsystem: '' };
const REF = { realization: CAN, frame: `${CAN}-F1`, signal: CAS, receiver: 'FCC-A' };
const sent = (id: string, change: object): Edit => (p) => editSent(p, id, CAS, { ...sentOf(p, id, CAS)!, ...change }).project;
const settings = (id: string, change: object): Edit => (p) => editFrame(p, id, { ...draftOf(frame(p, id)), ...change }).project;
const link: Edit = (p) => addAnalogLink(p, { name: 'AN-NEW', messageId: RATES, quantity: 'voltage', wiring: 'differential', source: 'converter', receivers: [{ device: 'FCC-A', kind: 'converter' }] });
const newChannel = (p: Project) => last(p.realizations).channels![0];

const newSignal = (p: Project, message: object) => {
  const d = newDraft(p);
  const s = { ...d.signal, name: 'Probe Heater Current', unit: 'A', min: '0', max: '25', resolution: '0.1', rateHz: '20', latencyMs: '80' };
  return { ...d, signal: s, message: { ...d.message, ...message } };
};
const FRESH = { mode: 'new', name: 'Probe_Health', subsystem: 'air', publisher: 'ADC-1', receivers: ['FCC-A', 'FCC-B'] };
const THERE = { mode: 'existing', existing: AIR, publisher: 'ADC-1', receivers: ['FCC-A', 'FCC-B', 'EICAS', 'DCU'] };
const flow: Edit = (p) => {
  const d = withPlans(p, { ...newMessage(p, { bus: 'CAN-B', publisher: 'ADC-1' }), name: 'Probe_Health', subsystem: 'air', signals: [CAS, ALT, 'ICD-SIG-0613', 'ICD-SIG-0621'], receivers: ['FCC-A', 'FCC-B'] });
  return mapMessage(d, checkMessage(p, d)).project;
};
/** Other hardware with other names for the ports, which the analog channels write down. */
const swap: Edit = (p) => {
  const device = p.devices.find((d) => p.realizations.some((r) => r.channels?.some((c) => c.source.device === d.id)))!;
  const type: DeviceType = { id: 'ICD-LRU-0990', name: 'Other names', ports: device.ports.filter((x) => x.bus).map((x, i) => ({ id: `N${i}`, protocol: p.buses.find((b) => b.name === x.bus)!.protocol, direction: 'Bidirectional' })) };
  const q = { ...p, deviceTypes: [...(p.deviceTypes ?? []), type] };
  return replaced(q, { ...withType(newReplacement(q, { device: device.uid }), type.id), identity: 'keep', map: Object.fromEntries(connectionsOf(q, device).map((c, i) => [c.key, `N${i}`])) });
};

export const EDITS: Record<string, Edit> = {
  'a role for a device that had none': (p) => setRole(p, cell(AIR, 'DCU'), 'S'),
  'a second publisher': (p) => setRole(p, cell(AIR, 'FCC-A'), 'P'),
  'a role taken away': (p) => setRole(p, cell(AIR, 'FCC-B'), ''),
  // Not with setRoles, which refuses AirData_Rates since #307, as it is not defined.
  'many roles at once': (p) => subscribe(p, [cell(AIR, 'DCU'), cell(RATES, 'DCU'), cell(RATES, 'EICAS')]),
  'many roles taken away': (p) => setRoles(p, [cell(AIR, 'FCC-B'), cell(RATES, 'FCC-B'), cell(RATES, 'ADC-1')], '').project,
  'a device removed after its role': after((p) => addDevice(p, 'SPARE-1', 'Spare'), (p) => setRole(p, cell(AIR, 'SPARE-1'), 'S'), (p) => setRole(p, cell(AIR, 'SPARE-1'), ''), (p) => removeDevice(p, 'SPARE-1')),
  'a device renamed': (p) => rename(p, 'devices', 'FCC-A', 'FCC-1'),
  'a new message': (p) => addMessage(p, form),
  'a new message in a new subsystem': (p) => addMessage(p, { ...form, subsystem: '+', newSubsystem: 'Heating' }),
  'a message described': (p) => editMessage(p, AIR, { ...form, name: 'Air_Data' }),
  'a message deleted': after((p) => addMessage(p, form), (p) => setRole(p, cell(last(p.messages).id, 'DCU'), 'P'), (p) => setRole(p, cell(last(p.messages).id, 'DCU'), ''), (p) => deleteMessage(p, last(p.messages).id)),
  'a requirement linked': (p) => addLink(p, AIR, { id: 'SYS-1', title: 'A title', url: 'https://example.com/1' }),
  'a requirement no longer linked': after((p) => addLink(p, AIR, { id: 'SYS-1', title: 'A title', url: '' }), (p) => removeLink(p, AIR, 'SYS-1')),
  'a signal put into a message': (p) => addToMessage(p, AIR, SPARE),
  'a signal taken out of a message': (p) => takeOut(p, AIR, CAS)!.project,
  'a signal taken out of an analog message': (p) => takeOut(p, 'ICD-MSG-0163', ANALOG)!.project,
  'a signal renamed': after((p) => ({ ...p, signals: [...p.signals, { id: 'ICD-SIG-0999', name: '[Fresh]', type: 'uint', min: 0, max: 200, rateHz: 10 }] }), (p) => addToMessage(p, AIR, 'ICD-SIG-0999'), (p) => editSignal(p, 'ICD-SIG-0999', { ...signal(p, 'ICD-SIG-0999'), name: 'Fresher' })),
  'a signal replaced': (p) => replaceSignal(p, CAS, { ...signal(p, CAS), rateHz: '25', latencyMs: '900' }),
  'an analog signal replaced': (p) => replaceSignal(p, ANALOG, { ...signal(p, ANALOG), rateHz: '25' }),
  'an address': (p) => setFrameAddress(p, `${CAN}-F1`, '0x123'),
  'an address cleared': (p) => setFrameAddress(p, `${CAN}-F1`, ''),
  'a label': (p) => setFrameAddress(p, `${WORD}-F1`, '310'),
  'settings of a frame': settings(`${CAN}-F1`, { label: 'Main', jitter: '0.5' }),
  'settings of a frame without an address': after((p) => setFrameAddress(p, `${CAN}-F1`, ''), settings(`${CAN}-F1`, { label: 'Main', priority: '7', jitter: '0.5', payload: '8' })),
  'a longer payload': settings('EXAMPLE-SER-F1', { payload: '20' }),
  'the rate and place of a signal': sent(`${CAN}-F1`, { rateHz: '20', offset: '-1' }),
  'the rate of an example': sent('EXAMPLE-SER-F1', { rateHz: '20' }),
  'another rate': (p) => withRate(p, { ...newRate(p, { signal: CAS, rateHz: 100 }), frames: { [`${CAN}-F1`]: null } }),
  'another rate that is needed too': (p) => withRate(p, { ...newRate(p, { signal: CAS, rateHz: 100 }), frames: { [`${CAN}-F1`]: null, [`${WORD}-F1`]: '40' }, requirement: true }),
  'a trial of a rate': (p) => withCandidate(p, REF, { frameHz: 100, receiverHz: 80 }),
  'a correction of a delay': (p) => withFix(p, { ref: REF, receiverHz: '80', method: '', address: '0x011' }),
  'a message put on buses': after((p) => remove(p, RATES_CAN), (p) => applyAssignment(p, proposeAssignment(p, RATES))),
  'a message laid out again': (p) => applyAssignment(p, proposeAssignment(p, AIR, { replace: true })),
  'a realization removed': (p) => remove(p, CAN),
  'a frame removed': (p) => remove(p, WORD, `${WORD}-F2`),
  'the last but one frame removed': after((p) => remove(p, WORD, `${WORD}-F2`), (p) => remove(p, WORD, `${WORD}-F3`), (p) => remove(p, WORD, `${WORD}-F4`)),
  'a bus deleted with its examples': (p) => removeBus({ ...p, devices: p.devices.map((d) => ({ ...d, ports: d.ports.filter((x) => x.bus !== 'RS422-M1') })), connectors: [] }, 'RS422-M1'),
  'an analog link': link,
  'an analog channel taken out and put back': after(link, (p) => removeChannel(p, newChannel(p).id)),
  'an analog channel added': after(link, (p) => { const c = newChannel(p); return addChannel(removeChannel(p, c.id), last(p.realizations).id, c.signalId); }),
  'an analog receiver': after((p) => removeReceiver(p, LINK, 'DCU'), (p) => addReceiver(p, LINK, 'DCU', 'direct')),
  'an analog value': (p) => setAnalogField(p, LINK, 'source', 'impedanceOhm', { value: 12, basis: 'assumed' }),
  'an analog link deleted': after(link, (p) => deleteAnalogLink(p, 'AN-NEW')),
  'an analog link without channels deleted': after(link, (p) => remove(p, last(p.realizations).id), (p) => removeAnalogLink(p, 'AN-NEW')),
  'a signal with a new message': (p) => withLogical(p, newSignal(p, FRESH) as never),
  'a new message nobody has a part in': (p) => withLogical(p, newSignal(p, { ...FRESH, publisher: 'NOBODY', receivers: [] }) as never),
  'a signal for a message there is': (p) => withLogical(p, newSignal(p, THERE) as never),
  'Add signal, with its frames': (p) => withSignal(p, withProposals(p, newSignal(p, FRESH) as never)),
  'Add signal, into frames there are': (p) => withSignal(p, withProposals(p, newSignal(p, THERE) as never)),
  'Add message, with its frames': flow,
  'Replace LRU, with analog ends': swap,
};

/** Hardware that all of them have something to work on. */
export const start = (): Project => hardware();
/** As the store makes an edit. */
export const made = (p: Project, name: string): Project => withBusTypes(p.busTypes, () => settled(EDITS[name](p)));

/** The answers were recorded with the sample message in the words of before #261, so those are put back before comparing. */
const asRecorded = (s: string) => s.replace('rate and specified delay, and each frame below', 'rate and latency requirement, and each realization below').replace('added by this frame', 'added by this realization');
const sum = (v: unknown) => createHash('sha256').update(asRecorded(JSON.stringify(v) ?? '')).digest('hex').slice(0, 12);
/** What became of messages, roles and transmissions, with the order in which it is written down. Only what differs, so that other changes to the sample leave it alone. */
export function answer(p: Project, q: Project): string {
  const was = new Set([...p.messages, ...p.realizations].map((x) => JSON.stringify(x)));
  const fresh = <T extends { id: string }>(xs: T[]) => xs.map((x, i) => (was.has(JSON.stringify(x)) ? '' : `${i} ${JSON.stringify(x)}`)).filter(Boolean);
  const gone = (a: { id: string }[], b: { id: string }[]) => a.filter((x) => !b.some((y) => y.id === x.id)).map((x) => x.id);
  const rows = Object.entries(q.roles).filter(([m, row]) => JSON.stringify(row) !== JSON.stringify(p.roles[m]));
  const ids = Object.entries(q.removedIds ?? {}).filter(([id]) => !p.removedIds?.[id]);
  return [
    fresh(q.messages).length, fresh(q.realizations).length, rows.length, [...gone(p.messages, q.messages), ...gone(p.realizations, q.realizations)].join(' ') || '-',
    sum([fresh(q.messages), fresh(q.realizations), rows, ids, Object.keys(p.roles).filter((m) => !(m in q.roles))]),
  ].join(' / ');
}
