import { emptyProject } from '../../../core/model/empty';
import type { DeviceType, Frame, Message, PortType, Project, Realization, Signal } from '../../../core/model/types';
import { asSignalDraft, type MessageDraft } from '../addMessage';
import { assignmentProblems, buildAssignment, encodingBasis, isBnr, type Assignment } from '../addSignalFrames';
import { forReading } from '../../../core/designEdits';
import { limitsText } from '../../../core/expected/limits';
import { messageProblems, NEW_SUBSYSTEM, subsystemId } from '../../../core/editMessage';
import { asBus, encodingProtocols } from '../../../core/eligibility';
import { carriersOf, expectsProblems, inputFor, isOnlyExpected, type Expects } from '../../../core/expected/carriers';
import { frameAddress, frameSignals, frameWord, placeOf } from '../../../core/frames';
import { edit } from '../../../core/instances/edit';
import { inTurn } from '../../../core/instances/sharedEdit';
import { nextLabel } from '../../../core/instances/labels';
import { addDefinition, addInterface, editDefinition, editInterface, reviseFrom } from '../../../core/instances/revisions';
import type { DefinitionContent, DefinitionRevision, Edited, Encoding, InstanceDesign, InterfaceOutput, NewId } from '../../../core/instances/types';
import { definitionRevision, interfaceRevision } from '../../../core/instances/values';
import { takeWaiting, waitingOf } from '../../../core/descriptions/waiting';
import { bracketed, formProblems, isNumeric, plainName, readNumber, signalOf, type Problems, type SignalForm } from '../../../core/newSignal';
import { addressesClash, addressNormal, packingStyle } from '../../../core/protocols';
import { signalById } from '../../../core/routing';

/**
 * Entering a word of a specification on a port of a description, with no bus (issue 307). One edit makes the signal, its
 * message, the packing and the output, so that one Undo takes all of it back. The word is judged and laid out by the
 * rules of Add Signal, in a project that exists only for that and is never stored.
 */

/** Where it is entered. Without a revision, the description says only its ports so far, and the edit begins the rest. */
export interface Place { type: DeviceType; port: PortType; revisionId?: string; /** Present where the unit expects it, and does not send it. */ expects?: Expects }
/** A signal that exists, or with an empty ID a new one. */
export interface SignalPick { id: string; form: SignalForm; /** Values of a new enumeration, as typed. */ values: string; /** The signal that is there already, where a word or frame is changed. */ was?: string }
/** A message that the description sends, or with an empty `output` a new one. */
export interface MessagePick { /** InterfaceOutput.id, or the revision of a message that waits for a description: see waiting.ts. */ output: string; name: string; subsystem: string; newSubsystem: string }
export interface WordDraft {
  label: string; rate: string; sdi: string; ssm: string;
  /** ARINC bit numbers, 11 to 29. */
  first: string; last: string;
  scale: string;
  signal: SignalPick;
  message: MessagePick;
  /** The other flags of a word that is changed, with their bits. */
  others?: { id: string; first: string; last: string }[];
}

/** Whether what goes through a port is sent in words, as ARINC 429 is. */
export const takesWords = (port: PortType): boolean => packingStyle(asBus(port.protocol)) === 'words';

/** The usual SDI of a word. Other meanings are typed in the same way. */
export const SDI_USUAL = ['00 = all receivers', '01 = unit 1', '10 = unit 2', '11 = unit 3'];
/** The usual SSM, the one for normal operation first. */
export const ssmUsual = (numeric: boolean): string[] => (numeric
  ? ['11 = normal operation', '00 = failure warning', '01 = no computed data', '10 = functional test']
  : ['00 = normal operation', '01 = no computed data', '10 = functional test', '11 = failure warning']);

/** Two bits that are typed alone, with what they usually mean. */
export function fullCode(part: 'sdi' | 'ssm', text: string, numeric: boolean): string {
  const bits = text.trim();
  if (!/^[01]{2}$/.test(bits)) return text;
  return (part === 'sdi' ? SDI_USUAL : ssmUsual(numeric)).find((x) => x.startsWith(`${bits} `)) ?? text;
}

