import { oneByOne, refTo } from './stored/names';
import { carriedOver, namesFor, recordsBehind, referring } from './stored/records';
import type { Connector, DiscreteLink, Frame, Message, Project, Realization, Role } from './model/types';
import { carried } from './bindings/follow';
import { addMessage, addTransmission, messagesRead, realizationsRead, removeMessage as withoutMessage, removeTransmissions, setMessage, setRows, setTransmission } from './instances/present';
import type { DefinitionRevision, Records } from './instances/types';

/**
 * The one door for edits of roles, messages and what they are sent on, and of
 * discrete links and connectors. Nothing else puts these into a project, so what is stored behind them can change
 * without a change to whoever edits. See step 3 in section 8 of
 * docs/design/redundancy.md. `npm run typecheck` finds a writer that goes past.
 *
 * What may be edited, and what goes with it, is decided by the caller. These
 * only carry it out, on a new project: on the records of lib/instances, from
 * which the messages, roles and realizations of the project are worked out.
 */

/**
 * Whom an edit is meant for, once several LRUs can send one message: all of
 * them, or one. It makes no difference yet: an edit is for all, but for a value
 * that one LRU has set itself. "undecided" is a caller that cannot say: each is
 * in the list in section 8 of the design, with a proposal.
 */
export type Reach = 'definition' | 'installation' | 'undecided';

/**
 * Which records are meant. An ID means every record that has it, as a damaged
 * project can have it twice. A record means that one only.
 */
export type Which<T> = string | T | ((x: T) => boolean);
const picks = <T extends { id: string }>(at: Which<T>): ((x: T) => boolean) => (typeof at === 'function' ? (at as (x: T) => boolean) : typeof at === 'string' ? (x) => x.id === at : (x) => x === at);

type Edited = Pick<Project, 'messages' | 'realizations' | 'roles'>;
type Plain = { messages: Message[]; realizations: Realization[]; roles: Record<string, Record<string, Role>> };
const put = (p: Project, change: Partial<Plain>): Project => ({ ...p, ...(change as Partial<Edited>) });

/** A copy to calculate with, such as one with a single bus. It must never become the design, so it has no records. */
export function forReading(p: Project, change: Partial<Plain>): Project {
  const { records: _stored, ...rest } = put(p, change);
  return rest;
}

/**
 * Carries out an edit on the records. What is read is then worked out from them: a record that they do not change stays
 * the same object. `rows` are the messages whose roles the edit gives anew, in the order in which they are to be listed.
 */
function through(p: Project, work: (d: Records, by: ReturnType<typeof oneByOne>) => Records, rows?: Plain['roles']): Project {
  const names = namesFor(p);
  const by = oneByOne(names);
  const old = recordsBehind(p);
  const next = work(old, by);
  if (next === old && p.records && !rows) return p;
  const change: Partial<Plain> = {};
  const defined = next.definitions !== old.definitions || next.messages !== old.messages;
  if (defined) change.messages = carriedOver(p.messages, messagesRead(old), messagesRead(next), 'a message');
  if (defined || next.realizations !== old.realizations) change.realizations = carriedOver(p.realizations, realizationsRead(old).map(by.named.realization), realizationsRead(next).map(by.named.realization), 'a message on a bus');
  if (rows) change.roles = rows;
  return { ...put(p, change), records: next };
}

// ---------------------------------------------------------------------------
// Who publishes and who receives

export interface RoleCellId {
  messageId: string;
  device: string;
}

function setCells(p: Project, cells: RoleCellId[], role: Role): Project {
  if (!cells.length) return p;
  const roles: Plain['roles'] = { ...p.roles };
  for (const id of new Set(cells.map((c) => c.messageId))) roles[id] = { ...roles[id] };
  for (const { messageId, device } of cells) {
    if (role) roles[messageId][device] = role;
    else delete roles[messageId][device];
  }
  return withRows(p, roles, new Set(cells.map((c) => c.messageId)));
}

/** The project with these rows as they are in `roles`. */
const withRows = (p: Project, roles: Plain['roles'], changed: Iterable<string>): Project =>
  through(p, (d, by) => setRows(d, new Map([...changed].map((id) => [id, by.stored.row(id, roles[id])]))), roles);

