import type { CodeRange, Message, Project, Requirement, Signal } from '../../core/model/types';
import { nameAdvice } from '../../core/codeNames';
import { addDefinition, connect, editDefinition } from '../../core/designEdits';
import { NEW_SUBSYSTEM, explicitMembership, subsystemId } from '../../core/editMessage';
import type { Problem } from './guided/steps';
import { formProblems, isNumeric, plainName, readNumber, signalOf as definitionOf, type SignalForm as DefinitionForm } from '../../core/newSignal';
import { idSource, type NumberedKind } from '../../core/usedIds';
import { sharedIn, type SharedMessage } from '../../core/sharedMessage';
import { deviceById, messageById, publishersOf, severalPublishers, signalById, subscribersOf } from '../../core/routing';

/**
 * The draft behind Signals, Add signal: steps 1 and 2, the logical layer.
 *
 * A draft is what was typed and chosen, never an edit. Everything shown and
 * checked comes from a candidate project derived from the working copy and the
 * draft, so the two cannot drift apart and a changed working copy only needs
 * the draft to be derived again.
 *
 * Names, IDs and the rules for what is filled in are those of newSignal.ts. A
 * signal that is to be sent needs more of it filled in, which is added here.
 */

export type { Problem };
export { readNumber };
export type { EnumRow } from '../../core/newSignal';

/** The short form, with what else can be said about a signal. */
export interface SignalForm extends DefinitionForm {
  mode: 'new' | 'reuse';
  /** The catalogue signal, when one is reused. */
  reuse: string;
  owner: string;
  requirements: string;
  positiveDirection: string;
  validWhen: string;
  staleMs: string;
  valueOnLoss: string;
  trueMeaning: string;
  falseMeaning: string;
}

export interface MessageForm {
  mode: '' | 'existing' | 'new';
  /** The message chosen, when it exists already. */
  existing: string;
  name: string;
  description: string;
  requirements: string;
  /** Subsystem.id, or NEW_SUBSYSTEM. */
  subsystem: string;
  newSubsystem: string;
  /** Device IDs. One that is not in the project yet has to be installed in step 3. */
  publisher: string;
  receivers: string[];
  /** Impact.evidence as it stood when the effect on an existing message was accepted. */
  accepted?: string;
}
export { NEW_SUBSYSTEM };

export interface Logical {
  /** Chosen once, when the draft is started. Never shown as final until applied. */
  ids: { signal: string; message: string };
  signal: SignalForm;
  message: MessageForm;
}

// ---------------------------------------------------------------------------
// IDs

/** The next ID of a kind from the shared source, passing over those this draft has given out itself. */
export function freshId(p: Project, kind: NumberedKind, taken: string[] = []): string {
  const next = idSource(p, kind);
  let id = next();
  while (taken.includes(id)) id = next();
  return id;
}

// ---------------------------------------------------------------------------
// Reading what was typed

/** "AD-REQ-018 Probe heater monitoring", one to a line. */
export const readRequirements = (text: string): Requirement[] =>
  text.split('\n').map((x) => x.trim()).filter(Boolean).map((line) => {
    const [, id, title] = /^(\S+?):?(?:\s+(.*))?$/.exec(line)!;
    return { id, title: title ?? '' };
  });

export const emptySignal = (): SignalForm => ({
  mode: 'new', reuse: '', name: '', description: '', type: 'float', unit: '', min: '', max: '', resolution: '', accuracy: '', update: 'periodic', rateHz: '', latencyMs: '', endToEndMs: '',
  bandwidthHz: '', maxRate: '', owner: '', requirements: '', positiveDirection: '', validWhen: '', staleMs: '', valueOnLoss: '', enumValues: [], trueMeaning: '', falseMeaning: '',
});
export const emptyMessage = (): MessageForm => ({ mode: '', existing: '', name: '', description: '', requirements: '', subsystem: '', newSubsystem: '', publisher: '', receivers: [] });

/** Blank is left out, so that not stated is never stored as an empty text or a zero. */
function given<T extends object>(x: T): T {
  return Object.fromEntries(Object.entries(x).filter(([, v]) => v !== undefined && v !== '' && !(typeof v === 'number' && Number.isNaN(v)) && !(Array.isArray(v) && !v.length))) as T;
}

