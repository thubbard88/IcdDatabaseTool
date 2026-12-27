import { B, E, F, O, R, type Ana, type Sig, type System } from '../spec';

/** Air data and inertial references, radio altimeters, satellite navigation, the standby instrument and the vanes. */

const crit = { crit: true, valid: 'ADAHRS Data Valid' } as const;
const attitude: Sig[] = [
  F('ADAHRS Pitch Attitude', 'deg', -90, 90, 0.01, 100, 'Pitch angle of the fuselage above the horizon', { ...crit, bw: 5, maxRate: 40, up: 'Nose up' }),
  F('ADAHRS Roll Attitude', 'deg', -180, 180, 0.01, 100, 'Bank angle', { ...crit, bw: 5, maxRate: 60, up: 'Right wing down' }),
  F('ADAHRS Body Pitch Rate', 'deg/s', -100, 100, 0.01, 100, 'Angular rate about the lateral axis', { ...crit, bw: 15, maxRate: 200, up: 'Nose up' }),
  F('ADAHRS Body Roll Rate', 'deg/s', -100, 100, 0.01, 100, 'Angular rate about the longitudinal axis', { ...crit, bw: 15, maxRate: 250, up: 'Right wing down' }),
  F('ADAHRS Body Yaw Rate', 'deg/s', -100, 100, 0.01, 100, 'Angular rate about the vertical axis', { ...crit, bw: 15, maxRate: 120, up: 'Nose right' }),
  F('ADAHRS Magnetic Heading', 'deg', 0, 360, 0.1, 25, 'Heading from magnetic north', { bw: 2 }),
  F('ADAHRS Normal Acceleration', 'g', -3, 6, 0.001, 100, 'Load factor along the vertical body axis', { ...crit, bw: 10, up: 'Pull up' }),
  F('ADAHRS Lateral Acceleration', 'g', -2, 2, 0.001, 50, 'Acceleration along the lateral body axis', { bw: 10, up: 'Right' }),
  B('ADAHRS Data Valid', 100, 'The unit reports its attitude, rates and air data as usable', { crit: true }),
];
const rates = attitude.filter((s) => /Rate|Acceleration/.test(s.name));
const air: Sig[] = [
  F('ADAHRS Airspeed', 'kt', 0, 512, 0.0625, 50, 'Calibrated airspeed', { ...crit, bw: 5, maxRate: 20 }),
  F('ADAHRS True Airspeed', 'kt', 0, 700, 0.125, 25, 'True airspeed'),
  F('ADAHRS Mach Number', 'ratio', 0, 1, 0.001, 25, 'Ratio of true airspeed to the speed of sound', { ...crit }),
  F('ADAHRS Pressure Altitude', 'ft', -2000, 60000, 1, 50, 'Altitude above the standard pressure datum', { ...crit, bw: 2, maxRate: 300, up: 'Up' }),
  F('ADAHRS Vertical Speed', 'ft/min', -20000, 20000, 1, 50, 'Rate of climb', { up: 'Climbing', bw: 2 }),
  F('ADAHRS Angle Of Attack', 'deg', -20, 45, 0.05, 50, 'Angle of the airflow to the wing, from the two vanes', { ...crit, bw: 5, maxRate: 30, up: 'Nose up' }),
  F('ADAHRS Total Air Temperature', '°C', -80, 90, 0.25, 5, 'Temperature of the air brought to rest'),
  F('ADAHRS Static Pressure', 'hPa', 50, 1100, 0.05, 25, 'Static pressure at the ports, corrected'),
];
const wind: Sig[] = [
  F('ADAHRS Wind Speed', 'kt', 0, 250, 1, 5, 'Speed of the wind computed from airspeed and ground speed'),
  F('ADAHRS Wind Direction', 'deg', 0, 360, 1, 5, 'Direction the wind comes from'),
];
const radio: Sig[] = [
  F('Radio Height', 'ft', -20, 2500, 0.125, 25, 'Height of the main wheels above the ground', { crit: true, valid: 'Radio Height Valid', up: 'Up', bw: 2 }),
  B('Radio Height Valid', 25, 'The radio altimeter has a usable ground return', { crit: true }),
];
const position: Sig[] = [
  F('GNSS Latitude', 'deg', -90, 90, 0.00075, 5, 'Latitude, coarse part for display and navigation', { up: 'North' }),
  F('GNSS Longitude', 'deg', -180, 180, 0.0015, 5, 'Longitude, coarse part for display and navigation', { up: 'East' }),
  F('GNSS Altitude', 'ft', -2000, 60000, 1, 5, 'Height above mean sea level', { up: 'Up' }),
  F('GNSS Ground Speed', 'kt', 0, 800, 0.25, 10, 'Speed over the ground'),
  F('GNSS Track Angle', 'deg', 0, 360, 0.1, 10, 'Direction of travel over the ground'),
  F('GNSS Horizontal Integrity Limit', 'nmi', 0, 16, 0.001, 1, 'Radius that holds the true position with the required probability'),
  E('GNSS Fix Mode', 'NO_FIX ACQUIRING TWO_D THREE_D DIFFERENTIAL', 1, 'Kind of position fix'),
];
const approach: Sig[] = [
  F('ILS Localizer Deviation', 'ddm', -0.4, 0.4, 0.00001, 20, 'Difference in depth of modulation from the localizer', { up: 'Fly right' }),
  F('ILS Glideslope Deviation', 'ddm', -0.8, 0.8, 0.00002, 20, 'Difference in depth of modulation from the glideslope', { up: 'Fly up' }),
  B('ILS Signal Valid', 20, 'The receiver has a usable approach signal'),
];
const standby: Sig[] = [
  F('Standby Pitch Attitude', 'deg', -90, 90, 0.1, 25, 'Pitch from the standby instrument', { up: 'Nose up' }),
  F('Standby Roll Attitude', 'deg', -180, 180, 0.1, 25, 'Bank from the standby instrument', { up: 'Right wing down' }),
  F('Standby Airspeed', 'kt', 0, 512, 0.25, 12.5, 'Airspeed from the standby pressure sensors'),
  F('Standby Altitude', 'ft', -2000, 60000, 2, 12.5, 'Altitude from the standby pressure sensors', { up: 'Up' }),
  B('Standby Instrument Valid', 12.5, 'The standby instrument is aligned and usable'),
];
const vane = (side: string): Sig[] => [
  F(`${side} AOA Vane Angle`, 'deg', -30, 50, 0.1, 100, `Angle of the ${side.toLowerCase()} angle of attack vane`, { up: 'Nose up', bw: 5, maxRate: 40, accuracy: 1, latencyMs: 10 }),
];

