import { allRevisions, revisionSum } from './edit';
import type { DefinitionContent, InstanceDesign } from './types';
import { definitionRevision, deviceName, deviceOf, inputsOf, interfaceRevision, messageLabel, messageOf, notPermitted, outputOf } from './values';

/**
 * The rules of section 5 of docs/design/redundancy.md. They judge what is stored, however it came there: a merge can put
 * together what no editor would. Whether an address is used twice, and whether a path delivers, stays with Checks.
 */
export interface InstanceFinding {
  rule: 'publisher' | 'interface' | 'required output' | 'realization' | 'sending port' | 'value' | 'revision' | 'input' | 'hardware' | 'group' | 'released' | 'reference';
  level: 'Error' | 'Warning' | 'Information';
  /** ID of the record. */
  item: string;
  text: string;
}

/** Why the signals of a definition are not final. */
export const signalProblems = (d: InstanceDesign, r: DefinitionContent): string[] => r.signalIds.flatMap((id) => {
  const s = d.signals.find((x) => x.id === id);
  return !s ? [`${r.name} names the signal ${id}, which does not exist.`] : s.retiredBy ? [`${r.name} names the signal ${s.name}, which is retired.`] : [];
});

export function instanceFindings(d: InstanceDesign): InstanceFinding[] {
  const out: InstanceFinding[] = [];
  const say = (level: InstanceFinding['level'], rule: InstanceFinding['rule'], item: string, text: string) => { out.push({ rule, level, item, text }); };

  for (const r of allRevisions(d)) {
    if (r.state === 'released' && r.released?.checksum !== revisionSum(r)) say('Error', 'released', r.id, `${r.name} ${r.label} is released, but its content is not what was released.`);
  }

  for (const m of d.messages) {
    const name = messageLabel(d, m);
    if (!definitionRevision(d, m.definition)) say('Error', 'reference', m.id, `${m.id} names the definition revision ${m.definition}, which does not exist.`);
    if (m.publisher === undefined) say('Error', 'publisher', m.id, m.publishersToSettle?.length ? `${name} has several publishers. Choose one, or make an instance for each.` : `${name} has no publisher.`);
    const device = deviceOf(d, m.publisher);
    if (m.publisher !== undefined && !device) say('Error', 'reference', m.id, `${name} is published by ${m.publisher}, which does not exist.`);
    const pin = interfaceRevision(d, device?.interfaceRevision);
    const output = outputOf(d, m);
    if (pin && !output) say('Error', 'interface', m.id, `${name} is not an output of ${pin.name} ${pin.label}.`);
    if (output && output.definition !== m.definition) say('Error', 'revision', m.id, `${name} uses another definition revision than the interface of its LRU.`);
    const sent = d.realizations.filter((r) => r.messageId === m.id);
    if (!sent.length) say('Warning', 'realization', m.id, `${name} is not sent on any bus.`);

    for (const r of sent) {
      if (r.encodingId !== undefined && !definitionRevision(d, m.definition)?.encodings.some((e) => e.id === r.encodingId)) say('Error', 'realization', r.id, `${r.id} uses an encoding that ${name} does not have.`);
      else if (output && r.encodingId !== undefined && !output.encodings.includes(r.encodingId)) say('Error', 'realization', r.id, `${r.id} uses an encoding that the interface does not offer.`);
      const port = device?.ports.find((x) => x.id === r.port);
      if (r.port !== undefined && !port) say('Error', 'sending port', r.id, `${r.id} is sent through the port ${r.port}, which ${deviceName(d, m.publisher ?? '')} does not have.`);
      if (port && port.bus !== r.bus) say('Error', 'sending port', r.id, `${r.id} is sent through ${port.name}, which is not wired to its bus.`);
      if (port && output && !output.ports.includes(port.portId ?? '')) say('Error', 'sending port', r.id, `${r.id} is sent through ${port.name}, which the interface does not use for it.`);
      for (const f of r.frames) for (const s of notPermitted(d, r, f)) say('Error', 'value', f.id, `${f.id} sets its own ${s}, which is not permitted.`);
    }
  }

  for (const device of d.devices) {
    const own = interfaceRevision(d, device.interfaceRevision);
    const name = deviceName(d, device.id);
    if (device.interfaceRevision !== undefined && !own) say('Error', 'reference', device.id, `${name} is pinned to ${device.interfaceRevision}, which does not exist.`);
    if (!own) continue;
    if (!own.typeIds.includes(device.typeId ?? '')) say('Error', 'hardware', device.id, `${own.name} ${own.label} does not run on the hardware of ${name}.`);
    for (const o of own.outputs) {
      if (o.required && !d.messages.some((m) => m.publisher === device.id && m.output === o.id)) say('Error', 'required output', device.id, `${name} does not publish ${definitionRevision(d, o.definition)?.name ?? o.id}, which its interface requires.`);
    }
    for (const i of own.inputs) {
      const sources = d.subscriptions.filter((s) => s.device === device.id && s.input === i.id);
      if (!sources.length) say(i.required ? 'Error' : 'Information', 'input', device.id, i.required ? `${name} needs ${i.name}, and no source is assigned.` : `${name} does not use ${i.name}.`);
      if (sources.length > 1) say('Error', 'input', device.id, `${name} has ${sources.length} sources for ${i.name}, which takes one.`);
    }
  }

  const pairs = new Set<string>();
  for (const s of d.subscriptions) {
    const m = messageOf(d, s.messageId);
    const device = deviceOf(d, s.device);
    if (!m || !device) { say('Error', 'reference', s.id, `${s.id} names ${m ? s.device : s.messageId}, which does not exist.`); continue; }
    const pair = JSON.stringify([s.messageId, s.device]);
    if (pairs.has(pair)) say('Error', 'input', s.id, `${deviceName(d, s.device)} subscribes to ${messageLabel(d, m)} twice.`);
    pairs.add(pair);
    if (interfaceRevision(d, device.interfaceRevision)) {
      const input = inputsOf(d, s.device).find((i) => i.id === s.input);
      if (!input) say('Error', 'input', s.id, `${deviceName(d, s.device)} reads ${messageLabel(d, m)} without an input for it.`);
      else if (!input.accepts.includes(m.definition)) say('Error', 'input', s.id, `${deviceName(d, s.device)} does not accept this revision of ${messageLabel(d, m)} at ${input.name}.`);
    }
    for (const b of s.bindings ?? []) {
      const r = d.realizations.find((x) => x.id === b.realizationId && x.messageId === s.messageId);
      if (!r || !device.ports.some((x) => x.id === b.port && x.bus === r.bus)) say('Error', 'input', s.id, `${s.id} names the path ${b.realizationId} to ${b.port}, which does not work.`);
    }
  }
  for (const x of d.mappings) {
    if (x.subscriptionId !== undefined && !d.subscriptions.some((s) => s.id === x.subscriptionId && s.device === x.device)) say('Error', 'reference', x.subscriptionId, `The variable ${x.variable} of ${deviceName(d, x.device)} is for a source that is gone.`);
  }

  const groups = new Map<string, typeof d.devices>();
  for (const x of d.devices) if (x.redundancy) groups.set(x.redundancy.group, [...(groups.get(x.redundancy.group) ?? []), x]);
  for (const [group, members] of groups) {
    if (members.some((x) => x.interfaceRevision !== members[0].interfaceRevision || x.typeId !== members[0].typeId)) say('Warning', 'group', members[0].id, `The LRUs of ${group} do not all have the same interface and hardware.`);
  }
  return out;
}