/** The signal as it would be stored. */
export function signalOf(p: Project, d: Logical): Signal | undefined {
  const f = d.signal;
  if (f.mode === 'reuse') return signalById(p, f.reuse);
  const t = (s: string) => s.trim();
  return {
    ...definitionOf(f, d.ids.signal),
    ...given({
      ...(isNumeric(f.type) ? { positiveDirection: t(f.positiveDirection) } : {}),
      enumValues: f.type === 'bool' ? [{ value: 0, name: 'false', meaning: t(f.falseMeaning) }, { value: 1, name: 'true', meaning: t(f.trueMeaning) }] : undefined,
      owner: t(f.owner), requirements: readRequirements(f.requirements), validWhen: t(f.validWhen),
      staleAfter: readNumber(f.staleMs) === undefined ? '' : `${readNumber(f.staleMs)} ms`, valueOnLoss: t(f.valueOnLoss),
    }),
  };
}

export interface Lookalike {
  signal: Signal;
  /** The same name, not just a similar one. */
  same: boolean;
}

/** Catalogue signals that may already be what is being defined. */
export function lookalikes(p: Project, name: string): Lookalike[] {
  const mine = plainName(name);
  if (mine.length < 3) return [];
  const words = mine.split(' ').filter((w) => w.length > 2);
  return p.signals.flatMap((signal): Lookalike[] => {
    const other = plainName(signal.name);
    if (other === mine) return [{ signal, same: true }];
    const shared = words.filter((w) => other.split(' ').includes(w)).length;
    return other.includes(mine) || mine.includes(other) || (shared && shared >= Math.ceil(words.length * 0.6)) ? [{ signal, same: false }] : [];
  }).sort((a, b) => Number(b.same) - Number(a.same));
}

/** How many different values have to be told apart on the wire. */
export function valueCount(s: Signal | undefined): { count: number; text: string } | undefined {
  if (!s) return undefined;
  if (s.type === 'bool') return { count: 2, text: 'False and true.' };
  if (s.type === 'enum') {
    const n = (s.enumValues ?? []).filter((v) => !v.reserved).length;
    return n ? { count: n, text: `${n === 1 ? 'One named value' : `${n} named values`}, not counting reserved ones.` } : undefined;
  }
  const step = Number(s.resolution);
  if (s.min === undefined || s.max === undefined || !(step > 0) || !(s.max > s.min)) return undefined;
  const count = Math.floor(Math.round(((s.max - s.min) / step) * 1e6) / 1e6) + 1;
  const unit = s.unit ? ' ' + s.unit : '';
  return { count, text: `${s.min} to ${s.max}${unit} in steps of ${step}${unit}.` };
}

export function signalProblems(p: Project, d: Logical): Problem[] {
  const f = d.signal;
  const out: Problem[] = [];
  const add = (field: keyof SignalForm, text: string) => void out.push({ field, text });
  if (f.mode === 'reuse') {
    const s = signalById(p, f.reuse);
    if (!f.reuse) add('reuse', 'Choose a signal from the catalogue.');
    else if (!s) add('reuse', `${f.reuse} is no longer in the catalogue. Choose another signal.`);
    else if (s.retiredBy) add('reuse', `${s.id} is retired and replaced by ${s.retiredBy}. Use ${s.retiredBy} instead.`);
    return out;
  }
  if (signalById(p, d.ids.signal)) add('name', `The ID ${d.ids.signal} is taken now.`);
  for (const [field, text] of Object.entries(formProblems(p, f))) out.push({ field, text });

  // What a definition may leave open until later, a signal about to get a field may not.
  const needed = (field: 'min' | 'max' | 'resolution' | 'rateHz', label: string) => {
    if (!f[field].trim() && !out.some((x) => x.field === field)) add(field, `Enter ${label}.`);
  };
  if (isNumeric(f.type)) { needed('min', 'the lowest value'); needed('max', 'the highest value'); needed('resolution', 'the resolution'); }
  if (f.type === 'enum' && !f.enumValues.length) add('enumValues', 'Add at least one value.');
  if (f.type === 'bool') {
    if (!f.falseMeaning.trim()) add('falseMeaning', 'Say what false means.');
    if (!f.trueMeaning.trim()) add('trueMeaning', 'Say what true means.');
  }
  if (f.update === 'periodic') needed('rateHz', 'the required rate');

  const stale = readNumber(f.staleMs);
  if (Number.isNaN(stale)) add('staleMs', `${f.staleMs.trim()} is not a number.`);
  else if (stale !== undefined && stale <= 0) add('staleMs', 'The stale timeout must be above zero. Leave it blank if it is not known.');
  const refs = readRequirements(f.requirements).map((r) => r.id);
  if (new Set(refs).size < refs.length) add('requirements', 'A requirement is listed twice.');
  return out;
}

