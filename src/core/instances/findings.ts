import { allRevisions, revisionSum } from './edit';
import { hardwareFindings, scalingFindings } from './hardwareChecks';
import { list } from '../routing';
import { arrivesAt, permits, sentOn, wrongPortText } from './inputPorts';
import { differsText, isMismatch, unknownSsmOnly } from '../expected/compare';
import { lookupOf, verdictOn } from '../expected/source';
import type { DefinitionContent, InstalledDevice, InstalledPort, InstanceDesign, InterfaceInput, PublishedMessage, Subscription } from './types';
import { notAccepted, notPermitted, setHere } from './values';

/**
 * The rules of section 5 of docs/design/redundancy.md. They judge what is stored, however it came there: a merge can put
 * together what no editor would. Whether an address is used twice, and whether a path delivers, stays with Checks.
 */
export interface InstanceFinding {
  rule: 'publisher' | 'interface' | 'required output' | 'realization' | 'sending port' | 'value' | 'revision' | 'input' | 'sources' | 'mapping' | 'hardware' | 'group' | 'released' | 'reference';
  level: 'Error' | 'Warning' | 'Information';
  /** ID of the record. */
  item: string;
  text: string;
  /** Tells the findings of one rule apart, by IDs only, so that it stays when something is renamed. */
  about: string;
  /** What it rests on, where that is more than `about`. An accepted warning comes back when it changes. */
  evidence?: string;
  /** IDs of the LRUs it concerns, the one to look at first. */
  devices?: string[];
  message?: string;
  realization?: string;
  frame?: string;
  /** ID of the description revision, where that is what to look at. */
  description?: string;
  /** The input and what differs there, for a list of both values. */
  wire?: string;
  /** Checks says it already, of the messages and roles that are read. */
  known?: true;
  /** Nobody can tell whether anything is wrong: Checks lists it as not assessed. */
  unassessed?: true;
}
type More = Pick<InstanceFinding, 'evidence' | 'devices' | 'message' | 'realization' | 'frame' | 'description' | 'known' | 'wire' | 'unassessed'>;

/** Why the signals of a definition are not final. */
export const signalProblems = (d: InstanceDesign, r: DefinitionContent): string[] => r.signalIds.flatMap((id) => {
  const s = d.signals.find((x) => x.id === id);
  return !s ? [`${r.name} names the signal ${id}, which does not exist.`] : s.retiredBy ? [`${r.name} names the signal ${s.name}, which is retired.`] : [];
});

/** Under another ID, label or SDI a message never gets there. */
export const LOST: ReadonlySet<string> = new Set(['frame', 'address', 'sdi']);

/** Of two with one ID the first counts, as with find. */
const byId = <T extends { id: string }>(xs: T[]) => new Map([...xs].reverse().map((x) => [x.id, x]));
function grouped<T>(xs: T[], key: (x: T) => string | undefined): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const x of xs) {
    const k = key(x);
    if (k === undefined) continue;
    const same = out.get(k);
    if (same) same.push(x);
    else out.set(k, [x]);
  }
  return out;
}

