import type { Project, Signal } from '../model/types';
import { ANALOG_FORMULAS, analogRequirements, isAnalogReceiver } from './analogRequirements';
import { deviceById, publishersOf, subscribersOf } from './routing';
import { methodOf } from './sampling';
import { scaling, signalTrace, type SignalTrace } from './signalCatalogue';

/**
 * Requirements for one signal, written from the database in the style used
 * for DO-178C software requirements data: one "shall" per requirement, a
 * unique identifier, a named subject, a measurable condition, trace links and
 * a verification method.
 *
 *   HLR  what the signal is and how it must behave, independent of any bus
 *        (the logical layer)
 *   LLR  how each bus and each LRU implements it (the physical layer and the
 *        software), each traced to the HLRs it satisfies
 *
 * Identifiers are derived from the signal, bus and LRU, so they stay the same
 * each time the requirements are generated. A value the database does not
 * hold is written [TBD] and the requirement is marked incomplete.
 */

export type Verification = 'Test' | 'Analysis' | 'Inspection' | 'Analysis, Test';

export interface SignalRequirement {
  id: string;
  level: 'HLR' | 'LLR';
  signalId: string;
  /** The LRU, or bus, the requirement is allocated to. */
  allocatedTo: string;
  text: string;
  /** Parent requirements: system requirements for an HLR, HLRs for an LLR. */
  traces: string[];
  verification: Verification;
  /** True when the text contains a [TBD]. */
  tbd: boolean;
}

const TBD = '[TBD]';
const list = (xs: string[]) => (xs.length <= 1 ? xs.join('') : xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1]);
const tag = (text: string) => text.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-+|-+$/g, '');

