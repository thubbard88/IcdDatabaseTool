import { designOf } from '../../core/stored/migrate';
import { named } from '../../core/stored/names';
import { sampleAnalog } from './sampleAnalog';
import type { Design, Layout, Project, WholeProject } from '../../core/model/types';

/**
 * Example project, taken from the design mockup. Everything here is invented
 * air-data content for illustration. It stands in for the database until a
 * storage backend is chosen.
 */

const C = {
  blue: '#6cb0ff',
  orange: '#f2a654',
  green: '#7dd3a8',
  violet: '#d7a6f5',
  red: '#f28b8b',
  yellow: '#e8d46a',
  cyan: '#8fd6e8',
  grey: '#b8c0cc',
  sand: '#c9b79c',
};

const SIG = {
  cas: 'ICD-SIG-0611',
  alt: 'ICD-SIG-0612',
  mach: 'ICD-SIG-0613',
  satOld: 'ICD-SIG-0614',
  valid: 'ICD-SIG-0615',
  source: 'ICD-SIG-0616',
  sat: 'ICD-SIG-0618',
};

const canLayout: Layout = {
  unit: 'bit', total: 64, perRow: 8, major: 8, reversed: true, origin: 0, colLeft: 'bit 7', colRight: 'bit 0',
  tickNote: 'One row per byte, thin lines between bits.',
  fields: [
    { tag: 'CAS', name: '[Calibrated Airspeed]', start: 0, len: 16, color: C.blue, signalId: SIG.cas, detail: 'bits 0–15 · unsigned · 0.0625 kt/LSB · offset 0',
      code: { name: 'calibrated_airspeed', unit: 'kt', value: 'float', raw: 'u16', scale: 0.0625 } },
    { tag: 'ALT', name: '[Baro Altitude]', start: 16, len: 16, color: C.orange, signalId: SIG.alt, detail: 'bits 16–31 · unsigned · 1 ft/LSB · offset −2000 ft',
      code: { name: 'baro_altitude', unit: 'ft', value: 'float', raw: 'u16', offset: -2000 } },
    { tag: 'MACH', name: '[Mach]', start: 32, len: 10, color: C.green, signalId: SIG.mach, detail: 'bits 32–41 · unsigned · 0.001/LSB',
      code: { name: 'mach', value: 'float', raw: 'u16', scale: 0.001 } },
    { tag: 'SAT', name: '[Static Air Temp]', start: 42, len: 10, color: C.violet, signalId: SIG.sat, detail: 'bits 42–51 · unsigned · 0.25 °C/LSB · offset −100 °C',
      code: { name: 'static_air_temp', unit: 'degC', value: 'float', raw: 'u16', scale: 0.25, offset: -100 } },
    { tag: 'VLD', name: '[Air Data Valid]', start: 52, len: 1, color: C.red, signalId: SIG.valid, detail: 'bit 52 · 1 = valid',
      code: { name: 'air_data_valid', value: 'bool', raw: 'u8' } },
    { tag: 'SRC', name: '[Source Select]', start: 53, len: 2, color: C.yellow, signalId: SIG.source, detail: 'bits 53–54 · 0 ADC1, 1 ADC2, 2 STBY',
      code: { name: 'source_select', value: 'SourceSelect', raw: 'u8' } },
    { tag: 'CTR', name: 'RollingCounter (protocol)', start: 60, len: 4, color: C.cyan, detail: 'bits 60–63 · added by this frame, not a logical signal · wraps at 15',
      code: { name: 'rolling_counter', value: 'u8', raw: 'u8' } },
  ],
};

