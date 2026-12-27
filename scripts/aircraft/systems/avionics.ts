import { B, E, F, O, R, U, type Disc, type Read, type System, type Unit } from '../spec';

/** Displays, flight management, the autopilot panel, warnings, radios, surveillance, recording and the cabin. */

const crit = { crit: true } as const;
const one = (key: string, type: string, subsystem: string, name: string, lru: string, title: string, outs: Unit['outs']): Unit => ({ key, type, subsystem, name, lrus: [{ name: lru, title }], outs });

const pfd: Unit = {
  key: 'PFD', type: 'Display unit', subsystem: 'displays', name: 'Primary flight display', group: 'PFD', software: true, sample: 50,
  lrus: [{ name: 'PFD-1', title: 'Captain flight display', channel: 'Captain' }, { name: 'PFD-2', title: 'First officer flight display', channel: 'First officer' }],
  outs: [O('Selections', 'ETH-AV2', [
    F('Display Barometric Setting', 'hPa', 745, 1100, 0.1, 5, 'Barometric setting the pilot has chosen'),
    E('Display Air Data Source', 'ADAHRS_1 ADAHRS_2 ADAHRS_3 STANDBY', 5, 'Which air data the display shows', crit),
    B('Display Unit Healthy', 5, 'The display is drawing', crit),
  ])],
};
const mfd: Unit = { ...one('MFD', 'Display unit', 'displays', 'Multi-function display', 'MFD-1', 'Centre multi-function display', [O('Page', 'ETH-AV2', [
  E('Multi Function Page Selected', 'ENGINE FUEL ELECTRIC HYDRAULIC BLEED CABIN DOORS WHEELS MAP', 5, 'Page on the centre display'),
  F('Map Range Selected', 'nmi', 0, 640, 1, 5, 'Range of the map'),
])]), sample: 50 };

const mcp = one('MCP', 'Autopilot control panel', 'fms', 'Autopilot mode control panel', 'MCP-1', 'Autopilot and autothrust panel', [O('Selections', 'A429-MCP', [
  F('Selected Altitude', 'ft', 0, 50000, 1, 10, 'Altitude set on the panel'), F('Selected Airspeed', 'kt', 100, 400, 0.25, 10, 'Airspeed set on the panel'),
  F('Selected Heading', 'deg', 0, 360, 0.5, 10, 'Heading set on the panel'), F('Selected Vertical Speed', 'ft/min', -8000, 8000, 10, 10, 'Vertical speed set on the panel', { up: 'Climbing' }),
  B('Autopilot 1 Engage Request', 10, 'Autopilot 1 button'), B('Autopilot 2 Engage Request', 10, 'Autopilot 2 button'),
  B('Autothrust Arm Request', 10, 'Autothrust button'), B('Flight Director Selected', 10, 'Flight director switch'),
  E('Lateral Mode Request', 'NONE HEADING NAV APPROACH', 10, 'Lateral mode asked for'), E('Vertical Mode Request', 'NONE ALT VS FLCH VNAV APPROACH', 10, 'Vertical mode asked for'),
])]);

const fmc: Unit = {
  key: 'FMC', type: 'Flight management computer', subsystem: 'fms', name: 'Flight management computer', group: 'FMC', sample: 50,
  lrus: [{ name: 'FMC-1', title: 'Flight management 1' }, { name: 'FMC-2', title: 'Flight management 2' }],
  outs: [O('Guidance', 'A429-FMC{n}', [
    F('FMS Lateral Deviation', 'nmi', -16, 16, 0.001, 10, 'Distance from the planned path', { up: 'Fly right' }), F('FMS Vertical Deviation', 'ft', -4000, 4000, 1, 10, 'Height from the planned path', { up: 'Fly up' }),
    F('FMS Desired Track', 'deg', 0, 360, 0.1, 10, 'Track of the active leg'), F('FMS Roll Command', 'deg', -30, 30, 0.01, 20, 'Bank asked of the autopilot', { up: 'Right wing down' }),
    F('FMS Target Airspeed', 'kt', 100, 400, 0.25, 5, 'Speed of the vertical profile'),
  ]), O('Plan', 'ETH-AV2', [
    F('FMS Distance To Waypoint', 'nmi', 0, 4000, 0.1, 2, 'Distance to the active waypoint'), F('FMS Distance To Destination', 'nmi', 0, 12000, 1, 1, 'Distance left to fly'),
    F('FMS Estimated Time To Waypoint', 's', 0, 86400, 1, 1, 'Time to the active waypoint'), F('FMS Predicted Fuel At Destination', 'kg', -5000, 70000, 10, 1, 'Fuel left on arrival'),
    F('FMS Required Navigation Performance', 'nmi', 0, 10, 0.01, 1, 'Accuracy the airspace asks for'), F('FMS Actual Navigation Performance', 'nmi', 0, 10, 0.01, 1, 'Accuracy being achieved'),
    U('FMS Active Waypoint Index', 'count', 500, 1, 'Place of the active waypoint in the plan'),
    E('FMS Flight Phase', 'PREFLIGHT TAKEOFF CLIMB CRUISE DESCENT APPROACH GO_AROUND', 2, 'Phase of flight'),
  ])],
};

