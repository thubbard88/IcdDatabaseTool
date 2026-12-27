import type { Frame, Message, Realization, Role } from '../../../core/model/types';
import { frameCodeName } from '../codegen';
import { same } from '../diff';
import { NEW, bringBack, numberOf, setAside, sharedFrameIds, subscriptionId } from './form';
import { moveFrames } from './settle';
import type { DefinitionRevision, Encoding, FrameAssignment, InstanceDesign, MessageDefinition, NewId, PublishedMessage, Records, Subscription, Transmission, UnplacedRole } from './types';
import { frameOver } from './values';

export type RecordKind = 'signal' | 'device' | 'deviceType' | 'message' | 'realization' | 'definition' | 'interface';

/**
 * The records as the workbench of today reads them, and the edits it makes. Messages with their content, roles and
 * whole frames are worked out from the records and kept beside them, so that everything that only reads goes on as it
 * is. An edit says what one message, one row of roles or one transmission is to be. It is carried out on the records,
 * and what is read follows from those.
 *
 * Everything here is in stored form: devices and buses are referred to by ID. No edit changes what it is given, and a
 * record that an edit does not touch stays the same object, so nothing is worked out twice.
 */

type Rows = Record<string, Record<string, Role>>;

// ---------------------------------------------------------------------------
// Reading

const revisionsIn = new WeakMap<MessageDefinition[], Map<string, DefinitionRevision>>();
function revisionsOf(d: Pick<Records, 'definitions'>): Map<string, DefinitionRevision> {
  let known = revisionsIn.get(d.definitions);
  if (!known) {
    known = new Map();
    for (const x of d.definitions) for (const r of x.revisions) if (!known.has(r.id)) known.set(r.id, r);
    revisionsIn.set(d.definitions, known);
  }
  return known;
}
const messagesIn = new WeakMap<PublishedMessage[], Map<string, PublishedMessage>>();
/** With two of one ID the first counts, as it does everywhere else. */
function messagesOf(d: Pick<Records, 'messages'>): Map<string, PublishedMessage> {
  let known = messagesIn.get(d.messages);
  if (!known) {
    known = new Map();
    for (const m of d.messages) if (!known.has(m.id)) known.set(m.id, m);
    messagesIn.set(d.messages, known);
  }
  return known;
}

/** By the revision, and then by the ID of the message: nothing else of an instance is in it. */
const readMessages = new WeakMap<DefinitionRevision, Map<string, Message>>();
const nothingSaid = { name: '', subsystemId: '', signalIds: [], requirements: [] };
function readMessage(d: Records, m: PublishedMessage): Message {
  const revision = revisionsOf(d).get(m.definition);
  if (!revision) return { ...nothingSaid, name: m.id, id: m.id };
  const known = readMessages.get(revision) ?? new Map<string, Message>();
  readMessages.set(revision, known);
  let out = known.get(m.id);
  if (!out) known.set(m.id, out = { ...bringBack(revision, NEW.message), id: m.id } as Message);
  return out;
}

interface Shared { message?: PublishedMessage; revision?: DefinitionRevision; encoding?: Encoding }
function sharedOf(d: Records, r: Transmission): Shared {
  const message = messagesOf(d).get(r.messageId);
  const revision = message && revisionsOf(d).get(message.definition);
  return { message, revision, encoding: revision?.encodings.find((e) => e.id === r.encodingId) };
}

