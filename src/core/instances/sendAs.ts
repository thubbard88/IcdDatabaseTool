import { encodingLabel } from './installed';
import { sharedDefinition } from './tree';
import type { InstanceDesign } from './types';
import { definitionRevision, deviceOf, messageOf, outputOf } from './values';

/** The ways that a message with a shared definition can be put on a bus as it is defined already. None for one that nothing shares. */
export function waysToSend(d: InstanceDesign, messageId: string, busId: string): { encodings: { id: string; label: string }[]; ports: { id: string; name: string }[]; problem?: string } {
  const m = messageOf(d, messageId);
  const revision = m && sharedDefinition(d, messageId) && definitionRevision(d, m.definition);
  const protocol = d.buses.find((b) => b.id === busId)?.protocol;
  if (!m || !revision || !protocol) return { encodings: [], ports: [] };
  const output = outputOf(d, m);
  const protocols = (encoding: string) => d.realizations.filter((r) => r.encodingId === encoding).map((r) => d.buses.find((b) => b.id === r.bus)?.protocol);
  // An encoding does not say its protocol. One that is sent is for the buses it is on, and any other can be tried.
  const encodings = revision.encodings.filter((e) => (!output || output.encodings.includes(e.id)) && (!protocols(e.id).length || protocols(e.id).includes(protocol)));
  const device = deviceOf(d, m.publisher);
  const type = d.deviceTypes?.find((t) => t.id === device?.typeId);
  const ports = (device?.ports ?? []).filter((p) => p.bus === busId && (!output || output.ports.includes(p.portId ?? '')) && type?.ports.find((t) => t.id === p.portId)?.direction !== 'Receive');
  return {
    encodings: encodings.map((e) => ({ id: e.id, label: encodingLabel(d, m.definition, e.id) })), ports: ports.map((p) => ({ id: p.id, name: p.name })),
    ...(ports.length ? {} : { problem: 'No port of the LRU on this bus may send this message.' }),
  };
}