const fwc: Unit = {
  key: 'FWC', type: 'Flight warning computer', subsystem: 'crew', name: 'Flight warning computer', group: 'FWC',
  lrus: [{ name: 'FWC-1', title: 'Warning computer 1' }, { name: 'FWC-2', title: 'Warning computer 2' }],
  outs: [O('Alerts', 'ETH-AV2', [
    B('Alerting Master Warning', 10, 'A warning needs action now', crit), B('Alerting Master Caution', 10, 'A caution needs attention', crit),
    U('Alerting Active Message Count', 'count', 200, 5, 'Messages on the alert list'), B('Alerting Takeoff Configuration Warning', 10, 'The aircraft is not set for takeoff', crit),
    E('Alerting Aural Tone', 'NONE CHIME CRC CAVALRY VOICE', 10, 'Sound being played'),
  ]), O('Monitor', 'ETH-AV2', [
    B('Alerting Computer Healthy', 2, 'The warning computer has no fault'), U('Alerting Inhibited Message Count', 'count', 200, 1, 'Messages held back by the flight phase'),
  ])],
};

const radio = one('VHF', 'Radio management panel', 'comms', 'VHF and HF radio management', 'RMP-1', 'Radio management', [O('Radios', 'RS422-COM', [
  ...[1, 2, 3].flatMap((n) => [F(`Radio ${n} Active Frequency`, 'MHz', 118, 137, 0.005, 2, `Frequency in use on radio ${n}`), F(`Radio ${n} Standby Frequency`, 'MHz', 118, 137, 0.005, 2, `Frequency waiting on radio ${n}`), B(`Radio ${n} Transmitting`, 5, `Radio ${n} is keyed`)]),
])]);
const xpdr = one('XPDR', 'Transponder and collision avoidance', 'surveillance', 'Transponder and traffic avoidance', 'TCAS-1', 'Transponder and TCAS', [O('Traffic', 'A429-TCAS', [
  E('Traffic Advisory State', 'CLEAR TRAFFIC CLIMB DESCEND MONITOR', 5, 'Collision avoidance advice', crit), U('Traffic Intruder Count', 'count', 63, 2, 'Aircraft being tracked'),
  F('Traffic Vertical Speed Guidance', 'ft/min', -6000, 6000, 25, 5, 'Vertical speed of the resolution advisory', { up: 'Climbing' }),
  U('Transponder Squawk Code', 'code', 4095, 1, 'Four octal digits sent as a number'), E('Transponder Mode', 'STANDBY ON ALTITUDE TA_ONLY TA_RA', 1, 'Mode of the transponder'),
])]);
const surv = one('SURV', 'Surveillance computer', 'surveillance', 'Weather radar and terrain warning', 'SURV-1', 'Weather radar and TAWS', [
  O('Terrain', 'A429-TAWS', [
    E('Terrain Alert Level', 'NONE CAUTION WARNING PULL_UP', 10, 'Terrain warning', crit), E('Terrain Alert Cause', 'NONE SINK_RATE CLOSURE DONT_SINK TOO_LOW GLIDESLOPE', 5, 'Why the alert is given'),
    F('Terrain Clearance Margin', 'ft', -1000, 5000, 1, 5, 'Height above the terrain floor', { up: 'Clear' }), B('Terrain Function Inoperative', 2, 'Terrain warning cannot be trusted', crit),
  ]),
  O('Weather', 'RS422-WXR', [
    E('Weather Radar Mode', 'STANDBY WEATHER TURBULENCE MAP TEST', 2, 'Mode of the radar'), F('Weather Radar Tilt', 'deg', -15, 15, 0.25, 2, 'Tilt of the antenna', { up: 'Up' }),
    B('Windshear Ahead Alert', 5, 'The radar sees windshear on the path', crit),
  ]),
]);

