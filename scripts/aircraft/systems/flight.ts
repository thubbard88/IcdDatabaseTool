import { B, E, F, O, R, U, type Ana, type Read, type Sig, type System, type Unit } from '../spec';

/** Fly-by-wire: four computers, electronics for each surface, sidesticks, pedals, flaps, slats and trim. */

const crit = { crit: true } as const;
const FCCS = ['FCC-1', 'FCC-2', 'FCC-3', 'FCC-4'];
const surfaces = ['Left Aileron', 'Right Aileron', 'Left Elevator', 'Right Elevator', 'Rudder'];
const ACES = ['ACE-LA', 'ACE-RA', 'ACE-LE', 'ACE-RE', 'ACE-RD'];
const range = (s: string): [number, number] => (s === 'Rudder' ? [-35, 35] : [-30, 30]);

const commands: Sig[] = surfaces.map((s) => F(`${s} Command`, 'deg', ...range(s), 0.01, 100, `Position the ${s.toLowerCase()} is told to take`,
  { ...crit, valid: 'Flight Control Command Valid', bw: 10, maxRate: 60, up: s === 'Rudder' ? 'Trailing edge left' : 'Trailing edge down' }));
commands.push(B('Flight Control Command Valid', 100, 'The computer in control reports its surface commands as usable', crit));
const spoilers: Sig[] = [1, 2, 3, 4, 5].flatMap((n) => [
  F(`Left Spoiler ${n} Command`, 'deg', 0, 50, 0.05, 50, `Deflection asked of spoiler ${n} on the left wing`, { up: 'Panel up' }),
  F(`Right Spoiler ${n} Command`, 'deg', 0, 50, 0.05, 50, `Deflection asked of spoiler ${n} on the right wing`, { up: 'Panel up' }),
]);
const status: Sig[] = [
  E('Flight Control Law', 'NORMAL ALTERNATE DIRECT BACKUP', 25, 'Control law in use', crit),
  E('Flight Control Channel State', 'INIT STANDBY IN_CONTROL FAILED', 25, 'What this channel is doing', crit),
  B('Flight Control Cross Channel Disagree', 25, 'This channel does not agree with another one', crit),
  B('Flight Control Stall Warning', 25, 'Angle of attack is near the stall', crit),
  B('Flight Control Overspeed Warning', 25, 'Airspeed or Mach is above its limit', crit),
];
const director: Sig[] = [
  F('Flight Director Pitch Command', 'deg', -30, 30, 0.05, 50, 'Pitch guidance shown to the pilot', { up: 'Nose up' }),
  F('Flight Director Roll Command', 'deg', -45, 45, 0.05, 50, 'Bank guidance shown to the pilot', { up: 'Right wing down' }),
  E('Autopilot Lateral Mode Active', 'OFF HEADING NAV LOC ROLLOUT', 12.5, 'Lateral mode that is flying'),
  E('Autopilot Vertical Mode Active', 'OFF ALT VS FLCH VNAV GS FLARE', 12.5, 'Vertical mode that is flying'),
  B('Autopilot Engaged Status', 25, 'The autopilot is moving the surfaces', crit),
  F('Autothrust N1 Target', '%', 0, 120, 0.05, 25, 'Fan speed the autothrust asks of the engines', { bw: 1 }),
];

const monitor: Sig[] = [
  U('Flight Control Computer Frame Count', 'count', 65535, 10, 'Counts the cycles of the control law'),
  F('Flight Control Computer Temperature', '°C', -60, 150, 1, 1, 'Temperature inside the computer'),
  F('Flight Control Computer Supply Voltage', 'V', 0, 40, 0.05, 2, 'Supply of the computer'),
  U('Flight Control Computer Fault Code', 'code', 65535, 1, 'First fault the self test found'),
];

