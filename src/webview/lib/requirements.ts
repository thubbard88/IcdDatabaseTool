import type { Project, Signal } from '../model/types';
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
  } else if (s.type === 'enum') {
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
        `${u.device} software shall sample ${s.name} at a rate of ${device?.sampling?.rateHz ?? TBD} Hz using ${method.label.toLowerCase().replace(/\s*\(.*\)$/, '')}.`, [hlr('060')], 'Analysis, Test');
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
