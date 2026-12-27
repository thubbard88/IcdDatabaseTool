import { B, E, F, O, R, U, type Disc, type Read, type Sig, type System, type Unit } from '../spec';

/** Two engines with a controller of two channels each, the auxiliary power unit, fuel and fire detection. */

const crit = { crit: true } as const;

function engineSignals(n: number): Sig[] {
  const e = `Engine ${n}`;
  return [
    F(`${e} N1 Speed`, '%', 0, 120, 0.05, 25, 'Fan speed, percent of rated: $N1 = 100 \\cdot \\omega_{fan} / \\omega_{rated}$', { ...crit, bw: 2, maxRate: 25 }),
    F(`${e} N2 Speed`, '%', 0, 120, 0.05, 25, 'Core speed, percent of rated', { ...crit, bw: 2, maxRate: 25 }),
    F(`${e} Exhaust Gas Temperature`, '°C', -60, 1200, 0.5, 12.5, 'Gas temperature behind the high pressure turbine', crit),
    F(`${e} Fuel Flow`, 'kg/h', 0, 8000, 1, 12.5, 'Fuel burned'),
    F(`${e} Oil Pressure`, 'psi', 0, 250, 0.5, 12.5, 'Pressure of the engine oil', crit),
    F(`${e} Oil Temperature`, '°C', -60, 250, 1, 5, 'Temperature of the engine oil'),
    F(`${e} Oil Quantity`, 'qt', 0, 30, 0.1, 1, 'Oil in the tank'),
    F(`${e} Vibration Level`, 'ips', 0, 10, 0.01, 12.5, 'Vibration of the fan and core'),
    F(`${e} Pressure Ratio`, 'ratio', 0.8, 2, 0.001, 25, 'Exhaust pressure over inlet pressure: $EPR = p_{5} / p_{2}$'),
    F(`${e} Thrust Lever Angle`, 'deg', -40, 50, 0.05, 50, 'Angle of the thrust lever', { ...crit, bw: 3, up: 'More thrust' }),
    F(`${e} N1 Command`, '%', 0, 120, 0.05, 25, 'Fan speed the controller is aiming for'),
    E(`${e} Reverser State`, 'STOWED IN_TRANSIT DEPLOYED FAULT', 12.5, 'Position of the thrust reverser', crit),
    E(`${e} Active Channel`, 'CHANNEL_A CHANNEL_B NONE', 10, 'Controller channel that drives the engine', crit),
    E(`${e} Start State`, 'OFF CRANKING LIGHT_OFF RUNNING ABORTED', 10, 'Where the start sequence is'),
    B(`${e} Running`, 10, 'The engine is above idle speed', crit),
    B(`${e} Start Valve Open`, 10, 'Air is going to the starter'),
    B(`${e} Channel A Healthy`, 10, 'Channel A of the controller has no fault', crit),
    B(`${e} Channel B Healthy`, 10, 'Channel B of the controller has no fault', crit),
    B(`${e} Oil Filter Bypass`, 5, 'Oil goes around a blocked filter'),
    B(`${e} Fuel Filter Bypass`, 5, 'Fuel goes around a blocked filter'),
    B(`${e} Chip Detected`, 5, 'Metal was found in the oil'),
  ];
}

const eec = (n: number): Unit => {
  const signals = engineSignals(n);
  return {
    key: `EEC_${n}`, type: 'Engine electronic controller', subsystem: 'eec', name: `Engine ${n} controller`, sample: 100, software: true,
    lrus: [{ name: `EEC-${n}`, title: `Engine ${n} controller, two channels` }],
    outs: [...['A', 'B'].flatMap((c) => [
      O(`Channel_${c}`, `A429-EEC${n}${c}`, signals.filter((s) => s.type === 'float')),
      O(`Channel_${c}_Status`, `A429-EEC${n}${c}`, signals.filter((s) => s.type !== 'float')),
    ]), O('Data', 'CAN-ENG', signals.filter((s) => s.rateHz <= 12.5))],
  };
};

const apu: Unit = {
  key: 'APU', type: 'Auxiliary power controller', subsystem: 'apu', name: 'Auxiliary power unit controller', lrus: [{ name: 'APU-1', title: 'Auxiliary power unit' }],
  outs: [O('Status', 'CAN-APU', [
    F('APU Speed', '%', 0, 120, 0.1, 10, 'Speed of the auxiliary power unit', crit),
    F('APU Exhaust Gas Temperature', '°C', -60, 1100, 1, 10, 'Gas temperature of the auxiliary power unit'),
    F('APU Oil Quantity', 'qt', 0, 10, 0.1, 1, 'Oil in the auxiliary power unit'),
    E('APU State', 'OFF STARTING AVAILABLE SHUTDOWN FAULT', 10, 'State of the auxiliary power unit', crit),
    B('APU Bleed Valve Open', 10, 'The unit supplies bleed air'),
    B('APU Generator Available', 10, 'The unit generator can take load', crit),
    B('APU Inlet Door Open', 5, 'The air inlet door is open'),
  ])],
};

