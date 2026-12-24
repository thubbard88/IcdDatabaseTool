import type { CodeRange, EnumValue, Message, Project, Requirement, Signal } from '../model/types';
import { frameSignals } from './frames';
import { deviceById, list, messageById, publishersOf, realizationsOf, roleOf, signalById, subscribersOf } from './routing';

/**
 * The draft behind Signals, New signal: steps 1 and 2, the logical layer.
 *
 * A draft is what was typed and chosen, never an edit. Everything shown and
 * checked comes from a candidate project derived from the working copy and the
 * draft, so the two cannot drift apart and a changed working copy only needs
 * the draft to be derived again.
 */

/** A reason a step is not finished. `field` is the control that mends it. */
export interface Problem {
  field?: string;
  text: string;
}

export interface EnumRow {
  value: string;
  name: string;
  meaning: string;
  reserved: boolean;
}

/** Numbers are kept as typed, so that nothing typed is lost and blank stays different from zero. */
export interface SignalForm {
  mode: 'new' | 'reuse';
  /** The catalogue signal, when one is reused. */
  reuse: string;
  name: string;
  description: string;
  type: Signal['type'];
  unit: string;
  min: string;
  max: string;
  resolution: string;
  update: 'periodic' | 'change';
  rateHz: string;
  latencyMs: string;
  bandwidthHz: string;
  owner: string;
  requirements: string;
  positiveDirection: string;
  validWhen: string;
  staleMs: string;
  valueOnLoss: string;
  enumValues: EnumRow[];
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
  return out;
}

/** The next free ID of a kind, above every one ever used: IDs are never given out twice. */
export function freshId(p: Project, prefix: string, taken: string[] = []): string {
  let top = 0;
  for (const id of [...everUsed(p), ...taken]) if (id.startsWith(prefix) && /^\d+$/.test(id.slice(prefix.length))) top = Math.max(top, Number(id.slice(prefix.length)));
  return prefix + String(top + 1).padStart(4, '0');
}

// ---------------------------------------------------------------------------
// Reading what was typed

/** A number, undefined when blank, NaN when it cannot be read. */
export function readNumber(text: string): number | undefined {
  const t = text.trim().replace(/^−/, '-');
  if (!t) return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
}

/** "AD-REQ-018 Probe heater monitoring", one to a line. */
export const readRequirements = (text: string): Requirement[] =>
  text.split('\n').map((x) => x.trim()).filter(Boolean).map((line) => {
    const [, id, title] = /^(\S+?):?(?:\s+(.*))?$/.exec(line)!;
    return { id, title: title ?? '' };
  });

/** Names that differ only in case, spacing or the brackets of a placeholder are the same name. */
const plain = (name: string) => name.trim().replace(/^\[|\]$/g, '').replace(/[\s_]+/g, ' ').toLowerCase();

export const emptySignal = (): SignalForm => ({
  mode: 'new', reuse: '', name: '', description: '', type: 'float', unit: '', min: '', max: '', resolution: '', update: 'periodic', rateHz: '', latencyMs: '',
  bandwidthHz: '', owner: '', requirements: '', positiveDirection: '', validWhen: '', staleMs: '', valueOnLoss: '', enumValues: [], trueMeaning: '', falseMeaning: '',
});
export const emptyMessage = (): MessageForm => ({ mode: '', existing: '', name: '', description: '', requirements: '', subsystem: '', newSubsystem: '', publisher: '', receivers: [] });

const isNumeric = (t: Signal['type']) => t === 'float' || t === 'uint';

/** Blank is left out, so that not stated is never stored as an empty text or a zero. */
function given<T extends object>(x: T): T {
  return Object.fromEntries(Object.entries(x).filter(([, v]) => v !== undefined && v !== '' && !(typeof v === 'number' && Number.isNaN(v)) && !(Array.isArray(v) && !v.length))) as T;
}