const rdc = one('RDC', 'Remote data concentrator', 'maintenance', 'Remote data concentrator', 'RDC-1', 'Data concentrator', [O('Health', 'ETH-AV2', [
  U('Concentrator Heartbeat', 'count', 65535, 10, 'Counts up while the concentrator runs'), U('Concentrator Input Fault Count', 'count', 255, 1, 'Inputs that are stale or out of range'), B('Concentrator Healthy', 5, 'The concentrator has no fault'),
])]);
const cmc = one('CMC', 'Central maintenance computer', 'maintenance', 'Central maintenance computer', 'CMC-1', 'Central maintenance', [O('Maintenance', 'ETH-AV2', [
  U('Maintenance Stored Fault Count', 'count', 10000, 1, 'Faults kept for the ground crew'), E('Maintenance Mode', 'FLIGHT GROUND DOWNLOAD LOADING', 1, 'What the computer is doing'),
  B('Maintenance Data Load Active', 2, 'Software is being loaded', crit),
])]);
const fdr = one('FDR', 'Flight data recorder', 'maintenance', 'Flight data recorder', 'FDR-1', 'Flight data recorder', [O('Status', 'ETH-AV2', [
  B('Recorder Running', 2, 'The recorder is storing data', crit), B('Recorder Fault', 2, 'The recorder has failed', crit), F('Recorder Storage Used', '%', 0, 100, 0.5, 1, 'Share of memory written'),
])]);
const cms = one('CMS', 'Cabin management server', 'cabin', 'Cabin management system', 'CMS-1', 'Cabin management', [O('Cabin', 'ETH-CAB', [
  ...[1, 2, 3, 4].flatMap((n) => [B(`Passenger Door ${n} Closed`, 2, `Passenger door ${n} is closed`, crit), B(`Passenger Door ${n} Slide Armed`, 2, `The slide of door ${n} is armed`)]),
  B('Seat Belt Sign On', 2, 'Passengers must be belted'), B('Passenger Address Active', 5, 'An announcement is being made'), U('Cabin Crew Call Count', 'count', 99, 1, 'Calls not yet answered'),
])]);

