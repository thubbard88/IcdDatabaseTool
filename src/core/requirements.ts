import { calledInIds, codesToTellApart, tag } from './stored/requirementCodes';
import type { Message, Project, Signal, SoftwareMapping } from './model/types';
import { ANALOG_FORMULAS, analogRequirements, isAnalogReceiver } from './analogRequirements';
import { storedPort } from './bindings/fixPaths';
import { variablesAt, variablesInText } from './bindings/pathVariables';
import { toCsv, type Cell } from './csv';
import { orderClause } from './byteOrder';
import { forReading } from './designEdits';
import { withRecordsOf } from './connections';
import { codeSpan } from './encoding';
import { addressWords } from './protocols';
import { frameName, frameSignals, placeOf } from './frames';
import { channelsOf } from './analogPolicy';
import { position } from './layout';
import { deviceById, publishersOf, sourcesOf, subscribersOf } from './routing';
import { methodOf } from './sampling';
import { hasSeveralSources, interfaceOf, namesSource } from './interfaceNames';
import { ownUnit } from './softwareUnit';
import { once } from './once';
import { definitionKey } from './sources';
import { messagesWith, signalById } from './lookup';
import { scalingOf, signalTrace, type Implementation, type SignalTrace, type SoftwareUse } from './signalCatalogue';
import { signalVariables } from './discreteVariables';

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
 * A value the database does not hold is written [TBD] and the requirement is
 * marked incomplete.
 *
 * An identifier that was given out keeps its meaning or disappears. So it is
 * made of everything the requirement is about, all of it permanent, and never
 * shortened because it happens to be unique today:
 *
 *   HLR-0611-050                       the signal
 *   HLR-0611-M0142-010                 the signal in one message
 *   LLR-0611-CAN-A_P0301-F1-010        in one frame, or analog channel, on a bus
 *   LLR-0611-CAN-A_P0301-F1_FCC-B-010  there, at one receiver
 *   LLR-0611-FCC-B_M0142-020           from one message, in the software of an LRU
 *   LLR-0611-CAN-A_P0301-F1_FCC-B_P1-020  there, from one frame at one port
 *   LLR-0611-CAN-A_P0301-F1_ADC-L-210     there, into one frame that it sends
 *
 * The last two are there only where the paths of a signal have software variables of their own. The requirement of the
 * message then says so and stays, and they are below it. They have the same IDs in both ways of making them.
 *
 * M0142 is ICD-MSG-0142 and P0301-F1 is ICD-PHY-0301-F1, with as many digits as
 * they have. A bus and an LRU go by the code they were given once. An underscore
 * comes before every record after the first, and is in no code.
 *
 * A design without `requirementIds` has the identifiers that every version up to
 * 0.0.21 gave: numbered by the order of messages, and short where they can be
 * (see `assignIds`). They can change their meaning, but a released baseline has
 * to go on giving them.
 *
 * A signal in messages with different publishers still has one set of HLRs from
 * 020 on. Those about the publisher name every one, so an ID keeps standing for
 * the same statement and is not handed to another publisher.
 *
 * LRUs that publish by an interface are named by it there, so that one more or
 * less of them changes no text. What is about one of them names that one.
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
  /**
   * What it is about, by permanent IDs: the same in both ways of making identifiers, so that requirements of an old baseline
   * can be matched. Several where one requirement was split since, one for each message.
   */
  about: string[];
  /** The message, and its realization, that it is about. Absent when it is about the signal as a whole. */
  of?: { message: string; realization?: string; /** The frame or analog channel, for a software variable of that path alone. */ path?: string };
  /** The software variable that the text names for a value, for what a screen says beside it. In no text and no export. */
  names?: SoftwareMapping;
}