/** Worth knowing, but no reason to stop. */
export function signalNotes(p: Project, d: Logical): string[] {
  const f = d.signal;
  if (f.mode === 'reuse') return [];
  const out: string[] = [];
  if (isNumeric(f.type)) {
    const [min, max, step] = [f.min, f.max, f.resolution].map(readNumber);
    if (min !== undefined && max !== undefined && step! > 0) {
      const n = (max - min) / step!;
      if (n > 0 && Math.abs(n - Math.round(n)) > 1e-6) out.push('The range is not a whole number of steps, so the highest value cannot be sent exactly from the lowest one.');
    }
  }
  if (f.latencyMs.trim() === '') out.push(f.endToEndMs.trim() ? 'The end-to-end delay stays incomplete without the specified delay.' : 'Without a specified delay, the delay to a receiver is not worked out.');
  return out;
}

// ---------------------------------------------------------------------------
// The message

export const messageIdOf = (d: Logical) => (d.message.mode === 'existing' ? d.message.existing : d.ids.message);
export const signalIdOf = (d: Logical) => (d.signal.mode === 'reuse' ? d.signal.reuse : d.ids.signal);

/** Everyone who will receive the signal: those chosen and, on an existing message, those who subscribe already. */
export function allReceivers(p: Project, d: Logical): string[] {
  const m = d.message.mode === 'existing' ? messageById(p, d.message.existing) : undefined;
  return [...new Set([...(m ? subscribersOf(p, m) : []), ...d.message.receivers])];
}

/** Everyone who publishes the message: those of an existing one, or else the one chosen. */
export function draftPublishers(p: Project, d: Logical): string[] {
  const m = d.message.mode === 'existing' ? messageById(p, d.message.existing) : undefined;
  const pubs = m ? publishersOf(p, m) : [];
  return pubs.length ? pubs : d.message.publisher ? [d.message.publisher] : [];
}
/** The one publisher. '' when there is none, and also when there are several: step 2 then asks for exactly one. */
export function publisherOf(p: Project, d: Logical): string {
  const pubs = draftPublishers(p, d);
  return pubs.length === 1 ? pubs[0] : '';
}

/** LRUs the draft names that the project does not have. */
export const provisional = (p: Project, d: Logical): string[] => [...new Set([...draftPublishers(p, d), ...allReceivers(p, d)])].filter((id) => !deviceById(p, id));

export interface Impact {
  /** Subscribe already, but were not chosen for this signal. */
  extra: string[];
  /** Would start to receive everything else in the message too. */
  added: string[];
  /** Names of the signals already in it. */
  carried: string[];
  evidence: string;
  /** Set where other LRUs send the same definition, so that the signal is added to their messages too. */
  shared?: SharedMessage;
}

/** Why no signal can be added to a message whose definition is released. */
export function releasedProblem(p: Project, messageId: string): string | undefined {
  const x = sharedIn(p, messageId);
  return x?.released ? `${x.name} is released, so no signal can be added to it. Make a new revision of the definition first, or create a separate message.` : undefined;
}

/** What adding the signal to an existing message does to others. Undefined when it does nothing. */
export function audienceImpact(p: Project, d: Logical): Impact | undefined {
  const m = d.message.mode === 'existing' ? messageById(p, d.message.existing) : undefined;
  if (!m) return undefined;
  const subs = subscribersOf(p, m);
  const extra = subs.filter((x) => !d.message.receivers.includes(x));
  const added = m.signalIds.length ? d.message.receivers.filter((x) => !subs.includes(x)) : [];
  const shared = sharedIn(p, m.id);
  const others = shared && !shared.released && shared.senders.length > 1 ? shared : undefined;
  if (!extra.length && !added.length && !others) return undefined;
  return { ...(others ? { shared: others } : {}), extra, added, carried: m.signalIds.map((id) => signalById(p, id)?.name ?? id), evidence: JSON.stringify([m.id, extra, added, m.signalIds, ...(others ? [others.uses] : [])]) };
}

/** What is wrong with the name and the subsystem of a new message. */
export function newMessageProblems(p: Project, f: Pick<MessageForm, 'name' | 'subsystem' | 'newSubsystem'>, id: string): Problem[] {
  const out: Problem[] = [];
  const add = (field: keyof MessageForm, text: string) => void out.push({ field, text });
  const name = f.name.trim();
  if (!name) add('name', 'Give the message a name.');
  const twin = p.messages.find((x) => plainName(x.name) === plainName(name));
  if (name && twin) add('name', `${twin.name} already exists as ${twin.id}. Choose it instead, or use another name.`);
  const bad = name && !twin && nameAdvice(name);
  if (bad) add('name', bad);
  if (messageById(p, id)) add('name', `The ID ${id} is taken now.`);
  if (!f.subsystem) add('subsystem', 'Choose a subsystem.');
  else if (f.subsystem === NEW_SUBSYSTEM) {
    if (!f.newSubsystem.trim()) add('newSubsystem', 'Name the new subsystem.');
    else if (p.subsystems.some((s) => plainName(s.name) === plainName(f.newSubsystem))) add('newSubsystem', 'A subsystem with this name exists. Choose it from the list.');
  } else if (!p.subsystems.some((s) => s.id === f.subsystem)) add('subsystem', 'That subsystem is no longer in the project. Choose another.');
  return out;
}