/** Makes each device a publisher of its message, beside any that are there. A device that received it no longer does. */
export const publish = (p: Project, cells: RoleCellId[]): Project => setCells(p, cells, 'P');
/** Makes each device a receiver of its message. A device that published it no longer does. */
export const subscribe = (p: Project, cells: RoleCellId[]): Project => setCells(p, cells, 'S');
/** Ends what each device has to do with its message, whether it published or received it. */
export const unsubscribe = (p: Project, cells: RoleCellId[]): Project => setCells(p, cells, '');

/** Says who publishes a message and who else receives it. Whoever has a role keeps it, but for the publisher. */
export function connect(p: Project, messageId: string, publisher: string | undefined, receivers: string[]): Project {
  const row = { ...p.roles[messageId] };
  if (publisher !== undefined) row[publisher] = 'P';
  for (const r of receivers) if (!row[r]) row[r] = 'S';
  // The row is written down also when nobody is in it.
  return withRows(p, { ...p.roles, [messageId]: row }, [messageId]);
}

/** Takes a device out of every message, for when it is removed. */
export function unsubscribeAll(p: Project, device: string): Project {
  const mine = Object.keys(p.roles).filter((m) => device in p.roles[m]);
  return withRows(p, Object.fromEntries(Object.entries(p.roles).map(([m, row]) => {
    if (!(device in row)) return [m, row];
    const { [device]: _gone, ...rest } = row;
    return [m, rest];
  })), mine);
}

/** Everything that refers to one device by its permanent ID refers to another from now on. For a device that takes the place of one, name included. */
export function handOver(p: Project, from: string, to: string): Project {
  const [was, is] = [refTo(from), refTo(to)];
  const device = (x: string) => (x === was ? is : x);
  const old = recordsBehind(p);
  const records = referring(old, { device, realization: (r) => (r.channels ? { ...r, channels: r.channels.map((c) => ({ ...c, source: { ...c.source, device: device(c.source.device) }, receivers: c.receivers.map((e) => ({ ...e, device: device(e.device) })) })) } : r) });
  const next = new Map(old.subscriptions.map((s, i) => [s.id, records.subscriptions[i].id]));
  const mappings = p.mappings.some((m) => m.subscriptionId !== undefined) ? p.mappings.map((m) => (m.subscriptionId === undefined ? m : { ...m, subscriptionId: next.get(m.subscriptionId) ?? m.subscriptionId })) : p.mappings;
  const subscriptions = new Map([...next].filter(([a, b]) => a !== b));
  return carried({ ...p, mappings, records }, { devices: new Map([[from, to]]), subscriptions });
}

// ---------------------------------------------------------------------------
// What a message is

/** Adds a message, which nobody publishes yet. */
export const addDefinition = (p: Project, message: Message): Project => through(p, (d) => addMessage(d, message));

/** Changes what a message is: its name, description, subsystem, signals and requirements. For everyone who sends it. */
export const editDefinition = (p: Project, at: Which<Message>, change: (m: Message) => Message): Project => {
  const mine = picks(at);
  return through(p, (d) => p.messages.reduce((x, m, i) => (mine(m) ? setMessage(x, i, change(m)) : x), d));
};

/** Changes what the messages say that can still be changed, also those that a description has and no installed LRU sends. A released one stays as it is. */
export const editDescribed = (p: Project, change: (r: DefinitionRevision) => DefinitionRevision): Project => through(p, (d) => {
  const definitions = d.definitions.map((x) => {
    const revisions = x.revisions.map((r) => (r.state === 'released' ? r : change(r)));
    return revisions.every((r, i) => r === x.revisions[i]) ? x : { ...x, revisions };
  });
  return definitions.every((x, i) => x === d.definitions[i]) ? d : { ...d, definitions };
});

/** Takes messages that nobody has a role in and that are on no bus from the LRUs. What they are stays as a definition, for a description to take. */
export function shelve(p: Project, ids: ReadonlySet<string>): Project {
  const mine = (x: { messageId: string }) => ids.has(x.messageId);
  const roles = Object.keys(p.roles).some((id) => ids.has(id)) ? Object.fromEntries(Object.entries(p.roles).filter(([id]) => !ids.has(id))) : undefined;
  return through(p, (d) => ({ ...d, messages: d.messages.filter((m) => !ids.has(m.id)), ...(d.unplaced?.some(mine) ? { unplaced: d.unplaced.filter((u) => !mine(u)) } : {}) }), roles);
}
/** The other way: messages of definitions that are there. */
export const unshelve = (p: Project, messages: { id: string; definition: string }[]): Project => through(p, (d) => ({ ...d, messages: [...d.messages, ...messages] }));

