import type { AnalogChannel } from '../../src/core/model/types';
import type { HardwareContent, InstanceDesign, StoredChannel } from '../../src/core/instances/types';
import type { Project } from '../../src/core/model/types';
import { channelA } from '../analogFixture';
import { copy, threeAdcs, type Scenario } from './fixtures';
import { projectOf } from './project';

/*
 * The three air data computers, whose description says what each unit has the same: connector J1, a valid discrete that leaves on it
 * and an analog output for the altitude. FCC-1 receives them, and has a description of its own with a discrete input.
 */

const I = threeAdcs({ released: false }).d.interfaces[0].id;
export const J1 = `${I}-H1`;
export const VALID = `${I}-H2`;
export const OUT = `${I}-H3`;
export const INPUT = 'ICD-IFC-0700-H1';
export const [VALID_MODE, VALID_WIRE] = [`${VALID}-M1`, `${VALID}-W1`];
export const [WIDE, NARROW] = [`${OUT}-M1`, `${OUT}-M2`];

export function hardware(signalId: string): HardwareContent {
  const { device: _d, port: _p, description: _t, pins: _x, ...end } = channelA().source;
  const whole = { ...end, pins: { connector: J1, high: '3', low: '4' } };
  return {
    connectors: [{
      id: J1, name: 'Main connector', configurable: ['pins.5.name'], ref: 'J1', type: 'DE-9', gender: 'pin',
      pins: { 1: { name: 'CAN_H', port: 'CAN1', direction: 'Both' }, 2: { name: 'CAN_L', port: 'CAN1', direction: 'Both' }, 3: { name: 'ALT_P', port: 'AN1', direction: 'Out' }, 4: { name: 'ALT_N', port: 'AN1', direction: 'Out' }, 5: { name: '28V', use: 'Power', direction: 'In' }, 6: { name: 'VALID', port: 'D1', direction: 'Out' } },
    }],
    discretes: [{
      id: VALID, name: 'Valid output', configurable: ['Maximum current'], port: 'D1', side: 'source',
      modes: [{ id: VALID_MODE, name: 'Usual', rows: [['Output', 'Switch to ground'], ['Maximum current', '100 mA']] }],
      wires: [{ id: VALID_WIRE, name: 'Valid', activeState: 'Ground', unpowered: 'Open', contact: { connector: J1, pin: '6' } }],
    }],
    analog: [{
      id: OUT, name: 'Altitude output', configurable: ['errors.offset', 'scaling'], port: 'AN1', side: 'source',
      modes: [
        { id: WIDE, name: '10 V', quantity: 'voltage', end: copy(whole), scaling: { signalId, engLow: 0, engHigh: 50000, elecLow: 0, elecHigh: 10 } },
        { id: NARROW, name: '5 V', quantity: 'voltage', end: { ...copy(whole), range: { low: 0, high: 5 } } },
      ],
    }],
  };
}

export interface Shared extends Scenario { signal: string; channels: string[]; discretes: string[] }

