import { B, F, O, type Sig, type System, type Unit } from '../spec';

/**
 * A second, independent source of fuel quantity and radio height for the LRUs of the earlier example, on CAN and on
 * ARINC 429. FQMS-1, RA-1 and RA-2 of the aircraft do not feed them.
 */

const FUEL = ' Measured by probes and electronics of its own, apart from FQMS-1.';
const HEIGHT = ' From an antenna and transceiver of its own, apart from RA-1 and RA-2.';
const slow = { latencyMs: 600, endToEndMs: 2000, crit: true } as const;
const quick = { latencyMs: 50, endToEndMs: 150, crit: true, valid: 'Backup Radio Height Valid' } as const;
const tank = { latencyMs: 120, endToEndMs: 500, crit: true } as const;

const fuel: Sig[] = [
  F('Backup Fuel Left Tank Quantity', 'kg', 0, 6000, 1, 5, `Fuel in the left tank.${FUEL}`, tank),
  F('Backup Fuel Right Tank Quantity', 'kg', 0, 6000, 1, 5, `Fuel in the right tank.${FUEL}`, tank),
  F('Backup Fuel Total Quantity', 'kg', 0, 12000, 2, 5, `Fuel in both tanks: $Q = Q_{L} + Q_{R}$.${FUEL}`, tank),
  F('Backup Fuel Temperature', '°C', -60, 80, 0.5, 1, `Temperature of the fuel.${FUEL}`, slow),
  B('Backup Fuel Low Level', 1, `A tank is nearly empty.${FUEL}`, slow),
];
const height: Sig[] = [
  F('Backup Radio Height', 'ft', -20, 2500, 1, 20, `Height above the ground.${HEIGHT}`, { ...quick, accuracy: 2, maxRate: 100, up: 'Up' }),
  F('Backup Radio Height Rate', 'ft/s', -100, 100, 0.1, 20, `Rate of change of the height.${HEIGHT}`, { ...quick, up: 'Climbing' }),
  F('Backup Decision Height', 'ft', 0, 2500, 1, 5, `Height the crew has set for the decision to land.${HEIGHT}`, { latencyMs: 250, endToEndMs: 500, crit: true }),
  B('Backup Radio Height Valid', 20, `The height can be used.${HEIGHT}`, { latencyMs: 50, endToEndMs: 150, crit: true }),
  B('Backup Radio Altimeter Self Test', 5, `The altimeter is testing itself and the height is not real.${HEIGHT}`, { latencyMs: 50, endToEndMs: 500, crit: true }),
];
/** Sent by FCC-A, and received by RA-3 on the CAN port that it also sends on. */
export const testCommand: Sig[] = [B('Backup Radio Altimeter Test Command', 5, 'The flight control computer asks RA-3 to test itself.')];

const FIXED: Record<string, number> = { 'Backup Fuel Temperature': 2, 'Backup Fuel Low Level': 2, 'Backup Decision Height': 5 };
const sent = (can: number, a429: number) => (signal: string, protocol: string) => (protocol === 'CAN' ? can : FIXED[signal.slice(1, -1)] ?? a429);

const fqc: Unit = {
  key: 'Backup_Fuel', type: 'Backup fuel quantity computer', subsystem: 'fuel', name: 'Backup fuel quantity computer', lrus: [{ name: 'FQC-1', title: 'Backup fuel quantity computer' }],
  outs: [O('Quantity', ['CAN-B', 'A429-FQC'], fuel, { canId: 0x310, labels: ['256', '257', '247', '177', '270'], sendHz: sent(10, 10), desc: 'Fuel quantity from the backup computer, apart from FQMS-1.' })],
};
const altimeter: Unit = {
  key: 'Backup_RA', type: 'Backup radio altimeter', subsystem: 'nav', name: 'Backup radio altimeter', lrus: [{ name: 'RA-3', title: 'Backup radio altimeter' }],
  outs: [O('Height', ['CAN-B', 'A429-RA3'], height, { canId: 0x320, labels: ['164', '165', '271', '170'], sendHz: sent(25, 25), desc: 'Radio height from the backup altimeter, apart from RA-1 and RA-2.' })],
};
export const command: Unit = {
  key: 'FCC', type: 'Flight control computer', subsystem: 'nav', name: 'Flight control computer', lrus: [],
  outs: [O('Backup_RA_Command', 'CAN-B', testCommand, { canId: 0x330, desc: 'Test command of the flight control computer to the backup radio altimeter.' })],
};

export const backup: System = { units: [fqc, altimeter], reads: [] };