const TBD = '[TBD]';
/** "Zero-order hold (assumed)" without what stands in brackets at its end. */
export function withoutNote(label: string): string {
  if (!label.endsWith(')')) return label;
  const line = Math.max(...['\n', '\r', '\u2028', '\u2029'].map((x) => label.lastIndexOf(x))) + 1;
  const at = label.indexOf('(', line);
  return at < 0 ? label : label.slice(0, at).trimEnd();
}
const list = (xs: string[]) => (xs.length <= 1 ? xs.join('') : xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1]);
/** Subject of a requirement on publishers. "Each of" several, so that every one has to meet it and not just one of them. */
const subject = (pubs: string[]) => (pubs.length > 1 ? `Each of ${list(pubs)}` : pubs[0] ?? TBD);
/** The interfaces by which messages are published, in the order of the project: which LRU has one plays no part. */
function interfacesOf(p: Project, messages: Message[]): string[] {
  const found = new Map(messages.flatMap((m) => { const x = interfaceOf(p, m.id); return x ? [[x.place, x.name] as const] : []; }));
  return [...new Set([...found].sort(([a], [b]) => a - b).map(([, name]) => name))];
}
/** The publishers of a signal, as the subject and as those it is allocated to. */
function publishing(p: Project, messages: Message[]): [subject: string, owners: string] {
  const interfaces = interfacesOf(p, messages);
  const lrus = sourcesOf(p, interfaces.length ? messages.filter((m) => !interfaceOf(p, m.id)) : messages);
  if (!interfaces.length) return [subject(lrus), list(lrus) || TBD];
  const others = `LRUs with the interface ${interfaces.join(' or ')}`;
  return [lrus.length ? `Each of ${list([...lrus, `the ${others}`])}` : `Each LRU with the interface ${interfaces.join(' or ')}`, list([...lrus, others])];
}
/** From when the end-to-end limit counts. Where messages have different publishers, that depends on the message received. */
function latencyStart(p: Project, messages: Message[]): string {
  const interfaces = interfacesOf(p, messages);
  if (interfaces.length) {
    const others = messages.filter((m) => !interfaceOf(p, m.id) && publishersOf(p, m).length);
    if (!others.length && interfaces.length === 1) return `the LRU with the interface ${interfaces[0]} that publishes it determines its value`;
    const named = messages.flatMap((m) => { const x = interfaceOf(p, m.id); return x ? [{ place: x.place, text: `an LRU with the interface ${x.name} for ${m.name}` }] : []; }).sort((a, b) => a.place - b.place || byText(a.text, b.text));
    return `the publisher of the logical message received determines its value: ${list([...new Set([...others.map((m) => `${list(publishersOf(p, m))} for ${m.name}`), ...named.map((x) => x.text)])])}`;
  }
  const sent = messages.map((m) => ({ m, pubs: publishersOf(p, m) })).filter((x) => x.pubs.length);
  if (new Set(sent.map((x) => x.pubs.join())).size < 2) return `${subject(sent[0]?.pubs ?? []).replace(/^Each of/, 'each of')} determines its value`;
  return `${sent.some((x) => x.pubs.length > 1) ? 'each' : 'the'} publisher of the logical message received determines its value: ${list(sent.map((x) => `${list(x.pubs)} for ${x.m.name}`))}`;
}

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
/** ICD-PHY-0999 before ICD-PHY-1000 before ICD-PHY-10000, the same on every machine. */
const numeric = new Intl.Collator('en', { numeric: true });
const byRecordId = (a: string, b: string) => (a === b ? 0 : numeric.compare(a, b) || byText(a, b));
/** A number of six digits was drawn at random, and says nothing about when. */
const drawn = (id: string) => /-[1-9]\d{5}$/.test(id);
const places = new WeakMap<object, Map<string, number>>();
/**
 * In the order in which the records were made, so that one that is added comes
 * after those that have their number. Records from before numbers were drawn at
 * random counted up, and come first; the others are in the order of the list,
 * where a new one goes to the end.
 */
function byAge(records: { id: string }[]): (a: string, b: string) => number {
  // Asked for each signal, about the same list.
  const place = places.get(records) ?? new Map(records.map((r, i) => [r.id, i]));
  places.set(records, place);
  return (a, b) => (drawn(a) && drawn(b) ? (place.get(a) ?? 0) - (place.get(b) ?? 0) : Number(drawn(a)) - Number(drawn(b))) || byRecordId(a, b);
}
const short = (id: string) => id.replace(/^ICD-/, '');

/** 0142 of ICD-MSG-0142, with the digits it has. An ID of another form, or the name of a device that is not there, is given whole, in brackets, where nothing in it can be mistaken for the rest. */
function numberIn(id: string, prefix: string): string {
  const digits = id.startsWith(prefix) ? id.slice(prefix.length) : '';
  return prefix && /^\d+$/.test(digits) ? digits : `(${id.replace(/[%()\s;,]/g, (c) => '%' + c.charCodeAt(0).toString(16).padStart(2, '0'))})`;
}
/** The number of a signal, as it is in the identifiers of this design. */
export const signalNumber = (p: Pick<Project, 'requirementIds'>, id: string) => (p.requirementIds ? numberIn(id, 'ICD-SIG-') : id.replace(/^ICD-SIG-/, ''));
const messagePart = (id: string | undefined) => 'M' + (id === undefined ? '' : numberIn(id, 'ICD-MSG-'));
/** P0301-F1: the frame, or the analog channel, and the realization it is in. */
function placePart(realization: string, id: string | undefined): string {
  const own = 'P' + numberIn(realization, 'ICD-PHY-');
  if (id === undefined) return own;
  const rest = id.startsWith(`${realization}-`) ? id.slice(realization.length + 1) : '';
  return `${own}-${/^[A-Z]\d+$/.test(rest) ? rest : numberIn(id, '')}`;
}

/** What the IDs of paths call LRUs and buses while the design numbers its others in the old way: as it will call them after the change, so that these stay. */
const codesOfPaths = once((p: Project): Pick<Project, 'requirementIds'> => (p.requirementIds ? p : { requirementIds: { scheme: 2, codes: codesToTellApart(p) } as Project['requirementIds'] }));