interface Read { encoding?: Encoding; code?: string; name?: string; out: Realization }
const readRealizations = new WeakMap<Transmission, Read>();
/** What the frames of a transmission depend on beside itself. The name only counts where the instance has its own in code. */
const basis = ({ message, revision, encoding }: Shared): Omit<Read, 'out'> => ({ encoding, code: message?.code, name: message?.code ? revision?.name ?? message.id : undefined });
function readRealization(d: Records, r: Transmission): Realization {
  const now = basis(sharedOf(d, r));
  const had = readRealizations.get(r);
  if (had && had.encoding === now.encoding && had.code === now.code && had.name === now.name) return had.out;
  const { frames, ...own } = r;
  const base = new Map(now.encoding?.frames.map((f) => [f.id, f]));
  const whole = frames.flatMap((f) => { const x = f.of === undefined ? (f as Frame) : frameOver(base.get(f.of), f); return x ? [x] : []; });
  const back = { ...bringBack(own, NEW.realization), frames: whole } as Realization;
  const out = now.code ? { ...back, frames: whole.map((f) => (f.code ? { ...f, code: { ...f.code, name: `${frameCodeName(back, f, now.name!)}_${now.code}` } } : f)) } : back;
  readRealizations.set(r, { ...now, out });
  return out;
}

const subscribersIn = new WeakMap<Subscription[], Map<string, Subscription[]>>();
function subscribersOf(d: Pick<Records, 'subscriptions'>): Map<string, Subscription[]> {
  let known = subscribersIn.get(d.subscriptions);
  if (!known) {
    known = new Map();
    for (const s of d.subscriptions) { const xs = known.get(s.messageId); if (xs) xs.push(s); else known.set(s.messageId, [s]); }
    subscribersIn.set(d.subscriptions, known);
  }
  return known;
}
const publishersOf = (m: PublishedMessage): string[] => m.publishersToSettle ?? (m.publisher === undefined ? [] : [m.publisher]);

/** The roles of one message, publishers first. Undefined when nothing is written down about it. */
function readRow(d: Records, id: string): Record<string, Role> | undefined {
  const unplaced = d.unplaced?.filter((u) => u.messageId === id) ?? [];
  const entries: [string, Role][] = [
    ...d.messages.flatMap((m) => (m.id === id ? publishersOf(m).map((x): [string, Role] => [x, 'P']) : [])),
    ...(subscribersOf(d).get(id) ?? []).map((s): [string, Role] => [s.device, 'S']),
    ...unplaced.flatMap((u): [string, Role][] => (u.device === undefined ? [] : [[u.device, u.role as Role]])),
  ];
  // Not built by assignment: a device in old data can have a name such as "__proto__".
  return entries.length || unplaced.length ? Object.fromEntries(entries) : undefined;
}

const readRows = new WeakMap<PublishedMessage[], { subscriptions: Subscription[]; unplaced?: UnplacedRole[]; out: Rows }>();
/** The roles of every message. The same object for as long as nothing that they come from has changed. */
export function rowsOf(d: Records): Rows {
  const had = readRows.get(d.messages);
  if (had && had.subscriptions === d.subscriptions && had.unplaced === d.unplaced) return had.out;
  const rows = new Map<string, Map<string, Role>>();
  const rowOf = (id: string) => rows.get(id) ?? rows.set(id, new Map()).get(id)!;
  const heard = subscribersOf(d);
  for (const m of d.messages) {
    for (const x of publishersOf(m)) rowOf(m.id).set(x, 'P');
    for (const s of heard.get(m.id) ?? []) rowOf(m.id).set(s.device, 'S');
  }
  for (const s of d.subscriptions) if (!rows.get(s.messageId)?.has(s.device)) rowOf(s.messageId).set(s.device, 'S');
  for (const u of d.unplaced ?? []) { const row = rowOf(u.messageId); if (u.device !== undefined) row.set(u.device, u.role as Role); }
  const out: Rows = Object.fromEntries([...rows].map(([id, row]) => [id, Object.fromEntries(row)]));
  readRows.set(d.messages, { subscriptions: d.subscriptions, unplaced: d.unplaced, out });
  return out;
}

export const messagesRead = (d: Records): Message[] => d.messages.map((m) => readMessage(d, m));
export const realizationsRead = (d: Records): Realization[] => d.realizations.map((r) => readRealization(d, r));
export const rowRead = readRow;