/** A usual SSM of the word before, for a word of the other kind: the one with the same meaning, as its bits differ. One of its own has no such pair. */
export function keptSsm(text: string, was: boolean, numeric: boolean): string {
  if (was === numeric) return text;
  const meaning = ssmUsual(was).find((x) => x === text.trim())?.slice(2);
  return ssmUsual(numeric).find((x) => meaning && x.endsWith(meaning)) ?? '';
}

/** The word of the chosen message that has the typed label, which flags can join. */
export function joinedWord(d: InstanceDesign, place: Place, x: Pick<WordDraft, 'label' | 'message'>): Frame | undefined {
  const bus = benchBus(place.port);
  const output = carriersOf(d, place).find((o) => o.id === x.message.output);
  const message = output && definitionRevision(d, output.definition);
  if (!message || !x.label.trim()) return undefined;
  const label = addressNormal(bus, x.label);
  return message.encodings.filter((e) => output.encodings.includes(e.id)).flatMap((e) => e.frames).find((f) => addressesClash(bus, frameAddress(bus, f as Frame) ?? '', label)) as Frame | undefined;
}

/** "ADC1, ADC2" or "0 OFF, 1 ON": a value without a code follows the one before it. */
export function enumRows(text: string): SignalForm['enumValues'] {
  let next = 0;
  return text.split(/[,\n]/).map((x) => x.trim()).filter(Boolean).map((x) => {
    const [, code, name] = /^(\d+)\s*[=\s]\s*(.*)$/.exec(x) ?? [undefined, String(next), x];
    next = Number(code) + 1;
    return { value: code!, name: name!.trim(), meaning: '', reserved: false };
  });
}

/**
 * The signal as the draft has it. The rate and resolution of a new one are what the aircraft requires, as a person typed
 * them, and stay out of it when nobody did: those of the word are what the LRU sends, and never become a requirement.
 */
export function chosenSignal(p: Project, pick: SignalPick, scale: string, out: Problems, newId: NewId): Signal | undefined {
  const { id, form, values } = pick;
  if (id) {
    const s = signalById(p, id);
    if (!s || s.retiredBy) out.signal = 'Choose a signal that is in the project.';
    return s;
  }
  const numeric = isNumeric(form.type);
  const full: SignalForm = { ...form, update: 'periodic', enumValues: form.type === 'enum' ? enumRows(values) : [] };
  const wrong = formProblems(p, full);
  for (const [field, text] of Object.entries(wrong)) out[field.startsWith('enumValues') ? 'values' : field] ??= text;
  if (numeric && !form.min.trim() && !form.max.trim()) out.min ??= 'Enter the range: the minimum and the maximum.';
  if (form.type === 'enum' && !full.enumValues.length) out.values ??= 'Enter the values, such as ADC1, ADC2.';
  // The scale of the word is held to the same rules as a resolution, such as that it is not wider than the range.
  const step = numeric ? formProblems(p, { ...full, resolution: scale }).resolution : undefined;
  if (step) out.scale = step;
  // Refused or not, a signal is returned, so that what else is wrong with the word is told at the same time.
  return signalOf(full, newId('signal'));
}

/**
 * A new signal as the word is judged with it: without what the aircraft requires. A word that falls short of that is still
 * what the specification says, so it can be entered, and the shortfall is for Checks.
 */
export const unrequired = ({ rateHz: _rate, resolution: _resolution, ...rest }: Signal): Signal => rest;

/** Names of messages count once for each definition, however many LRUs send it, and also while none does. */
/** What is expected and what is sent may have one name: they are the two ends of one message. */
const byDefinition = (p: Project, d: InstanceDesign, expects: boolean): Project =>
  forReading(p, { messages: d.definitions.filter((x) => isOnlyExpected(d, x.revisions.at(-1)!.id) === expects).map((x) => { const r = x.revisions.at(-1)!; return { id: x.id, name: r.name, subsystemId: r.subsystemId, signalIds: r.signalIds, requirements: [] }; }) });

