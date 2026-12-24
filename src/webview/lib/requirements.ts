import type { Message, Project, Signal } from '../model/types';
import { ANALOG_FORMULAS, analogRequirements, isAnalogReceiver } from './analogRequirements';
import { toCsv, type Cell } from './csv';
import { orderClause } from './byteOrder';
import { codeSpan } from './encoding';
import { addressWords } from './protocols';
import { frameName } from './frames';
import { position } from './layout';
import { deviceById, publishersOf, sourcesOf, subscribersOf } from './routing';
import { methodOf } from './sampling';
import { scalingOf, signalTrace, type Implementation, type SignalTrace } from './signalCatalogue';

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
 * when a bus or an LRU gets another name (they hold its fixed code) and each time the requirements are generated, whatever order the records are
 * listed in. Where that would give two requirements the same identifier, one
 * keeps it and the others are qualified (see `assignIds`). A value the database
 * does not hold is written [TBD] and the requirement is marked incomplete.
 *
 * A signal in messages with different publishers still has one set of HLRs from
 * 020 on. Those about the publisher name every one, so an ID keeps standing for
 * the same statement and is not handed to another publisher.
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
/** Subject of a requirement on publishers. "Each of" several, so that every one has to meet it and not just one of them. */
const subject = (pubs: string[]) => (pubs.length > 1 ? `Each of ${list(pubs)}` : pubs[0] ?? TBD);
/** From when the end-to-end limit counts. Where messages have different publishers, that depends on the message received. */
function latencyStart(p: Project, messages: Message[]): string {
  const sent = messages.map((m) => ({ m, pubs: publishersOf(p, m) })).filter((x) => x.pubs.length);
  if (new Set(sent.map((x) => x.pubs.join())).size < 2) return `${subject(sent[0]?.pubs ?? []).replace(/^Each of/, 'each of')} determines its value`;
  return `${sent.some((x) => x.pubs.length > 1) ? 'each' : 'the'} publisher of the logical message received determines its value: ${list(sent.map((x) => `${list(x.pubs)} for ${x.m.name}`))}`;
}
const tag = (text: string) => text.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-+|-+$/g, '');

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
/** ICD-PHY-0999 before ICD-PHY-1000 before ICD-PHY-10000, the same on every machine. */
const byRecordId = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true }) || byText(a, b);
/** A number of six digits was drawn at random, and says nothing about when. */
const drawn = (id: string) => /-[1-9]\d{5}$/.test(id);
/**
 * In the order in which the records were made, so that one that is added comes
 * after those that have their number. Records from before numbers were drawn at
 * random counted up, and come first; the others are in the order of the list,
 * where a new one goes to the end.
 */
function byAge(records: { id: string }[]): (a: string, b: string) => number {
  const place = new Map(records.map((r, i) => [r.id, i]));
  return (a, b) => (drawn(a) && drawn(b) ? (place.get(a) ?? 0) - (place.get(b) ?? 0) : Number(drawn(a)) - Number(drawn(b))) || byRecordId(a, b);
}
const short = (id: string) => id.replace(/^ICD-/, '');

/** The LLRs of one bus, one receiver or one LRU, which share all of their ID but the last number. */
interface Section {
  /** Middle of the ID, most readable first. A `.` appears only in the qualified ones, so those never match a plain one. */
  names: string[];
  /** Order in which sections choose. */
  rank: [kind: number, messageId: string, realizationId: string, device: string];
  rows: { seq: string; requirement: SignalRequirement }[];
}

/**
 * Gives each section the first of its names that leaves every ID unique. The
 * earliest message and realization choose first, so carrying the signal in a
 * later message does not change the IDs that people already trace to.
 */
function assignIds(p: Project, n: string, sections: Section[]) {
  const taken = new Set<string>();
  const [byMessage, byRealization] = [byAge(p.messages), byAge(p.realizations)];
  const order = [...sections].sort(({ rank: a }, { rank: b }) => a[0] - b[0] || byMessage(a[1], b[1]) || byRealization(a[2], b[2]) || byText(a[3], b[3]));
  for (const s of order) {
    const ids = (name: string) => s.rows.map((r) => `LLR-${n}-${name}-${r.seq}`);
    const name = s.names.find((x) => ids(x).every((id) => !taken.has(id))) ?? s.names[s.names.length - 1];
    ids(name).forEach((id, i) => { s.rows[i].requirement.id = id; taken.add(id); });
  }
}