function messageReadsAs(d: Records, at: number, wanted: Message): Records {
  const m = d.messages[at];
  if (same(readMessage(d, m), wanted)) readMessages.get(revisionsOf(d).get(m.definition)!)?.set(m.id, wanted);
  return d;
}
/** Says that this is what is read for a transmission, so that whoever wrote it finds the same object again. It has to have the same content. */
function readsAs(d: Records, at: number, wanted: Realization): void {
  const r = d.realizations[at];
  if (same(readRealization(d, r), wanted)) readRealizations.set(r, { ...basis(sharedOf(d, r)), out: wanted });
}
/** The same for a whole design that was just converted. */
export function convertedFrom(d: Records, from: { messages: Message[]; realizations: Realization[] }): void {
  from.messages.forEach((m, i) => messageReadsAs(d, i, m));
  from.realizations.forEach((r, i) => readsAs(d, i, r));
}

// ---------------------------------------------------------------------------
// Writing

/** An edit that cannot be made, with the reason in words for the user. */
export class EditRefused extends Error {}
const refuse = (why: string): never => { throw new EditRefused(why); };

const replaced = <T,>(xs: T[], at: number, x: T): T[] => xs.map((y, i) => (i === at ? x : y));
const free = (id: string, taken: ReadonlySet<string>): string => { let next = id; for (let n = 2; taken.has(next); n++) next = `${id}.${n}`; return next; };

/** Puts a changed revision in the place of the one with its ID. Also a released one, to calculate with: the store refuses it, see `releasedChange`. */
function withRevision(d: Records, next: DefinitionRevision): Records {
  const at = d.definitions.findIndex((x) => x.revisions.some((r) => r.id === next.id));
  const owner = d.definitions[at];
  const old = owner.revisions.find((r) => r.id === next.id)!;
  // With other frames only, the messages are what they were.
  const { encodings: _was, ...content } = old;
  const now = next as unknown as Record<string, unknown>;
  const had = readMessages.get(old);
  if (had && Object.keys(next).length === Object.keys(old).length && Object.entries(content).every(([k, v]) => now[k] === v)) readMessages.set(next, had);
  return { ...d, definitions: replaced(d.definitions, at, { ...owner, revisions: owner.revisions.map((r) => (r === old ? next : r)) }) };
}

type Row = Record<string, Role> | undefined;
/** Who publishes each of these messages and who receives it. Whoever keeps a role keeps its record. Without a row nothing is written down. */
export function setRows(d: Records, rows: ReadonlyMap<string, Row>): Records {
  const gone = new Set<Subscription>();
  const more: Subscription[] = [];
  const publishers = new Map<string, string[]>();
  const unplaced: UnplacedRole[] = [];
  for (const [messageId, row] of rows) {
    const known = messagesOf(d).has(messageId);
    const entries = Object.entries(row ?? {});
    const heard = known ? entries.flatMap(([x, role]) => (role === 'S' ? [x] : [])) : [];
    if (known) publishers.set(messageId, entries.flatMap(([x, role]) => (role === 'P' ? [x] : [])));
    if (row && !entries.length) unplaced.push({ messageId });
    else for (const [device, role] of entries) if (!known || (role !== 'P' && role !== 'S')) unplaced.push({ messageId, device, role });
    const had = subscribersOf(d).get(messageId) ?? [];
    for (const s of had) if (!heard.includes(s.device)) gone.add(s);
    for (const device of heard) if (!had.some((s) => s.device === device)) more.push({ id: subscriptionId(messageId, device), messageId, device });
  }

  let { subscriptions, messages } = d;
  if (gone.size) subscriptions = subscriptions.filter((s) => !gone.has(s));
  if (more.length) {
    const taken = new Set(subscriptions.map((s) => s.id));
    subscriptions = [...subscriptions, ...more.map((s) => { const id = free(s.id, taken); taken.add(id); return id === s.id ? s : { ...s, id }; })];
  }
  const other = (m: PublishedMessage) => { const by = publishers.get(m.id); return by && !same(publishersOf(m), by) ? by : undefined; };
  if (messages.some(other)) {
    messages = messages.map((m) => {
      const by = other(m);
      if (!by) return m;
      // An output belongs to the interface of the one who published it.
      const { publisher: _p, publishersToSettle: _s, output: _o, ...rest } = m;
      return { ...rest, ...(by.length === 1 ? { publisher: by[0] } : by.length ? { publishersToSettle: by } : {}) };
    });
  }
  const next: Records = { ...d, messages, subscriptions };
  const all = [...(d.unplaced ?? []).filter((u) => !rows.has(u.messageId)), ...unplaced];
  if (!same(all, d.unplaced ?? [])) { if (all.length) next.unplaced = all; else delete next.unplaced; }
  return next;
}
const setRow = (d: Records, messageId: string, row: Row): Records => setRows(d, new Map([[messageId, row]]));

