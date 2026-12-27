import type { InstanceDesign, InterfaceInput, InstalledDevice, InstalledPort, Transmission } from './types';

/**
 * The ports that an input of an interface may be reached at. This is the one rule for it: delivery (connections.ts), the
 * findings, and every list to choose a source or a reader from ask here.
 */

type Takes = Pick<InterfaceInput, 'ports'>;

/**
 * Whether an input takes a message at this port of the LRU. `ports` are those of the LRU type. An input that lists none
 * takes any port. A port that does not say which one of the type it is rules nothing out, as nothing that is not defined.
 */
export const permits = (input: Takes | undefined, port: { portId?: string }): boolean =>
  !input?.ports.length || port.portId === undefined || input.ports.includes(port.portId);

/** Ports of an LRU on this bus that can receive, by their role and by what the hardware is, and that the input takes. */
export const arrivesAt = (d: Pick<InstanceDesign, 'deviceTypes'>, device: InstalledDevice, input: Takes | undefined, bus: string): InstalledPort[] =>
  device.ports.filter((p) => p.bus === bus && bus !== '' && permits(input, p) && p.role !== 'Transmitter' && directionOf(d, device, p) !== 'Transmit');
const directionOf = (d: Pick<InstanceDesign, 'deviceTypes'>, device: InstalledDevice, p: InstalledPort) =>
  d.deviceTypes?.find((t) => t.id === device.typeId)?.ports.find((t) => t.id === p.portId)?.direction;

/** The buses a message is on where its publisher can send it. */
export function sentOn(d: InstanceDesign, messageId: string): string[] {
  const m = d.messages.find((x) => x.id === messageId);
  const from = d.devices.filter((x) => x.id === m?.publisher || m?.publishersToSettle?.includes(x.id));
  const leaves = (r: Transmission) => from.some((x) => x.ports.some((p) => p.bus === r.bus && (r.port === undefined || p.id === r.port) && p.role !== 'Receiver' && directionOf(d, x, p) !== 'Receive'));
  return [...new Set(d.realizations.filter((r) => r.messageId === messageId && !r.example && leaves(r)).map((r) => r.bus))];
}

/** Whether a message is on a bus where the input of an LRU can take it. For lists to choose from, by ID: Checks has the last word. */
export const isOnItsBus = (d: InstanceDesign, device: InstalledDevice, input: Takes | undefined, messageId: string): boolean =>
  sentOn(d, messageId).some((bus) => arrivesAt(d, device, input, bus).length > 0);

/** One port of the reader as a person sees it. `bus` is '' while it is not wired. */
export interface SeenPort { name: string; bus: string }
const either = (xs: string[]) => { const all = [...new Set(xs)]; return all.length < 2 ? all.join('') : `${all.slice(0, -1).join(', ')} or ${all.at(-1)}`; };

/**
 * What is wrong and what to wire, where a message is only at ports that its input does not take. `takes` are the ports of
 * the reader that the input lists, `named` what it lists, and `at` the wrong ports, each on a bus that has the message.
 */
export function wrongPortText({ reader, source, input, named, takes, at }: { reader: string; source: string; input: string; named: string[]; takes: SeenPort[]; at: SeenPort[] }): string {
  const bus = either(at.map((x) => x.bus));
  const says = `${reader} takes ${source} for ${input} at ${either(takes.length ? takes.map((x) => x.name) : named)} only, and it would arrive at ${either(at.map((x) => x.name))}, on ${bus}.`;
  if (!takes.length) return `${says} ${reader} has no such port. Choose another port for ${input} in the description.`;
  const free = takes.filter((x) => !x.bus);
  if (free.length) return `${says} Wire ${either(free.map((x) => x.name))} of ${reader} to ${bus}.`;
  return `${says} ${takes.map((x) => `${x.name} is wired to ${x.bus}.`).join(' ')} Choose a source on ${either(takes.map((x) => x.bus))}, or wire ${either(takes.map((x) => x.name))} to ${bus} instead.`;
}
