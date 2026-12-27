import type { PortType } from '../model/types';
import { portFits } from '../protocols';
import { edit } from './edit';
import { keepHardware } from './hardware';
import type { Edited, InstalledPort, InstanceDesign, InterfaceInput, InterfaceOutput, NewId, Setting } from './types';
import { definitionRevision, deviceName, deviceOf, messageLabel, messageOf } from './values';

/** Making shared records from an LRU that is there: its hardware type, and its interface. For projects that were migrated and have neither. */

const noDevice = (id: string) => [`There is no LRU ${id}.`];
const hasType = (name: string) => [`${name} has an LRU type already. Changing the hardware is another edit.`];

/**
 * A hardware type with the ports that an LRU has, which the LRU then is of. A port has the protocol of its bus. For one
 * that is not wired `protocols` states it, by port ID. Direction, rates and variant are not known from the wiring and stay open.
 */
export const makeHardware = (d: InstanceDesign, id: string, name: string, newId: NewId, protocols: Record<string, string> = {}): Edited => edit(d, (next) => {
  const device = deviceOf(next, id);
  if (!device) return noDevice(id);
  if (device.typeId !== undefined) return hasType(deviceName(next, id));
  if (!name.trim()) return ['Give the LRU type a name.'];
  const problems: string[] = [];
  const ports = device.ports.map((port): PortType => {
    const protocol = next.buses.find((b) => b.id === port.bus)?.protocol ?? (Object.hasOwn(protocols, port.id) ? protocols[port.id] : undefined);
    if (!protocol) problems.push(`${port.name} is not wired. State its protocol.`);
    if (device.ports.some((x) => x !== port && x.name === port.name)) problems.push(`Two ports are called ${port.name}. Give each a name of its own first.`);
    port.portId = port.name;
    return { id: port.name, protocol: protocol ?? '' };
  });
  device.typeId = newId('deviceType');
  next.deviceTypes = [...(next.deviceTypes ?? []), { id: device.typeId, name: name.trim(), ports }];
  return [...new Set(problems)];
});

/** Says what hardware an LRU is that has none stated. A port goes to the one of its name on the type, or to the one that `ports` gives for its ID. */
export const setHardware = (d: InstanceDesign, id: string, typeId: string, ports: Record<string, string> = {}): Edited => edit(d, (next) => {
  const device = deviceOf(next, id);
  const type = next.deviceTypes?.find((t) => t.id === typeId);
  if (!device) return noDevice(id);
  if (!type) return [`There is no LRU type ${typeId}.`];
  if (device.typeId !== undefined) return hasType(deviceName(next, id));
  const problems: string[] = [];
  for (const port of device.ports) {
    const to = type.ports.find((t) => t.id === (Object.hasOwn(ports, port.id) ? ports[port.id] : port.name));
    const bus = next.buses.find((b) => b.id === port.bus);
    if (!to) problems.push(`Say which port of ${type.name} ${port.name} is.`);
    else if (bus && !portFits(bus.protocol, to)) problems.push(`${port.name} is wired to ${bus.name}, which is ${bus.protocol}. ${type.name} ${to.id} is ${to.protocol}.`);
    else if (device.ports.some((x) => x !== port && x.portId === to.id)) problems.push(`Two ports would be ${to.id} of ${type.name}.`);
    if (to) port.portId = to.id;
  }
  device.typeId = typeId;
  return problems;
});

export interface InterfaceFrom {
  name: string;
  label: string;
  /** What each installation may set for itself, by the ID of the message as this LRU publishes it. Nothing where it is not said. */
  configurable?: Record<string, Setting[]>;
  /** Messages it publishes, and subscriptions it has, that another LRU of the kind can do without. */
  optional?: string[];
}