export function signalRequirements(p: Project, signalId: string, given?: SignalTrace): SignalRequirement[] {
  const trace = given ?? signalTrace(p, signalId);
  if (!trace || trace.status === 'Retired') return [];
  const s: Signal = trace.signal;
  const n = s.id.replace(/^ICD-SIG-/, '');
  const out: SignalRequirement[] = [];
  const hlr = (seq: string) => `HLR-${n}-${seq}`;
  const add = (level: 'HLR' | 'LLR', id: string, allocatedTo: string, text: string, traces: string[], verification: Verification) =>
    out.push({ id, level, signalId: s.id, allocatedTo, text, traces: [...new Set(traces)], verification, tbd: text.includes(TBD) || allocatedTo === TBD });

  const unit = s.unit ? ' ' + s.unit : '';
  const publisher = trace.messages.map((m) => publishersOf(p, m)[0]).find(Boolean) ?? TBD;
  const system = [...new Set(trace.messages.flatMap((m) => m.requirements.map((r) => r.id)))];

  // ---- High-level requirements: the logical layer ----
  trace.messages.forEach((m, i) => {
    const subs = subscribersOf(p, m);
    add('HLR', hlr(`01${i}`), publishersOf(p, m)[0] ?? TBD,
      `${publishersOf(p, m)[0] ?? TBD} shall provide ${s.name} to ${subs.length ? list(subs) : TBD} in logical message ${m.name}.`,
      m.requirements.map((r) => r.id), 'Test');
  });
  if (trace.messages.length === 0) add('HLR', hlr('010'), TBD, `${TBD} shall provide ${s.name} to ${TBD} in logical message ${TBD}.`, [], 'Test');

  // Equations stay as LaTeX: the page typesets them, and an export keeps the source.
  const what = s.description?.trim() ? s.description.trim().replace(/\.$/, '') : TBD;
  add('HLR', hlr('020'), publisher, `${s.name} shall represent the following quantity, expressed as ${s.type === 'float' ? 'a real number' : s.type === 'uint' ? 'an unsigned integer' : s.type === 'bool' ? 'a boolean' : 'an enumeration'}${s.unit ? ` in ${s.unit}` : ''}: ${what}.`, system, 'Inspection');

  if (s.type === 'float' || s.type === 'uint') {
    add('HLR', hlr('030'), publisher, `${publisher} shall provide ${s.name} over the functional range ${s.range ?? TBD}${s.range ? unit : ''}.`, system, 'Test');
    add('HLR', hlr('040'), publisher, `${publisher} shall provide ${s.name} with a resolution of ${s.resolution ?? TBD}${s.resolution ? unit : ''} or finer.`, system, 'Test');
  }
  if (s.accuracy !== undefined || trace.implementations.some((i) => i.channel && !i.realization.example)) {
    add('HLR', hlr('045'), publisher, `${s.name} shall be provided to each receiving LRU with an error not greater than ${s.accuracy ?? TBD}${s.accuracy === undefined ? '' : unit}.`, system, 'Analysis, Test');
  }
  if (s.type === 'enum') {
    const values = s.enumValues?.length ? s.enumValues.map((e) => `${e.value} = ${e.name}`).join(', ') : TBD;
    add('HLR', hlr('030'), publisher, `${publisher} shall set ${s.name} to exactly one of the following values: ${values}.`, system, 'Test');
  }
  add('HLR', hlr('050'), publisher,
    s.onChange ? `${publisher} shall provide an updated value of ${s.name} upon each change of its value.`
      : `${publisher} shall update ${s.name} at a rate of not less than ${s.rateHz ?? TBD} Hz.`, system, 'Test');
  add('HLR', hlr('060'), publisher,
    `${s.name} shall be available to each receiving LRU not later than ${s.latencyMs ?? TBD} ms after ${publisher} determines its value.`, system, 'Analysis, Test');
  add('HLR', hlr('070'), publisher, `${publisher} shall indicate ${s.name} as valid only when the following condition is true: ${s.validWhen ?? TBD}.`, system, 'Test');
  add('HLR', hlr('080'), 'Each receiving LRU', `Each receiving LRU shall declare ${s.name} stale when it has not been refreshed within ${s.staleAfter ?? TBD}.`, system, 'Test');
  add('HLR', hlr('090'), 'Each receiving LRU', `When ${s.name} is stale or indicated invalid, each receiving LRU shall use the following in its place: ${s.valueOnLoss ?? TBD}.`, system, 'Test');
  if (s.type === 'float') add('HLR', hlr('100'), publisher, `A positive value of ${s.name} shall denote: ${s.positiveDirection ?? TBD}.`, system, 'Inspection');

  // ---- Low-level requirements: one set per bus ----
  for (const i of trace.implementations.filter((x) => !x.realization.example)) {
    const bus = tag(i.bus.name);
    const llr = (seq: string) => `LLR-${n}-${bus}-${seq}`;
    const sender = i.publisher?.device ?? TBD;
    const provide = hlr(`01${Math.max(0, trace.messages.indexOf(i.message))}`);
    if (i.channel) {
      for (const r of analogRequirements(s, i)) add('LLR', r.device ? `LLR-${n}-${bus}-${tag(r.device)}-${r.tail}` : llr(r.tail), r.allocatedTo, r.text, [provide, ...r.parents.map(hlr)], r.verification);
      continue;
    }
    const frame = i.frame?.label ? `${i.bus.protocol} label ${i.frame.label}` : `the ${i.message.name} frame (${i.realization.id})`;
    add('LLR', llr('010'), sender, `${sender} shall transmit ${s.name} on ${i.bus.name} in ${frame} at a rate of ${i.sentHz ?? TBD} Hz.`, [provide, hlr('050'), hlr('060')], 'Test');
    add('LLR', llr('020'), sender, `${sender} shall place ${s.name} in ${i.where ?? TBD} of ${frame}, occupying ${i.bits ?? TBD} bits.`, [provide], 'Test');
    if (s.type === 'float' || s.type === 'uint') {
      const scale = scaling(i.code, s.unit);
      add('LLR', llr('030'), sender,
        `${sender} shall encode ${s.name} as ${i.code?.raw ? `a raw value of type ${i.code.raw}` : `a raw value of type ${TBD}`} such that the engineering value equals the raw value multiplied by the scale, plus the offset, where the scaling is ${scale ?? TBD}.`,
        [hlr('030'), hlr('040')], 'Test');
    }
    for (const r of i.receivers) {
      add('LLR', `LLR-${n}-${bus}-${tag(r.device)}-010`, r.device,
        `${r.device} shall receive ${s.name} from ${frame} on ${i.bus.name}${r.port ? ` at port ${r.port}` : ''}${r.connector ? `, connector ${r.connector}` : ''}.`, [provide], 'Test');
    }
  }

  // ---- Low-level requirements: one set per LRU ----
  for (const u of trace.software) {
    const dev = tag(u.device);
    const llr = (seq: string) => `LLR-${n}-${dev}-${seq}`;
    const variable = u.mapping?.variable ? `${u.mapping.variable}${u.mapping.type ? ` of type ${u.mapping.type}` : ''}` : TBD;
    const parents = u.messages.map((m) => hlr(`01${trace.messages.indexOf(m)}`));
    const own = u.mapping?.requirement ? [u.mapping.requirement] : [];
    if (u.roles.includes('Publishes')) {
      add('LLR', llr('010'), u.device, `${u.device} software shall source the transmitted value of ${s.name} from software variable ${variable}.`, [...parents, ...own], 'Test');
    }
    if (u.roles.includes('Receives')) {
      const device = deviceById(p, u.device);
      const method = methodOf(p, device);
      add('LLR', llr('020'), u.device, `${u.device} software shall store the received value of ${s.name} in software variable ${variable}.`, [...parents, ...own], 'Test');
      add('LLR', llr('030'), u.device,
        `${u.device} software shall sample ${s.name} at a rate of ${device?.sampling?.rateHz ?? TBD} Hz using ${method?.label.toLowerCase().replace(/\s*\(.*\)$/, '') ?? TBD}.`, [hlr('060')], 'Analysis, Test');
      add('LLR', llr('040'), u.device, `${u.device} software shall apply the stale and invalid handling of ${hlr('080')} and ${hlr('090')} to software variable ${variable}.`, [hlr('080'), hlr('090')], 'Test');
    }
    add('LLR', llr('050'), 'Simulation', `The simulation shall exchange ${s.name} with the ${u.device} model as simulation signal ${u.mapping?.simulation ?? TBD}.`, parents, 'Inspection');
  }
  return out;
}