const onProtocol = (p: Project, m: DefinitionRevision, o: InterfaceOutput, protocol: string): Encoding[] =>
  m.encodings.filter((e) => o.encodings.includes(e.id) && encodingProtocols(p, m, e).includes(protocol));

const NEW = 'entry';

/** The port as a bus, for the rules that ask a bus: what they say then names the port. */
export const benchBus = (port: PortType) => ({ ...asBus(port.protocol), name: port.id });

/** A signal in a message, as the rules of Add Signal are asked about it. */
export const asMessage = (id: string, signalId: string) => asSignalDraft({
  id, name: '', description: '', requirements: '', subsystem: '', newSubsystem: '', signals: [], publisher: '', receivers: [], staged: [], routes: {}, later: [], plans: {},
} satisfies MessageDraft, signalId);

/** The message that is chosen or to be made, and its packing for the port. Undefined where nothing can be entered at all. */
export function messageOn(p: Project, d: InstanceDesign, place: Place, x: MessagePick, problems: Problems) {
  const r = place.revisionId ? interfaceRevision(d, place.revisionId) : undefined;
  if (r?.state === 'released') { problems.word = `${r.name} ${r.label} is released and cannot be changed. Make a new revision under Revisions.`; return undefined; }
  expectsProblems(d, place, problems);
  const output = carriersOf(d, place).find((o) => o.id === x.output);
  const message = output && definitionRevision(d, output.definition);
  if (x.output && !message) problems.message = `Choose a message that the unit ${place.expects ? 'expects' : 'sends'}.`;
  if (!x.output) {
    const wrong = messageProblems(byDefinition(p, d, !!place.expects), { name: x.name, description: '', subsystem: x.subsystem, newSubsystem: x.newSubsystem });
    if (wrong.name) {
      const waits = waitingOf(d).find((r) => plainName(r.name) === plainName(x.name));
      problems.messageName = waits ? `${waits.name} is in the project, and nobody sends it yet. Choose it under Message it belongs to.` : wrong.name;
    }
    if (wrong.subsystem) problems.subsystem = wrong.subsystem;
    if (wrong.newSubsystem) problems.newSubsystem = wrong.newSubsystem;
  }
  return { output, message, encoding: message && onProtocol(p, message, output!, place.port.protocol)[0] };
}

/** The project in which the word is judged: a bus named after the port, with every word that the unit sends through it. */
export function bench(p: Project, d: InstanceDesign, place: Place, x: { output: string; signals: Signal[]; name: string }) {
  const ids = x.signals.map((s) => s.id);
  const bus = benchBus(place.port);
  // Two inputs can expect one frame, each from a source of its own.
  const outputs = carriersOf(d, place).filter((o) => !place.expects || o.id === x.output);
  const messages: Message[] = [];
  const realizations: Realization[] = [];
  for (const o of outputs) {
    const m = definitionRevision(d, o.definition);
    if (!m || !(o.ports.includes(place.port.id) || o.id === x.output)) continue;
    messages.push({ id: o.id, name: m.name, subsystemId: m.subsystemId, signalIds: o.id === x.output ? [...new Set([...m.signalIds, ...ids])] : m.signalIds, requirements: [] });
    for (const e of onProtocol(p, m, o, place.port.protocol)) realizations.push({ id: `${o.id} ${e.id}`, messageId: o.id, bus: bus.name, title: '', frames: e.frames as Frame[] });
  }
  if (!x.output) messages.push({ id: NEW, name: x.name, subsystemId: '', signalIds: ids, requirements: [] });
  // Without what the aircraft requires: a word or frame that falls short of it is still what the specification says.
  const project = forReading({ ...emptyProject(), ...(p.busTypes ? { busTypes: p.busTypes } : {}), signals: [...p.signals.filter((s) => !ids.includes(s.id)), ...x.signals].map(unrequired), subsystems: p.subsystems, buses: [bus] }, { messages, realizations });
  return { project };
}