const definitionIds = (d: Records) => new Set(d.definitions.map((x) => x.id));

/** A new message with a definition of its own, whose number is that of the message: one that was never used either. */
export function addMessage(d: Records, m: Message): Records {
  const { id: messageId, ...content } = m;
  const row = readRow(d, messageId);
  const id = free(`ICD-DEF-${numberOf(messageId, 'ICD-MSG-')}`, definitionIds(d));
  const revision: DefinitionRevision = { ...setAside(content, NEW.message), id: `${id}-R1`, label: '1', state: 'working', encodings: [] };
  const next = { ...d, definitions: [...d.definitions, { id, revisions: [revision] }], messages: [...d.messages, { id: messageId, definition: revision.id }] };
  // It may have been named already, in data that referred to nothing.
  return messageReadsAs(row ? setRow(next, messageId, row) : next, d.messages.length, m);
}

/** What a message says of itself, for every LRU that publishes this revision. */
export function setMessage(d: Records, at: number, m: Message): Records {
  const old = revisionsOf(d).get(d.messages[at].definition);
  if (!old) return refuse(`The definition of ${m.id} is not there, so it cannot be changed.`);
  const { id: _id, ...content } = m;
  const { id, label, state, released, basedOn, origin, encodings } = old;
  const next = withRevision(d, { ...setAside(content, NEW.message), id, label, state, ...(released ? { released } : {}), ...(basedOn === undefined ? {} : { basedOn }), ...(origin ? { origin } : {}), encodings } as DefinitionRevision);
  return messageReadsAs(next, at, m);
}

const offered = (d: Pick<Records, 'interfaces'>, revision: string, encoding?: string) => d.interfaces.some((x) => x.revisions.some((r) => r.outputs.some((o) => o.definition === revision && (encoding === undefined || o.encodings.includes(encoding))) || r.inputs.some((i) => encoding === undefined && i.accepts.includes(revision))));

/** The definitions that stay when messages go: one goes with its last instance, unless it was released or an interface names it. */
export function definitionsWithout(d: Pick<Records, 'definitions' | 'interfaces' | 'messages'>, gone: PublishedMessage[]): MessageDefinition[] {
  const out = new Set(gone);
  const used = new Set(d.messages.filter((m) => !out.has(m)).map((m) => m.definition));
  const were = new Set(gone.map((m) => m.definition));
  return d.definitions.filter((x) => !x.revisions.some((r) => were.has(r.id)) || x.revisions.some((r) => used.has(r.id) || r.state === 'released' || offered(d, r.id)));
}

/** Takes a message out with its roles. Its definition goes with the last instance, unless it was released or an interface names it. */
export function removeMessage(d: Records, messageId: string): Records {
  const gone = d.messages.filter((m) => m.id === messageId);
  if (!gone.length) return setRow(d, messageId, undefined);
  // What is still sent of it holds everything itself from now on.
  const realizations = d.realizations.map((r): Transmission => {
    if (r.messageId !== messageId) return r;
    const { encodingId: _shared, ...own } = r;
    return { ...own, frames: readRealization(d, r).frames };
  });
  const bare = setRow({ ...d, realizations: realizations.some((r, i) => r !== d.realizations[i]) ? realizations : d.realizations }, messageId, undefined);
  const messages = bare.messages.filter((m) => m.id !== messageId);
  return { ...bare, messages, definitions: definitionsWithout(d, gone) };
}