/** An interface that says what an LRU publishes and reads today, to which the LRU is then pinned. Its messages, transmissions and subscriptions stay as they are. */
export const makeInterface = (d: InstanceDesign, id: string, x: InterfaceFrom, newId: NewId): Edited => edit(d, (next) => {
  const device = deviceOf(next, id);
  if (!device) return noDevice(id);
  const name = deviceName(next, id);
  if (device.interfaceRevision !== undefined) return [`${name} has a description already.`];
  if (device.typeId === undefined) return [`${name} has no LRU type yet. Choose its hardware first.`];
  if (!x.name.trim() || !x.label.trim()) return ['Give the description a name and its revision a label.'];
  const unsettled = next.messages.filter((m) => m.publishersToSettle?.includes(id));
  if (unsettled.length) return unsettled.map((m) => `${messageLabel(next, m)} has several publishers. Choose one first.`);
  const published = next.messages.filter((m) => m.publisher === id);
  const homeless = published.filter((m) => !definitionRevision(next, m.definition));
  if (homeless.length) return homeless.map((m) => `${m.id} has no definition.`);

  const type = next.deviceTypes?.find((t) => t.id === device.typeId);
  const portsOn = (buses: Set<string>, not: 'Receive' | 'Transmit', role: InstalledPort['role']) => [...new Set(device.ports.filter((port) =>
    buses.has(port.bus) && port.role !== role && type?.ports.some((t) => t.id === port.portId && t.direction !== not)).map((port) => port.portId!))];
  const optional = new Set(x.optional);
  const owner = newId('interface');

  const outputs = published.map((m): InterfaceOutput => {
    const sent = next.realizations.filter((r) => r.messageId === m.id).sort((a, b) => Number(!!a.example) - Number(!!b.example));
    const stated = sent.flatMap((r) => device.ports.find((port) => port.id === r.port)?.portId ?? []);
    const open = new Set(sent.filter((r) => r.port === undefined).map((r) => r.bus));
    m.output = newId('output', owner);
    return {
      id: m.output, definition: m.definition, required: !optional.has(m.id), ports: [...new Set([...stated, ...portsOn(open, 'Receive', 'Receiver')])],
      encodings: [...new Set(sent.flatMap((r) => r.encodingId ?? []))], configurable: (x.configurable && Object.hasOwn(x.configurable, m.id) ? [...x.configurable[m.id]] : []),
    };
  });

  const reads = next.subscriptions.filter((s) => s.device === id && messageOf(next, s.messageId));
  const nameOf = (messageId: string) => definitionRevision(next, messageOf(next, messageId)!.definition)?.name ?? messageId;
  const seen = new Map<string, number>();
  const inputs = reads.map((s): InterfaceInput => {
    const base = nameOf(s.messageId);
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    const several = reads.filter((y) => nameOf(y.messageId) === base).length > 1;
    s.input = newId('input', owner);
    return {
      id: s.input, name: several ? `${base} ${n}` : base, accepts: [messageOf(next, s.messageId)!.definition], required: !optional.has(s.id),
      ports: portsOn(new Set(next.realizations.filter((r) => r.messageId === s.messageId).map((r) => r.bus)), 'Transmit', 'Transmitter'),
    };
  });
  const revision = newId('revision', owner);
  next.interfaces.push({ id: owner, revisions: [{ id: revision, label: x.label.trim(), state: 'working', name: x.name.trim(), typeIds: [device.typeId], outputs, inputs }] });
  device.interfaceRevision = revision;
});

/** Takes the interface off an LRU, which keeps all it publishes and reads. The interface itself stays. */
export const dropInterface = (d: InstanceDesign, id: string): Edited => edit(d, (next) => {
  const device = deviceOf(next, id);
  if (!device) return noDevice(id);
  if (device.interfaceRevision === undefined) return [`${deviceName(next, id)} has no description.`];
  // What its description says of its hardware it says itself from now on.
  keepHardware(next, new Set([id]));
  delete device.interfaceRevision;
  for (const m of next.messages) if (m.publisher === id) delete m.output;
  for (const s of next.subscriptions) if (s.device === id) delete s.input;
});
