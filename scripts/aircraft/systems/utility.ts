import { B, E, F, O, R, U, type Disc, type Read, type Sig, type System, type Unit } from '../spec';

/** Electrical power, three hydraulic systems, landing gear and brakes, bleed, pressure, ice and temperature. */

const crit = { crit: true } as const;
const one = (key: string, type: string, subsystem: string, name: string, lru: string, title: string, outs: Unit['outs']): Unit => ({ key, type, subsystem, name, lrus: [{ name: lru, title }], outs });

const gcu = (n: number): Unit => one(`GCU_${n}`, 'Generator control unit', 'electrical', `Generator ${n} control`, `GCU-${n}`, `Generator ${n} control`, [O('Generator', 'CAN-ELEC', [
  F(`Generator ${n} Voltage`, 'V', 0, 150, 0.1, 10, 'Output voltage, phase to neutral', crit),
  F(`Generator ${n} Frequency`, 'Hz', 0, 800, 0.1, 10, 'Output frequency'),
  F(`Generator ${n} Load`, '%', 0, 200, 0.5, 5, 'Load as a share of the rating'),
  F(`Generator ${n} Oil Temperature`, '°C', -60, 220, 1, 2, 'Temperature of the generator oil'),
]), O('Protection', 'CAN-ELEC', [
  B(`Generator ${n} Online`, 10, 'The generator feeds its bus', crit),
  E(`Generator ${n} Fault`, 'NONE OVERVOLTAGE UNDERVOLTAGE OVERHEAT DIFFERENTIAL', 5, 'Why the generator was taken off', crit),
  B(`Generator ${n} Drive Disconnected`, 2, 'The drive is mechanically disconnected'),
])]);

const bpcu = one('BPCU', 'Bus power control unit', 'electrical', 'Bus power and batteries', 'BPCU-1', 'Bus power control and batteries', [
  O('Buses', ['A429L-BPCU'], [
    B('AC Bus 1 Powered', 5, 'Alternating current bus 1 has power', crit), B('AC Bus 2 Powered', 5, 'Alternating current bus 2 has power', crit),
    B('AC Essential Bus Powered', 5, 'The essential alternating current bus has power', crit), B('DC Essential Bus Powered', 5, 'The essential direct current bus has power', crit),
    B('External Power Available', 2, 'Ground power is connected'), B('Ram Air Turbine Deployed', 5, 'The emergency turbine is out', crit),
    E('Bus Tie Contactor State', 'OPEN CLOSED LOCKED_OUT', 5, 'Contactor between the two main buses'),
    F('DC Essential Bus Voltage', 'V', 0, 40, 0.05, 5, 'Voltage of the essential direct current bus', crit),
  ]),
  O('Batteries', 'CAN-ELEC', ['Main', 'APU'].flatMap((x) => [
    F(`${x} Battery Voltage`, 'V', 0, 40, 0.01, 2, `Voltage of the ${x} battery`), F(`${x} Battery Current`, 'A', -500, 500, 0.5, 2, 'Current of the battery', { up: 'Charging' }),
    F(`${x} Battery Temperature`, '°C', -40, 120, 0.5, 1, 'Temperature of the battery'), F(`${x} Battery Charge`, '%', 0, 100, 0.5, 1, 'Charge left'),
    B(`${x} Battery Contactor Closed`, 2, 'The battery is on its bus'),
  ])),
]);
const elmc = one('ELMC', 'Electrical load management centre', 'electrical', 'Load management centre', 'ELMC-1', 'Load management', ['Left', 'Right'].map((side) => O(`${side}_Loads`, 'CAN-ELEC', [
  ...[1, 2, 3, 4].map((n) => F(`${side} Feeder ${n} Current`, 'A', 0, 200, 0.2, 2, `Current in feeder ${n} on the ${side.toLowerCase()} side`)),
  ...['Galley', 'Window Heat', 'Fuel Pumps', 'Hydraulic Pump'].map((x) => B(`${side} ${x} Load Shed`, 2, 'The load has been switched off to save power')),
  U(`${side} Tripped Breaker Count`, 'count', 200, 1, 'Electronic breakers that have tripped'),
])));

