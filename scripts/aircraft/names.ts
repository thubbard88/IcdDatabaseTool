/** What the tables mean by a bus name: its protocol, and what a port on it is called. */

export const PREFIXES: [prefix: string, protocol: string][] = [
  ['A429L-', 'ARINC 429'], ['A429-', 'ARINC 429'], ['CANFD-', 'CAN FD'], ['CAN-', 'CAN'], ['ETH-', 'Ethernet'], ['RS422-', 'RS-422'], ['FR-', 'FlexRay'], ['DISC-', 'Discrete'], ['ANA-', 'Analog'],
];
export const protocolOf = (bus: string): string => {
  const found = PREFIXES.find(([prefix]) => bus.startsWith(prefix));
  if (!found) throw new Error(`${bus} names no protocol.`);
  return found[1];
};
export const busName = (template: string, n: number) => template.replaceAll('{n}', String(n));

/** Protocols whose ports say which way they go. The others send and receive through one port. */
export const oneWay = (protocol: string) => protocol === 'ARINC 429' || protocol === 'Discrete' || protocol === 'Analog';

/** A429 TX, A429 RX, CAN, ...: ports of one kind are numbered from 1. */
export function portKind(protocol: string, sends: boolean): string {
  const way = sends ? 'TX' : 'RX';
  return { 'ARINC 429': `A429 ${way}`, Discrete: sends ? 'DISC OUT' : 'DISC IN', Analog: sends ? 'AOUT' : 'AIN', CAN: 'CAN', 'CAN FD': 'CANFD', Ethernet: 'ETH', 'RS-422': 'SER', FlexRay: 'FR' }[protocol]!;
}
/** As a pin or a variable writes it: WEIGHT_ON_WHEELS_LINE_A. */
export const pinName = (name: string) => name.toUpperCase().replace(/[^A-Z0-9]+/g, '_');
export const signalName = (name: string) => `[${name}]`;