const tanks = ['Left Wing', 'Centre', 'Right Wing'];
const fqms: Unit = {
  key: 'FQMS', type: 'Fuel quantity computer', subsystem: 'fuel', name: 'Fuel quantity and measurement', lrus: [{ name: 'FQMS-1', title: 'Fuel quantity computer' }],
  outs: [O('Temperatures', 'CAN-FUEL', [
    ...tanks.map((t) => F(`${t} Fuel Temperature`, '°C', -60, 80, 0.5, 1, `Temperature of the fuel in the ${t.toLowerCase()} tank`)),
  ]), O('Quantity', 'CAN-FUEL', [
    ...tanks.map((t) => F(`${t} Fuel Quantity`, 'kg', 0, 30000, 1, 2, `Fuel in the ${t.toLowerCase()} tank`)),
    F('Total Fuel Quantity', 'kg', 0, 70000, 2, 2, 'Fuel on board: $Q = Q_{L} + Q_{C} + Q_{R}$', crit),
    F('Wing Fuel Imbalance', 'kg', -5000, 5000, 1, 2, 'Left wing fuel less right wing fuel: $\\Delta Q = Q_{L} - Q_{R}$', { up: 'Left heavy' }),
    B('Left Wing Fuel Low Level', 2, 'The left wing tank is nearly empty', crit),
    B('Right Wing Fuel Low Level', 2, 'The right wing tank is nearly empty', crit),
  ])],
};
const fpc: Unit = {
  key: 'FPC', type: 'Fuel pump controller', subsystem: 'fuel', name: 'Fuel pumps and valves', lrus: [{ name: 'FPC-1', title: 'Fuel pump and valve control' }],
  outs: [O('Pumps', 'CAN-FUEL', [
    ...tanks.flatMap((t) => [1, 2].map((n) => E(`${t} Fuel Pump ${n} State`, 'OFF RUNNING LOW_PRESSURE FAILED', 5, `Pump ${n} of the ${t.toLowerCase()} tank`))),
    E('Fuel Crossfeed Valve State', 'CLOSED IN_TRANSIT OPEN FAULT', 5, 'Valve between the two sides', crit),
    E('Engine 1 Fuel Valve State', 'CLOSED IN_TRANSIT OPEN FAULT', 5, 'Low pressure valve of engine 1', crit),
    E('Engine 2 Fuel Valve State', 'CLOSED IN_TRANSIT OPEN FAULT', 5, 'Low pressure valve of engine 2', crit),
  ])],
};

const zones = ['Engine 1', 'Engine 2', 'APU'];
const fdu: Unit = {
  key: 'FDU', type: 'Fire detection unit', subsystem: 'fire', name: 'Fire and smoke detection', lrus: [{ name: 'FDU-1', title: 'Fire and smoke detection' }],
  outs: [O('Fire', 'CAN-FIRE', [
    ...zones.flatMap((z) => [B(`${z} Fire Detected`, 10, `Both loops of the ${z} zone see a fire`, crit), B(`${z} Fire Loop A Fault`, 2, 'Detection loop A has failed'), B(`${z} Fire Loop B Fault`, 2, 'Detection loop B has failed'), B(`${z} Fire Bottle Low`, 2, 'The extinguisher bottle is discharged')]),
  ]), O('Smoke', 'CAN-FIRE', [
    B('Forward Cargo Smoke Detected', 5, 'Smoke in the forward cargo hold', crit), B('Aft Cargo Smoke Detected', 5, 'Smoke in the aft cargo hold', crit),
    B('Forward Lavatory Smoke Detected', 5, 'Smoke in the forward lavatory'), B('Aft Lavatory Smoke Detected', 5, 'Smoke in the aft lavatory'),
    U('Fire Detector Fault Count', 'count', 64, 1, 'Detectors that report a fault'),
  ])],
};

const reads: Read[] = [
  R(['EEC-1', 'EEC-2'], 'ADAHRS-1', 'Air_Data', { as: 'Primary air data' }),
  R('EEC-1', 'ADAHRS-2', 'Air_Data', { as: 'Backup air data' }), R('EEC-2', 'ADAHRS-3', 'Air_Data', { as: 'Backup air data' }),
  R(['EEC-1', 'EEC-2'], 'FCC-1', 'Guidance', { as: 'Autothrust' }),
  ...[1, 2, 3, 4].map((n) => R(`FCC-${n}`, 'EEC-1', 'Channel_A', { as: 'Engine 1' })),
  ...[1, 2, 3, 4].map((n) => R(`FCC-${n}`, 'EEC-2', 'Channel_A', { as: 'Engine 2' })),
];
export const fireDiscretes: Disc[] = [
  { from: 'FDU-1', to: 'FWC-1', names: [['Engine 1 Fire Warning Line', 'Fire', 'No fire'], ['Engine 2 Fire Warning Line', 'Fire', 'No fire'], ['APU Fire Warning Line', 'Fire', 'No fire']] },
  { from: 'FDU-1', to: 'APU-1', names: [['APU Fire Shutdown Command', 'Shut down', 'Run']] },
];

export const powerplant: System = { units: [eec(1), eec(2), apu, fqms, fpc, fdu], reads, discretes: fireDiscretes };