const hydraulic = (n: number): Sig[] => [
  F(`Hydraulic ${n} Pressure`, 'psi', 0, 5000, 5, 10, `Pressure of hydraulic system ${n}`, crit),
  F(`Hydraulic ${n} Reservoir Quantity`, '%', 0, 120, 0.5, 2, 'Fluid in the reservoir'),
  F(`Hydraulic ${n} Fluid Temperature`, '°C', -60, 150, 1, 1, 'Temperature of the fluid'),
  B(`Hydraulic ${n} Low Pressure`, 10, 'The system has lost pressure', crit),
  E(`Hydraulic ${n} Engine Pump State`, 'OFF PRESSURISING DEPRESSURISED FAILED', 5, 'Pump driven by the engine or turbine'),
  E(`Hydraulic ${n} Electric Pump State`, 'OFF AUTO RUNNING FAILED', 5, 'Electric pump'),
];
const hmu = one('HMU', 'Hydraulic monitoring unit', 'hydraulics', 'Hydraulic monitoring', 'HMU-1', 'Three hydraulic systems', [
  ...[1, 2, 3].map((n) => O(`System_${n}`, 'CAN-HYD', hydraulic(n))), O('Transfer', 'CAN-HYD', [B('Power Transfer Unit Running', 5, 'One system is driving the pressure of another')]),
]);

const legs = ['Nose', 'Left Main', 'Right Main'];
const lgcu = one('LGCU', 'Landing gear control unit', 'gear', 'Landing gear control and indication', 'LGCU-1', 'Landing gear control', [O('Gear', 'CAN-GEAR', [
  E('Gear Lever Position', 'UP DOWN', 10, 'Position of the landing gear lever', crit),
  ...legs.flatMap((l) => [B(`${l} Gear Down Locked`, 10, `The ${l.toLowerCase()} leg is down and locked`, crit), B(`${l} Gear Up Locked`, 10, `The ${l.toLowerCase()} leg is up and locked`, crit),
    B(`${l} Gear Weight On Wheels`, 25, `The ${l.toLowerCase()} leg carries weight`, crit)]),
]), O('Doors', 'CAN-GEAR', legs.map((l) => B(`${l} Gear Door Open`, 5, `The ${l.toLowerCase()} gear door is not closed`)))]);
const wheels = ['Left Outboard', 'Left Inboard', 'Right Inboard', 'Right Outboard'];
const bcu = one('BCU', 'Brake and steering control unit', 'gear', 'Brake and steering control', 'BCU-1', 'Brakes and nose wheel steering', [
  O('Brakes', 'CAN-GEAR', [
    ...wheels.flatMap((w) => [F(`${w} Wheel Speed`, 'kt', 0, 300, 0.25, 50, `Speed of the ${w.toLowerCase()} wheel`), F(`${w} Brake Pressure`, 'psi', 0, 3500, 5, 25, `Pressure at the ${w.toLowerCase()} brake`)]),
    E('Autobrake Setting', 'OFF LOW MEDIUM MAX RTO', 10, 'Autobrake selected'), B('Anti Skid Fault', 5, 'The anti skid control has failed', crit), B('Parking Brake Set', 5, 'The parking brake holds'),
  ]),
  O('Brake_Temperatures', 'CAN-GEAR', wheels.map((w) => F(`${w} Brake Temperature`, '°C', -60, 1200, 2, 2, `Temperature of the ${w.toLowerCase()} brake`))),
  O('Steering', 'CAN-GEAR', [F('Nose Wheel Steering Angle', 'deg', -80, 80, 0.05, 50, 'Angle of the nose wheel', { ...crit, up: 'Right', bw: 3 }), B('Nose Wheel Steering Engaged', 10, 'The nose wheel follows the pilot')]),
]);