const fcc: Unit = {
  key: 'FCC', type: 'Fly-by-wire computer', subsystem: 'flight', name: 'Flight control computer', group: 'FCC', sample: 200, software: true,
  lrus: FCCS.map((name, i) => ({ name, title: `Flight control computer ${i + 1}`, channel: String(i + 1) })),
  outs: [O('Surface_Commands', ['FR-FCS', 'CANFD-FCS'], commands), O('Spoiler_Commands', 'CANFD-FCS', spoilers), O('Status', 'FR-FCS', status), O('Guidance', 'A429-FCC{n}', director),
    O('Monitor', 'CANFD-FCS', monitor)],
};

const ace = (surface: string, key: string, name: string): Unit => ({
  key, type: 'Actuator control electronics', subsystem: 'flight', name: `${surface} actuator control`, sample: 200,
  lrus: [{ name, title: `${surface} electronics` }],
  outs: [O('Feedback', ['CANFD-FCS', 'FR-FCS'], [
    F(`${surface} Position`, 'deg', ...range(surface), 0.01, 100, `Measured position of the ${surface.toLowerCase()}`, { ...crit, valid: `${surface} Actuator Healthy`, bw: 10, maxRate: 60, up: surface === 'Rudder' ? 'Trailing edge left' : 'Trailing edge down' }),
    E(`${surface} Actuator Mode`, 'ACTIVE STANDBY DAMPED FAILED', 25, `How the ${surface.toLowerCase()} actuator is being driven`),
    B(`${surface} Actuator Healthy`, 100, `The ${surface.toLowerCase()} electronics find the actuator and its sensors working`, crit),
  ]), O('Monitor', ['CANFD-FCS'], [
    F(`${surface} Motor Current`, 'A', -40, 40, 0.02, 25, `Current of the ${surface.toLowerCase()} actuator motor`),
    F(`${surface} Electronics Temperature`, '°C', -60, 150, 1, 5, `Temperature inside the ${surface.toLowerCase()} electronics`),
  ])],
});

const stick = (side: string, key: string, name: string): Unit => ({
  key, type: 'Sidestick unit', subsystem: 'flight', name: `${side} sidestick`, lrus: [{ name, title: `${side} sidestick` }],
  outs: [O('Demand', `CAN-SSC-${side[0]}`, [
    F(`${side} Sidestick Pitch`, 'ratio', -1, 1, 0.001, 100, `Fore and aft deflection of the ${side.toLowerCase()} sidestick`, { ...crit, bw: 8, up: 'Aft' }),
    F(`${side} Sidestick Roll`, 'ratio', -1, 1, 0.001, 100, `Sideways deflection of the ${side.toLowerCase()} sidestick`, { ...crit, bw: 8, up: 'Right' }),
  ]), O('Switches', `CAN-SSC-${side[0]}`, [
    B(`${side} Sidestick Priority Pressed`, 50, 'The pilot holds the button that takes priority', crit),
    B(`${side} Sidestick Trim Switch Up`, 25, 'Manual pitch trim, nose up'),
    B(`${side} Sidestick Trim Switch Down`, 25, 'Manual pitch trim, nose down'),
  ])],
});

const sfcc: Unit = {
  key: 'SFCC', type: 'Flap slat and trim controller', subsystem: 'flight', name: 'Flap, slat and trim controller', software: false,
  lrus: [{ name: 'SFCC-1', title: 'High lift and trim' }],
  outs: [O('High_Lift', 'A429-SFCC', [
    E('Flap Lever Position', 'UP ONE TWO THREE FULL', 20, 'Position of the flap lever', crit),
    F('Flap Surface Position', 'deg', 0, 40, 0.05, 20, 'Mean position of the flaps', { up: 'Extended' }),
    F('Slat Surface Position', 'deg', 0, 30, 0.05, 20, 'Mean position of the slats', { up: 'Extended' }),
    B('Flap Asymmetry Detected', 20, 'Left and right flaps do not agree', crit),
    B('Slat Asymmetry Detected', 20, 'Left and right slats do not agree', crit),
  ]), O('Trim', 'A429-SFCC', [
    F('Pitch Trim Position', 'deg', -12, 4, 0.01, 25, 'Position of the trimmable stabiliser', { ...crit, up: 'Nose up' }),
    F('Roll Trim Position', 'deg', -10, 10, 0.02, 10, 'Lateral trim', { up: 'Right wing down' }),
    F('Yaw Trim Position', 'deg', -20, 20, 0.02, 10, 'Rudder trim', { up: 'Nose right' }),
    B('Pitch Trim In Motion', 25, 'The stabiliser is moving'),
  ])],
};

