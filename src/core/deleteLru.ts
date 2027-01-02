import type { Project } from './model/types';
import type { ScreenId, Target } from './places';
import { deviceUses, type DeviceUse } from './deviceEdit';
import { linksTo } from './blocks/bindings';
import { projectWith } from './editRecords';
import { removeDevice } from './instances/installations';
import type { InstanceDesign, SourceMapping } from './instances/types';
import { deviceName, deviceOf, inputsOf, interfaceRevision, messageLabel } from './instances/values';
import { list, plural } from './routing';

/** Deleting an LRU with everything that only it has, as one edit: what goes, who loses a source, and what stays. */

export interface Line { text: string; screen?: ScreenId; param?: string; target?: Target }
export interface DeleteReview {
  /** What something else needs. It has to be settled first, and nothing is deleted until then. */
  needs: DeviceUse[];
  /** Why the edit is refused beside those. */
  problems: string[];
  goes: string[];
  /** Each receiver that loses a source, with what it has left. */
  loses: Line[];
  /** What nothing uses any more, or what others go on using. */
  stays: Line[];
  /** The project afterwards, for the checks. */
  project?: Project;
}

/** `id` is the permanent ID. */
export function reviewDelete(p: Project, d: InstanceDesign, id: string): DeleteReview {
  const device = deviceOf(d, id);
  if (!device) return { needs: [], problems: ['It is no longer in this project.'], goes: [], loses: [], stays: [] };
  const name = deviceName(d, id);
  const needs = deviceUses(p, name).filter((u) => !u.own);
  const { design: after, problems } = removeDevice(d, id);
  if (needs.length || problems.length) return { needs, problems: needs.length ? [] : problems, goes: [], loses: [], stays: [] };

  const busName = (bus: string) => d.buses.find((b) => b.id === bus)?.name ?? bus;
  // Looked up for every message of the project. What stays is the same afterwards as before.
  const messages = new Map(d.messages.map((m) => [m.id, m]));
  const revisions = new Map(d.definitions.flatMap((x) => x.revisions).map((r) => [r.id, r]));
  const label = (messageId: string) => { const m = messages.get(messageId); return m ? messageLabel(d, m) : messageId; };
  const signalsOf = (messageId: string) => revisions.get(messages.get(messageId)?.definition ?? '')?.signalIds ?? [];
  const signal = (s: string) => d.signals.find((x) => x.id === s)?.name ?? s;
  const discrete = (s: string) => d.discreteLinks.flatMap((l) => l.discretes).find((x) => x.id === s)?.name ?? s;
  const variables = (xs: SourceMapping[]) => list(xs.map((x) => `${x.variable || 'no variable yet'} for ${x.discreteId === undefined ? signal(x.signalId) : discrete(x.discreteId)}`));

  const own = d.messages.filter((m) => m.publisher === id);
  const goneIds = new Set(own.map((m) => m.id));
  const reads = d.subscriptions.filter((s) => s.device === id);
  const wired = device.ports.filter((x) => x.bus);
  const mapped = d.mappings.filter((x) => x.device === id);
  const pinned = interfaceRevision(d, device.interfaceRevision);
  const kept = new Set(after.definitions.map((x) => x.id));
  const { runs, ports } = linksTo(d, new Set([id, ...goneIds]));
  const goes = [
    ...(pinned ? [`Its use of the description ${pinned.name} ${pinned.label}`] : []),
    ...(device.redundancy ? [`Its place in the group ${device.redundancy.group}, channel ${device.redundancy.channel}`] : []),
    ...(wired.length ? [`Its wiring: ${list(wired.map((x) => `${x.name} to ${busName(x.bus)}`))}`] : []),
    ...own.map((m) => { const on = d.realizations.filter((r) => r.messageId === m.id); return `The message ${label(m.id)}${on.length ? `, sent on ${list(on.map((r) => `${busName(r.bus)} (${r.id})`))}` : ', sent on no bus'}`; }),
    ...(reads.length ? [`What it receives: ${list(reads.map((s) => label(s.messageId)))}`] : []),
    ...(mapped.length ? [`${plural(mapped.length, 'software variable')}: ${variables(mapped)}`] : []),
    ...(d.sourceNeeds ?? []).filter((n) => n.receiver === id).map((n) => `What it needs of independent sources of ${signal(n.signalId)}`),
    ...(d.sourceNeeds ?? []).filter((n) => n.receiver !== id && n.own?.some((x) => x.device === id)).map((n) => `That it makes ${signal(n.signalId)} itself, as the need of ${deviceName(d, n.receiver)} says`),
    ...runs.map((x) => `Its place among the LRUs that run the software ${x}`),
    ...(ports.length ? [`The links of software ports to it and its messages: ${list(ports)}`] : []),
    ...d.connectors.filter((c) => c.dev === id).map((c) => `Its connector ${c.ref}${Object.keys(c.pins).length ? ` with ${plural(Object.keys(c.pins).length, 'pin')}` : ''}`),
    ...d.definitions.filter((x) => !kept.has(x.id)).map((x) => `The definition of ${x.revisions[x.revisions.length - 1].name}, which nothing else sends`),
    'Its identity, power and sampling',
  ];

  const loses = d.subscriptions.filter((s) => goneIds.has(s.messageId) && s.device !== id).map((s): Line => {
    const who = deviceName(d, s.device);
    const input = inputsOf(d, s.device).find((i) => i.id === s.input);
    const lost = signalsOf(s.messageId);
    const still = after.subscriptions.filter((x) => x.device === s.device).map((x) => ({ from: x.messageId, brings: signalsOf(x.messageId).filter((x2) => lost.includes(x2)) })).filter((x) => x.brings.length);
    const has = new Set([...still.flatMap((x) => x.brings), ...after.messages.filter((m) => m.publisher === s.device).flatMap((m) => signalsOf(m.id))]);
    const left = after.mappings.filter((x) => x.device === s.device && (x.subscriptionId === s.id || (x.subscriptionId === undefined && lost.includes(x.signalId) && !has.has(x.signalId))));
    const none = lost.filter((x) => !has.has(x));
    const rest = !still.length ? 'Nothing else brings it that data.' : `It still has ${list(still.map((x) => label(x.from)))}${none.length ? `, which does not bring ${list(none.map(signal))}` : ''}.`;
    return {
      text: `${who} no longer gets ${label(s.messageId)}${input ? ` at ${input.name}` : ''}. ${rest}${left.length ? ` These variables stay without a source: ${variables(left)}. Clear them, or give them another source.` : ''}`,
      ...(left.length ? { screen: 'software', param: who, target: { show: 'lost' } } : { screen: 'devices', param: s.device }),
    };
  });

  const others = (devices: string[]) => (devices.length ? `stays for ${list(devices)}` : 'stays, and nothing uses it any more');
  const stays: Line[] = [];
  if (pinned) {
    const owner = d.interfaces.find((x) => x.revisions.includes(pinned))!;
    const users = after.devices.filter((x) => owner.revisions.some((r) => r.id === x.interfaceRevision)).map((x) => x.name ?? x.id);
    stays.push({ text: `The description ${pinned.name} ${others(users)}.`, screen: 'descriptions', target: { interface: owner.id } });
  }
  for (const x of after.definitions.filter((y) => own.some((m) => y.revisions.some((r) => r.id === m.definition)))) {
    const users = after.messages.filter((m) => x.revisions.some((r) => r.id === m.definition)).map((m) => (m.publisher ? deviceName(after, m.publisher) : m.id));
    stays.push({ text: `The message definition ${x.revisions[x.revisions.length - 1].name} ${others(users)}.`, screen: 'messages', target: { definition: x.id } });
  }
  const wiredTo = (x: InstanceDesign, bus: string) => x.devices.some((y) => y.ports.some((port) => port.bus === bus));
  for (const bus of new Set(wired.map((x) => x.bus))) if (!wiredTo(after, bus)) stays.push({ text: `${busName(bus)} stays, and no LRU is wired to it any more.`, screen: 'buses', param: busName(bus) });
  const carried = new Set(after.messages.flatMap((m) => signalsOf(m.id)));
  const loose = [...new Set(own.flatMap((m) => signalsOf(m.id)))].filter((s) => !carried.has(s));
  if (loose.length) stays.push({ text: `${plural(loose.length, 'signal')} ${loose.length === 1 ? 'stays' : 'stay'} in the catalogue, and no message carries ${loose.length === 1 ? 'it' : 'them'} any more: ${list(loose.map(signal))}.`, screen: 'signals', param: loose[0] });

  return { needs, problems: [], goes, loses, stays, project: projectWith(p, after) };
}