const sides = ['Left', 'Right'];
const bmc = one('BMC', 'Bleed monitoring computer', 'bleed', 'Bleed air control', 'BMC-1', 'Bleed air monitoring', [O('Bleed', 'CAN-ENV', [
  ...sides.flatMap((s) => [F(`${s} Bleed Pressure`, 'psi', 0, 100, 0.2, 5, `Pressure in the ${s.toLowerCase()} bleed duct`), F(`${s} Bleed Temperature`, '°C', -60, 400, 1, 2, 'Temperature behind the precooler'),
    E(`${s} Bleed Valve State`, 'CLOSED REGULATING OPEN FAULT', 2, 'Pressure regulating valve'), B(`${s} Bleed Duct Leak`, 5, 'Hot air is escaping from the duct', crit)]),
  B('Cross Bleed Valve Open', 2, 'The two ducts are connected'),
])]);
const cpc = one('CPTC', 'Cabin pressure and temperature controller', 'cabin', 'Cabin pressure and temperature', 'CPTC-1', 'Pressurisation and cabin temperature', [
  O('Pressure', 'CAN-ENV', [
    F('Cabin Altitude', 'ft', -2000, 40000, 5, 5, 'Pressure altitude inside the cabin', { ...crit, up: 'Up' }), F('Cabin Differential Pressure', 'psi', -2, 12, 0.01, 5, 'Cabin pressure less outside pressure: $\\Delta p = p_{cab} - p_{amb}$', crit),
    F('Cabin Vertical Speed', 'ft/min', -6000, 6000, 10, 5, 'Rate of change of cabin altitude', { up: 'Climbing' }), F('Outflow Valve Position', '%', 0, 100, 0.5, 10, 'How far the outflow valve is open'),
    F('Landing Field Elevation', 'ft', -2000, 15000, 1, 1, 'Elevation the schedule aims for'), B('Cabin Altitude Warning', 5, 'The cabin is above the altitude for crew without oxygen', crit),
  ]),
  O('Temperature', 'CAN-ENV', [
    ...['Cockpit', 'Forward Cabin', 'Mid Cabin', 'Aft Cabin', 'Cargo'].flatMap((z) => [F(`${z} Zone Temperature`, '°C', -60, 90, 0.1, 1, `Air temperature, ${z.toLowerCase()} zone`), F(`${z} Selected Temperature`, '°C', 15, 30, 0.5, 1, 'Temperature asked for')]),
    F('Pack 1 Outlet Temperature', '°C', -60, 250, 1, 2, 'Air leaving air conditioning pack 1'), F('Pack 2 Outlet Temperature', '°C', -60, 250, 1, 2, 'Air leaving air conditioning pack 2'),
  ]),
]);
const ipc = one('IPC', 'Ice protection controller', 'ice', 'Ice and rain protection', 'IPC-1', 'Ice and rain protection', [O('Protection', 'CAN-ENV', [
  B('Ice Detected', 5, 'An ice detector sees ice building up', crit),
  ...['Wing', 'Engine 1', 'Engine 2'].map((x) => E(`${x} Anti Ice State`, 'OFF ON DISAGREE FAULT', 2, `Anti ice of ${x.toLowerCase()}`, crit)),
  ...['Captain Pitot', 'First Officer Pitot', 'Standby Pitot', 'Left AOA Probe', 'Right AOA Probe', 'Left Windshield', 'Right Windshield'].map((x) => B(`${x} Heat Fault`, 2, `The heater of the ${x} has failed`, crit)),
])]);

const reads: Read[] = [
  R('BCU-1', 'RPU-1', 'Left_Brake', { as: 'Left pedal' }), R('BCU-1', 'RPU-1', 'Right_Brake', { as: 'Right pedal' }),
  R('BCU-1', 'LGCU-1', 'Gear Doors'), R('CPTC-1', 'ADAHRS-1', 'Air_Data'), R('CPTC-1', 'LGCU-1', 'Gear'), R('IPC-1', 'ADAHRS-1', 'Air_Data'),
  R('BMC-1', 'APU-1', 'Status'), R('ELMC-1', 'BPCU-1', 'Buses'), R('BPCU-1', 'GCU-1', 'Generator'), R('BPCU-1', 'GCU-2', 'Generator'),
];
export const wheelDiscretes: Disc[] = [
  { from: 'LGCU-1', to: 'FCC-1', names: [['Weight On Wheels Line A', 'On ground', 'In air']] },
  { from: 'LGCU-1', to: 'FCC-2', names: [['Weight On Wheels Line B', 'On ground', 'In air']] },
  { from: 'LGCU-1', to: 'FCC-3', names: [['Weight On Wheels Line C', 'On ground', 'In air']] },
];

export const utility: System = { units: [gcu(1), gcu(2), bpcu, elmc, hmu, lgcu, bcu, bmc, cpc, ipc], reads, discretes: wheelDiscretes };