const PFDS = ['PFD-1', 'PFD-2'];
const FWCS = ['FWC-1', 'FWC-2'];
const reads: Read[] = [
  ...[1, 2, 3].map((n) => R(PFDS, `ADAHRS-${n}`, 'Attitude Rates Air_Data')),
  R(['PFD-1', 'PFD-2', 'MFD-1'], 'ADAHRS-1', 'Wind', { as: 'Wind' }),
  R(PFDS, 'ISI-1', 'Standby'), R(PFDS, 'SSC-L', 'Switches', { as: 'Left stick' }), R(PFDS, 'SSC-R', 'Switches', { as: 'Right stick' }), R(PFDS, 'RA-1', 'Height'), R(PFDS, 'MMR-1', 'Approach Position'),
  R(PFDS, 'FCC-1', 'Guidance'), R(PFDS, 'FCC-2', 'Guidance'), R(PFDS, 'MCP-1', 'Selections'), R(PFDS, 'TCAS-1', 'Traffic'), R(PFDS, 'SURV-1', 'Terrain'),
  R(PFDS, 'FWC-1', 'Alerts'), R('PFD-1', 'FMC-1', 'Guidance Plan', { as: 'Flight plan' }), R('PFD-2', 'FMC-2', 'Guidance Plan', { as: 'Flight plan' }),
  R('MFD-1', 'EEC-1', 'Channel_B Channel_B_Status'), R('MFD-1', 'EEC-2', 'Channel_B Channel_B_Status'), R('MFD-1', 'FMC-1', 'Plan'), R('MFD-1', 'FMC-2', 'Plan', { as: 'Second plan' }), R('MFD-1', 'SURV-1', 'Weather'), R('MFD-1', 'RDC-1', 'Health'),
  R(PFDS, 'EEC-1', 'Channel_A Channel_A_Status'), R(PFDS, 'EEC-2', 'Channel_A Channel_A_Status'), R(PFDS, 'SFCC-1', 'High_Lift Trim'),
  R('MCP-1', 'FCC-1', 'Guidance'),
  R(['FMC-1', 'FMC-2'], 'ADAHRS-1', 'Attitude Air_Data', { as: 'Primary' }), R(['FMC-1', 'FMC-2'], 'MMR-1', 'Position'), R(['FMC-1', 'FMC-2'], 'RMP-1', 'Radios'), R('FMC-2', 'ADAHRS-2', 'Wind', { as: 'Wind' }),
  R(['FMC-1', 'FMC-2'], 'FQMS-1', 'Quantity'), R(['FMC-1', 'FMC-2'], 'MCP-1', 'Selections'),
  R(['FCC-1', 'FCC-2', 'FCC-3', 'FCC-4'], 'MCP-1', 'Selections'), R('CMC-1', 'FWC-1', 'Monitor'), R('CMC-1', 'FWC-2', 'Monitor'),
  R(PFDS, 'FCC-3', 'Guidance'), R(PFDS, 'FCC-4', 'Guidance'),
  R(['FCC-1', 'FCC-3'], 'FMC-1', 'Guidance', { as: 'Flight plan' }), R(['FCC-2', 'FCC-4'], 'FMC-2', 'Guidance', { as: 'Flight plan' }),
  // Warnings listen to every system.
  R(FWCS, 'EEC-1', 'Channel_B Channel_B_Status'), R(FWCS, 'EEC-2', 'Channel_B Channel_B_Status'), R(FWCS, 'APU-1', 'Status'), R(FWCS, 'FQMS-1', 'Quantity Temperatures'), R(FWCS, 'FPC-1', 'Pumps'), R(FWCS, 'FDU-1', 'Fire Smoke'),
  R(FWCS, 'GCU-1', 'Generator Protection'), R(FWCS, 'GCU-2', 'Generator Protection'), R(FWCS, 'BPCU-1', 'Buses Batteries'), R(FWCS, 'ELMC-1', 'Left_Loads Right_Loads'), R(FWCS, 'HMU-1', 'System_1 System_2 System_3 Transfer'),
  R(FWCS, 'LGCU-1', 'Gear Doors'), R(FWCS, 'BCU-1', 'Brakes Brake_Temperatures Steering'), R(FWCS, 'BMC-1', 'Bleed'), R(FWCS, 'CPTC-1', 'Pressure Temperature'), R(FWCS, 'IPC-1', 'Protection'),
  ...[1, 2, 3, 4].map((n) => R(FWCS, `FCC-${n}`, 'Status Monitor')),
  ...['LA', 'RA', 'LE', 'RE', 'RD'].map((a) => R(FWCS, `ACE-${a}`, 'Feedback Monitor')),
  R(FWCS, 'TCAS-1', 'Traffic'), R(FWCS, 'SURV-1', 'Terrain'), R(FWCS, 'CMS-1', 'Cabin'), R(FWCS, 'PFD-1', 'Selections'), R(FWCS, 'PFD-2', 'Selections'), R(FWCS, 'FDR-1', 'Status'), R(FWCS, 'CMC-1', 'Maintenance'),
  R(FWCS, 'MFD-1', 'Page'),
  R('RDC-1', 'EEC-1', 'Data'), R('RDC-1', 'EEC-2', 'Data'), R('RDC-1', 'HMU-1', 'System_1 System_2 System_3'), R('RDC-1', 'CPTC-1', 'Pressure'),
  R('CMC-1', 'RDC-1', 'Health'), R('CMC-1', 'FWC-1', 'Alerts'), R('CMC-1', 'FWC-2', 'Alerts'), R('CMC-1', 'FDR-1', 'Status'),
  R('FDR-1', 'FWC-1', 'Alerts'), R('FDR-1', 'FMC-1', 'Plan'), R('FDR-1', 'RDC-1', 'Health'), R('FDR-1', 'PFD-1', 'Selections'),
  R('FDR-1', 'ADAHRS-1', 'Attitude Rates Air_Data'), R('FDR-1', 'EEC-1', 'Data'), R('FDR-1', 'ACE-RD', 'Feedback', { both: true, as: 'Rudder electronics' }), R('FDR-1', 'EEC-2', 'Data'),
  R('CMS-1', 'CPTC-1', 'Temperature'),
  R('SURV-1', 'ADAHRS-1', 'Air_Data'), R('SURV-1', 'RA-1', 'Height'), R('SURV-1', 'MMR-1', 'Position Approach'), R('TCAS-1', 'ADAHRS-1', 'Air_Data'), R('TCAS-1', 'RA-2', 'Height'),
];
export const panelDiscretes: Disc[] = [
  { from: 'FWC-1', to: 'MCP-1', names: [['Master Warning Light', 'Lit', 'Dark'], ['Master Caution Light', 'Lit', 'Dark']] },
];

export const avionics: System = { units: [pfd, mfd, mcp, fmc, fwc, radio, xpdr, surv, rdc, cmc, fdr, cms], reads, discretes: panelDiscretes };