/** The bits software reads, numbered as in the generated header. Without a code entry, the bits of the field itself. */
function bitsOf({ layout, field, code }: Implementation): { where: string; count: number } | undefined {
  if (!layout || !field) return undefined;
  const { start, width } = codeSpan(layout, field, code ?? { name: '', value: '', raw: '' });
  return { where: position({ ...layout, unit: 'bit' }, { start, len: width }), count: width };
}

export function signalRequirements(p: Project, signalId: string, given?: SignalTrace): SignalRequirement[] {
  const trace = given ?? signalTrace(p, signalId);
  if (!trace || trace.status === 'Retired') return [];
  const s: Signal = trace.signal;
  const n = s.id.replace(/^ICD-SIG-/, '');
  const out: SignalRequirement[] = [];
  const hlr = (seq: string) => `HLR-${n}-${seq}`;
  const push = (level: 'HLR' | 'LLR', id: string, allocatedTo: string, text: string, traces: string[], verification: Verification) => {
    const requirement = { id, level, signalId: s.id, allocatedTo, text, traces: [...new Set(traces)], verification, tbd: text.includes(TBD) || allocatedTo === TBD };
    out.push(requirement);
    return requirement;
  };
  const add = (id: string, allocatedTo: string, text: string, traces: string[], verification: Verification) => push('HLR', id, allocatedTo, text, traces, verification);
  /** What IDs call a device: the code it was given once, which is its first name. */
  const codeOf = (device: string) => deviceById(p, device)?.code ?? device;
  const sections: Section[] = [];
  /** Starts a section and returns what adds to it. Its IDs are filled in by assignIds, once every section is known. */
  const section = (names: string[], rank: Section['rank']) => {
    const rows: Section['rows'] = [];
    sections.push({ names, rank, rows });
    return (seq: string, allocatedTo: string, text: string, traces: string[], verification: Verification) => {
      rows.push({ seq, requirement: push('LLR', '', allocatedTo, text, traces, verification) });
    };
  };
  // Messages are numbered in the order they were made in.
  const numbered = trace.messages.map((m) => m.id).sort(byAge(p.messages));
  const provision = (messageId: string) => hlr(`01${Math.max(0, numbered.indexOf(messageId))}`);

  const unit = s.unit ? ' ' + s.unit : '';
  const sources = sourcesOf(p, trace.messages);
  const [publisher, owners] = [subject(sources), list(sources) || TBD];
  const system = [...new Set(trace.messages.flatMap((m) => m.requirements.map((r) => r.id)))];

  // ---- High-level requirements: the logical layer ----
  trace.messages.forEach((m) => {
    const subs = subscribersOf(p, m);
    const pubs = publishersOf(p, m);
    add(provision(m.id), list(pubs) || TBD,
      `${subject(pubs)} shall provide ${s.name} to ${subs.length ? list(subs) : TBD} in logical message ${m.name}.`,
      m.requirements.map((r) => r.id), 'Test');
  });
  if (trace.messages.length === 0) add(hlr('010'), TBD, `${TBD} shall provide ${s.name} to ${TBD} in logical message ${TBD}.`, [], 'Test');

  // Equations stay as LaTeX: the page typesets them, and an export keeps the source.
  const what = s.description?.trim() ? s.description.trim().replace(/\.$/, '') : TBD;
  add(hlr('020'), owners, `${s.name} shall represent the following quantity, expressed as ${s.type === 'float' ? 'a real number' : s.type === 'uint' ? 'an unsigned integer' : s.type === 'bool' ? 'a boolean' : 'an enumeration'}${s.unit ? ` in ${s.unit}` : ''}: ${what}.`, system, 'Inspection');

  if (s.type === 'float' || s.type === 'uint') {
    add(hlr('030'), owners, `${publisher} shall provide ${s.name} over the functional range ${s.range ?? TBD}${s.range ? unit : ''}.`, system, 'Test');
    add(hlr('040'), owners, `${publisher} shall provide ${s.name} with a resolution of ${s.resolution ?? TBD}${s.resolution ? unit : ''} or finer.`, system, 'Test');
  }
  if (s.accuracy !== undefined || trace.implementations.some((i) => i.channel && !i.realization.example)) {
    add(hlr('045'), owners, `${s.name} shall be provided to each receiving LRU with an error not greater than ${s.accuracy ?? TBD}${s.accuracy === undefined ? '' : unit}.`, system, 'Analysis, Test');
  }
  if (s.type === 'enum') {
    const values = s.enumValues?.filter((e) => !e.reserved).map((e) => `${e.value} = ${e.name}`).join(', ') || TBD;
    add(hlr('030'), owners, `${publisher} shall set ${s.name} to exactly one of the following values: ${values}.`, system, 'Test');
  }
  add(hlr('050'), owners,
    s.onChange ? `${publisher} shall provide an updated value of ${s.name} upon each change of its value.`
      : `${publisher} shall update ${s.name} at a rate of not less than ${s.rateHz ?? TBD} Hz.`, system, 'Test');
  add(hlr('060'), owners,
    `${publisher} shall have each new value of ${s.name} ready to transmit not later than ${s.latencyMs ?? TBD} ms after it determines that value.`, system, 'Analysis, Test');
  if (s.endToEndMs !== undefined) {
    add(hlr('065'), owners,
      `${s.name} shall be available to each receiving LRU not later than ${s.endToEndMs} ms after ${latencyStart(p, trace.messages)}.`, system, 'Analysis, Test');
  }
  add(hlr('070'), owners, `${publisher} shall indicate ${s.name} as valid only when the following condition is true: ${s.validWhen ?? TBD}.`, system, 'Test');
  add(hlr('080'), 'Each receiving LRU', `Each receiving LRU shall declare ${s.name} stale when it has not been refreshed within ${s.staleAfter ?? TBD}.`, system, 'Test');
  add(hlr('090'), 'Each receiving LRU', `When ${s.name} is stale or indicated invalid, each receiving LRU shall use the following in its place: ${s.valueOnLoss ?? TBD}.`, system, 'Test');
  if (s.type === 'float') add(hlr('100'), owners, `A positive value of ${s.name} shall denote: ${s.positiveDirection ?? TBD}.`, system, 'Inspection');

  // ---- Low-level requirements: one set per bus ----
  for (const i of trace.implementations.filter((x) => !x.realization.example)) {
    const bus = tag(i.bus.code ?? i.bus.name);
    const inMessage = `${bus}.${short(i.message.id)}`;
    const inRealization = `${inMessage}.${short(i.realization.id)}`;
    const llr = section([bus, inMessage, inRealization], [0, i.message.id, i.realization.id, '']);
    // The last two spell the code as written: FCC-A and FCC_A shorten to the same thing.
    const receiving = (device: string) => {
      const code = codeOf(device);
      return section([`${bus}-${tag(code)}`, `${inMessage}-${tag(code)}`, `${inMessage}-${code}`, `${inRealization}-${code}`], [1, i.message.id, i.realization.id, code]);
    };
    const pubs = i.publishers.map((e) => e.device);
    const [sender, owners] = [subject(pubs), list(pubs) || TBD];
    const provide = provision(i.message.id);
    if (i.channel) {
      const ends = new Map<string, typeof llr>();
      for (const r of analogRequirements(s, i)) {
        if (r.device && !ends.has(r.device)) ends.set(r.device, receiving(r.device));
        (r.device ? ends.get(r.device)! : llr)(r.tail, r.allocatedTo, r.text, [provide, ...r.parents.filter((x) => x !== '065' || s.endToEndMs !== undefined).map(hlr)], r.verification);
      }
      continue;
    }
    const bits = bitsOf(i);
    // A label in doubt is not stated, so the frame is named by its realization.
    const label = i.frame && addressWords(i.bus).isName ? frameName(i.bus, i.frame) : '';
    const frame = label ? `${i.bus.protocol} ${label}` : i.frame?.label && !addressWords(i.bus).isName ? `${i.frame.label} of ${i.message.name} (${i.realization.id})` : `the ${i.message.name} frame (${i.realization.id})`;
    llr('010', owners, `${sender} shall transmit ${s.name} on ${i.bus.name} in ${frame} at a rate of ${i.sentHz ?? TBD} Hz.`, [provide, hlr('050'), hlr('060')], 'Test');
    llr('020', owners, `${sender} shall place ${s.name} in ${bits?.where ?? TBD} of ${frame}${orderClause(i)}, occupying ${bits?.count ?? TBD} bits.`, [provide], 'Test');
    if (s.type === 'float' || s.type === 'uint') {
      const scale = scalingOf(s, i);
      llr('030', owners,
        `${sender} shall encode ${s.name} as ${i.code?.raw ? `a raw value of type ${i.code.raw}` : `a raw value of type ${TBD}`} such that the engineering value equals the raw value multiplied by the scale, plus the offset, where the scaling is ${scale ?? TBD}.`,
        [hlr('030'), hlr('040')], 'Test');
    }
    for (const r of i.receivers) {
      receiving(r.device)('010', r.device,
        `${r.device} shall receive ${s.name} from ${frame} on ${i.bus.name}${r.port ? ` at port ${r.port}` : ''}${r.connector ? `, connector ${r.connector}` : ''}.`, [provide], 'Test');
    }
  }

  // ---- Low-level requirements: one set per LRU ----
  for (const u of trace.software) {
    const code = codeOf(u.device);
    const llr = section([tag(code), `LRU.${code}`], [2, '', '', code]);
    const variable = u.mapping?.variable ? `${u.mapping.variable}${u.mapping.type ? ` of type ${u.mapping.type}` : ''}` : TBD;
    const parents = u.messages.map((m) => provision(m.id));
    const own = u.mapping?.requirement ? [u.mapping.requirement] : [];
    if (u.roles.includes('Publishes')) {
      llr('010', u.device, `${u.device} software shall source the transmitted value of ${s.name} from software variable ${variable}.`, [...parents, ...own], 'Test');
    }
    if (u.roles.includes('Receives')) {
      const device = deviceById(p, u.device);
      const method = methodOf(p, device);
      llr('020', u.device, `${u.device} software shall store the received value of ${s.name} in software variable ${variable}.`, [...parents, ...own], 'Test');
      llr('030', u.device,
        `${u.device} software shall sample ${s.name} at a rate of ${device?.sampling?.rateHz ?? TBD} Hz using ${method?.label.toLowerCase().replace(/\s*\(.*\)$/, '') ?? TBD}.`, s.endToEndMs === undefined ? parents : [hlr('065')], 'Analysis, Test');
      llr('040', u.device, `${u.device} software shall apply the stale and invalid handling of ${hlr('080')} and ${hlr('090')} to software variable ${variable}.`, [hlr('080'), hlr('090')], 'Test');
    }
    llr('050', 'Simulation', `The simulation shall exchange ${s.name} with the ${u.device} model as simulation signal ${u.mapping?.simulation ?? TBD}.`, parents, 'Inspection');
  }
  assignIds(p, n, sections);
  return out;
}