export function messageProblems(p: Project, d: Logical): Problem[] {
  const f = d.message;
  const out: Problem[] = [];
  const add = (field: keyof MessageForm, text: string) => void out.push({ field, text });
  if (!f.mode) return [{ field: 'mode', text: 'Choose a message, or create one.' }];
  const m = f.mode === 'existing' ? messageById(p, f.existing) : undefined;
  if (f.mode === 'existing') {
    if (!m) return [{ field: 'existing', text: f.existing ? `${f.existing} is no longer in this project. Choose another message.` : 'Choose a message.' }];
    if (m.signalIds.includes(signalIdOf(d))) add('existing', `${m.name} already contains this signal. Assign its frames from Messages, or choose another message.`);
    const fixed = releasedProblem(p, m.id);
    if (fixed) add('existing', fixed);
    const several = severalPublishers(p, m);
    if (several) add('existing', several);
  } else {
    out.push(...newMessageProblems(p, f, d.ids.message));
  }
  const publishers = draftPublishers(p, d);
  const receivers = allReceivers(p, d);
  if (!publishers.length) add('publisher', 'Choose the LRU that publishes it.');
  if (!receivers.length) add('receivers', 'Choose at least one receiving LRU.');
  for (const publisher of publishers.filter((x) => receivers.includes(x))) add('receivers', `${publisher} publishes the message, so it cannot also receive it.`);
  const impact = audienceImpact(p, d);
  if (impact && f.accepted !== impact.evidence) add('accepted', 'Confirm the effect on the LRUs and signals already in this message, or create a separate message.');
  return out;
}

/** Why an LRU cannot be named before it exists, or undefined when it can. */
export function provisionalProblem(p: Project, d: Logical, id: string): string | undefined {
  const name = id.trim();
  if (!name) return 'Enter the short name of the LRU, for example FCC-B.';
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(name)) return 'Use letters, digits, hyphens and underscores only.';
  const known = [...p.devices.map((x) => x.id), ...provisional(p, d)].find((x) => x.toLowerCase() === name.toLowerCase());
  return known ? `${known} is already in the list.` : undefined;
}

/** The project with the signal, its message and their roles in it. An LRU that does not exist gets no role. */
export function withLogical(p: Project, d: Logical): Project {
  const s = signalOf(p, d);
  if (!s) return p;
  let next: Project = d.signal.mode === 'reuse' || signalById(p, s.id) ? p : { ...p, signals: [...p.signals, s] };
  const f = d.message;
  const id = messageIdOf(d);
  if (f.mode === 'existing') {
    const m = messageById(p, id);
    if (!m) return next;
    next = explicitMembership(next, id);
    if (!m.signalIds.includes(s.id)) next = editDefinition(next, m, (x) => ({ ...x, signalIds: [...x.signalIds, s.id] }));
  } else if (f.mode === 'new' && !messageById(p, id)) {
    let subsystem = f.subsystem;
    if (subsystem === NEW_SUBSYSTEM) {
      subsystem = subsystemId(p, f.newSubsystem);
      next = { ...next, subsystems: [...next.subsystems, { id: subsystem, name: f.newSubsystem.trim() }] };
    }
    const message: Message = { id, name: f.name.trim(), subsystemId: subsystem, ...given({ description: f.description.trim() }), signalIds: [s.id], requirements: readRequirements(f.requirements) };
    next = addDefinition(next, message);
  } else return next;
  const publisher = publisherOf(p, d);
  return connect(next, id, deviceById(p, publisher) && publisher, allReceivers(p, d).filter((r) => deviceById(p, r)));
}

/** "251-254, 255" as ranges. Undefined when any part cannot be read. */
export function readCodes(text: string): CodeRange[] | undefined {
  const out: CodeRange[] = [];
  const one = String.raw`-?(?:0[xX][0-9a-fA-F]+|\d+)`;
  for (const part of text.split(/[,;]/).map((x) => x.trim().replace(/^−/, '-')).filter(Boolean)) {
    const m = new RegExp(`^(${one})(?:\\s*(?:-|–|to)\\s*(${one}))?$`).exec(part);
    if (!m) return undefined;
    const [from, to] = [m[1], m[2] ?? m[1]].map((x) => (x.startsWith('-') ? -Number(x.slice(1)) : Number(x)));
    if (to < from) return undefined;
    out.push({ from, to });
  }
  return out;
}