export function instanceFindings(d: InstanceDesign): InstanceFinding[] {
  const out: InstanceFinding[] = [];
  const say = (level: InstanceFinding['level'], rule: InstanceFinding['rule'], item: string, about: string, text: string, more: More = {}) => { out.push({ rule, level, item, text, about, ...more }); };

  // The checks run on every edit, so no list is gone through again for each record.
  const devices = byId(d.devices);
  const messages = byId(d.messages);
  const revisions = byId(d.definitions.flatMap((x) => x.revisions));
  const definitionOf = new Map(d.definitions.flatMap((x) => x.revisions.map((r) => [r.id, x.id] as const)));
  const interfaces = byId(d.interfaces.flatMap((x) => x.revisions));
  const transmissions = grouped(d.realizations, (r) => r.messageId);
  const published = grouped(d.messages, (m) => m.publisher);
  const heard = grouped(d.subscriptions, (s) => s.device);
  const nameOf = (id: string) => devices.get(id)?.name ?? id;
  const labelOf = (m: PublishedMessage) => { const name = revisions.get(m.definition)?.name ?? m.id; return m.publisher ? `${nameOf(m.publisher)}.${name}` : name; };
  const pinOf = (device: string | undefined) => interfaces.get(devices.get(device ?? '')?.interfaceRevision ?? '');

  for (const r of allRevisions(d)) {
    if (r.state === 'released' && r.released?.checksum !== revisionSum(r)) {
      say('Error', 'released', r.id, r.id, `${r.name} ${r.label} is released, but its content is not what was released.`, { message: d.messages.find((m) => m.definition === r.id)?.id, devices: d.devices.filter((x) => x.interfaceRevision === r.id).map((x) => x.id) });
    }
  }

  for (const m of d.messages) {
    const name = labelOf(m);
    const definition = revisions.get(m.definition);
    const at: More = { message: m.id, devices: m.publisher === undefined ? [] : [m.publisher] };
    if (!definition) say('Error', 'reference', m.id, `${m.id}/definition`, `${m.id} names the definition revision ${m.definition}, which does not exist.`, at);
    if (m.publisher === undefined) say('Error', 'publisher', m.id, m.id, m.publishersToSettle?.length ? `${name} has several publishers. Choose one, or make an instance for each.` : `${name} has no publisher.`, { ...at, known: true });
    const device = devices.get(m.publisher ?? '');
    if (m.publisher !== undefined && !device) say('Error', 'reference', m.id, `${m.id}/publisher`, `${name} is published by ${m.publisher}, which does not exist.`, { ...at, known: true });
    const pin = pinOf(m.publisher);
    const output = pin?.outputs.find((x) => x.id === m.output);
    if (pin && !output) say('Error', 'interface', m.id, m.id, `${name} is not an output of ${pin.name} ${pin.label}.`, at);
    if (output && output.definition !== m.definition) say('Error', 'revision', m.id, m.id, `${name} uses another definition revision than the description of its LRU.`, at);
    const sent = transmissions.get(m.id) ?? [];
    if (!sent.length) say('Warning', 'realization', m.id, m.id, `${name} is not sent on any bus.`, { ...at, known: true });

    for (const r of sent) {
      const here: More = { ...at, realization: r.id };
      if (r.encodingId !== undefined && !definition?.encodings.some((e) => e.id === r.encodingId)) say('Error', 'realization', r.id, `${r.id}/missing`, `${r.id} uses an encoding that ${name} does not have.`, here);
      else if (output && r.encodingId !== undefined && !output.encodings.includes(r.encodingId)) say('Error', 'realization', r.id, `${r.id}/not offered`, `${r.id} uses an encoding that the description does not offer.`, here);
      const port = device?.ports.find((x) => x.id === r.port);
      if (r.port !== undefined && !port) say('Error', 'sending port', r.id, `${r.id}/missing`, `${r.id} is sent through the port ${r.port}, which ${nameOf(m.publisher ?? '')} does not have.`, here);
      if (port && port.bus !== r.bus) say('Error', 'sending port', r.id, `${r.id}/wiring`, `${r.id} is sent through ${port.name}, which is not wired to its bus.`, here);
      if (port && output && !output.ports.includes(port.portId ?? '')) say('Error', 'sending port', r.id, `${r.id}/not offered`, `${r.id} is sent through ${port.name}, which the description does not use for it.`, here);
      for (const f of r.frames) if (setHere(f).length) for (const s of notPermitted(d, r, f)) say('Error', 'value', f.id, `${f.id}/${s}`, `${f.id} sets its own ${s}, which is not permitted.`, { ...here, frame: f.id });
    }
  }

  for (const device of d.devices) {
    const own = pinOf(device.id);
    const name = nameOf(device.id);
    const at: More = { devices: [device.id] };
    if (device.interfaceRevision !== undefined && !own) say('Error', 'reference', device.id, `${device.id}/interface`, `${name} is pinned to ${device.interfaceRevision}, which does not exist.`, at);
    if (!own) continue;
    if (!own.typeIds.includes(device.typeId ?? '')) say('Error', 'hardware', device.id, device.id, `${own.name} ${own.label} does not run on the hardware of ${name}.`, at);
    for (const o of own.outputs) {
      if (o.required && !published.get(device.id)?.some((m) => m.output === o.id)) say('Error', 'required output', device.id, `${device.id}/${o.id}`, `${name} does not publish ${revisions.get(o.definition)?.name ?? o.id}, which its description requires.`, at);
    }
    for (const i of own.inputs) {
      const sources = heard.get(device.id)?.filter((s) => s.input === i.id) ?? [];
      if (!sources.length) say(i.required ? 'Error' : 'Information', 'input', device.id, `${device.id}/${i.id}`, i.required ? `${name} needs ${i.name}, and no source is assigned.` : `${name} does not use ${i.name}.`, at);
      if (sources.length > 1) say('Error', 'input', device.id, `${device.id}/${i.id}/several`, `${name} has ${sources.length} sources for ${i.name}, which takes one.`, at);
    }
  }

  for (const x of hardwareFindings(d)) say(x.level, x.rule, x.item, x.about, x.text, { devices: [x.device], ...(x.realization ? { realization: x.realization } : {}) });

  for (const x of scalingFindings(d)) say(x.level, 'reference', x.revision, x.about, x.text, { description: x.revision, devices: x.devices });

  const look = lookupOf(d);
  // One cause is one finding, however many read the message.
  const astray = new Map<string, { s: Subscription; input: InterfaceInput; m: PublishedMessage; lost: boolean; known: boolean; words: string; unknown: boolean }[]>();
  const comes = (what: string, known: boolean, who: string) => (known ? `${what} does not come as ${who}` : `It is not known whether ${what} comes as ${who}`);
  /** What a source sends, against what the input expects: by the revision it names, or field by field. */
  function expected(s: Subscription, device: InstalledDevice, input: InterfaceInput, m: PublishedMessage, at: More): void {
    const v = verdictOn(d, input, device, m.id, look);
    const wrong = v.paths.filter((x) => !x.compared.equal);
    const words = [...new Set(wrong.map((x) => differsText(x.compared)))].join(' ');
    const more: More = { ...at, ...(wrong.length ? { wire: input.id, evidence: words } : {}) };
    // An SSM meaning that is not known is no error (issue 381).
    const unknown = wrong.length > 0 && wrong.every((x) => unknownSsmOnly(x.compared.rows));
    if (!v.accepted && !unknown) return say('Error', 'input', s.id, `${s.id}/revision`, `${nameOf(s.device)} does not accept ${labelOf(m)} ${notAccepted(d, input, m, { at: ` at ${input.name}`, ids: !words })}.${words ? ` ${words}` : ''}`, more);
    const own = input.configurable?.includes('address') ? device.strapped?.find((x) => x.input === input.id)?.address : undefined;
    // Under another ID it never gets there. Any other difference comes, and is read wrongly or late.
    const lost = wrong.some((x) => x.compared.rows.some((y) => LOST.has(y.field) && !y.same));
    const known = wrong.some((x) => x.compared.rows.some(isMismatch));
    if (words && own) say(unknown ? 'Information' : lost ? 'Error' : 'Warning', 'input', s.id, `${s.id}/wire`, `${comes(labelOf(m), known, `${nameOf(s.device)} expects`)} it at ${input.name}, which is strapped to ${own}. ${words}`, { ...more, ...(unknown ? { unassessed: true as const } : {}) });
    else if (words) {
      const about = `${m.id}/${wrong.map((x) => x.realization).join('+')}/wire`;
      astray.set(about, [...(astray.get(about) ?? []), { s, input, m, lost, known, words, unknown }]);
    }
    if (v.paths.some((x) => x.open)) say('Information', 'input', s.id, `${s.id}/strap`, own ? `The message has several frames, so the ID that ${nameOf(s.device)} is strapped to for ${input.name} is not checked.` : `The ID that ${nameOf(s.device)} is strapped to for ${input.name} is not stated, so the ID of its source is not checked.`, at);
  }

  const pairs = new Set<string>();
  for (const s of d.subscriptions) {
    const m = messages.get(s.messageId);
    const device = devices.get(s.device);
    const at: More = { devices: [s.device], message: s.messageId };
    if (!m || !device) { say('Error', 'reference', s.id, s.id, `${s.id} names ${m ? s.device : s.messageId}, which does not exist.`, { ...at, known: true }); continue; }
    const pair = JSON.stringify([s.messageId, s.device]);
    if (pairs.has(pair)) say('Error', 'input', s.id, `${s.id}/twice`, `${nameOf(s.device)} is a receiver of ${labelOf(m)} twice.`, at);
    pairs.add(pair);
    const own = pinOf(s.device);
    if (own) {
      const input = own.inputs.find((i) => i.id === s.input);
      if (!input) say('Error', 'input', s.id, `${s.id}/no input`, `${nameOf(s.device)} reads ${labelOf(m)} without a need for it.`, at);
      else {
        // Where the message is on a bus of this LRU, and only at ports that the input does not take. Checks says it with the routes.
        const on = input.ports.length ? sentOn(d, s.messageId) : [];
        const there = on.flatMap((bus) => arrivesAt(d, device, undefined, bus));
        if (there.length && !on.some((bus) => arrivesAt(d, device, input, bus).length)) {
          const seen = (x: InstalledPort) => ({ name: x.name, bus: d.buses.find((b) => b.id === x.bus)?.name ?? x.bus });
          const takes = [...device.ports.filter((x) => x.portId !== undefined && input.ports.includes(x.portId)).map(seen), ...input.ports.filter((x) => !device.ports.some((y) => y.portId === x) && d.deviceTypes?.find((t) => t.id === device.typeId)?.ports.some((y) => y.id === x)).map((name) => ({ name, bus: '' }))];
          say('Error', 'input', s.id, `${s.id}/port`, wrongPortText({ reader: nameOf(s.device), source: labelOf(m), input: input.name, named: input.ports, takes, at: there.map(seen) }), { ...at, known: true });
        }
      }
      if (input) expected(s, device, input, m, at);
    }
    for (const b of s.bindings ?? []) {
      const r = transmissions.get(s.messageId)?.find((x) => x.id === b.realizationId);
      const port = device.ports.find((x) => x.id === b.port && x.bus === r?.bus);
      const input = own?.inputs.find((i) => i.id === s.input);
      if (r && port && !permits(input, port)) say('Error', 'input', s.id, `${s.id}/${b.realizationId}/${b.port}`, `The path chosen for ${nameOf(s.device)} brings ${labelOf(m)} to ${port.name}, and ${input!.name} takes it at ${input!.ports.join(' or ')} only. Choose another path, or wire ${input!.ports.join(' or ')} to ${d.buses.find((x) => x.id === r.bus)?.name ?? r.bus}.`, at);
      else if (!r || !port) say('Error', 'input', s.id, `${s.id}/${b.realizationId}/${b.port}`, `${s.id} names the path ${b.realizationId} to ${b.port}, which does not work.`, at);
    }
  }

  for (const [about, all] of astray) {
    const [{ s, input, m, words }] = all;
    const who = all.length === 1 ? `${nameOf(s.device)} expects it at ${input.name}` : `${list([...new Set(all.map((x) => nameOf(x.s.device)))])} expect it`;
    const devices = [...new Set(all.map((x) => x.s.device))];
    const unknown = all.every((x) => x.unknown);
    say(unknown ? 'Information' : all.some((x) => x.lost) ? 'Error' : 'Warning', 'input', s.id, about, `${comes(labelOf(m), all.some((x) => x.known), who)}. ${words}`, { devices, message: m.id, wire: input.id, evidence: [words, ...devices].join(' '), ...(unknown ? { unassessed: true as const } : {}) });
  }

  // An LRU with an interface says which revisions it reads. Any other cannot, so somebody has to look.
  for (const [device, all] of heard) {
    if (!devices.has(device) || pinOf(device)) continue;
    const read = all.flatMap((s) => messages.get(s.messageId) ?? []);
    for (const [definition, sources] of grouped(read, (m) => definitionOf.get(m.definition))) {
      if (new Set(sources.map((m) => m.definition)).size < 2) continue;
      say('Warning', 'sources', device, `${device}/${definition}`, `${nameOf(device)} reads different revisions of one message: ${sources.map((m) => `${labelOf(m)} ${revisions.get(m.definition)!.label}`).join(', ')}. It has no description that says which it can read.`,
        { devices: [device], message: sources[0].id, evidence: sources.map((m) => `${m.id} ${m.definition}`).sort().join(', ') });
    }
  }

  const subscriptions = byId(d.subscriptions);
  const holds = (m: PublishedMessage | undefined, signalId: string) => !!m && !!revisions.get(m.definition)?.signalIds.includes(signalId);
  for (const x of d.mappings) {
    const at: More = { devices: [x.device] };
    const what = `The variable ${x.variable} of ${nameOf(x.device)}`;
    if (x.subscriptionId !== undefined) {
      if (subscriptions.get(x.subscriptionId)?.device !== x.device) say('Error', 'reference', x.subscriptionId, `${x.subscriptionId}/${x.signalId}`, `${what} is for a source that is gone.`, at);
      continue;
    }
    // What it publishes itself takes a variable that names no source.
    if (published.get(x.device)?.some((m) => holds(m, x.signalId))) continue;
    const read = (heard.get(x.device) ?? []).filter((s) => holds(messages.get(s.messageId), x.signalId));
    const unclear = [...grouped(read, (s) => definitionOf.get(messages.get(s.messageId)!.definition)).values()].filter((all) => all.length > 1).flat();
    if (unclear.length) say('Warning', 'mapping', x.device, `${x.device}/${x.signalId}`, `${what} does not say which source it is for: ${unclear.map((s) => labelOf(messages.get(s.messageId)!)).join(' or ')}.`, { ...at, evidence: unclear.map((s) => s.id).sort().join(', ') });
  }

  for (const [group, members] of grouped(d.devices, (x) => x.redundancy?.group)) {
    if (members.some((x) => x.interfaceRevision !== members[0].interfaceRevision || x.typeId !== members[0].typeId)) {
      say('Warning', 'group', members[0].id, group, `The LRUs of ${group} do not all have the same description and hardware.`, { devices: members.map((x) => x.id), evidence: members.map((x) => `${x.id} ${x.interfaceRevision ?? 'none'} ${x.typeId ?? 'none'}`).sort().join(', ') });
    }
  }
  return out;
}
