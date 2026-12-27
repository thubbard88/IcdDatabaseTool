import type { AnalogChannel, Basis, Bus, Device, DriftTerm, ErrorTerm, Message, Realization, Role, Signal, StatedSpan } from '../../core/model/types';

/**
 * Two analog links for the example project: a position transducer into a
 * converter input, and a converter output to a trim actuator. Every figure is
 * invented and stands for no real part. One figure is left out and two are
 * assumed, so that the example shows what that looks like.
 */

const SURFACE = 'ICD-SIG-0670';
const TRIM = 'ICD-SIG-0671';

const err = (value: number, unit: ErrorTerm['unit'], ref?: string): ErrorTerm => ({ value, unit, basis: 'datasheet', ...(ref ? { ref } : {}) });
const drift = (value: number, unit: DriftTerm['unit'] = 'ppmFS/°C', ref?: string): DriftTerm => ({ value, unit, basis: 'datasheet', ...(ref ? { ref } : {}) });
const ms = (worst: number, basis: Basis = 'datasheet'): StatedSpan => ({ worst, basis });
const ohm = (value: number, basis: Basis = 'datasheet') => ({ value, basis });
const tempC = { min: -40, max: 85, statedAt: 25 };

const surface: AnalogChannel = {
  id: 'ICD-PHY-0308-A1', signalId: SURFACE, quantity: 'voltage',
  description: 'Potentiometer output of the left surface position transducer, with a live zero so that a broken wire can be told from an end stop.',
  scaling: { engLow: -30, engHigh: 30, elecLow: 0.5, elecHigh: 4.5 },
  source: {
    device: 'SPT-L', port: 'OUT', kind: 'direct', wiring: 'differential', range: { low: 0.5, high: 4.5 }, impedanceOhm: ohm(100), unpowered: 'zero',
    responseMs: { nominal: 1, worst: 2, basis: 'assumed', ref: 'Typical for this kind of transducer, to be confirmed by the supplier' },
    errors: { offset: err(10e-3, 'abs'), gain: err(0.25, '%FS'), linearity: err(0.1, '%FS'), noise: err(0.2e-3, 'abs'), offsetDrift: drift(20), tempC },
  },
  receivers: [{
    device: 'DCU', port: 'AIN3', kind: 'converter', wiring: 'differential', converter: { bits: 12, coding: 'unsigned' }, range: { low: 0, high: 5 }, impedanceOhm: ohm(1e6),
    errors: { offset: err(2, 'LSB'), gain: err(0.1, '%FS'), linearity: err(1, 'LSB'), dnl: err(0.5, 'LSB'), reference: err(0.05, '%FS'), noise: err(0.5, 'LSB'), offsetDrift: drift(5), gainDrift: drift(10), referenceDrift: drift(10), tempC },
    filter: { response: 'butterworth', order: 1, cutoffHz: { value: 50, basis: 'datasheet' } },
    sampleRateHz: 1000, trigger: 'free-running', channelsInScan: 8, muxMs: ms(0.01), acquireMs: ms(0.002), convertMs: ms(0.01), transferMs: ms(0.05),
    openInput: 'low', invalidBelow: 0.25, invalidAbove: 4.75, onInvalid: 'hold the last valid value for 100 ms, then declare the sensor failed',
  }],
  cable: { description: 'Shielded twisted pair, shield tied at DCU', resistanceOhm: ohm(2) },
  code: { name: 'left_surface_sensor' },
};

