import type { AnalogEnd, Signal } from '../../core/model/types';
import { unitOf } from './analog';
import type { RequirementFormula, Verification } from './requirements';
import type { Implementation } from './signalCatalogue';

/** Requirements for one signal on one analog link: the source, then each receiver. They take the place of the requirements for a frame. */

const TBD = '[TBD]';
const minus = (n: number) => String(n).replace('-', '−');
const or = (n: number | string | undefined) => (n === undefined || n === '' ? TBD : typeof n === 'number' ? minus(n) : n);

export interface AnalogRequirement {
  /** Goes after LLR-nnnn-BUS-. */
  tail: string;
  /** Receiving LRU, for those written per receiver. */
  device?: string;
  allocatedTo: string;
  text: string;
  /** Sequence numbers of the high-level requirements it satisfies, besides the provision of the signal. */
  parents: string[];
  verification: Verification;
}

export function analogRequirements(s: Signal, i: Implementation): AnalogRequirement[] {
  const c = i.channel!;
  const unit = s.unit ? ` ${s.unit}` : '';
  const elec = unitOf(c);
  const link = i.bus.name;
  const src = c.source;
  const range = (e: AnalogEnd) => (e.range ? `${minus(e.range.low)} to ${minus(e.range.high)} ${elec}` : TBD);
  const x = c.scaling;
  const out: AnalogRequirement[] = [{
    tail: '110', allocatedTo: src.device, parents: ['030'], verification: 'Test',
    text: `${src.device} shall output ${s.name} on ${link} as a ${src.wiring} ${c.quantity} such that ${or(x?.elecLow)} ${elec} represents ${or(x?.engLow)}${unit} and ${or(x?.elecHigh)} ${elec} represents ${or(x?.engHigh)}${unit}, linearly between them.`,
  }];
  if (src.kind === 'converter') {
    out.push({ tail: '120', allocatedTo: src.device, parents: ['040', '050', '060'], verification: 'Test',
      text: `${src.device} shall update the ${link} output for ${s.name} at a rate of not less than ${or(src.updateRateHz)} Hz with a resolution of ${or(src.converter?.bits)} bits over ${range(src)}.` });
  }
  for (const r of c.receivers) {
    const at = i.receivers.find((e) => e.device === r.device);
    const add = (tail: string, parents: string[], text: string) => out.push({ tail, device: r.device, allocatedTo: r.device, parents, verification: 'Test', text });
    if (at) add('010', [], `${r.device} shall receive ${s.name} from ${link}${at.port ? ` at port ${at.port}` : ''}${at.connector ? `, connector ${at.connector}` : ''}.`);
    if (r.kind === 'converter') add('110', ['030', '040', '065'], `${r.device} shall convert ${s.name} from ${link} with a resolution of ${or(r.converter?.bits)} bits over ${range(r)} at a rate of not less than ${or(r.sampleRateHz)} Hz.`);
    if (r.invalidBelow !== undefined || r.invalidAbove !== undefined) {
      add('120', ['070', '090'], `${r.device} shall declare ${s.name} invalid when the ${link} input is below ${or(r.invalidBelow)} or above ${or(r.invalidAbove)} ${elec}, and then: ${or(r.onInvalid?.trim().replace(/\.$/, ''))}.`);
    }
    add('130', ['045'], `${r.device} shall present an input impedance of ${or((c.quantity === 'current' ? r.senseOhm ?? r.impedanceOhm : r.impedanceOhm)?.value)} ohms to ${link}.`);
  }
  return out;
}

export const ANALOG_FORMULAS: RequirementFormula[] = [
  { level: 'LLR', id: 'LLR-nnnn-BUS-110', kind: 'Analog output', per: 'analog channel', verification: 'Test',
    template: '<source> shall output <signal> on <link> as a <wiring> <quantity> such that <low electrical value> represents <low value> <unit> and <high electrical value> represents <high value> <unit>, linearly between them.',
    source: 'Analog I/O: wiring and scaling' },
  { level: 'LLR', id: 'LLR-nnnn-BUS-120', kind: 'Output update', per: 'analog channel with a D/A output', verification: 'Test',
    template: '<source> shall update the <link> output for <signal> at a rate of not less than <update rate> Hz with a resolution of <bits> bits over <range>.',
    source: 'Analog I/O: update rate, bits and range of the source' },
  { level: 'LLR', id: 'LLR-nnnn-BUS-LRU-110', kind: 'Analog input', per: 'analog channel and receiver with an A/D input', verification: 'Test',
    template: '<receiver> shall convert <signal> from <link> with a resolution of <bits> bits over <range> at a rate of not less than <sample rate> Hz.',
    source: 'Analog I/O: bits, range and sample rate of the receiver' },
  { level: 'LLR', id: 'LLR-nnnn-BUS-LRU-120', kind: 'Out of range', per: 'analog channel and receiver with thresholds', verification: 'Test',
    template: '<receiver> shall declare <signal> invalid when the <link> input is below <invalid below> or above <invalid above>, and then: <action>.',
    source: 'Analog I/O: thresholds of the receiver and what it does' },
  { level: 'LLR', id: 'LLR-nnnn-BUS-LRU-130', kind: 'Input loading', per: 'analog channel and receiver', verification: 'Test',
    template: '<receiver> shall present an input impedance of <impedance> ohms to <link>.',
    source: 'Analog I/O: input impedance of the receiver' },
];

/** Whether a requirement numbered 110 to 130 is about the receiver. Its number alone does not say, because LRU names can hold hyphens. */
export const isAnalogReceiver = (r: { allocatedTo: string; text: string }) => ['convert', 'declare', 'present'].some((verb) => r.text.startsWith(`${r.allocatedTo} shall ${verb} `));
