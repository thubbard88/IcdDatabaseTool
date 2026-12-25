import type { Project } from '../model/types';
import { encodingProtocols } from './eligibility';
import { sentOf } from './instances/installed';
import { waysToSend } from './instances/sendAs';
import type { InstanceDesign } from './instances/types';
import { definitionRevision, deviceOf, interfaceRevision } from './instances/values';

/** A wired port of an installed LRU that may send, and on whose bus the LRU sends nothing. */
export interface Unsent {
  port: string;
  bus: { id: string; name: string };
  /** Messages of its description that go by this port. `way` where there is one way only to send it there. */
  messages: { id: string; name: string; way?: { encodingId: string; port: string } }[];
}

export function unsentOf(project: Project, d: InstanceDesign, device: string): Unsent[] {
  const x = deviceOf(d, device);
  const own = interfaceRevision(d, x?.interfaceRevision);
  if (!x || !own) return [];
  const type = d.deviceTypes?.find((t) => t.id === x.typeId);
  const rows = sentOf(d, device);
  return x.ports.flatMap((p): Unsent[] => {
    const bus = d.buses.find((b) => b.id === p.bus);
    if (!bus || type?.ports.find((t) => t.id === p.portId)?.direction === 'Receive') return [];
    // On a link with one transmitter, a port that is wired to receive sends nothing.
    if (p.role === 'Receiver' || rows.some((r) => r.transmission?.bus === bus.id)) return [];
    const messages = own.outputs.filter((o) => o.ports.includes(p.portId ?? '')).flatMap((o) => rows.flatMap((r) => (r.message?.output === o.id ? [r.message] : [])));
    const once = [...new Map(messages.map((m) => [m.id, m])).values()];
    if (!once.length) return [];
    return [{
      port: p.name, bus: { id: bus.id!, name: bus.name },
      messages: once.map((m) => {
        const { encodings, ports, problem } = waysToSend(d, m.id, bus.id!);
        const revision = definitionRevision(d, m.definition);
        // Of several ways of packing it, the one that goes on a bus of this protocol.
        const fit = encodings.filter((e) => { const own = revision?.encodings.find((y) => y.id === e.id); return own && encodingProtocols(project, revision!, own).includes(bus.protocol); });
        const way = !problem && fit.length === 1 && ports.some((q) => q.id === p.id) ? { way: { encodingId: fit[0].id, port: p.id } } : {};
        return { id: m.id, name: revision?.name ?? m.id, ...way };
      }),
    }];
  });
}
