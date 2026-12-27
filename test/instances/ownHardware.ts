import type { AnalogChannel, Project } from '../../src/core/model/types';
import { install, transmit, wire } from '../../src/core/instances/installations';
import type { InstanceDesign } from '../../src/core/instances/types';
import { channelA } from '../analogFixture';
import { copy, done, threeAdcs, type Scenario } from './fixtures';
import { projectOf } from './project';

/*
 * Air data computers with one description that says nothing of their hardware. Each has its own wiring and the whole values of all
 * it has: connector J1, a valid output (D1), an enable input (D2) and an analog output for the altitude (AN1), which FCC-1 reads.
 */

export interface Own extends Scenario { signal: string; revision: string; at: Record<'connector' | 'valid' | 'enable' | 'altitude', (i: number) => string>; discretes: { valid: string[]; enable: string[] }; channels: string[]; p: Project }

export function ownHardware({ count = 6, released = false, edit = () => {} }: { count?: number; released?: boolean; edit?: (d: InstanceDesign) => void } = {}): Own {
  const s = threeAdcs({ released });
  let d: InstanceDesign = copy(s.d);
  for (let i = 3; i < count; i++) {
    d = done(install(d, { name: `ADC-${i + 1}`, title: 'Air data computer', typeId: 'ICD-LRU-0500', interfaceRevision: s.interface, diagram: { x: 100 * i, y: 100 } }, s.newId));
    const id = d.devices.at(-1)!.id;
    d.buses.push({ ...copy(d.buses[0]), id: `ICD-BUS-010${i + 1}`, name: `CAN-${i + 1}`, code: `CAN-${i + 1}` });
    d = done(transmit(done(wire(d, id, 'P1', `ICD-BUS-010${i + 1}`)), d.messages.at(-1)!.id, { bus: `ICD-BUS-010${i + 1}`, port: 'P1' }, s.newId));
  }
  const adcs = d.devices.filter((x) => x.name!.startsWith('ADC')).map((x) => x.id).slice(0, count);
  const signal = d.signals[0].id;
  const [fcc] = s.fccs;
  d.deviceTypes![0].ports.push({ id: 'D1', protocol: 'Discrete', direction: 'Transmit' }, { id: 'D2', protocol: 'Discrete', direction: 'Receive' }, { id: 'AN1', protocol: 'Analog', direction: 'Transmit' });
  const base = copy(d.definitions[0].revisions[0]);
  delete (base as { released?: unknown }).released;
  d.definitions.push({ id: 'ICD-DEF-0710', revisions: [{ ...base, id: 'ICD-DEF-0710-R1', name: 'Altitude_Analog', signalIds: [signal], encodings: [], label: '1', state: 'working' }] });
  const receiver = d.devices.find((x) => x.id === fcc)!;
  const discretes = { valid: [] as string[], enable: [] as string[] };
  const channels: string[] = [];
  for (const [i, adc] of adcs.entries()) {
    const device = d.devices.find((x) => x.id === adc)!;
    const [out, back, line] = [`ICD-BUS-021${i}`, `ICD-BUS-022${i}`, `ICD-BUS-023${i}`];
    for (const [id, name, protocol] of [[out, `VALID-${i}`, 'Discrete'], [back, `ENABLE-${i}`, 'Discrete'], [line, `ALT-${i}`, 'Analog']] as const) d.buses.push({ ...copy(d.buses[0]), id, name, code: name, protocol, settings: [] });
    device.ports.push({ id: 'P2', name: 'VALID', bus: out, portId: 'D1' }, { id: 'P3', name: 'EN', bus: back, portId: 'D2' }, { id: 'P4', name: `ALT${i}`, bus: line, portId: 'AN1' });
    receiver.ports.push({ id: `P1${i}`, name: `V${i}`, bus: out }, { id: `P2${i}`, name: `E${i}`, bus: back }, { id: `P3${i}`, name: `A${i}`, bus: line });
    const wired = device.ports[0].bus;
    d.connectors.push({ dev: adc, ref: 'J1', type: 'DE-9', gender: 'pin', pins: {
      1: ['CAN_H', wired, 'Both', `W${i}1`, 'To the bus'], 2: ['CAN_L', wired, 'Both', '', ''], 3: ['ALT_P', line, 'Out', `W${i}3`, 'FCC-1'], 4: ['ALT_N', line, 'Out', '', ''], 5: ['28V', 'Power', 'In', `W${i}5`, `CB-${i}`], 6: ['VALID', out, 'Out', '', ''],
      7: ['ENABLE', back, 'In', '', ''], ...(i === 1 ? { 9: ['SPARE', '', '', `W${i}9`, 'Capped'] } : {}),
    } as never });
    discretes.valid.push(`ICD-DSC-071${i}`);
    discretes.enable.push(`ICD-DSC-072${i}`);
    const states = { type: 'Open / ground', activeState: 'Ground', unpoweredSource: 'Open', trueLabel: 'Yes', falseLabel: 'No' } as const;
    d.discreteLinks.push(
      { bus: out, from: adc, to: fcc, source: [['Output', 'Switch to ground'], ['Maximum sink current', '100 mA'], ['Voltage when closed', '0.4 V'], ['Leakage when open', '']], receiver: [['Reads ground below', '2 V'], ['Reads open above', '4 V']], discretes: [{ ...states, id: discretes.valid[i], name: `[ADC ${i} VALID]`, pins: 'J1-6' }] },
      { bus: back, from: fcc, to: adc, source: [['Voltage when closed', '0.5 V']], receiver: [['Input', 'Pulled up'], ['Reads ground below', '1.5 V'], ['Reads open above', '3.5 V'], ['Debounce', '10 ms']], discretes: [{ ...states, id: discretes.enable[i], name: `[ADC ${i} ENABLE]`, pins: 'J1-7' }] },
    );
    const c = channelA() as AnalogChannel;
    const id = `ICD-PHY-071${i}`;
    channels.push(`${id}-A1`);
    d.messages.push({ id: `ICD-MSG-071${i}`, definition: 'ICD-DEF-0710-R1', publisher: adc, code: `ALT_${i}` });
    d.realizations.push({ id, messageId: `ICD-MSG-071${i}`, bus: line, title: `Altitude ${i}`, frames: [], channels: [{
      ...c, id: channels[i], signalId: signal, source: { ...c.source, device: adc, port: `ALT${i}`, description: `Altitude of ${i}`, pins: { connector: 'J1', high: '3', low: '4' } },
      receivers: [(({ pins: _pins, ...e }) => ({ ...e, device: fcc, port: `A${i}` }))(c.receivers[0])],
    }] });
  }
  edit(d);
  return {
    ...s, d, adcs, signal, revision: s.interface, discretes, channels, p: projectOf(d),
    at: { connector: (i) => `connectors/${adcs[i]}|J1`, valid: (i) => `discreteLinks/ICD-BUS-021${i}/source`, enable: (i) => `discreteLinks/ICD-BUS-022${i}/receiver`, altitude: (i) => `realizations/ICD-PHY-071${i}/${channels[i]}/source` },
  };
}

export const [CONNECTOR, VALID, ENABLE, ALTITUDE] = ['connector', 'discrete/source/D1', 'discrete/receiver/D2', 'analog/source/AN1'];