/** One for each frame or channel that carries the signal. The trace shows the first of them only. */
function everyPlace(p: Project, signalId: string, i: Implementation): Implementation[] {
  const channels = i.channel ? channelsOf(p, i.realization).filter((c) => c.signalId === signalId) : [];
  if (channels.length > 1) return channels.map((channel) => ({ ...i, channel }));
  const frames = i.channel || i.realization.frames.length < 2 ? [] : i.realization.frames.filter((x) => frameSignals(p, i.realization, x).signalIds.includes(signalId));
  if (frames.length < 2) return [i];
  return frames.map((frame) => ({ ...i, frame, layout: frame.layout, ...{ field: undefined, code: undefined, ...placeOf(frame.layout, signalId) }, sentHz: frame.rateHz }));
}

/** The LLRs of one bus, one receiver or one LRU, which share all of their ID but the last number. */
interface Section {
  /** Middle of the ID, most readable first. A `.` appears only in the qualified ones, so those never match a plain one. */
  names: string[];
  /** Order in which sections choose. */
  rank: [kind: number, messageId: string, realizationId: string, device: string];
  rows: { seq: string; requirement: SignalRequirement }[];
}
/** What the requirements of a section are about, besides the signal. */
type About = string[];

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
  const fixed = p.requirementIds !== undefined;
  const n = signalNumber(p, s.id);
  const out: SignalRequirement[] = [];
  const hlr = (seq: string) => `HLR-${n}-${seq}`;
  const push = (level: 'HLR' | 'LLR', id: string, allocatedTo: string, text: string, traces: string[], verification: Verification, about: About, of?: SignalRequirement['of']) => {
    const requirement: SignalRequirement = { id, level, signalId: s.id, allocatedTo, text, traces: [...new Set(traces)], verification, tbd: text.includes(TBD) || allocatedTo === TBD, about, ...(of ? { of } : {}) };
    out.push(requirement);
    return requirement;
  };
  const aboutIt = (what: string, seq: string) => [s.id, what, seq].join('|');
  const add = (id: string, allocatedTo: string, text: string, traces: string[], verification: Verification, about = [aboutIt('', id.slice(-3))], message?: string) => push('HLR', id, allocatedTo, text, traces, verification, about, message === undefined ? undefined : { message });
  /** What IDs call a device: the code it was given once, which is its first name. */
  const codeOf = (device: string) => { const d = deviceById(p, device); return fixed ? (d ? calledInIds(p, d) : numberIn(device, '')) : d?.code ?? device; };
  const idOf = (device: string) => deviceById(p, device)?.uid ?? device;
  const sections: Section[] = [];
  /** The requirements of single paths, each with the one of the message that it is below. */
  const below: [SignalRequirement, SignalRequirement][] = [];
  /** Instances of one definition count as one, so that an LRU more changes no text about the others. */
  const definitionsIn = (messages: Message[]) => new Set(messages.map((m) => definitionKey(p, m.id))).size;
  /** "from ADC-C", with the message where that LRU publishes the signal in several. */
  const fromSource = (m: Message) => {
    const pubs = publishersOf(p, m);
    const more = trace.messages.some((x) => x.id !== m.id && publishersOf(p, x).some((d) => pubs.includes(d)));
    return `from ${list(pubs) || TBD}${more ? ` in logical message ${m.name}` : ''}`;
  };
  /** Starts a section and returns what adds to it. Its IDs are filled in by assignIds, once every section is known. */
  const section = (names: string[], rank: Section['rank'], about: About, of?: SignalRequirement['of']) => {
    const rows: Section['rows'] = [];
    sections.push({ names, rank, rows });
    return (seq: string, allocatedTo: string, text: string, traces: string[], verification: Verification) => {
      const requirement = push('LLR', '', allocatedTo, text, traces, verification, about.map((x) => aboutIt(x, seq)), of);
      rows.push({ seq, requirement });
      return requirement;
    };
  };
  /** A requirement on the signal in one message. */
  const inMessage = (messageId: string | undefined, seq: string) => hlr(`${messagePart(messageId)}-${seq}`);
  // In the old way messages are numbered in the order they were made in.
  const numbered = trace.messages.map((m) => m.id).sort(byAge(p.messages));
  const provision = (messageId: string) => (fixed ? inMessage(messageId, '010') : hlr(`01${Math.max(0, numbered.indexOf(messageId))}`));
  // What a receiver does when the signal is stale or lost holds for each message by itself.
  const loss = (messageId: string | undefined, seq: '080' | '090') => (fixed ? inMessage(messageId, seq) : hlr(seq));
  const messageIds = trace.messages.length ? trace.messages.map((m) => m.id) : [undefined];
  const several = fixed && definitionsIn(trace.messages) > 1;

  const unit = s.unit ? ' ' + s.unit : '';
  const [publisher, owners] = publishing(p, trace.messages);
  const system = [...new Set(trace.messages.flatMap((m) => m.requirements.map((r) => r.id)))];

  // ---- High-level requirements: the logical layer ----
  trace.messages.forEach((m) => {
    const subs = subscribersOf(p, m);
    const pubs = publishersOf(p, m);
    add(provision(m.id), list(pubs) || TBD,
      `${subject(pubs)} shall provide ${s.name} to ${subs.length ? list(subs) : TBD} in logical message ${m.name}.`,
      m.requirements.map((r) => r.id), 'Test', [aboutIt(m.id, '010')], m.id);
  });
  if (trace.messages.length === 0) add(fixed ? inMessage(undefined, '010') : hlr('010'), TBD, `${TBD} shall provide ${s.name} to ${TBD} in logical message ${TBD}.`, [], 'Test', [aboutIt('no message', '010')]);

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
  for (const id of fixed ? messageIds : [undefined]) {
    // Named only where there are several, so that the text of most requirements is what it was.
    const own = trace.messages.find((x) => x.id === id);
    const named = !!own && namesSource(p, own.id);
    const m = several || named ? own : undefined;
    // Each source is judged by itself. IDs in the old way have one requirement for all of them.
    const from = named ? ` ${fromSource(own)}` : m ? ` in logical message ${m.name}` : !fixed && trace.messages.some((x) => namesSource(p, x.id)) ? ' from any one source' : '';
    const about = (seq: string) => (fixed ? [id] : messageIds).map((x) => aboutIt(x ?? 'no message', seq));
    const parents = m ? m.requirements.map((r) => r.id) : system;
    add(loss(id, '080'), 'Each receiving LRU', `Each receiving LRU shall declare ${s.name}${from} stale when it has not been refreshed within ${s.staleAfter ?? TBD}.`, parents, 'Test', about('080'), id);
    add(loss(id, '090'), 'Each receiving LRU', `When ${s.name}${from} is stale or indicated invalid, each receiving LRU shall use the following in its place: ${s.valueOnLoss ?? TBD}.`, parents, 'Test', about('090'), id);
  }
  if (s.type === 'float') add(hlr('100'), owners, `A positive value of ${s.name} shall denote: ${s.positiveDirection ?? TBD}.`, system, 'Inspection');

  // ---- Low-level requirements: one set per bus ----
  const real = trace.implementations.filter((x) => !x.realization.example);
  for (const i of fixed ? real.flatMap((x) => everyPlace(p, s.id, x)) : real) {
    const bus = fixed ? calledInIds(p, i.bus) : tag(i.bus.code ?? i.bus.name);
    const place = `${bus}_${placePart(i.realization.id, i.channel?.id ?? i.frame?.id)}`;
    const onBus = `${bus}.${short(i.message.id)}`;
    const inRealization = `${onBus}.${short(i.realization.id)}`;
    const about = `${i.bus.id} ${i.channel?.id ?? i.frame?.id ?? i.realization.id}`;
    const of = { message: i.message.id, realization: i.realization.id };
    const llr = section(fixed ? [place] : [bus, onBus, inRealization], [0, i.message.id, i.realization.id, ''], [about], of);
    // The last two spell the code as written: FCC-A and FCC_A shorten to the same thing.
    const receiving = (device: string) => {
      const code = codeOf(device);
      return section(fixed ? [`${place}_${code}`] : [`${bus}-${tag(code)}`, `${onBus}-${tag(code)}`, `${onBus}-${code}`, `${inRealization}-${code}`], [1, i.message.id, i.realization.id, code], [`${about} ${idOf(device)}`], of);
    };
    const pubs = i.publishers.map((e) => e.device);
    const [sender, owners] = [subject(pubs), list(pubs) || TBD];
    const provide = provision(i.message.id);
    if (i.channel) {
      const ends = new Map<string, typeof llr>();
      for (const r of analogRequirements(s, i)) {
        if (r.device && !ends.has(r.device)) ends.set(r.device, receiving(r.device));
        (r.device ? ends.get(r.device)! : llr)(r.tail, r.allocatedTo, r.text, [provide, ...r.parents.filter((x) => x !== '065' || s.endToEndMs !== undefined).map((x) => (x === '090' ? loss(i.message.id, x) : hlr(x)))], r.verification);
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
  // One LRU can receive the signal in two messages, and then does each of these things for both.
  const eachMessage = (u: SoftwareUse): SoftwareUse[] => u.messages.map((m) => ({
    ...u, messages: [m], roles: [...(publishersOf(p, m).includes(u.device) ? ['Publishes' as const] : []), ...(subscribersOf(p, m).includes(u.device) ? ['Receives' as const] : [])],
  }));
  // In the old way both are one requirement, unless texts have to say which source they mean.
  const handled = (device: string) => [...new Set(trace.software.flatMap((u) => (u.device === device ? u.messages : [])))];
  const apart = (u: SoftwareUse) => { const at = handled(u.device); return fixed || (at.length > 1 && (at.some((m) => namesSource(p, m.id)) || trace.software.some((x) => x.device === u.device && x.subscriptionId !== undefined))); };
  for (const all of trace.software) for (const u of apart(all) ? eachMessage(all) : [all]) {
    const code = codeOf(u.device);
    const [m] = u.messages;
    const one = u.messages.length === 1;
    const llr = section(fixed ? [`${code}_${messagePart(m.id)}`] : [tag(code), `LRU.${code}`, ...(apart(all) ? [`LRU.${code}.${short(m.id)}`] : [])], [2, apart(all) && !fixed ? m.id : '', '', code], u.messages.map((x) => `${idOf(u.device)} ${x.id}`), one ? { message: m.id } : undefined);
    const { one: mapping, each } = variablesInText(p, u.device, s.id, u.messages.map((x) => x.id));
    const from = apart(all) && definitionsIn(handled(u.device)) > 1 ? ` in logical message ${m.name}` : '';
    // A variable that has a path always has its source with it. That it got one is no reason to change a text.
    const source = one && u.roles.includes('Receives') && (namesSource(p, m.id) || !!each || (mapping?.subscriptionId !== undefined && mapping.frameId === undefined) || u.subscriptionId !== undefined) ? ` received ${fromSource(m)}` : undefined;
    const called = (x: SoftwareMapping | undefined) => (x?.variable ? `${x.variable}${x.type ? ` of type ${x.type}` : ''}` : TBD);
    const inUnitOf = (x: SoftwareMapping | undefined) => { const unit = x?.variable ? ownUnit(s, x) : undefined; return unit === undefined ? '' : ` in ${unit}`; };
    const variable = each ? 'a software variable of its own for each path' : `software variable ${called(mapping)}${inUnitOf(mapping)}`;
    const named = (r: SignalRequirement) => { if (mapping?.variable) r.names = mapping; return r; };
    const parents = u.messages.map((m) => provision(m.id));
    const own = mapping?.requirement ? [mapping.requirement] : [];
    const above: { source?: SignalRequirement; store?: SignalRequirement; stale?: SignalRequirement } = {};
    if (u.roles.includes('Publishes')) {
      above.source = named(llr('010', u.device, `${u.device} software shall source the transmitted value of ${s.name}${from} from ${variable}.`, [...parents, ...own], 'Test'));
    }
    if (u.roles.includes('Receives')) {
      const device = deviceById(p, u.device);
      const method = methodOf(p, device);
      above.store = named(llr('020', u.device, `${u.device} software shall store ${source ? `the value of ${s.name}${source}` : `the received value of ${s.name}${from}`} in ${variable}.`, [...parents, ...own], 'Test'));
      llr('030', u.device,
        `${u.device} software shall sample ${s.name}${source ?? from} at a rate of ${device?.sampling?.rateHz ?? TBD} Hz using ${method ? withoutNote(method.label.toLowerCase()) : TBD}.`, s.endToEndMs === undefined ? parents : [hlr('065')], 'Analysis, Test');
      above.stale = llr('040', u.device, `${u.device} software shall apply the stale and invalid handling of ${loss(m.id, '080')} and ${loss(m.id, '090')} to ${each ? 'the software variable of each path' : `software variable ${called(mapping)}`}.`, [loss(m.id, '080'), loss(m.id, '090')], 'Test');
    }
    const simulated = llr('050', 'Simulation', `The simulation shall exchange ${s.name}${source ?? from} with the ${u.device} model as ${each ? 'a simulation signal of its own for each path' : `simulation signal ${mapping?.simulation ?? TBD}`}.`, parents, 'Inspection');
    for (const { path, mapping: x } of each ?? []) {
      const device = deviceById(p, u.device);
      const bus = p.buses.find((b) => b.name === path.bus);
      const codes = codesOfPaths(p);
      const sent = path.subscriptionId === undefined;
      const port = path.port === undefined ? undefined : device ? storedPort(p, device, path.port) : path.port;
      const place = [bus ? calledInIds(codes, bus) : numberIn(path.bus, ''), placePart(path.transmission, path.frameId), device ? calledInIds(codes, device) : numberIn(u.device, ''), ...(port === undefined ? [] : [/^P\d+$/.test(port) ? port : numberIn(port, '')])].join('_');
      const about = [bus?.id ?? path.bus, path.frameId, idOf(u.device), ...(port === undefined ? [] : [port])].join(' ');
      const own = x?.requirement ? [x.requirement] : [];
      const add = (seq: string, parent: SignalRequirement | undefined, allocatedTo: string, text: string, verification: Verification, traces: string[] = []) => {
        const made = push('LLR', `LLR-${numberIn(s.id, 'ICD-SIG-')}-${place}-${seq}`, allocatedTo, text, traces, verification, [aboutIt(about, seq)], { message: path.messageId, realization: path.transmission, path: path.frameId });
        if (parent) below.push([made, parent]);
      };
      const at = `${sent ? 'sent' : 'received'} in ${path.channel ? 'analog channel' : 'frame'} ${path.frameId} on ${path.bus}${path.portName === undefined ? '' : ` at port ${path.portName}`}`;
      if (sent) add('210', above.source, u.device, `${u.device} software shall source the value of ${s.name} ${at} from software variable ${called(x)}${inUnitOf(x)}.`, 'Test', own);
      else {
        add('020', above.store, u.device, `${u.device} software shall store the value of ${s.name} ${at} in software variable ${called(x)}${inUnitOf(x)}.`, 'Test', own);
        add('040', above.stale, u.device, `${u.device} software shall apply the stale and invalid handling of ${loss(path.messageId, '080')} and ${loss(path.messageId, '090')} to software variable ${called(x)} for the value of ${s.name} ${at}.`, 'Test');
      }
      add(sent ? '250' : '050', simulated, 'Simulation', `The simulation shall exchange the value of ${s.name} ${at} with the ${u.device} model as simulation signal ${x?.simulation ?? TBD}.`, 'Inspection');
    }
  }
  assignIds(p, n, sections);
  for (const [r, parent] of below) r.traces = [...new Set([parent.id, ...r.traces])];
  return out;
}

/** The project with only what the requirements of one signal rest on. With all of it, the delays of the whole project would be worked out first. */
export function aboutSignal(p: Project, signalId: string): Project {
  const messages = p.messages.filter((m) => m.signalIds.includes(signalId));
  const mine = new Set(messages.map((m) => m.id));
  return withRecordsOf(p, forReading(p, { messages, realizations: p.realizations.filter((r) => mine.has(r.messageId)) }));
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
  const names = new Map<string, string>();
  for (const s of p.signals) if (!names.has(s.id)) names.set(s.id, s.name);
  const name = (id: string) => names.get(id) ?? id;
  // Only where one message comes from several LRUs: the file of any other project stays as it is.
  const bySource = hasSeveralSources(p);
  const publishers = new Map(p.messages.map((m) => [m.id, list(publishersOf(p, m))]));
  const rows: Cell[][] = [...about, ['id', 'level', 'signal_id', 'signal', 'allocated_to', 'requirement', 'traces_to', 'verification', 'status', ...(bySource ? ['source', 'message_id', 'realization_id'] : [])]];
  for (const r of reqs) {
    rows.push([r.id, r.level, r.signalId, name(r.signalId), r.allocatedTo, r.text, r.traces.join('; '), r.verification, r.tbd ? 'Incomplete (TBD)' : 'Complete',
      ...(bySource ? [r.of ? publishers.get(r.of.message) ?? '' : '', r.of?.message ?? '', r.of?.realization ?? ''] : [])]);
  }
  return toCsv(rows, { end: '\n' });
}

/**
 * The formula behind each kind of requirement, for display. `<angle brackets>`
 * mark values read from the database; `source` says where each comes from.
 * A test checks every generated requirement against its formula.
 */
export interface RequirementFormula {
  level: 'HLR' | 'LLR';
  /** ID pattern in the old way: nnnn is the signal number, BUS and LRU are the names they had first. See `patternOf` for the one of today. */
  id: string;
  kind: string;
  /** One requirement is written for each of these. */
  per: string;
  /** Alternatives are separated by " | ". */
  template: string;
  /** Further alternatives, for messages that LRUs publish by an interface or that several publish. */
  bySource?: string;
  /** Another alternative, where the paths of a signal have software variables of their own. */
  byPath?: string;
  /** It names the unit of the variable, where that is not the one of the ICD. */
  unit?: true;
  source: string;
  verification: Verification;
}

export const REQUIREMENT_FORMULAS: RequirementFormula[] = [
  { level: 'HLR', id: 'HLR-nnnn-01x', kind: 'Provision', per: 'message that carries the signal', verification: 'Test',
    template: '<publisher> shall provide <signal> to <receivers> in logical message <message>.',
    source: 'Routing: the publisher and the receivers of the message' },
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
    bySource: '<signal> shall be available to each receiving LRU not later than <end-to-end limit> ms after the LRU with the interface <interface> that publishes it determines its value.',
    source: 'Signal: end-to-end limit. The second form is for messages with different publishers' },
  { level: 'HLR', id: 'HLR-nnnn-070', kind: 'Validity', per: 'signal', verification: 'Test',
    template: '<publisher> shall indicate <signal> as valid only when the following condition is true: <valid when>.',
    source: 'Signal: valid when' },
  { level: 'HLR', id: 'HLR-nnnn-080', kind: 'Staleness', per: 'signal', verification: 'Test',
    template: 'Each receiving LRU shall declare <signal> stale when it has not been refreshed within <stale after>.',
    bySource: 'Each receiving LRU shall declare <signal> from <publisher> stale when it has not been refreshed within <stale after>.',
    source: 'Signal: stale after' },
  { level: 'HLR', id: 'HLR-nnnn-090', kind: 'Loss of signal', per: 'signal', verification: 'Test',
    template: 'When <signal> is stale or indicated invalid, each receiving LRU shall use the following in its place: <value on loss>.',
    bySource: 'When <signal> from <publisher> is stale or indicated invalid, each receiving LRU shall use the following in its place: <value on loss>.',
    source: 'Signal: value on loss' },
  { level: 'HLR', id: 'HLR-nnnn-100', kind: 'Sign convention', per: 'float signal', verification: 'Inspection',
    template: 'A positive value of <signal> shall denote: <positive direction>.',
    source: 'Signal: positive direction' },

  { level: 'LLR', id: 'LLR-nnnn-BUS-010', kind: 'Transmission', per: 'message and bus the signal is on', verification: 'Test',
    template: '<publisher> shall transmit <signal> on <bus> in <frame> at a rate of <frame rate> Hz.',
    source: 'Frame on a bus: bus, frame or label, and its transmit rate' },
  { level: 'LLR', id: 'LLR-nnnn-BUS-020', kind: 'Position', per: 'message and bus the signal is on', verification: 'Test',
    template: '<publisher> shall place <signal> in <bit position> of <frame>, occupying <length> bits. | <publisher> shall place <signal> in <bit position> of <frame>, <byte order>, occupying <length> bits.',
    source: 'Layout: the bits that generated code reads for the signal, including any sign bit' },
  { level: 'LLR', id: 'LLR-nnnn-BUS-030', kind: 'Encoding', per: 'message and bus, for a numeric signal', verification: 'Test',
    template: '<publisher> shall encode <signal> as a raw value of type <raw type> such that the engineering value equals the raw value multiplied by the scale, plus the offset, where the scaling is <scale and offset>.',
    source: 'Layout: raw type, scale and offset in the code entry of the field. A missing scale is 1 per count only where the raw value is a float, the value is an integer, or 1 per count holds the range and resolution' },
  { level: 'LLR', id: 'LLR-nnnn-BUS-LRU-010', kind: 'Reception', per: 'message, bus and receiving LRU', verification: 'Test',
    template: '<receiver> shall receive <signal> from <frame> on <bus> at port <port>, connector <connector>. | <receiver> shall receive <signal> from <analog link> at port <port>, connector <connector>.',
    source: 'Connections: the port of the LRU on the bus, and its connector' },
  { level: 'LLR', id: 'LLR-nnnn-LRU-010', unit: true, kind: 'Source variable', per: 'publishing LRU', verification: 'Test',
    template: '<LRU> software shall source the transmitted value of <signal> from software variable <variable> of type <type>.',
    byPath: '<LRU> software shall source the transmitted value of <signal> from a software variable of its own for each path.',
    source: 'Software mapping of that LRU' },
  { level: 'LLR', id: 'LLR-nnnn-LRU-020', unit: true, kind: 'Destination variable', per: 'receiving LRU', verification: 'Test',
    template: '<LRU> software shall store the received value of <signal> in software variable <variable> of type <type>.',
    bySource: '<LRU> software shall store the value of <signal> received from <publisher> in software variable <variable> of type <type>.',
    byPath: '<LRU> software shall store the value of <signal> received from <publisher> in a software variable of its own for each path.',
    source: 'Software mapping of that LRU' },
  { level: 'LLR', id: 'LLR-nnnn-LRU-030', kind: 'Sampling', per: 'receiving LRU', verification: 'Analysis, Test',
    template: '<LRU> software shall sample <signal> at a rate of <sample rate> Hz using <sampling method>.',
    bySource: '<LRU> software shall sample <signal> received from <publisher> at a rate of <sample rate> Hz using <sampling method>.',
    source: 'LRUs: the LRU\'s sample rate and sampling method' },
  { level: 'LLR', id: 'LLR-nnnn-LRU-040', kind: 'Stale and invalid handling', per: 'receiving LRU', verification: 'Test',
    template: '<LRU> software shall apply the stale and invalid handling of <HLR-080> and <HLR-090> to software variable <variable> of type <type>.',
    byPath: '<LRU> software shall apply the stale and invalid handling of <HLR-080> and <HLR-090> to the software variable of each path.',
    source: 'Software mapping of that LRU' },
  { level: 'LLR', id: 'LLR-nnnn-LRU-050', kind: 'Simulation', per: 'LRU that handles the signal', verification: 'Inspection',
    template: 'The simulation shall exchange <signal> with the <LRU> model as simulation signal <simulation signal>.',
    bySource: 'The simulation shall exchange <signal> received from <publisher> with the <LRU> model as simulation signal <simulation signal>.',
    byPath: 'The simulation shall exchange <signal> with the <LRU> model as a simulation signal of its own for each path.',
    source: 'Software mapping of that LRU: simulation signal' },
  ...ANALOG_FORMULAS,
];

/** Those of single paths. */
const SENT_AT = 'sent in <frame> on <bus>';
const RECEIVED_AT = 'received in <frame> on <bus> at port <port>';
const PATH_FORMULAS: RequirementFormula[] = [
  { level: 'LLR', id: 'LLR-nnnn-BUS_Ppppp-Ff_LRU-210', unit: true, kind: 'Source variable of a path', per: 'publishing LRU, and frame it sends the signal in', verification: 'Test',
    template: `<LRU> software shall source the value of <signal> ${SENT_AT} from software variable <variable> of type <type>.`,
    source: 'Software mapping of that path' },
  { level: 'LLR', id: 'LLR-nnnn-BUS_Ppppp-Ff_LRU-250', kind: 'Simulation of a path that is sent', per: 'publishing LRU, and frame it sends the signal in', verification: 'Inspection',
    template: `The simulation shall exchange the value of <signal> ${SENT_AT} with the <LRU> model as simulation signal <simulation signal>.`,
    source: 'Software mapping of that path: simulation signal' },
  { level: 'LLR', id: 'LLR-nnnn-BUS_Ppppp-Ff_LRU_Pp-020', unit: true, kind: 'Destination variable of a path', per: 'receiving LRU, frame and port', verification: 'Test',
    template: `<LRU> software shall store the value of <signal> ${RECEIVED_AT} in software variable <variable> of type <type>.`,
    source: 'Software mapping of that path' },
  { level: 'LLR', id: 'LLR-nnnn-BUS_Ppppp-Ff_LRU_Pp-040', kind: 'Stale and invalid handling of a path', per: 'receiving LRU, frame and port', verification: 'Test',
    template: `<LRU> software shall apply the stale and invalid handling of <HLR-080> and <HLR-090> to software variable <variable> of type <type> for the value of <signal> ${RECEIVED_AT}.`,
    source: 'Software mapping of that path' },
  { level: 'LLR', id: 'LLR-nnnn-BUS_Ppppp-Ff_LRU_Pp-050', kind: 'Simulation of a path that is received', per: 'receiving LRU, frame and port', verification: 'Inspection',
    template: `The simulation shall exchange the value of <signal> ${RECEIVED_AT} with the <LRU> model as simulation signal <simulation signal>.`,
    source: 'Software mapping of that path: simulation signal' },
];
const isOfPath = (f: RequirementFormula) => PATH_FORMULAS.includes(f);
/** Whether the paths of some signal have variables of their own. */
const hasPathVariables = once((p: Project) => ({ some: signalVariables(p).some((m) => m.frameId !== undefined && messagesWith(p, m.signalId).some((x) => variablesAt(p, m.device, m.signalId, [x.id]).each)) }));
/** The formulas that a project is written from. */
export const formulasOf = (p: Project): RequirementFormula[] => (hasPathVariables(p).some ? [...REQUIREMENT_FORMULAS, ...PATH_FORMULAS] : REQUIREMENT_FORMULAS);

/** The pattern of the IDs of this formula: mmmm is the number of the message, pppp-Ff those of the realization and its frame. */
export const patternOf = (f: RequirementFormula, p: Pick<Project, 'requirementIds'>): string => (!p.requirementIds || isOfPath(f) ? f.id
  : f.id.replace('-01x', '-Mmmmm-010').replace(/^(HLR-nnnn)(-0[89]0)$/, '$1-Mmmmm$2').replace('-BUS-LRU-', '-BUS_Ppppp-Ff_LRU-').replace('-BUS-', '-BUS_Ppppp-Ff-').replace('nnnn-LRU-', 'nnnn-LRU_Mmmmm-'));

/** Every way it is worded in this project. */
const sourced = (f: RequirementFormula, p: Project): string => inWords(f, p) + (f.byPath && hasPathVariables(p).some ? ` | ${f.byPath}` : '');
const inWords = (f: RequirementFormula, p: Project): string => (f.bySource && (p.messages.some((m) => namesSource(p, m.id)) || p.mappings.some((m) => m.subscriptionId !== undefined && m.frameId === undefined)) ? `${f.template} | ${f.bySource}` : f.template);
/** With the unit of a variable only in a project that has one which is not that of the ICD. */
export const templateOf = (f: RequirementFormula, p: Project): string => (f.unit && signalVariables(p).some((m) => { const s = signalById(p, m.signalId); return s && ownUnit(s, m); })
  ? sourced(f, p).replaceAll('of type <type>.', 'of type <type> in <unit>.') : sourced(f, p));

/** What one requirement of this formula is written for. */
export const perOf = (f: RequirementFormula, p: Pick<Project, 'requirementIds'>): string => (!p.requirementIds || isOfPath(f) ? f.per
  : /^HLR-nnnn-0[89]0$/.test(f.id) ? 'message that carries the signal' : f.id.startsWith('LLR-nnnn-LRU-') ? `${f.per}, and message`
    : f.per.replace('message and bus the signal is on', 'frame that carries the signal').replace('message and bus', 'frame').replace('message, bus and', 'frame and'));

/** The formula a generated requirement was written from. */
export function formulaFor(r: SignalRequirement): RequirementFormula | undefined {
  const seq = r.id.slice(r.id.lastIndexOf('-') + 1);
  const middle = r.id.split('-').slice(2, -1).join('-');
  if (r.of?.path !== undefined) return PATH_FORMULAS.find((f) => f.id.endsWith(seq));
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