const pedals: Unit = {
  key: 'PEDALS', type: 'Rudder pedal transducers', subsystem: 'flight', name: 'Rudder pedal transducer unit', lrus: [{ name: 'RPU-1', title: 'Pedal position transducers' }],
  outs: [
    O('Rudder', 'ANA-RUDDER-PEDAL', [F('Rudder Pedal Position', 'ratio', -1, 1, 0.002, 100, 'Position of the interconnected rudder pedals', { up: 'Right pedal forward', bw: 5, maxRate: 4, accuracy: 0.03, latencyMs: 10 })]),
    O('Left_Brake', 'ANA-BRAKE-L', [F('Left Brake Pedal Travel', 'ratio', 0, 1, 0.002, 100, 'Travel of the left brake pedal', { up: 'Pressed', bw: 5, maxRate: 4, accuracy: 0.02, latencyMs: 10 })]),
    O('Right_Brake', 'ANA-BRAKE-R', [F('Right Brake Pedal Travel', 'ratio', 0, 1, 0.002, 100, 'Travel of the right brake pedal', { up: 'Pressed', bw: 5, maxRate: 4, accuracy: 0.02, latencyMs: 10 })]),
  ],
};
export const pedalLinks: Ana[] = [{ from: 'RPU-1', out: 'Rudder', volts: [0.5, 4.5] }, { from: 'RPU-1', out: 'Left_Brake', volts: [0.5, 4.5] }, { from: 'RPU-1', out: 'Right_Brake', volts: [0.5, 4.5] }];

const reads: Read[] = [
  ...[1, 2, 3].map((n) => R(FCCS, `ADAHRS-${n}`, 'Attitude Rates Air_Data')),
  R(FCCS, 'RA-1', 'Height'), R(FCCS, 'RA-2', 'Height'),
  R(FCCS, 'SSC-L', 'Demand'), R(FCCS, 'SSC-R', 'Demand'),
  R(FCCS, 'RPU-1', 'Rudder'),
  R(FCCS, 'SFCC-1', 'High_Lift Trim'),
  ...ACES.map((a) => R(FCCS, a, 'Feedback', { both: true })),
  // Each electronics unit takes its command from one computer, with a second one as backup, and both over two buses.
  ...ACES.flatMap((a, i) => [R(a, FCCS[i % 4], 'Surface_Commands', { both: true, as: 'Primary' }), R(a, FCCS[(i + 1) % 4], 'Surface_Commands', { both: true, as: 'Backup' })]),
  R('ACE-LA', 'FCC-1', 'Spoiler_Commands', { as: 'Spoilers' }), R('ACE-RA', 'FCC-2', 'Spoiler_Commands', { as: 'Spoilers' }),
  R('ACE-LA', 'FCC-3', 'Spoiler_Commands', { as: 'Spoilers backup' }), R('ACE-RA', 'FCC-4', 'Spoiler_Commands', { as: 'Spoilers backup' }),
];

export const flight: System = {
  units: [fcc, ace('Left Aileron', 'ACE_LA', 'ACE-LA'), ace('Right Aileron', 'ACE_RA', 'ACE-RA'), ace('Left Elevator', 'ACE_LE', 'ACE-LE'), ace('Right Elevator', 'ACE_RE', 'ACE-RE'), ace('Rudder', 'ACE_RD', 'ACE-RD'),
    stick('Left', 'SSC_L', 'SSC-L'), stick('Right', 'SSC_R', 'SSC-R'), sfcc, pedals],
  reads,
};