/** Takes an encoding out of its definition once nothing sends it any more. */
function withoutEncoding(d: Records, { revision, encoding }: Shared): Records {
  if (!revision || !encoding || revision.state === 'released' || d.realizations.some((r) => r.encodingId === encoding.id) || offered(d, revision.id, encoding.id)) return d;
  return withRevision(d, { ...revision, encodings: revision.encodings.filter((e) => e !== encoding) });
}

/** Stops the transmissions at these places. */
export function removeTransmissions(d: Records, at: ReadonlySet<number>): Records {
  const next = { ...d, realizations: d.realizations.filter((_, i) => !at.has(i)) };
  return [...at].reduce((x, i) => {
    const { revision, encoding } = sharedOf(d, d.realizations[i]);
    // Another one that went before it may have changed the revision.
    return withoutEncoding(x, { revision: revision && revisionsOf(x).get(revision.id), encoding });
  }, next);
}

const encodingParts = (d: Records, revision: DefinitionRevision) => {
  const owner = d.definitions.find((x) => x.revisions.some((r) => r.id === revision.id))!;
  return new Set(owner.revisions.flatMap((r) => r.encodings.flatMap((e) => [e.id, ...e.frames.map((f) => f.id)])));
};

/** A transmission of its own: in an encoding made for it, or whole when there is no message to define it. */
function made(d: Records, r: Realization, extra: Pick<Transmission, 'port'> = {}): { d: Records; own: Transmission } {
  const own: Transmission = { ...setAside(r, NEW.realization), ...extra };
  const message = messagesOf(d).get(r.messageId);
  const revision = message && revisionsOf(d).get(message.definition);
  if (!revision || !r.frames.length) return { d, own };
  const owner = d.definitions.find((x) => x.revisions.some((y) => y.id === revision.id))!;
  const taken = encodingParts(d, revision);
  const id = free(`${owner.id}-E${numberOf(r.id, 'ICD-PHY-')}`, taken);
  const names = sharedFrameIds(id, r.frames);
  const encoding = { id, frames: r.frames.map((f, i) => ({ ...withoutEnd(f, message.code), id: names[i] })) };
  return { d: withRevision(d, { ...revision, encodings: [...revision.encodings, encoding] }), own: { ...own, encodingId: id, frames: r.frames.map((f, i) => ({ id: f.id, of: names[i] })) } };
}
/** A frame is shared without the end that the names of one LRU have in code. */
function withoutEnd<T extends Partial<Frame>>(f: T, code: string | undefined): T {
  const end = `_${code}`;
  return code && f.code?.name?.endsWith(end) ? { ...f, code: { ...f.code, name: f.code.name.slice(0, -end.length) } } : f;
}

/** Puts a message on a bus. */
export function addTransmission(d: Records, r: Realization): Records {
  const x = made(d, r);
  const next = { ...x.d, realizations: [...x.d.realizations, x.own] };
  readsAs(next, next.realizations.length - 1, r);
  return next;
}

const newFrame = (d: Records): NewId => (_kind, within) => {
  const taken = new Set(d.realizations.flatMap((r) => r.frames.map((f) => f.id)));
  let n = 1;
  while (taken.has(`${within}-F${n}`)) n += 1;
  return `${within}-F${n}`;
};

/**
 * What one transmission is to be. What differs in its frames goes to the definition, for everyone who sends it that
 * way, but for a value that this installation has set itself: that is changed here. What stays the same is not written.
 */