const FIELD: Record<string, string> = { label: 'label', rateHz: 'rate', accepted: 'rate', start: 'first', width: 'last', scale: 'scale', frameId: 'label' };
/** A field of the layout that the protocol has, with what the specification says of it. */
const said = (f: Frame, tag: string, bits: string, text: string): Frame => (!text.trim() || !f.layout ? f : {
  ...f, layout: { ...f.layout, fields: f.layout.fields.map((y) => (y.tag === tag ? { ...y, detail: `${bits} · ${text.trim().replace(/·/g, '-')}` } : y)) },
});

/** A frame that says nothing of its signals carries all of the message. That is written down before the list changes, or it would seem to carry the new one too. */
export const explicit = (x: DefinitionContent): DefinitionContent =>
  ({ ...x, encodings: x.encodings.map((e) => (e.frames.length === 1 && !e.frames[0].signalIds ? { ...e, frames: [{ ...e.frames[0], signalIds: [...x.signalIds] }] } : e)) });

export interface Entry {
  /** By field of the form. With any, nothing is made. */
  problems: Problems;
  result: Edited;
}

/** The entry into a message that waits for a description. The description takes the message first, in the same edit. */
export function afterTaking<T extends { message: MessagePick }, E extends Entry>(p: Project, d: InstanceDesign, place: Place, x: T, newId: NewId, enter: (d: InstanceDesign, place: Place, x: T) => E): E | undefined {
  const taken = x.message.output ? takeWaiting(p, d, place, x.message.output, newId) : undefined;
  if (!taken || taken.problems.length) return undefined;
  const problems: Problems = {};
  expectsProblems(d, place, problems);
  const got = enter(taken.design, taken.place, { ...x, message: { ...x.message, output: taken.carrier } });
  const all = { ...got.problems, ...problems };
  return { ...got, problems: all, result: Object.keys(all).length ? { ...got.result, design: d, problems: Object.values(all) } : got.result };
}

const FIRST_BIT = 'Enter the first data bit, 11 or above.';