/** Removes a message with its roles. What it is sent on has to go first. */
export function removeMessage(p: Project, id: string): Project {
  const { [id]: _row, ...roles } = p.roles;
  return through(p, (d) => withoutMessage(d, id), roles);
}

// ---------------------------------------------------------------------------
// What it is sent on

/** Sends a message on a bus, in the frames or on the channels it comes with. */
export const transmit = (p: Project, r: Realization): Project => through(p, (d, by) => addTransmission(d, by.stored.realization(r)));

const changeEach = (p: Project, change: (r: Realization) => Realization): Project =>
  through(p, (d, by) => p.realizations.reduce((x, r, i) => { const next = change(r); return next === r ? x : setTransmission(x, i, by.stored.realization(next)); }, d));

/** Stops sending what is meant. The caller keeps a note of the IDs. */
export const stopTransmitting = (p: Project, at: Which<Realization>): Project => {
  const gone = picks(at);
  return through(p, (d) => removeTransmissions(d, new Set(p.realizations.flatMap((r, i) => (gone(r) ? [i] : [])))));
};

/** Puts a newly worked out transmission in the place of one, with frames of its own. */
export const replaceTransmission = (p: Project, at: Which<Realization>, _reach: Reach, next: Realization): Project => {
  const mine = picks(at);
  return changeEach(p, (r) => (mine(r) ? next : r));
};

/** What belongs to one transmission and is never shared: its bus, title, notes and analog channels. */
export type OwnPart = Omit<Realization, 'frames'>;
export const editTransmission = (p: Project, at: Which<Realization>, change: (r: OwnPart) => OwnPart): Project => {
  const mine = picks(at);
  return changeEach(p, (r) => {
    if (!mine(r)) return r;
    const next = change(r);
    return next === r ? r : { ...next, frames: r.frames };
  });
};

/** Changes the frames a message is sent in: how many there are, what each carries and where. */
export const editEncoding = (p: Project, at: Which<Realization>, _reach: Reach, change: (frames: Frame[], r: Realization) => Frame[]): Project => {
  const mine = picks(at);
  return changeEach(p, (r) => (mine(r) ? { ...r, frames: change(r.frames, r) } : r));
};

/** Sets values of one frame. One that is undefined is taken away. */
export const setFrame = (p: Project, frameId: string, reach: Reach, change: Partial<Omit<Frame, 'id'>>): Project =>
  editEncoding(p, (r) => r.frames.some((f) => f.id === frameId), reach, (frames) => frames.map((f) =>
    (f.id === frameId ? (Object.fromEntries(Object.entries({ ...f, ...change }).filter(([, v]) => v !== undefined)) as unknown as Frame) : f)));

// ---------------------------------------------------------------------------
// Discrete links and connectors (issue 408). They are stored as they are read, so these only put them into the project.

type Wires = { discreteLinks?: DiscreteLink[]; connectors?: Connector[] };
const wire = (p: Project, change: Wires): Project => ({ ...p, ...(change as Partial<Pick<Project, keyof Wires>>) });

/** The link in the place of `old`, or at the end when it is a new one. */
export const putDiscreteLink = (p: Project, old: DiscreteLink | undefined, link: DiscreteLink): Project =>
  wire(p, { discreteLinks: old ? p.discreteLinks.map((l) => (l === old ? link : l)) : [...p.discreteLinks, link] });
export const editDiscreteLinks = (p: Project, change: (l: DiscreteLink) => DiscreteLink): Project => wire(p, { discreteLinks: p.discreteLinks.map(change) });
export const removeDiscreteLinks = (p: Project, gone: (l: DiscreteLink) => boolean): Project => wire(p, { discreteLinks: p.discreteLinks.filter((l) => !gone(l)) });
/** The whole list, as an import of a spreadsheet works it out. */
export const setDiscreteLinks = (p: Project, discreteLinks: DiscreteLink[]): Project => wire(p, { discreteLinks });

export const addConnectors = (p: Project, added: Connector[]): Project => wire(p, { connectors: [...p.connectors, ...added] });
export const editConnectors = (p: Project, change: (c: Connector) => Connector): Project => wire(p, { connectors: p.connectors.map(change) });
export const removeConnectors = (p: Project, gone: (c: Connector) => boolean): Project => wire(p, { connectors: p.connectors.filter((c) => !gone(c)) });
/** The whole list, as an import of a spreadsheet works it out. */
export const setConnectors = (p: Project, connectors: Connector[]): Project => wire(p, { connectors });