const a429Layout: Layout = {
  unit: 'bit', total: 32, perRow: 32, major: 8, reversed: true, origin: 1, colLeft: 'bit 32', colRight: 'bit 1',
  tickNote: 'One 32-bit word, thin lines between bits, heavy lines every 8.',
  fields: [
    { tag: 'LBL', name: 'Label', start: 0, len: 8, color: C.cyan, detail: 'bits 1–8 · octal 206' },
    { tag: 'SDI', name: 'Source / destination', start: 8, len: 2, color: C.yellow, detail: 'bits 9–10 · 01 = ADC-1',
      code: { name: 'sdi', value: 'u8', raw: 'u8' } },
    { tag: 'CAS', name: '[Calibrated Airspeed]', start: 10, len: 18, color: C.blue, signalId: SIG.cas, detail: 'bits 11–28 · BNR · 0.0625 kt/LSB',
      code: { name: 'calibrated_airspeed', unit: 'kt', value: 'float', raw: 'i32', scale: 0.0625, bitLength: 19 } },
    { tag: 'SGN', name: 'Sign', start: 28, len: 1, color: C.violet, detail: 'bit 29 · always 0 (positive)' },
    { tag: 'SSM', name: 'Sign / status matrix', start: 29, len: 2, color: C.red, detail: 'bits 30–31 · carries [Air Data Valid]: 11 = normal operation',
      code: { name: 'ssm', value: 'u8', raw: 'u8' } },
    { tag: 'PAR', name: 'Parity', start: 31, len: 1, color: C.green, detail: 'bit 32 · odd' },
  ],
};

const ethLayout: Layout = {
  unit: 'byte', total: 24, perRow: 8, major: 4, reversed: false, origin: 0, colLeft: 'byte +0', colRight: 'byte +7',
  tickNote: 'Eight bytes per row, thin lines between bytes, heavy lines every 4.',
  fields: [
    { tag: 'ID', name: 'Message ID (protocol)', start: 0, len: 2, color: C.cyan, detail: 'bytes 0–1 · uint16 · 0x008E' },
    { tag: 'SEQ', name: 'Sequence (protocol)', start: 2, len: 2, color: C.grey, detail: 'bytes 2–3 · uint16 · increments each datagram',
      code: { name: 'sequence', value: 'u16', raw: 'u16' } },
    { tag: 'CAS', name: '[Calibrated Airspeed]', start: 4, len: 4, color: C.blue, signalId: SIG.cas, detail: 'bytes 4–7 · float32 · kt',
      code: { name: 'calibrated_airspeed', unit: 'kt', value: 'float', raw: 'float' } },
    { tag: 'ALT', name: '[Baro Altitude]', start: 8, len: 4, color: C.orange, signalId: SIG.alt, detail: 'bytes 8–11 · float32 · ft',
      code: { name: 'baro_altitude', unit: 'ft', value: 'float', raw: 'float' } },
    { tag: 'MACH', name: '[Mach]', start: 12, len: 4, color: C.green, signalId: SIG.mach, detail: 'bytes 12–15 · float32',
      code: { name: 'mach', value: 'float', raw: 'float' } },
    { tag: 'SAT', name: '[Static Air Temp]', start: 16, len: 4, color: C.violet, signalId: SIG.sat, detail: 'bytes 16–19 · float32 · °C',
      code: { name: 'static_air_temp', unit: 'degC', value: 'float', raw: 'float' } },
    { tag: 'VLD', name: '[Air Data Valid]', start: 20, len: 1, color: C.red, signalId: SIG.valid, detail: 'byte 20 · uint8 · 1 = valid',
      code: { name: 'air_data_valid', value: 'bool', raw: 'u8' } },
    { tag: 'SRC', name: '[Source Select]', start: 21, len: 1, color: C.yellow, signalId: SIG.source, detail: 'byte 21 · uint8 · 0 ADC1, 1 ADC2, 2 STBY',
      code: { name: 'source_select', value: 'SourceSelect', raw: 'u8' } },
  ],
};

