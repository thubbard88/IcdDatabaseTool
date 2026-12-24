import type { CodeRange, Message, Project, Requirement, Signal } from '../model/types';
import { frameSignals } from './frames';
import { formProblems, isNumeric, nextSignalId, plainName, readNumber, signalOf as definitionOf, type SignalForm as DefinitionForm } from './newSignal';
import { usedIds } from './usedIds';
import { deviceById, list, messageById, publishersOf, realizationsOf, roleOf, signalById, subscribersOf } from './routing';

/**
 * The draft behind Signals, New signal: steps 1 and 2, the logical layer.
 *
 * A draft is what was typed and chosen, never an edit. Everything shown and
 * checked comes from a candidate project derived from the working copy and the
 * draft, so the two cannot drift apart and a changed working copy only needs
 * the draft to be derived again.
 *
 * Names, IDs and the rules for what is filled in are those of newSignal.ts. A
 * signal that is to be sent needs more of it filled in, which is added here.
 */

/** A reason a step is not finished. `field` is the control that mends it. */
export interface Problem {
  field?: string;
  text: string;
}

export { readNumber };
export type { EnumRow } from './newSignal';

/** The short form, with what else can be said about a signal. */
export interface SignalForm extends DefinitionForm {
  mode: 'new' | 'reuse';
  /** The catalogue signal, when one is reused. */
  reuse: string;
  bandwidthHz: string;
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
export const NEW_SUBSYSTEM = '+';

export interface Logical {
  /** Chosen once, when the draft is started. Never shown as final until applied. */
  ids: { signal: string; message: string };
  signal: SignalForm;
  message: MessageForm;
}

// ---------------------------------------------------------------------------
// IDs

/** Every ID that is or ever was in use, as far as the project remembers. */
function everUsed(p: Project): Set<string> {
  const out = new Set<string>();
  for (const d of [p, p.committed, ...p.baselines.flatMap((b) => (b.snapshot ? [b.snapshot] : []))]) {
    for (const xs of [d.signals, d.messages, d.subsystems, d.buses, d.realizations, d.deviceTypes ?? []]) for (const x of xs) out.add(x.id);
  }
  for (const h of p.history) for (const c of h.changes ?? []) if (c.path[1]) out.add(c.path[1]);
  for (const id of usedIds(p)) out.add(id);
  return out;
}

/** The next free ID of a kind, above every one ever used: IDs are never given out twice. */
export function freshId(p: Project, prefix: string, taken: string[] = []): string {
  if (prefix === 'ICD-SIG-') return nextSignalId(p);
  let top = 0;
  for (const id of [...everUsed(p), ...taken]) if (id.startsWith(prefix) && /^\d+$/.test(id.slice(prefix.length))) top = Math.max(top, Number(id.slice(prefix.length)));
  return prefix + String(top + 1).padStart(4, '0');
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
  mode: 'new', reuse: '', name: '', description: '', type: 'float', unit: '', min: '', max: '', resolution: '', update: 'periodic', rateHz: '', latencyMs: '',
  bandwidthHz: '', owner: '', requirements: '', positiveDirection: '', validWhen: '', staleMs: '', valueOnLoss: '', enumValues: [], trueMeaning: '', falseMeaning: '',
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
      ...(isNumeric(f.type) ? { bandwidthHz: readNumber(f.bandwidthHz), positiveDirection: t(f.positiveDirection) } : {}),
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
  if (f.update === 'periodic') needed('rateHz', 'the minimum update rate');

  const optional = (field: 'bandwidthHz' | 'staleMs', label: string, zero: boolean) => {
    const n = readNumber(f[field]);
    if (n === undefined) return;
    if (Number.isNaN(n)) add(field, `${f[field].trim()} is not a number.`);
    else if (n < 0 || (n === 0 && !zero)) add(field, `${label} ${zero ? 'cannot be negative' : 'must be above zero'}. Leave it blank if it is not known.`);
  };
  if (isNumeric(f.type)) optional('bandwidthHz', 'The bandwidth', true);
  optional('staleMs', 'The stale timeout', false);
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
  if (f.latencyMs.trim() === '') out.push('With no maximum latency, no delay or margin can be judged.');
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

/** The one publisher: of an existing message, the one it has. */
export function publisherOf(p: Project, d: Logical): string {
  const m = d.message.mode === 'existing' ? messageById(p, d.message.existing) : undefined;
  return (m && publishersOf(p, m)[0]) || d.message.publisher;
}

/** LRUs the draft names that the project does not have. */
export const provisional = (p: Project, d: Logical): string[] => [...new Set([publisherOf(p, d), ...allReceivers(p, d)])].filter((id) => id && !deviceById(p, id));

export interface Impact {
  /** Subscribe already, but were not chosen for this signal. */
  extra: string[];
  /** Would start to receive everything else in the message too. */
  added: string[];
  /** Names of the signals already in it. */
  carried: string[];
  evidence: string;
}

/** What adding the signal to an existing message does to others. Undefined when it does nothing. */
export function audienceImpact(p: Project, d: Logical): Impact | undefined {
  const m = d.message.mode === 'existing' ? messageById(p, d.message.existing) : undefined;
  if (!m) return undefined;
  const subs = subscribersOf(p, m);
  const extra = subs.filter((x) => !d.message.receivers.includes(x));
  const added = m.signalIds.length ? d.message.receivers.filter((x) => !subs.includes(x)) : [];
  if (!extra.length && !added.length) return undefined;
  return { extra, added, carried: m.signalIds.map((id) => signalById(p, id)?.name ?? id), evidence: JSON.stringify([m.id, extra, added, m.signalIds]) };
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
    const pubs = publishersOf(p, m);
    if (pubs.length > 1) add('existing', `${m.name} has ${pubs.length} publishers, ${list(pubs)}. Keep exactly one in Routing first.`);
  } else {
    const name = f.name.trim();
    if (!name) add('name', 'Give the message a name.');
    const twin = p.messages.find((x) => x.name.toLowerCase() === name.toLowerCase());
    if (name && twin) add('name', `${twin.name} already exists as ${twin.id}. Choose it instead, or use another name.`);
    if (messageById(p, d.ids.message)) add('name', `The ID ${d.ids.message} is taken now.`);
    if (!f.subsystem) add('subsystem', 'Choose a subsystem.');
    else if (f.subsystem === NEW_SUBSYSTEM) {
      if (!f.newSubsystem.trim()) add('newSubsystem', 'Name the new subsystem.');
      else if (p.subsystems.some((s) => s.name.toLowerCase() === f.newSubsystem.trim().toLowerCase())) add('newSubsystem', 'A subsystem with this name exists. Choose it from the list.');
    } else if (!p.subsystems.some((s) => s.id === f.subsystem)) add('subsystem', 'That subsystem is no longer in the project. Choose another.');
  }
  const publisher = publisherOf(p, d);
  const receivers = allReceivers(p, d);
  if (!publisher) add('publisher', 'Choose the LRU that publishes it.');
  if (!receivers.length) add('receivers', 'Choose at least one receiving LRU.');
  if (publisher && receivers.includes(publisher)) add('receivers', `${publisher} publishes the message, so it cannot also receive it.`);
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

/**
 * Writes down which signals each frame of a message carries, where that was
 * only implied. Without this, adding a signal to the message would add it to
 * every one-frame realization without giving it a field.
 */
export function explicitMembership(p: Project, messageId: string): Project {
  if (!realizationsOf(p, messageId, true).some((r) => r.frames.some((f) => !f.signalIds))) return p;
  return {
    ...p,
    realizations: p.realizations.map((r) => (r.messageId !== messageId ? r : {
      ...r,
      frames: r.frames.map((f) => {
        const { signalIds, ambiguous } = frameSignals(p, r, f);
        return f.signalIds || ambiguous ? f : { ...f, signalIds };
      }),
    })),
  };
}

function subsystemId(p: Project, name: string): string {
  const slug = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'subsystem';
  const taken = everUsed(p);
  let id = slug;
  for (let n = 2; taken.has(id); n++) id = `${slug}-${n}`;
  return id;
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
    if (!m.signalIds.includes(s.id)) next = { ...next, messages: next.messages.map((x) => (x === m ? { ...m, signalIds: [...m.signalIds, s.id] } : x)) };
  } else if (f.mode === 'new' && !messageById(p, id)) {
    let subsystem = f.subsystem;
    if (subsystem === NEW_SUBSYSTEM) {
      subsystem = subsystemId(p, f.newSubsystem);
      next = { ...next, subsystems: [...next.subsystems, { id: subsystem, name: f.newSubsystem.trim() }] };
    }
    const message: Message = { id, name: f.name.trim(), subsystemId: subsystem, ...given({ description: f.description.trim() }), signalIds: [s.id], requirements: readRequirements(f.requirements) };
    next = { ...next, messages: [...next.messages, message] };
  } else return next;
  const row = { ...next.roles[id] };
  const publisher = publisherOf(p, d);
  if (deviceById(p, publisher) && roleOf(p, id, publisher) !== 'P') row[publisher] = 'P';
  for (const r of allReceivers(p, d)) if (deviceById(p, r) && !row[r]) row[r] = 'S';
  return { ...next, roles: { ...next.roles, [id]: row } };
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