export const vanes: Ana[] = [{ from: 'AOA-L', out: 'Vane', volts: [0.5, 4.5] }, { from: 'AOA-R', out: 'Vane', volts: [0.5, 4.5] }];

export const navigation: System = {
  units: [
    { key: 'ADAHRS', type: 'Air data and inertial reference', subsystem: 'nav', name: 'Air data and inertial reference', group: 'ADAHRS', sample: 200,
      lrus: [{ name: 'ADAHRS-1', title: 'Air data and inertial 1', channel: '1' }, { name: 'ADAHRS-2', title: 'Air data and inertial 2', channel: '2' }, { name: 'ADAHRS-3', title: 'Air data and inertial 3', channel: '3', old: true }],
      outs: [O('Attitude', 'A429-ADAHRS{n}', attitude.filter((s) => !rates.includes(s))), O('Rates', 'A429-ADAHRS{n}', rates), O('Air_Data', 'A429-ADAHRS{n}', air), O('Wind', 'A429-ADAHRS{n}', wind, { newer: true })] },
    { key: 'RA', type: 'Radio altimeter', subsystem: 'nav', name: 'Radio altimeter', group: 'RA',
      lrus: [{ name: 'RA-1', title: 'Radio altimeter 1' }, { name: 'RA-2', title: 'Radio altimeter 2' }],
      outs: [O('Height', 'A429-RA{n}', radio)] },
    { key: 'MMR', type: 'Multi-mode receiver', subsystem: 'nav', name: 'Multi-mode receiver',
      lrus: [{ name: 'MMR-1', title: 'Satellite and approach receiver' }],
      outs: [O('Position', 'A429-MMR', position), O('Approach', 'A429-MMR', approach)] },
    { key: 'ISI', type: 'Standby instrument', subsystem: 'nav', name: 'Integrated standby instrument',
      lrus: [{ name: 'ISI-1', title: 'Standby attitude and air data' }],
      outs: [O('Standby', 'A429-ISI', standby)] },
    { key: 'AOA_L', type: 'Angle of attack vane', subsystem: 'nav', name: 'Left angle of attack vane',
      lrus: [{ name: 'AOA-L', title: 'Left AOA vane' }], outs: [O('Vane', 'ANA-AOA-L', vane('Left'))] },
    { key: 'AOA_R', type: 'Angle of attack vane', subsystem: 'nav', name: 'Right angle of attack vane',
      lrus: [{ name: 'AOA-R', title: 'Right AOA vane' }], outs: [O('Vane', 'ANA-AOA-R', vane('Right'))] },
  ],
  reads: [
    R(['ADAHRS-1', 'ADAHRS-3'], 'AOA-L', 'Vane', { as: 'Left vane' }),
    R(['ADAHRS-2', 'ADAHRS-3'], 'AOA-R', 'Vane', { as: 'Right vane' }),
  ],
};