export function projectRequirements(p: Project): SignalRequirement[] {
  return p.signals.flatMap((s) => signalRequirements(p, s.id));
}

/** IDs that more than one requirement has. Only signals with the same number, or records with the same ID, can cause one. */
export function repeatedIds(reqs: SignalRequirement[]): string[] {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const { id } of reqs) (seen.has(id) ? repeated : seen).add(id);
  return [...repeated];
}

/** `about` comes first: which release it is of. */
export function requirementsCsv(p: Project, reqs: SignalRequirement[], about: Cell[][] = []): string {
  const name = (id: string) => p.signals.find((s) => s.id === id)?.name ?? id;
  const rows: Cell[][] = [...about, ['id', 'level', 'signal_id', 'signal', 'allocated_to', 'requirement', 'traces_to', 'verification', 'status']];
  for (const r of reqs) rows.push([r.id, r.level, r.signalId, name(r.signalId), r.allocatedTo, r.text, r.traces.join('; '), r.verification, r.tbd ? 'Incomplete (TBD)' : 'Complete']);
  return toCsv(rows, { end: '\n' });
}

/**
 * The formula behind each kind of requirement, for display. `<angle brackets>`
 * mark values read from the database; `source` says where each comes from.
 * A test checks every generated requirement against its formula.
 */