const serLayout: Layout = {
  unit: 'byte', total: 15, perRow: 8, major: 0, reversed: false, origin: 0, colLeft: 'byte +0', colRight: 'byte +7',
  tickNote: 'Eight bytes per row, thin lines between bytes.',
  fields: [
    { tag: 'SYNC', name: 'Sync (protocol)', start: 0, len: 2, color: C.cyan, detail: 'bytes 0–1 · 0xAA 0x55' },
    { tag: 'LEN', name: 'Length (protocol)', start: 2, len: 1, color: C.grey, detail: 'byte 2 · payload length, 9' },
    { tag: 'ID', name: 'Frame ID (protocol)', start: 3, len: 1, color: C.yellow, detail: 'byte 3 · 0x21' },
    { tag: 'CAS', name: '[Calibrated Airspeed]', start: 4, len: 2, color: C.blue, signalId: SIG.cas, detail: 'bytes 4–5 · uint16 · 0.0625 kt/LSB',
      code: { name: 'calibrated_airspeed', unit: 'kt', value: 'float', raw: 'u16', scale: 0.0625 } },
    { tag: 'ALT', name: '[Baro Altitude]', start: 6, len: 2, color: C.orange, signalId: SIG.alt, detail: 'bytes 6–7 · uint16 · 1 ft/LSB · offset −2000 ft',
      code: { name: 'baro_altitude', unit: 'ft', value: 'float', raw: 'u16', offset: -2000 } },
    { tag: 'MACH', name: '[Mach]', start: 8, len: 2, color: C.green, signalId: SIG.mach, detail: 'bytes 8–9 · uint16 · 0.001/LSB',
      code: { name: 'mach', value: 'float', raw: 'u16', scale: 0.001 } },
    { tag: 'SAT', name: '[Static Air Temp]', start: 10, len: 2, color: C.violet, signalId: SIG.sat, detail: 'bytes 10–11 · uint16 · 0.25 °C/LSB · offset −100 °C',
      code: { name: 'static_air_temp', unit: 'degC', value: 'float', raw: 'u16', scale: 0.25, offset: -100 } },
    { tag: 'STS', name: '[Air Data Valid] + [Source Select]', start: 12, len: 1, color: C.red, detail: 'byte 12 · bit 0 valid, bits 1–2 source',
      code: [
        { name: 'air_data_valid', value: 'bool', raw: 'u8', startBit: 96, bitLength: 1, signalId: SIG.valid },
        { name: 'source_select', value: 'SourceSelect', raw: 'u8', startBit: 97, bitLength: 2, signalId: SIG.source },
      ] },
    { tag: 'CRC', name: 'CRC-16 (protocol)', start: 13, len: 2, color: C.sand, detail: 'bytes 13–14 · over bytes 2–12' },
  ],
};

/**
 * The design at baseline 2.3, before the edits pending in the sample: the old
 * temperature signal, no Crew_Alerts message, and EICAS not yet on FCC_ModeCmd.
 */
function committedDesign(d: Design): Design {
  const field = (tag: string, change: object) => (f: Layout['fields'][number]) => (f.tag === tag ? { ...f, ...change } : f);
  const oldCan: Layout = {
    ...canLayout,
    fields: canLayout.fields
      .map(field('SAT', { signalId: SIG.satOld, len: 9, detail: 'bits 42–50 · unsigned · 0.5 °C/LSB · offset −100 °C', code: { name: 'static_air_temp', unit: 'degC', value: 'float', raw: 'u16', scale: 0.5, offset: -100 } }))
      .map(field('VLD', { start: 51, detail: 'bit 51 · 1 = valid' }))
      .map(field('SRC', { start: 52, detail: 'bits 52–53 · 0 ADC1, 1 ADC2, 2 STBY' })),
  };
  const { EICAS: _added, ...modeCmd } = d.roles['ICD-MSG-0150'];
  const { 'ICD-MSG-0170': _crew, ...roles } = d.roles;
  return {
    ...d,
    signals: d.signals.filter((s) => s.id !== SIG.sat).map((s) => {
      if (s.id !== SIG.satOld) return s;
      const { retiredBy: _retired, ...current } = s;
      return current;
    }),
    messages: d.messages.filter((m) => m.id !== 'ICD-MSG-0170').map((m) => ({ ...m, signalIds: m.signalIds.map((id) => (id === SIG.sat ? SIG.satOld : id)) })),
    realizations: d.realizations.filter((r) => r.id !== 'ICD-PHY-0307').map((r) => ({
      ...r,
      frames: r.frames.map((f) => ({
        ...f,
        ...(f.id === 'ICD-PHY-0301-F1' ? { layout: oldCan } : {}),
        ...(f.signalIds ? { signalIds: f.signalIds.map((id) => (id === SIG.sat ? SIG.satOld : id)) } : {}),
      })),
    })),
    roles: { ...roles, 'ICD-MSG-0150': modeCmd },
  };
}

/** As a folder from before devices had permanent IDs held it. */
export function oldSample(): Project {
  const project = workingCopy();
  const whole: WholeProject = { ...project, committed: project };
  return { ...whole, committed: committedDesign(designOf(whole as Project)) } as Project;
}