const trim: AnalogChannel = {
  id: 'ICD-PHY-0309-A1', signalId: TRIM, quantity: 'voltage', description: 'Rate command to the pitch trim actuator drive. Zero volts is no motion.',
  scaling: { engLow: -2, engHigh: 2, elecLow: -8, elecHigh: 8 },
  source: {
    device: 'FCC-A', port: 'AOUT1', kind: 'converter', wiring: 'differential', converter: { bits: 12, coding: 'twos-complement' }, range: { low: -10, high: 10 }, impedanceOhm: ohm(0.5),
    errors: { offset: err(1, 'LSB'), gain: err(0.05, '%FS'), linearity: err(1, 'LSB'), dnl: err(0.5, 'LSB'), reference: err(0, '%FS', 'Included in gain'), noise: err(0.1, 'LSB'),
      offsetDrift: drift(2), gainDrift: drift(5), referenceDrift: drift(0, 'ppmFS/°C', 'Included in gain drift'), tempC },
    filter: { response: 'butterworth', order: 1, cutoffHz: { value: 200, basis: 'datasheet' } },
    updateRateHz: 100, transferMs: ms(0.02), convertMs: ms(0.001), settleMs: ms(0.05), clamp: true, unpowered: 'zero',
    pins: { connector: 'J4', high: '4', low: '5' },
  },
  receivers: [{ device: 'PTA', port: 'CMD', kind: 'direct', wiring: 'differential', range: { low: -10, high: 10 }, impedanceOhm: ohm(10e3), responseMs: { nominal: 0.5, worst: 1, basis: 'assumed', ref: 'To be confirmed by the supplier' } }],
  cable: { description: 'Shielded twisted pair', resistanceOhm: ohm(1) },
  code: { name: 'pitch_trim_rate_cmd' },
};

const link = (name: string, id: string): Bus => ({ name, id, protocol: 'Analog', kind: 'Analog, voltage', color: '#c9b79c', fill: '#1f2126', diagram: { kind: 'link', route: 'straight' }, settings: [] });

export const sampleAnalog: {
  signals: Signal[]; messages: Message[]; devices: Device[]; buses: Bus[]; realizations: Realization[];
  roles: Record<string, Record<string, Role>>;
} = {
  signals: [
    { id: SURFACE, name: '[Left Surface Sensor Position]', type: 'float', unit: 'deg', range: '−30 to 30', resolution: '0.05', min: -30, max: 30, rateHz: 100, latencyMs: 20, endToEndMs: 40, accuracy: 0.5, bandwidthHz: 5, maxRate: 60, positiveDirection: 'Trailing edge down' },
    { id: TRIM, name: '[Pitch Trim Rate Command]', type: 'float', unit: 'deg/s', range: '−2 to 2', resolution: '0.01', min: -2, max: 2, rateHz: 50, latencyMs: 30, endToEndMs: 60, accuracy: 0.05, bandwidthHz: 2, maxRate: 10, positiveDirection: 'Nose up' },
  ],
  messages: [
    { id: 'ICD-MSG-0163', name: 'SurfaceSense_Left', subsystemId: 'flight', description: 'Left surface position as sensed, before the data concentrator.', signalIds: [SURFACE], requirements: [] },
    { id: 'ICD-MSG-0164', name: 'PitchTrim_Cmd', subsystemId: 'flight', description: 'Rate command to the pitch trim actuator.', signalIds: [TRIM], requirements: [] },
  ],
  devices: [
    { id: 'SPT-L', title: 'Left surface transducer', diagram: { x: 800, y: 488 }, ports: [{ name: 'OUT', bus: 'ANA-SPL', role: 'Transmitter' }] },
    { id: 'PTA', title: 'Pitch trim actuator', diagram: { x: 480, y: -40 }, ports: [{ name: 'CMD', bus: 'ANA-TRIM', role: 'Receiver' }] },
  ],
  buses: [link('ANA-SPL', 'ICD-BUS-0006'), link('ANA-TRIM', 'ICD-BUS-0007')],
  realizations: [
    { id: 'ICD-PHY-0308', messageId: 'ICD-MSG-0163', bus: 'ANA-SPL', title: 'ANA-SPL · one analog channel · ICD-PHY-0308', frames: [], channels: [surface] },
    { id: 'ICD-PHY-0309', messageId: 'ICD-MSG-0164', bus: 'ANA-TRIM', title: 'ANA-TRIM · one analog channel · ICD-PHY-0309', frames: [], channels: [trim] },
  ],
  roles: { 'ICD-MSG-0163': { 'SPT-L': 'P', DCU: 'S' }, 'ICD-MSG-0164': { 'FCC-A': 'P', PTA: 'S' } },
};