export interface RequirementFormula {
  level: 'HLR' | 'LLR';
  /** ID pattern: nnnn is the signal number, BUS and LRU are the names they had first. A repeated ID is qualified, as in BUS.MSG-0143. */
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
    source: 'Signal: functional range, or enum values that are not reserved' },
  { level: 'HLR', id: 'HLR-nnnn-040', kind: 'Resolution', per: 'numeric signal', verification: 'Test',
    template: '<publisher> shall provide <signal> with a resolution of <resolution> <unit> or finer.',
    source: 'Signal: resolution' },
  { level: 'HLR', id: 'HLR-nnnn-045', kind: 'Accuracy', per: 'signal with an accuracy, or on an analog link', verification: 'Analysis, Test',
    template: '<signal> shall be provided to each receiving LRU with an error not greater than <accuracy> <unit>.',
    source: 'Signal: accuracy' },
  { level: 'HLR', id: 'HLR-nnnn-050', kind: 'Update rate', per: 'signal', verification: 'Test',
    template: '<publisher> shall update <signal> at a rate of not less than <rate> Hz. | <publisher> shall provide an updated value of <signal> upon each change of its value.',
    source: 'Signal: update rate, or on change' },
  { level: 'HLR', id: 'HLR-nnnn-060', kind: 'Specified delay', per: 'signal', verification: 'Analysis, Test',
    template: '<publisher> shall have each new value of <signal> ready to transmit not later than <specified delay> ms after it determines that value.',
    source: 'Signal: specified delay. Ready to transmit means in the output buffer, waiting only for the bus' },
  { level: 'HLR', id: 'HLR-nnnn-065', kind: 'End-to-end limit', per: 'signal with an end-to-end limit', verification: 'Analysis, Test',
    template: '<signal> shall be available to each receiving LRU not later than <end-to-end limit> ms after <publisher> determines its value. | <signal> shall be available to each receiving LRU not later than <end-to-end limit> ms after the publisher of the logical message received determines its value: <publisher> for <message>.',
    source: 'Signal: end-to-end limit. The second form is for messages with different publishers' },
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

  { level: 'LLR', id: 'LLR-nnnn-BUS-010', kind: 'Transmission', per: 'message and bus the signal is on', verification: 'Test',
    template: '<publisher> shall transmit <signal> on <bus> in <frame> at a rate of <frame rate> Hz.',
    source: 'Realization: bus, frame or label, and its transmit rate' },
  { level: 'LLR', id: 'LLR-nnnn-BUS-020', kind: 'Position', per: 'message and bus the signal is on', verification: 'Test',
    template: '<publisher> shall place <signal> in <bit position> of <frame>, occupying <length> bits. | <publisher> shall place <signal> in <bit position> of <frame>, <byte order>, occupying <length> bits.',
    source: 'Layout: the bits that generated code reads for the signal, including any sign bit' },
  { level: 'LLR', id: 'LLR-nnnn-BUS-030', kind: 'Encoding', per: 'message and bus, for a numeric signal', verification: 'Test',
    template: '<publisher> shall encode <signal> as a raw value of type <raw type> such that the engineering value equals the raw value multiplied by the scale, plus the offset, where the scaling is <scale and offset>.',
    source: 'Layout: raw type, scale and offset in the code entry of the field. A missing scale is 1 per count only where the raw value is a float, the value is an integer, or 1 per count holds the range and resolution' },
  { level: 'LLR', id: 'LLR-nnnn-BUS-LRU-010', kind: 'Reception', per: 'message, bus and receiving LRU', verification: 'Test',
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
    if (f.level === 'HLR') return f.id.endsWith('01x') ? /^01\d+$/.test(seq) : f.id.endsWith(seq);
    if (!f.id.endsWith(seq)) return false;
    if (/^1[123]0$/.test(seq)) return f.id.includes('-BUS-LRU-') === isAnalogReceiver(r);
    if (f.kind === 'Reception') return r.text.includes(' shall receive ');
    const perLru = f.id.includes('-LRU-');
    const isLru = / software shall |^The simulation shall /.test(r.text);
    return middle !== '' && perLru === isLru && !r.text.includes(' shall receive ');
  });
}