/** `released`: the description of the three is. Each of them has everything, in the first mode, with nothing set for itself. */
export function sharedHardware({ released = false } = {}): Shared {
  const s = threeAdcs({ released: false });
  const d: InstanceDesign = copy(s.d);
  const signal = d.signals[0].id;
  const [fcc] = s.fccs;
  const type = d.deviceTypes![0];
  type.ports.push({ id: 'D1', protocol: 'Discrete', direction: 'Transmit' }, { id: 'AN1', protocol: 'Analog', direction: 'Transmit' });
  d.deviceTypes!.push({ id: 'ICD-LRU-0700', name: 'FCC-700', ports: [{ id: 'DI', protocol: 'Discrete', direction: 'Receive' }] });
  Object.assign(d.interfaces[0].revisions[0], { hardware: hardware(signal) });
  d.interfaces.push({ id: 'ICD-IFC-0700', revisions: [{
    id: 'ICD-IFC-0700-R1', label: '1', state: 'working', name: 'FCC-700 inputs', typeIds: ['ICD-LRU-0700'], outputs: [], inputs: [],
    hardware: { discretes: [{ id: INPUT, name: 'Valid input', configurable: ['Reads ground below'], port: 'DI', side: 'receiver', modes: [{ id: `${INPUT}-M1`, name: 'Usual', rows: [['Reads ground below', '1.5 V'], ['Reads open above', '4 V']] }], wires: [{ id: `${INPUT}-W1`, name: 'In 1' }] }] },
  }] });
  const receiver = d.devices.find((x) => x.id === fcc)!;
  receiver.typeId = 'ICD-LRU-0700';
  receiver.interfaceRevision = 'ICD-IFC-0700-R1';
  const channels: string[] = [];
  const discretes: string[] = [];
  const base = copy(d.definitions[0].revisions[0]);
  d.definitions.push({ id: 'ICD-DEF-0710', revisions: [{ ...base, id: 'ICD-DEF-0710-R1', name: 'Altitude_Analog', signalIds: [signal], encodings: [], label: '1' }] });
  for (const [i, adc] of s.adcs.entries()) {
    const device = d.devices.find((x) => x.id === adc)!;
    const [wire, line] = [`ICD-BUS-020${i + 1}`, `ICD-BUS-021${i + 1}`];
    const bus = (id: string, name: string, protocol: string) => d.buses.push({ ...copy(d.buses[0]), id, name, code: name, protocol, settings: [] });
    bus(wire, `DISC-${i + 1}`, 'Discrete');
    bus(line, `ANA-${i + 1}`, 'Analog');
    device.ports.push({ id: 'P2', name: 'VALID', bus: wire, portId: 'D1' }, { id: 'P3', name: 'ALT', bus: line, portId: 'AN1' });
    receiver.ports.push({ id: `P1${i}`, name: `DISC${i}`, bus: wire, ...(i === 0 ? { portId: 'DI' } : {}) }, { id: `P2${i}`, name: `AIN${i}`, bus: line });
    d.connectors.push({ dev: adc, ref: 'J1', use: { of: J1 }, pins: { 1: ['', '', '', `W${i}1`, 'To the bus'], 9: ['SPARE', '', '', '', ''] } });
    discretes.push(`ICD-DSC-070${i}`);
    d.discreteLinks.push({
      bus: wire, from: adc, to: fcc, source: [], receiver: i === 0 ? [] : [['Reads ground below', '2 V']], sourceUse: { of: VALID, mode: VALID_MODE }, ...(i === 0 ? { receiverUse: { of: INPUT, mode: `${INPUT}-M1` } } : {}),
      discretes: [{ id: discretes[i], name: `[ADC ${i} VALID]`, type: 'Open / ground', pins: 'J1-6', trueLabel: 'Valid', falseLabel: 'Not valid', fromWire: VALID_WIRE, ...(i === 0 ? { toWire: `${INPUT}-W1` } : {}) }],
    });
    const message = `ICD-MSG-071${i}`;
    const { scaling: _s, quantity: _q, source: _o, ...rest } = channelA() as AnalogChannel;
    channels.push(`ICD-PHY-071${i}-A1`);
    const channel: StoredChannel = { ...rest, id: channels[i], signalId: signal, source: { device: adc, description: 'Altitude', use: { of: OUT, mode: WIDE } }, receivers: [{ ...copy(rest.receivers[0]), device: fcc, port: `AIN${i}` }] };
    d.messages.push({ id: message, definition: 'ICD-DEF-0710-R1', publisher: adc, code: `ALT_${i}` });
    d.realizations.push({ id: `ICD-PHY-071${i}`, messageId: message, bus: line, title: `Altitude ${i}`, frames: [], channels: [channel] });
  }
  if (released) Object.assign(d.interfaces[0].revisions[0], { state: 'released' });
  return { ...s, d, signal, channels, discretes };
}

export const sharedProject = (o?: Parameters<typeof sharedHardware>[0]): Shared & { p: Project } => {
  const s = sharedHardware(o);
  return { ...s, p: projectOf(s.d) };
};