export function projectRequirements(p: Project): SignalRequirement[] {
  return p.signals.flatMap((s) => signalRequirements(p, s.id));
}

const quote = (v: string) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

export function requirementsCsv(p: Project, reqs: SignalRequirement[]): string {
  const name = (id: string) => p.signals.find((s) => s.id === id)?.name ?? id;
  const rows = [['id', 'level', 'signal_id', 'signal', 'allocated_to', 'requirement', 'traces_to', 'verification', 'status']];
  for (const r of reqs) rows.push([r.id, r.level, r.signalId, name(r.signalId), r.allocatedTo, r.text, r.traces.join('; '), r.verification, r.tbd ? 'Incomplete (TBD)' : 'Complete']);
  return rows.map((r) => r.map(quote).join(',')).join('\n') + '\n';
}

/**
 * The formula behind each kind of requirement, for display. `<angle brackets>`
 * mark values read from the database; `source` says where each comes from.
 * A test checks every generated requirement against its formula.
 */
export interface RequirementFormula {
  level: 'HLR' | 'LLR';
  /** ID pattern: nnnn is the signal number, BUS and LRU are names. */
  id: string;
  kind: string;
  /** One requirement is written for each of these. */
  per: string;
  /** Alternatives are separated by " | ". */
  template: string;
  source: string;
  verification: Verification;
}