function workingCopy(): Omit<WholeProject, 'committed'> {
  return {
    baselineLabel: 'Baseline 2.3 + working copy',
    baseline: '2.3',
    nextRelease: '2.4',
    removedIds: {},
    approvalRecords: [],

    signals: [
      { id: SIG.cas, name: '[Calibrated Airspeed]', description: String.raw`Airspeed corrected for instrument and position error, from impact pressure $q_c$ with sea-level standard pressure $p_0$ and speed of sound $a_0$.

$$V_c = a_0 \sqrt{5\left[\left(\frac{q_c}{p_0} + 1\right)^{2/7} - 1\right]}$$

Valid for subsonic flight, $M < 1$.`, type: 'float', unit: 'kt', range: '0 to 512', resolution: '0.0625', min: 0, max: 512, rateHz: 50, latencyMs: 20, endToEndMs: 40, bandwidthHz: 10, maxRate: 10 },
      { id: SIG.alt, name: '[Baro Altitude]', type: 'float', unit: 'ft', range: '−2000 to 60000', resolution: '1', min: -2000, max: 60000, rateHz: 50, latencyMs: 20, endToEndMs: 40, bandwidthHz: 5, maxRate: 200 },
      { id: SIG.mach, name: '[Mach]', description: String.raw`Ratio of true airspeed to the local speed of sound, from impact pressure $q_c$ and static pressure $p_s$.

$$M = \sqrt{5\left[\left(\frac{q_c}{p_s} + 1\right)^{2/7} - 1\right]}$$`, type: 'float', range: '0 to 1.0', resolution: '0.001', min: 0, max: 1, rateHz: 25, latencyMs: 40, endToEndMs: 80, bandwidthHz: 5, maxRate: 0.02 },
      { id: SIG.satOld, name: '[Static Air Temp]', type: 'float', unit: '°C', range: '−100 to 60', resolution: '0.5', min: -100, max: 60, rateHz: 5, latencyMs: 200, endToEndMs: 400, bandwidthHz: 0.5, maxRate: 1, retiredBy: SIG.sat },
      { id: SIG.valid, name: '[Air Data Valid]', type: 'bool', range: 'false, true', rateHz: 50, latencyMs: 20, endToEndMs: 40 },
      { id: SIG.source, name: '[Source Select]', type: 'enum', range: 'ADC1, ADC2, STBY', onChange: true, latencyMs: 100, endToEndMs: 150,
        enumValues: [
          { value: 0, name: 'ADC1', meaning: 'Data comes from air data computer 1' },
          { value: 1, name: 'ADC2', meaning: 'Data comes from air data computer 2' },
          { value: 2, name: 'STBY', meaning: 'Data comes from the standby source' },
          { value: 3, name: 'Reserved', meaning: 'Receiver treats it as invalid', reserved: true },
        ] },
      { id: SIG.sat, name: '[Static Air Temp]', description: String.raw`Outside air temperature with the ram rise removed, from total air temperature $T_t$, Mach number $M$ and probe recovery factor $k$.

$$T_s = \frac{T_t}{1 + 0.2\,k\,M^2}$$

Computed in kelvin, then reported in °C.`, type: 'float', unit: '°C', range: '−100 to 60', resolution: '0.25', min: -100, max: 60, rateHz: 5, latencyMs: 200, endToEndMs: 400, bandwidthHz: 0.5, maxRate: 1,
        replaces: SIG.satOld, validWhen: '[Air Data Valid] is true', positiveDirection: 'Warmer' },
      { id: 'ICD-SIG-0621', name: '[Airspeed Rate]', type: 'float', unit: 'kt/s', rateHz: 100 },
      { id: 'ICD-SIG-0622', name: '[Altitude Rate]', type: 'float', unit: 'ft/min', rateHz: 100 },
      { id: 'ICD-SIG-0623', name: '[Air Data Rates Valid]', type: 'bool', range: 'false, true', rateHz: 100 },
      { id: 'ICD-SIG-0650', name: '[Mode Command]', type: 'enum', rateHz: 20 },
      { id: 'ICD-SIG-0651', name: '[Mode Valid]', type: 'bool', range: 'false, true', rateHz: 20 },
      { id: 'ICD-SIG-0660', name: '[Left Surface Position]', type: 'float', unit: 'deg', rateHz: 100 },
      { id: 'ICD-SIG-0661', name: '[Left Surface Valid]', type: 'bool', range: 'false, true', rateHz: 100 },
      { id: 'ICD-SIG-0662', name: '[Right Surface Position]', type: 'float', unit: 'deg', rateHz: 100 },
      { id: 'ICD-SIG-0663', name: '[Right Surface Valid]', type: 'bool', range: 'false, true', rateHz: 100 },
      ...sampleAnalog.signals,
    ],

    subsystems: [
      { id: 'air', name: 'Air data' },
      { id: 'flight', name: 'Flight controls' },
      { id: 'crew', name: 'Crew alerting' },
      { id: 'eec', name: 'Engine control (EEC)', collapsed: true },
    ],

    messages: [
      { id: 'ICD-MSG-0142', name: 'AirData_Status', subsystemId: 'air',
        description: 'Primary air data for flight control and crew display. A logical grouping of signals: each signal carries its own rate and specified delay, and each frame below sets the rate actually transmitted.',
        signalIds: [SIG.cas, SIG.alt, SIG.mach, SIG.sat, SIG.valid, SIG.source],
        requirements: [{ id: 'SYS-REQ-2210', title: 'Air data to flight control' }, { id: 'SYS-REQ-2214', title: 'Air data latency budget' }] },
      { id: 'ICD-MSG-0143', name: 'AirData_Rates', subsystemId: 'air', description: 'Rates of change of the primary air data.',
        signalIds: ['ICD-SIG-0621', 'ICD-SIG-0622', 'ICD-SIG-0623'], requirements: [] },
      { id: 'ICD-MSG-0150', name: 'FCC_ModeCmd', subsystemId: 'flight', description: 'Flight control mode command from the channel in control.',
        signalIds: ['ICD-SIG-0650', 'ICD-SIG-0651'], requirements: [] },
      { id: 'ICD-MSG-0161', name: 'SurfacePos_Left', subsystemId: 'flight', description: 'Left surface position from the data concentrator.',
        signalIds: ['ICD-SIG-0660', 'ICD-SIG-0661'], requirements: [] },
      { id: 'ICD-MSG-0162', name: 'SurfacePos_Right', subsystemId: 'flight', description: 'Right surface position from the data concentrator.',
        signalIds: ['ICD-SIG-0662', 'ICD-SIG-0663'], requirements: [] },
      ...sampleAnalog.messages,
      { id: 'ICD-MSG-0170', name: 'Crew_Alerts', subsystemId: 'crew', description: 'Crew alerting state. For the crew alerting display.',
        signalIds: [], requirements: [] },
    ],

    devices: [
      { id: 'ADC-1', title: 'Air data computer', diagram: { x: 160, y: 216 },
        ports: [{ name: 'CAN1', bus: 'CAN-A' }, { name: 'A429 TX3', bus: 'A429-TX3', role: 'Transmitter' }] },
      { id: 'FCC-A', title: 'Flight control, ch. A', diagram: { x: 480, y: 216 },
        ports: [{ name: 'CAN1', bus: 'CAN-A' }, { name: 'DISC OUT', bus: 'DISC-J4' }, { name: 'AOUT1', bus: 'ANA-TRIM', role: 'Transmitter' }], sampling: { method: 'zoh', rateHz: 50 } },
      { id: 'FCC-B', title: 'Flight control, ch. B', diagram: { x: 800, y: 216 },
        ports: [{ name: 'CAN1', bus: 'CAN-A' }, { name: 'DISC IN', bus: 'DISC-J4' }] },
      { id: 'EICAS', title: 'Crew alerting', diagram: { x: 1176, y: 216 },
        ports: [{ name: 'A429 RX1', bus: 'A429-TX3', role: 'Receiver' }, { name: 'ETH2', bus: 'ETH-AV1' }], sampling: { method: 'zoh', rateHz: 50 } },
      { id: 'DCU', title: 'Data concentrator', diagram: { x: 480, y: 488 },
        ports: [{ name: 'CAN2', bus: 'CAN-A' }, { name: 'ETH1', bus: 'ETH-AV1' }, { name: 'SER1', bus: 'RS422-M1' }, { name: 'AIN3', bus: 'ANA-SPL', role: 'Receiver' }], sampling: { method: 'zoh', rateHz: 200 } },
      ...sampleAnalog.devices,
    ],

    buses: [
      { name: 'CAN-A', id: 'ICD-BUS-0001', protocol: 'CAN', kind: 'CAN, 500 kbit/s', bitRate: 500_000, loadLimitPct: 50,
        color: C.blue, fill: '#243a55', diagram: { kind: 'bar', x: 128, y: 376, w: 912 },
        settings: [['Bit rate', '500 kbit/s'], ['Identifier length', '11-bit'], ['Variant', 'Classic CAN 2.0'], ['Sample point', '87.5%'], ['Termination', '120 Ω, both ends'], ['Load limit', '50%']] },
      { name: 'A429-TX3', id: 'ICD-BUS-0002', protocol: 'ARINC 429', kind: 'ARINC 429, high speed', bitRate: 100_000, loadLimitPct: 80,
        color: C.orange, fill: '#3a2f20', diagram: { kind: 'link', route: 'over' },
        settings: [['Speed', 'High, 100 kbit/s'], ['Transmitter', 'ADC-1'], ['Receivers', '1 of 20 allowed'], ['Parity', 'Odd'], ['Minimum word gap', '4 bit times'], ['Load limit', '80%']] },
      { name: 'ETH-AV1', id: 'ICD-BUS-0003', protocol: 'Ethernet', kind: 'Ethernet, 100 Mbit/s', bitRate: 100_000_000, loadLimitPct: 30,
        color: C.green, fill: '#23382d', diagram: { kind: 'bar', x: 448, y: 648, w: 928 },
        settings: [['Speed', '100BASE-TX'], ['Duplex', 'Full'], ['Transport', 'UDP over IPv4'], ['VLAN', 'None'], ['MTU', '1500 bytes'], ['Load limit', '30%']] },
      { name: 'RS422-M1', id: 'ICD-BUS-0004', protocol: 'RS-422', kind: 'RS-422, 115200 baud', bitRate: 115_200, loadLimitPct: 70, draft: true,
        color: C.grey, fill: '#1f2126', diagram: { kind: 'stub', x: 64, y: 512, w: 296 },
        settings: [['Baud rate', '115200'], ['Data bits', '8'], ['Parity', 'None'], ['Stop bits', '1'], ['Duplex', 'Full, point to point'], ['Load limit', '70%']] },
      { name: 'DISC-J4', id: 'ICD-BUS-0005', protocol: 'Discrete', kind: 'Discrete, open / ground',
        color: C.violet, fill: '#1f2126', diagram: { kind: 'link', route: 'straight' }, settings: [] },
      ...sampleAnalog.buses,
    ],

    realizations: [
      { id: 'ICD-PHY-0301', messageId: 'ICD-MSG-0142', bus: 'CAN-A', frames: [{ id: 'ICD-PHY-0301-F1', address: '0x18F', rateHz: 50, payloadBytes: 8, layout: canLayout, code: { bytes: 8 } }],
        title: 'CAN-A · frame ID 0x18F · DLC 8 · transmitted at 50 Hz · ICD-PHY-0301',
        rateNote: 'One frame at 50 Hz meets all six update rates. The specified delay is checked on Checks and Timing. [Mach] is sent 2× and [Static Air Temp] 10× faster than required.',
        note: 'Intel byte order; bit 0 is the least significant bit of byte 0.' },
      { id: 'ICD-PHY-0302', messageId: 'ICD-MSG-0142', bus: 'A429-TX3',
        frames: [
          { id: 'ICD-PHY-0302-F1', label: '206', address: '0206', rateHz: 50, signalIds: [SIG.cas], layout: a429Layout, code: { name: 'Label_206', bytes: 4 } },
          { id: 'ICD-PHY-0302-F2', label: '203', address: '0203', rateHz: 50, signalIds: [SIG.alt] },
          { id: 'ICD-PHY-0302-F3', label: '205', address: '0205', rateHz: 25, signalIds: [SIG.mach] },
          { id: 'ICD-PHY-0302-F4', label: '213', address: '0213', rateHz: 5, signalIds: [SIG.sat] },
        ],
        title: 'A429-TX3 · label 206 of 4 · high speed · ICD-PHY-0302',
        rateNote: 'Each label is sent at its own signal rate: 206 and 203 at 50 Hz, 205 at 25 Hz, 213 at 5 Hz.',
        note: 'One label per signal: 206 airspeed, 203 altitude, 205 Mach, 213 temperature.' },
      { id: 'ICD-PHY-0303', messageId: 'ICD-MSG-0143', bus: 'CAN-A', frames: [{ id: 'ICD-PHY-0303-F1', rateHz: 100, payloadBytes: 8 }], title: 'CAN-A · DLC 8 · transmitted at 100 Hz · ICD-PHY-0303' },
      { id: 'ICD-PHY-0304', messageId: 'ICD-MSG-0150', bus: 'CAN-A', frames: [{ id: 'ICD-PHY-0304-F1', rateHz: 20, payloadBytes: 4 }], title: 'CAN-A · DLC 4 · transmitted at 20 Hz · ICD-PHY-0304' },
      { id: 'ICD-PHY-0305', messageId: 'ICD-MSG-0161', bus: 'CAN-A', frames: [{ id: 'ICD-PHY-0305-F1', rateHz: 100, payloadBytes: 8 }], title: 'CAN-A · DLC 8 · transmitted at 100 Hz · ICD-PHY-0305' },
      { id: 'ICD-PHY-0306', messageId: 'ICD-MSG-0162', bus: 'CAN-A', frames: [{ id: 'ICD-PHY-0306-F1', rateHz: 100, payloadBytes: 8 }], title: 'CAN-A · DLC 8 · transmitted at 100 Hz · ICD-PHY-0306' },
      { id: 'ICD-PHY-0307', messageId: 'ICD-MSG-0170', bus: 'ETH-AV1', frames: [{ id: 'ICD-PHY-0307-F1', rateHz: 10, payloadBytes: 64 }], title: 'ETH-AV1 · UDP · 64-byte payload · transmitted at 10 Hz · ICD-PHY-0307' },
      ...sampleAnalog.realizations,
      { id: 'EXAMPLE-ETH', messageId: 'ICD-MSG-0142', bus: 'ETH-AV1', example: true, frames: [{ id: 'EXAMPLE-ETH-F1', address: '0x008E', rateHz: 50, payloadBytes: 24, layout: ethLayout, code: { bytes: 24, icdId: 'Example layout' } }],
        title: 'ETH-AV1 · UDP port 5142 · 24-byte payload · big-endian',
        rateNote: 'One datagram at 50 Hz carries all six signals.',
        note: 'Example only: ADC-1 is not attached to ETH-AV1. Ethernet, IP and UDP headers are not drawn.' },
      { id: 'EXAMPLE-SER', messageId: 'ICD-MSG-0142', bus: 'RS422-M1', example: true, frames: [{ id: 'EXAMPLE-SER-F1', address: '0x21', rateHz: 50, payloadBytes: 15, layout: serLayout, code: { bytes: 15, icdId: 'Example layout' } }],
        title: 'RS422-M1 · frame ID 0x21 · 15 bytes · 115200 baud, 8N1',
        rateNote: 'One frame at 50 Hz is 7500 of 115200 bit times per second: 6.5% of the link.',
        note: 'Example only: ADC-1 is not attached to RS422-M1. Each byte is sent as start bit, 8 data bits, stop bit.' },
    ],

    roles: {
      'ICD-MSG-0142': { 'ADC-1': 'P', 'FCC-A': 'S', 'FCC-B': 'S', EICAS: 'S' },
      'ICD-MSG-0143': { 'ADC-1': 'P', 'FCC-A': 'S', 'FCC-B': 'S' },
      'ICD-MSG-0150': { 'FCC-A': 'P', 'FCC-B': 'S', EICAS: 'S' },
      'ICD-MSG-0161': { 'FCC-A': 'S', 'FCC-B': 'S', DCU: 'P' },
      'ICD-MSG-0162': { 'FCC-A': 'S', 'FCC-B': 'S', DCU: 'P' },
      ...sampleAnalog.roles,
      'ICD-MSG-0170': { EICAS: 'P' },
    },

    mappings: [
      { device: 'FCC-A', signalId: SIG.cas, variable: 'adc_in.cas_kt', type: 'float32', requirement: 'SRS-FCC-0457', simulation: 'sim/adc1/cas_kt' },
      { device: 'FCC-A', signalId: SIG.alt, variable: 'adc_in.baro_alt_ft', type: 'float32', requirement: 'SRS-FCC-0458', simulation: 'sim/adc1/baro_alt_ft' },
      { device: 'FCC-A', signalId: SIG.valid, variable: 'adc_in.valid', type: 'boolean', requirement: 'SRS-FCC-0461', simulation: 'sim/adc1/valid' },
      { device: 'FCC-A', signalId: 'ICD-SIG-0650', variable: 'fcc_out.mode_cmd', type: 'uint8', requirement: 'SRS-FCC-0502', simulation: 'sim/fcc_a/mode_cmd' },
      { device: 'FCC-A', signalId: 'ICD-SIG-0651', variable: 'fcc_out.mode_valid', type: 'boolean', requirement: 'SRS-FCC-0503' },
    ],

    discreteLinks: [
      { bus: 'DISC-J4', from: 'FCC-A', to: 'FCC-B',
        discretes: [
          { id: 'ICD-DSC-0001', name: '[Channel A Healthy]', type: 'Open / ground', activeState: 'Ground', unpoweredSource: 'Open', pins: 'J4-1 to J4-1', trueLabel: 'Healthy', falseLabel: 'Not healthy' },
          { id: 'ICD-DSC-0002', name: '[Channel A In Control]', type: 'Open / ground', activeState: 'Ground', unpoweredSource: 'Open', pins: 'J4-2 to J4-2', trueLabel: 'In control', falseLabel: 'Not in control' },
        ],
        source: [['Output', 'Switch to ground'], ['Maximum sink current', ''], ['Voltage when closed', ''], ['Leakage when open', '']],
        receiver: [['Input', 'Pulled up internally'], ['Reads ground below', ''], ['Reads open above', ''], ['Debounce', ''], ['Max latency', '']] },
    ],

    connectors: [
      { dev: 'FCC-A', ref: 'J1', type: 'DE-9', gender: 'pin', pins: {
        '1': ['CAN1_H', 'CAN-A', 'In / out', 'Twisted pair, 120 Ω', 'CAN-A stub, high'],
        '2': ['CAN1_L', 'CAN-A', 'In / out', 'Pair with pin 1', 'CAN-A stub, low'],
        '3': ['CAN1_SHLD', 'Shield', 'Shield', 'Overall shield', ''],
        '6': ['PWR_IN', 'Power', 'In', '', ''],
        '7': ['PWR_RTN', 'Power', 'Return', '', ''] } },
      { dev: 'FCC-A', ref: 'J4', type: '9-35', gender: 'pin', pins: {
        '1': ['CH_A_HEALTHY', 'DISC-J4', 'Out', '', 'FCC-B J4-1'],
        '2': ['CH_A_IN_CTRL', 'DISC-J4', 'Out', '', 'FCC-B J4-2'],
        '3': ['DISC_RTN', 'DISC-J4', 'Return', '', 'FCC-B J4-3'],
        '4': ['TRIM_CMD_H', 'ANA-TRIM', 'Out', 'Shielded twisted pair', 'PTA, high'],
        '5': ['TRIM_CMD_L', 'ANA-TRIM', 'Return', 'Pair with pin 4', 'PTA, low'] } },
    ],
    connectorTypes: [],

    commitDraft: 'Replace [Static Air Temp] with a new 0.25 °C signal (ICD-SIG-0618); ICD-SIG-0614 is retired. The FCC gain schedule needs the finer resolution. Widens the CAN field by one bit, taken from spare.',
    history: [
      { rev: 'r118', message: 'Baseline 2.3 released' },
      { rev: 'r117', message: 'Add SurfacePos messages for DCU' },
      { rev: 'r116', message: 'Move AirData_Rates to 100 Hz' },
    ],
    baselines: [
      { label: '2.3', state: 'Released', revision: 'r118' },
      { label: '2.2', state: 'Superseded' },
    ],
    approvals: ['Systems approval', 'Flight control software approval', 'Air data supplier approval'],
  };
}

let made: Project | undefined;
/** The sample as an extension has it on screen. A new copy each time, with nothing shared. */
export const sampleProject = (): Project => structuredClone((made ??= named(oldSample())));

/** The sample as a new project: its requirement IDs are made of permanent IDs from the start. */
export function exampleProject(): Project {
  const p = sampleProject();
  const requirementIds = { scheme: 2 };
  return { ...p, requirementIds, committed: { ...p.committed, requirementIds } };
}