export function setTransmission(d: Records, at: number, wanted: Realization): Records {
  const old = d.realizations[at];
  const was = readRealization(d, old);
  if (wanted === was) return d;
  const shared = sharedOf(d, old);
  const { message, revision, encoding } = shared;
  const extra = old.port === undefined ? {} : { port: old.port };
  const put = (x: Records, r: Transmission) => ({ ...x, realizations: replaced(x.realizations, at, r) });
  let next: Records;

  if (wanted.id === old.id && wanted.messageId === old.messageId && (wanted.frames === was.frames || same(wanted.frames, was.frames))) {
    next = put(d, { ...setAside(wanted, NEW.realization), ...extra, ...(old.encodingId === undefined ? {} : { encodingId: old.encodingId }), frames: old.frames });
  } else if (!revision || !encoding || wanted.id !== old.id || wanted.messageId !== old.messageId || !wanted.frames.length) {
    // Nothing to go on from. The old encoding goes if this was the only one to use it.
    const bare = withoutEncoding(put(d, { ...old, encodingId: undefined, frames: [] }), shared);
    const x = made(bare, wanted, extra);
    next = put(x.d, x.own);
  } else {
    const taken = encodingParts(d, revision);
    const left = new Map(old.frames.map((f, i) => [i, f]));
    /** The frame it was: the one in the same place if that has the ID, as damaged data can have one twice. */
    const placeOf = (f: Frame, i: number) => (left.get(i)?.id === f.id ? i : [...left].find(([, x]) => x.id === f.id)?.[0]);
    const frames: Frame[] = [];
    const assigned = wanted.frames.map((given, i): FrameAssignment => {
      const place = placeOf(given, i);
      const f = withoutEnd(given, message!.code);
      if (place === undefined) {
        const number = /-F(\d+)$/.exec(f.id)?.[1];
        let id = `${encoding.id}-F${number ?? i + 1}`;
        for (let n = 1; taken.has(id); n++) id = `${encoding.id}-F${n}`;
        taken.add(id);
        frames.push({ ...f, id });
        return { id: f.id, of: id };
      }
      const mine = left.get(place)!;
      left.delete(place);
      const before = was.frames[place];
      const base = encoding.frames.find((x) => x.id === mine.of)!;
      const [own, all] = [{ ...mine }, { ...base }] as Record<string, unknown>[];
      for (const k of new Set([...Object.keys(before), ...Object.keys(given)]) as Set<keyof Frame>) {
        if (k === 'id' || same(before[k], given[k])) continue;
        const to = mine[k] === undefined ? all : own;
        if (f[k] === undefined) delete to[k]; else to[k] = f[k];
      }
      frames.push(all as unknown as Frame);
      return own as unknown as FrameAssignment;
    });
    next = put(d, { ...setAside(wanted, NEW.realization), ...extra, encodingId: encoding.id, frames: assigned });
    const now = { ...revision, encodings: revision.encodings.map((e) => (e === encoding ? { ...e, frames } : e)) };
    next = withRevision(next, now);
    // Whoever else sends it that way has an entry for each frame as well.
    next = { ...next, realizations: next.realizations.map((r, i) => {
      if (i === at || r.encodingId !== encoding.id || same(r.frames.map((f) => f.of), frames.map((f) => f.id))) return r;
      const copy = { ...r };
      moveFrames(next as InstanceDesign, copy, now, newFrame(next), []);
      return copy;
    }) };
  }
  readsAs(next, at, wanted);
  return next;
}

/**
 * New IDs for the edits of definitions, interfaces and installations. A record gets its number from `record`. A part is
 * numbered within its record, passing over whatever it has had: see `usedIds`.
 */
export function newIdFor(record: (kind: RecordKind) => string, used: ReadonlySet<string>): NewId {
  const PART = { revision: 'R', output: 'O', input: 'I', encoding: 'E', encodingFrame: 'F', frame: 'F' } as const;
  const given = new Set<string>();
  return (kind, within) => {
    if (!(kind in PART)) return record(kind as RecordKind);
    let n = 1;
    const id = () => `${within}-${PART[kind as keyof typeof PART]}${n}`;
    while (used.has(id()) || given.has(id())) n += 1;
    given.add(id());
    return id();
  };
}
