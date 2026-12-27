import { keptDesign } from '../../storage/records';
import type { Project } from '../../core/model/types';
import { editRecords } from './editRecords';
import { transmit } from './instances/installations';
import { plural } from './routing';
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

/** A described port that is on a bus and sends nothing there, with one message that it can send as it is. */
export interface Offer {
  key: string;
  /** Permanent ID of the LRU. */
  device: string;
  message: string;
  way: { bus: string; port: string; encodingId: string };
  /** "RA-1 A429 TX1 is described with 4 words of RA_Height" */
  text: string;
}
/** A port that is being wired: PortType.id, or its name. */
export interface WiredPort { device: string; port: string }
/** What these ports would send on a bus as they are described. A message that two of them can send goes once, by the first. */
export function offersOn(p: Project, bus: string, wired: WiredPort[]): Offer[] {
  if (!p.records?.interfaces.length) return [];
  const d = keptDesign(p);
  const offers = [...new Set(wired.map((x) => x.device))].flatMap((name) => {
    const device = p.devices.find((x) => x.id === name);
    const id = device && (device.uid ?? device.id);
    const own = deviceOf(d, id ?? '')?.ports.filter((q) => wired.some((x) => x.device === name && (x.port === q.portId || x.port === q.name)));
    return !id ? [] : unsentOf(p, d, id).filter((x) => x.bus.name === bus && own?.some((q) => q.name === x.port)).flatMap((x) => x.messages.flatMap((m): Offer[] => {
      if (!m.way) return [];
      const revision = definitionRevision(d, d.messages.find((y) => y.id === m.id)!.definition);
      const frames = revision?.encodings.find((e) => e.id === m.way!.encodingId)?.frames.length ?? 0;
      const what = d.buses.find((b) => b.id === x.bus.id)?.protocol === 'ARINC 429' ? plural(frames, 'word') : plural(frames, 'frame');
      return [{ key: `${id} ${m.id}`, device: id, message: m.id, way: { bus: x.bus.id, ...m.way }, text: `${name} ${x.port} is described with ${what} of ${m.name}` }];
    }));
  });
  return offers.filter((x, i) => offers.findIndex((y) => y.key === x.key) === i);
}
/** The project with the offered messages on the bus, but for those in `leftOff`, by their key. */
export function withMessages(p: Project, bus: string, wired: WiredPort[], leftOff: string[] = []): Project {
  return offersOn(p, bus, wired).filter((x) => !leftOff.includes(x.key))
    .reduce((q, x) => editRecords(q, (d, newId) => transmit(d, x.message, x.way, newId)).project, p);
}