export function enterWord(p: Project, d: InstanceDesign, place: Place, x: WordDraft, newId: NewId): Entry {
  const taken = afterTaking(p, d, place, x, newId, (...now) => enterWord(p, ...now, newId));
  if (taken) return taken;
  const problems: Problems = {};
  const bnr = isNumeric((x.signal.id ? signalById(p, x.signal.id)?.type : undefined) ?? x.signal.form.type);
  /** A word of this message with this label: flags can be added to it. */
  let word: Frame | undefined;
  const refused = (): Entry => {
    // Every empty box is told at once, also where the rules above stopped before it.
    if (!x.label.trim()) problems.label ??= 'Give the word a label.';
    if (!x.rate.trim() && !(word && !bnr)) problems.rate ??= 'Enter the transmit rate.';
    if (!x.first.trim()) problems.first ??= FIRST_BIT;
    if (bnr && !x.signal.id && !x.scale.trim()) problems.scale ??= 'Enter the scale.';
    return { problems, result: { design: d, problems: Object.values(problems), notes: [] } };
  };
  const on = messageOn(p, d, place, x.message, problems);
  if (!on) return refused();
  const { output, message, encoding } = on;

  const bus = benchBus(place.port);
  const label = x.label.trim() ? addressNormal(bus, x.label) : '';
  word = encoding?.frames.find((f) => label && addressesClash(bus, frameAddress(bus, f) ?? '', label)) as Frame | undefined;
  // A flag that joins a word is sent as often as the word is.
  const rate = word && !bnr ? String(word.rateHz) : x.rate.trim();
  const signal = chosenSignal(p, x.signal, x.scale, problems, newId);
  if (!signal) return refused();
  const { project } = bench(p, d, place, { output: message ? output!.id : '', signals: [signal], name: x.message.name.trim() || 'New message' });
  if (!label) problems.label = 'Give the word a label.';
  const placed = encoding?.frames.find((f) => placeOf(f.layout, signal.id));
  if (placed) problems.signal = `${signal.name} is in label ${frameAddress(bus, placed as Frame)?.replace(/^0/, '') ?? placed.id} of ${message!.name} already.`;
  if (word && !bnr) {
    const own = frameSignals(project, project.realizations.find((y) => y.id === `${output!.id} ${encoding!.id}`)!, word).signalIds;
    if (own.some((id) => isBnr(bus, signalById(project, id)))) problems.label = `Label ${x.label.trim()} carries a number, which has a word to itself.`;
    else if (x.rate.trim() && Number(x.rate) !== word.rateHz) problems.rate = `Label ${x.label.trim()} is sent at ${word.rateHz} Hz. Enter that rate, or leave it blank.`;
  }
  // The SDI is read back from its note, so it has to have the form in which it is read.
  if (word && !bnr) for (const part of ['sdi', 'ssm'] as const) if (x[part].trim()) problems[part] = `Label ${x.label.trim()} has its ${part.toUpperCase()} already. Leave this blank.`;
  const sdi = fullCode('sdi', x.sdi, bnr), ssm = fullCode('ssm', x.ssm, bnr);
  if (sdi.trim() && !/^[01]{2}\s*=\s*[^·]+$/.test(sdi.trim())) problems.sdi ??= 'Enter the two bits and what they mean, such as 01 = unit 1.';

  const first = readNumber(x.first);
  const last = bnr ? 28 : x.last.trim() ? readNumber(x.last) : first;
  if (first === undefined || !Number.isInteger(first)) problems.first ??= FIRST_BIT;
  if (!bnr && (last === undefined || !Number.isInteger(last) || (first !== undefined && last < first))) problems.last ??= 'Enter the last data bit, not before the first.';
  if (problems.first || problems.last) return refused();
  // A BNR value ends at bit 28 and has its sign in bit 29, so its width counts one more.
  const width = bnr ? 30 - first! : last! - first! + 1;
  const scale = bnr ? x.scale.trim() || (x.signal.id ? signal.resolution ?? '' : '') : '1';
  const a: Assignment = {
    bus: bus.name, realizationId: word ? `${output!.id} ${encoding!.id}` : NEW, frameId: word?.id ?? `${NEW}-F1`, newFrame: !word, label: x.label.trim(), address: '', rateHz: rate, payloadBytes: '4',
    raw: width <= 8 ? 'u8' : width <= 16 ? 'u16' : 'u32', start: String(first! - 1), width: String(width), scale, offset: '0', invalid: '', reserved: '', byteOrder: '', basis: encodingBasis(signal),
  };
  const draft = asMessage(message ? output!.id : NEW, signal.id);
  for (const { field, text } of assignmentProblems(project, draft, a)) {
    const key = field?.slice(bus.name.length + 1) ?? '';
    problems[key === 'width' && bnr ? 'first' : FIELD[key] ?? 'word'] ??= text;
  }
  const built = Object.keys(problems).length ? undefined : buildAssignment(project, draft, a)?.frame;
  if (!built) { if (!Object.keys(problems).length) problems.word = 'The word cannot be laid out from this.'; return refused(); }
  const frame: Frame = word ? { ...built, id: word.id } : said(said({ ...built, id: '' }, 'SDI', 'bits 9–10', sdi), 'SSM', 'bits 30–31', ssm);

  return { problems, result: apply(p, d, place, x.message, x.signal.id ? [] : [signal], [signal.id], frame, newId) };
}