export const REQUIREMENT_FORMULAS: RequirementFormula[] = [
  { level: 'HLR', id: 'HLR-nnnn-01x', kind: 'Provision', per: 'message that carries the signal', verification: 'Test',
    template: '<publisher> shall provide <signal> to <subscribers> in logical message <message>.',
    source: 'Routing: the publishing and subscribing LRUs of the message' },
  { level: 'HLR', id: 'HLR-nnnn-020', kind: 'Definition', per: 'signal', verification: 'Inspection',
    template: '<signal> shall represent the following quantity, expressed as <type> in <unit>: <description>.',
    source: 'Signal: type, unit and description' },
  { level: 'HLR', id: 'HLR-nnnn-030', kind: 'Range', per: 'numeric or enum signal', verification: 'Test',
    template: '<publisher> shall provide <signal> over the functional range <range> <unit>. | <publisher> shall set <signal> to exactly one of the following values: <enum values>.',
    source: 'Signal: functional range, or enum values' },
  { level: 'HLR', id: 'HLR-nnnn-040', kind: 'Resolution', per: 'numeric signal', verification: 'Test',
    template: '<publisher> shall provide <signal> with a resolution of <resolution> <unit> or finer.',
    source: 'Signal: resolution' },
  { level: 'HLR', id: 'HLR-nnnn-045', kind: 'Accuracy', per: 'signal with an accuracy, or on an analog link', verification: 'Analysis, Test',
    template: '<signal> shall be provided to each receiving LRU with an error not greater than <accuracy> <unit>.',
    source: 'Signal: accuracy' },
  { level: 'HLR', id: 'HLR-nnnn-050', kind: 'Update rate', per: 'signal', verification: 'Test',
    template: '<publisher> shall update <signal> at a rate of not less than <rate> Hz. | <publisher> shall provide an updated value of <signal> upon each change of its value.',
    source: 'Signal: update rate, or on change' },
  { level: 'HLR', id: 'HLR-nnnn-060', kind: 'Latency', per: 'signal', verification: 'Analysis, Test',
    template: '<signal> shall be available to each receiving LRU not later than <latency> ms after <publisher> determines its value.',
    source: 'Signal: maximum latency' },
  { level: 'HLR', id: 'HLR-nnnn-070', kind: 'Validity', per: 'signal', verification: 'Test',
    template: '<publisher> shall indicate <signal> as valid only when the following condition is true: <valid when>.',
    source: 'Signal: valid when' },
  { level: 'HLR', id: 'HLR-nnnn-080', kind: 'Staleness', per: 'signal', verification: 'Test',
    template: 'Each receiving LRU shall declare <signal> stale when it has not been refreshed within <stale after>.',
    source: 'Signal: stale after' },
  { level: 'HLR', id: 'HLR-nnnn-090', kind: 'Loss of signal', per: 'signal', verification: 'Test',
    template: 'When <signal> is stale or indicated invalid, each receiving LRU shall use the following in its place: <value on loss>.',
    source: 'Signal: value on loss' },
  { level: 'HLR', id: 'HLR-nnnn-100', kind: 'Sign convention', per: 'float signal', verification: 'Inspection',
    template: 'A positive value of <signal> shall denote: <positive direction>.',
    source: 'Signal: positive direction' },

  { level: 'LLR', id: 'LLR-nnnn-BUS-010', kind: 'Transmission', per: 'bus the signal is on', verification: 'Test',
    template: '<publisher> shall transmit <signal> on <bus> in <frame> at a rate of <frame rate> Hz.',
    source: 'Realization: bus, frame or label, and its transmit rate' },
  { level: 'LLR', id: 'LLR-nnnn-BUS-020', kind: 'Position', per: 'bus the signal is on', verification: 'Test',
    template: '<publisher> shall place <signal> in <bit position> of <frame>, occupying <length> bits.',
    source: 'Layout: the field that carries the signal' },
  { level: 'LLR', id: 'LLR-nnnn-BUS-030', kind: 'Encoding', per: 'bus, for a numeric signal', verification: 'Test',
    template: '<publisher> shall encode <signal> as a raw value of type <raw type> such that the engineering value equals the raw value multiplied by the scale, plus the offset, where the scaling is <scale and offset>.',
    source: 'Layout: raw type, scale and offset of the field' },
  { level: 'LLR', id: 'LLR-nnnn-BUS-LRU-010', kind: 'Reception', per: 'bus and receiving LRU', verification: 'Test',
    template: '<receiver> shall receive <signal> from <frame> on <bus> at port <port>, connector <connector>. | <receiver> shall receive <signal> from <analog link> at port <port>, connector <connector>.',
    source: 'Devices and Connectors: the port attached to the bus and its connector' },
  { level: 'LLR', id: 'LLR-nnnn-LRU-010', kind: 'Source variable', per: 'publishing LRU', verification: 'Test',
    template: '<LRU> software shall source the transmitted value of <signal> from software variable <variable> of type <type>.',
    source: 'Software mapping of that LRU' },
  { level: 'LLR', id: 'LLR-nnnn-LRU-020', kind: 'Destination variable', per: 'receiving LRU', verification: 'Test',
    template: '<LRU> software shall store the received value of <signal> in software variable <variable> of type <type>.',
    source: 'Software mapping of that LRU' },
  { level: 'LLR', id: 'LLR-nnnn-LRU-030', kind: 'Sampling', per: 'receiving LRU', verification: 'Analysis, Test',
    template: '<LRU> software shall sample <signal> at a rate of <sample rate> Hz using <sampling method>.',
    source: 'Devices: the LRU\'s sample rate and sampling method' },
  { level: 'LLR', id: 'LLR-nnnn-LRU-040', kind: 'Stale and invalid handling', per: 'receiving LRU', verification: 'Test',
    template: '<LRU> software shall apply the stale and invalid handling of <HLR-080> and <HLR-090> to software variable <variable> of type <type>.',
    source: 'Software mapping of that LRU' },
  { level: 'LLR', id: 'LLR-nnnn-LRU-050', kind: 'Simulation', per: 'LRU that handles the signal', verification: 'Inspection',
    template: 'The simulation shall exchange <signal> with the <LRU> model as simulation signal <simulation signal>.',
    source: 'Software mapping of that LRU: simulation signal' },
  ...ANALOG_FORMULAS,
];

/** The formula a generated requirement was written from. */
export function formulaFor(r: SignalRequirement): RequirementFormula | undefined {
  const seq = r.id.slice(r.id.lastIndexOf('-') + 1);
  const middle = r.id.split('-').slice(2, -1).join('-');
  return REQUIREMENT_FORMULAS.find((f) => {
    if (f.level !== r.level) return false;
    if (f.level === 'HLR') return f.id.endsWith('01x') ? /^01\d$/.test(seq) : f.id.endsWith(seq);
    if (!f.id.endsWith(seq)) return false;
    if (/^1[123]0$/.test(seq)) return f.id.includes('-BUS-LRU-') === isAnalogReceiver(r);
    if (f.kind === 'Reception') return r.text.includes(' shall receive ');
    const perLru = f.id.includes('-LRU-');
    const isLru = / software shall |^The simulation shall /.test(r.text);
    return middle !== '' && perLru === isLru && !r.text.includes(' shall receive ');
  });
}