/** The signal as it would be stored. */
export function signalOf(p: Project, d: Logical): Signal | undefined {
  const f = d.signal;
  if (f.mode === 'reuse') return signalById(p, f.reuse);
  const t = (s: string) => s.trim();
  const base = { id: d.ids.signal, name: t(f.name), type: f.type };
  const values: EnumValue[] = f.type === 'enum'
    ? f.enumValues.map((v) => ({ value: readNumber(v.value) ?? NaN, name: t(v.name), meaning: t(v.meaning), ...(v.reserved ? { reserved: true } : {}) }))
    : f.type === 'bool' ? [{ value: 0, name: 'false', meaning: t(f.falseMeaning) }, { value: 1, name: 'true', meaning: t(f.trueMeaning) }] : [];
  return {
    ...base,
    ...given({
      description: t(f.description),
      unit: isNumeric(f.type) ? t(f.unit) : '',
      range: isNumeric(f.type) ? (t(f.min) && t(f.max) ? `${t(f.min).replace(/^-/, '−')} to ${t(f.max).replace(/^-/, '−')}` : '') : f.type === 'bool' ? 'false, true' : values.filter((v) => !v.reserved).map((v) => v.name).join(', '),
      ...(isNumeric(f.type) ? { resolution: t(f.resolution), min: readNumber(f.min), max: readNumber(f.max), bandwidthHz: readNumber(f.bandwidthHz), positiveDirection: t(f.positiveDirection) } : {}),
      // A signal sent on change has no period, so none is made up for it.
      ...(f.update === 'change' ? { onChange: true } : { rateHz: readNumber(f.rateHz) }),
      latencyMs: readNumber(f.latencyMs), enumValues: values, owner: t(f.owner), requirements: readRequirements(f.requirements), validWhen: t(f.validWhen),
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
  const mine = plain(name);
  if (mine.length < 3) return [];
  const words = mine.split(' ').filter((w) => w.length > 2);
  return p.signals.flatMap((signal): Lookalike[] => {
    const other = plain(signal.name);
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
  if (!f.name.trim()) add('name', 'Give the signal a name.');
  const twin = p.signals.find((s) => !s.retiredBy && plain(s.name) === plain(f.name));
  if (f.name.trim() && twin) add('name', `${twin.name} already exists as ${twin.id}. Reuse it, or choose another name.`);
  if (signalById(p, d.ids.signal)) add('name', `The ID ${d.ids.signal} is taken now.`);

  const number = (field: 'min' | 'max' | 'resolution' | 'rateHz' | 'latencyMs' | 'bandwidthHz' | 'staleMs', label: string, need: 'needed' | 'optional', above: 'any' | 'zero' | 'positive') => {
    const n = readNumber(f[field]);
    if (n === undefined) { if (need === 'needed') add(field, `Enter ${label}.`); return undefined; }
    if (Number.isNaN(n)) { add(field, `${f[field].trim()} is not a number. Enter ${label}.`); return undefined; }
    if (above === 'positive' && !(n > 0)) { add(field, `${label[0].toUpperCase() + label.slice(1)} must be above zero.${need === 'optional' ? ' Leave it blank if there is none.' : ''}`); return undefined; }
    if (above === 'zero' && n < 0) { add(field, `${label[0].toUpperCase() + label.slice(1)} cannot be negative.`); return undefined; }
    return n;
  };
  if (isNumeric(f.type)) {
    const min = number('min', 'the lowest value', 'needed', 'any');
    const max = number('max', 'the highest value', 'needed', 'any');
    const step = number('resolution', 'the resolution', 'needed', 'positive');
    if (min !== undefined && max !== undefined && !(max > min)) add('max', `The highest value, ${max}, must be above the lowest, ${min}.`);
    else if (min !== undefined && max !== undefined && step !== undefined && step > max - min) add('resolution', `A step of ${step} is wider than the whole range.`);
    if (f.type === 'uint') {
      if (min !== undefined && min < 0) add('min', 'An unsigned integer cannot be negative. Choose Float for a signed quantity.');
      for (const [field, n] of [['min', min], ['max', max], ['resolution', step]] as const) if (n !== undefined && !Number.isInteger(n)) add(field, 'An unsigned integer takes whole numbers only.');
    }
    number('bandwidthHz', 'the bandwidth', 'optional', 'zero');
  }
  if (f.type === 'enum') {
    const codes = f.enumValues.map((v) => readNumber(v.value));
    if (!f.enumValues.some((v) => !v.reserved)) add('enumValues', 'Add at least one value that is not reserved.');
    if (codes.some((c) => c === undefined || !Number.isInteger(c))) add('enumValues', 'Give every value a whole number as its code.');
    const twice = [...new Set(codes.filter((c, i) => c !== undefined && !Number.isNaN(c) && codes.indexOf(c) !== i))];
    if (twice.length) add('enumValues', `Code ${twice.join(', ')} is used more than once.`);
    const names = f.enumValues.map((v) => v.name.trim().toLowerCase());
    if (names.some((n) => !n)) add('enumValues', 'Name every value.');
    else if (new Set(names).size < names.length) add('enumValues', 'Two values have the same name.');
  }
  if (f.type === 'bool') {
    if (!f.falseMeaning.trim()) add('falseMeaning', 'Say what false means.');
    if (!f.trueMeaning.trim()) add('trueMeaning', 'Say what true means.');
  }
  if (f.update === 'periodic') number('rateHz', 'the minimum update rate', 'needed', 'positive');
  number('latencyMs', 'the maximum latency', 'optional', 'positive');
  number('staleMs', 'the stale timeout', 'optional', 'positive');
  const refs = readRequirements(f.requirements).map((r) => r.id);
  if (new Set(refs).size < refs.length) add('requirements', 'A requirement is listed twice.');
  return out;
}

/** Worth knowing, but no reason to stop. */
export function signalNotes(p: Project, d: Logical): string[] {
  const f = d.signal;
  if (f.mode === 'reuse') return [];
  const out: string[] = [];
  const old = p.signals.filter((s) => s.retiredBy && plain(s.name) === plain(f.name));
  for (const s of old) out.push(`${s.id} had this name and is retired. Its ID stays retired; this signal gets its own.`);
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