/** The records, each step on what the one before left. */
export function apply(p: Project, d: InstanceDesign, place: Place, x: MessagePick, fresh: Signal[], signalIds: string[], frame: Frame, newId: NewId): Edited {
  const protocol = place.port.protocol;
  let subsystem = x.subsystem;
  let revisionId = place.revisionId;
  const steps: ((so: InstanceDesign) => Edited)[] = [];
  if (fresh.length) steps.push((so) => edit(so, (next) => { next.signals.push(...fresh); }));
  if (!revisionId) {
    steps.push((so) => {
      const next = addInterface(so, { name: place.type.name, typeIds: [place.type.id], outputs: [], inputs: [] }, '1.0', newId);
      revisionId = next.design.interfaces.at(-1)?.revisions[0].id;
      return next;
    });
  }
  if (!x.output) {
    if (subsystem === NEW_SUBSYSTEM) {
      subsystem = subsystemId(p, x.newSubsystem);
      steps.push((so) => edit(so, (next) => { next.subsystems.push({ id: subsystem, name: x.newSubsystem.trim() }); }));
    }
    let definition: DefinitionRevision;
    steps.push((so) => {
      const next = addDefinition(so, { name: x.name.trim(), subsystemId: subsystem, signalIds, requirements: [], encodings: [{ id: '', name: protocol, frames: [frame] }] }, '1.0', newId);
      definition = next.design.definitions.at(-1)!.revisions[0];
      return next;
    });
    steps.push((so) => editInterface(so, revisionId!, (y) => (place.expects ? { ...y, inputs: [...y.inputs, inputFor(place.expects, x.name.trim(), y.inputs, definition.id, place.port.id)] } : { ...y, outputs: [...y.outputs, { id: '', definition: definition.id, required: true, ports: [place.port.id], encodings: [definition.encodings[0].id], configurable: [] }] }), newId));
  } else steps.push((so) => extend(p, so, { ...place, revisionId: revisionId! }, x.output, place.port, signalIds, frame, newId));
  return inTurn(steps.map((step) => (so: InstanceDesign) => step(so)))(d, newId);
}

/** Puts the word into a message that the unit sends. A released revision of the message stays, and a new one is made. */
function extend(p: Project, d: InstanceDesign, place: Place & { revisionId: string }, outputId: string, port: PortType, signalIds: string[], frame: Frame, newId: NewId): Edited {
  const { revisionId } = place;
  const output = carriersOf(d, place).find((o) => o.id === outputId)!;
  const was = definitionRevision(d, output.definition)!;
  const encoding = onProtocol(p, was, output, port.protocol)[0];
  const change = (content: DefinitionContent): DefinitionContent => {
    const y = explicit(content);
    return {
      ...y, signalIds: [...new Set([...y.signalIds, ...signalIds])],
      encodings: encoding
        ? y.encodings.map((e) => (e.id !== encoding.id ? e : { ...e, frames: frame.id ? e.frames.map((f) => (f.id === frame.id ? frame : f)) : [...e.frames, frame] }))
        : [...y.encodings, { id: '', name: port.protocol, frames: [frame] }],
    };
  };
  let definition = was.id;
  const steps: ((so: InstanceDesign) => Edited)[] = [];
  if (was.state === 'released') {
    const owner = d.definitions.find((o) => o.revisions.some((y) => y.id === was.id))!;
    steps.push((so) => {
      const next = reviseFrom(so, was.id, nextLabel(owner.revisions, was.label), newId);
      definition = next.design.definitions.find((o) => o.id === owner.id)!.revisions.at(-1)!.id;
      return next;
    });
  }
  steps.push((so) => editDefinition(so, definition, change, newId));
  steps.push((so) => {
    const added = definitionRevision(so, definition)!.encodings.filter((e) => !was.encodings.some((o) => o.id === e.id)).map((e) => e.id);
    const next: InterfaceOutput = { ...output, definition, encodings: [...output.encodings, ...added], ports: [...new Set([...output.ports, port.id])] };
    if (next.definition === output.definition && !added.length && next.ports.length === output.ports.length) return { design: so, problems: [], notes: [] };
    if (place.expects) return editInterface(so, revisionId, (y) => ({ ...y, inputs: y.inputs.map((i) => (i.id === outputId ? { ...i, accepts: i.accepts.map((a) => (a === was.id ? definition : a)), ports: next.ports } : i)) }), newId);
    return editInterface(so, revisionId, (y) => ({ ...y, outputs: y.outputs.map((o) => (o.id === outputId ? next : o)) }), newId);
  });
  return inTurn(steps.map((step) => (so: InstanceDesign) => step(so)))(d, newId);
}

