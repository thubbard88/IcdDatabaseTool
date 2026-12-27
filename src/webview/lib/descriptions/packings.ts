import type { DeviceType, PortType, Project } from '../../../core/model/types';
import { definitionAt, definitionState, encodingProtocols, type Missing } from '../eligibility';
import type { DefinitionRevision, Encoding, InstanceDesign, InterfaceOutput, InterfaceRevision } from '../instances/types';
import { portsFor } from '../instances/interfaceEdit';
import { definitionRevision } from '../instances/values';
import { carriesFrames } from '../../../core/protocols';

/** What a description sends, by port, and whether each message of it is completely defined. No bus is needed for any of it. */

/** Ports of the hardware of a description. Without one, of every hardware the revision names. */
export const portsOf = (d: InstanceDesign, r: InterfaceRevision, type: DeviceType | undefined): PortType[] =>
  type ? type.ports : portsFor(d.deviceTypes ?? [], r.typeIds, 'send').concat(portsFor(d.deviceTypes ?? [], r.typeIds, 'receive')).filter((x, i, all) => all.findIndex((y) => y.id === x.id) === i);

/** Whether what goes through a port is sent in frames, so that there is something to pack. */
export const isPacked = (x: PortType): boolean => carriesFrames({ protocol: x.protocol });

export interface Packing {
  encoding: Encoding;
  /** The protocols it may be for. See `encodingProtocols`. */
  protocols: string[];
  /** IDs of the ports of the output that it is for. */
  ports: string[];
  missing: Missing[];
}

export interface Sent {
  output: InterfaceOutput;
  /** Absent: the output names a definition that does not exist. */
  message?: DefinitionRevision;
  /** Ports of the output, those that exist. */
  ports: PortType[];
  /** IDs the output names that are no port of this hardware. */
  unknown: string[];
  packings: Packing[];
  /** Of its signals. */
  logical: Missing[];
  /** Ports that send frames, for which nothing is packed. */
  unpacked: PortType[];
  complete: boolean;
}

export function sentBy(p: Project, d: InstanceDesign, r: InterfaceRevision, type: DeviceType | undefined): Sent[] {
  const all = portsOf(d, r, type);
  return r.outputs.map((output): Sent => {
    const message = definitionRevision(d, output.definition);
    const ports = all.filter((x) => output.ports.includes(x.id));
    const unknown = output.ports.filter((id) => !all.some((x) => x.id === id));
    if (!message) return { output, ports, unknown, packings: [], logical: [], unpacked: [], complete: false };
    const packings = message.encodings.filter((e) => output.encodings.includes(e.id)).map((encoding): Packing => {
      const protocols = encodingProtocols(p, message, encoding);
      return {
        encoding, protocols, ports: ports.filter((x) => isPacked(x) && (!protocols.length || protocols.includes(x.protocol))).map((x) => x.id),
        missing: definitionState(p, message, { definition: message.id, encoding: encoding.id }).missing,
      };
    });
    const unpacked = ports.filter((x) => isPacked(x) && !packings.some((y) => y.ports.includes(x.id)));
    // Without a packing, only a description whose signals need none is complete: one on analog ports.
    const whole = packings.length ? packings.flatMap((x) => x.missing) : definitionState(p, message).missing;
    // Each packing can answer what the signal does not state, so one that does not is told, and what all lack only once.
    const logical = whole.filter((x, i) => x.layer === 'logical' && whole.findIndex((y) => y.layer === 'logical' && y.field === x.field && y.at.param === x.at.param) === i);
    const physical = packings.length ? packings.flatMap((x) => x.missing.filter((m) => m.layer === 'physical')) : whole.filter((x) => x.layer === 'physical');
    // One frame is wanting for each such port, unless it is already said that there is none at all.
    const wanting: Missing[] = packings.length ? unpacked.map((port) => ({ layer: 'physical', field: 'frame', about: '', lacks: `it has no frame for ${port.id}`, at: definitionAt(p, message, 'frame') })) : [];
    return { output, message, ports, unknown, packings, logical, unpacked, complete: !logical.length && !physical.length && !wanting.length };
  });
}

/** What the physical layer of one port lacks: what its packings lack, or that it has none. */
export function lackingOn(p: Project, sent: Sent, port: PortType): Missing[] {
  if (!sent.message || !isPacked(port)) return [];
  const mine = sent.packings.filter((x) => x.ports.includes(port.id));
  return mine.length ? mine.flatMap((x) => x.missing.filter((m) => m.layer === 'physical'))
    : [{ layer: 'physical', field: 'frame', about: '', lacks: `it has no frame for ${port.id}`, at: definitionAt(p, sent.message, 'frame') }];
}