/** The edit that the form asks for. */
export const wordEdit = (p: Project, place: Place, x: WordDraft) => (d: InstanceDesign, newId: NewId): Edited => enterWord(p, d, place, x, newId).result;

/** What an edit adds, read from the design before and after it, so that the list cannot say other than what is applied. */
export function created(before: InstanceDesign, after: InstanceDesign): string[] {
  const out: string[] = [];
  const fresh = <T extends { id: string }>(a: T[] | undefined, b: T[] | undefined) => (b ?? []).filter((y) => !(a ?? []).some((o) => o.id === y.id));
  const signalName = (id: string) => after.signals.find((s) => s.id === id)?.name ?? bracketed(id);
  for (const s of fresh(before.signals, after.signals)) out.push(`the signal ${s.name}`);
  for (const s of fresh(before.subsystems, after.subsystems)) out.push(`the subsystem ${s.name}`);
  const oldInterfaces = before.interfaces.flatMap((i) => i.revisions);
  const interfaces = after.interfaces.flatMap((i) => i.revisions);
  for (const i of fresh(oldInterfaces, interfaces)) out.push(`revision ${i.label} of the specification ${i.name}`);
  for (const def of after.definitions) {
    const old = before.definitions.find((y) => y.id === def.id);
    const now = def.revisions.at(-1)!;
    const was = old?.revisions.at(-1);
    if (!was) out.push(`the message ${now.name}`);
    else if (was.id !== now.id) out.push(`revision ${now.label} of the message ${now.name}, as revision ${was.label} is released`);
    for (const id of was ? now.signalIds.filter((y) => !was.signalIds.includes(y)) : []) out.push(`${signalName(id)} among the signals of ${now.name}`);
    for (const e of now.encodings) {
      const had = was?.encodings.find((y) => y.id === e.id);
      if (!had) out.push(`the ${e.name ?? e.id} packing of ${now.name}`);
      for (const f of e.frames) {
        const g = had?.frames.find((y) => y.id === f.id);
        const unit = frameWord(asBus(e.name ?? ''));
        const word = unit === 'word' ? `label ${f.label ?? f.address ?? f.id}` : f.address ?? f.label ?? f.id;
        if (!g) out.push(`the ${unit} ${word} of ${now.name}, at ${f.rateHz} Hz`);
        else for (const id of (f.signalIds ?? []).filter((y) => !(g.signalIds ?? was!.signalIds).includes(y))) out.push(`${signalName(id)} in the ${unit} ${word}`);
      }
    }
  }
  for (const i of interfaces) {
    const old = oldInterfaces.find((y) => y.id === i.id);
    for (const o of i.outputs) {
      const had = old?.outputs.find((y) => y.id === o.id);
      const name = definitionRevision(after, o.definition)?.name ?? o.definition;
      const ports = o.ports.filter((y) => !had?.ports.includes(y));
      if (ports.length) out.push(`${name} as sent through ${ports.join(' and ')}`);
    }
  }
  for (const i of interfaces) {
    const old = oldInterfaces.find((y) => y.id === i.id);
    for (const x of i.inputs) if (!old?.inputs.some((y) => y.id === x.id)) out.push(`the need ${x.name} at ${x.ports.join(' and ')}, ${x.required ? 'required' : 'optional'}${[limitsText(after.signals, x)].filter(Boolean).map((t) => `, ${t}`).join('')}`);
  }
  for (const m of fresh(before.messages, after.messages)) {
    const device = after.devices.find((y) => y.id === m.publisher);
    out.push(`${definitionRevision(after, m.definition)?.name ?? m.id} as a message of ${device?.name ?? m.publisher ?? 'no LRU'}, on no bus`);
  }
  return out;
}
