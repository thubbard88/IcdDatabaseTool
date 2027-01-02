import { alike, oneByOne, refTo } from './stored/names';
import { carriedOver, namesFor, recordsBehind, referring } from './stored/records';
import type { AnalogChannel, Connector, DiscreteLink, Frame, Message, Project, Realization, Role } from './model/types';
import { carried } from './bindings/follow';
import { linksWithSuccessors, withoutLostLinks } from './blocks/bindings';
import { connectorsKept, connectorsRead, discreteLinksKept, discreteLinksRead, hardwareOf, lostBetween, ownEverything, realizationKept, realizationsWhole, usesHardware, withInstalled, type Hardware, type WholeDesign } from './instances/hardware';
import { heldAgainst, ownTaken, useChanged, type Say } from './instances/hardwareWrite';
import { EditRefused } from './instances/refused';
import { addMessage, addTransmission, messagesRead, realizationsRead, removeMessage as withoutMessage, removeTransmissions, setMessage, setRows, setTransmission } from './instances/present';
import type { DefinitionRevision, HardwareUse, InterfaceRevision, Records } from './instances/types';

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
  if (defined || next.realizations !== old.realizations) change.realizations = carriedOver(p.realizations, onBuses(p, old, by), onBuses(p, next, by), 'a message on a bus');
  if (rows) change.roles = rows;
  return { ...put(p, change), records: next };
}

/** What the descriptions say of the hardware, for the LRUs and connectors of a project on screen. */
const hardwareAt = (p: Project, d: Pick<Records, 'interfaces'>): Hardware => hardwareOf({ interfaces: d.interfaces, devices: p.devices, connectors: p.connectors });
const onBuses = (p: Project, d: Records, by: ReturnType<typeof oneByOne>): Realization[] => realizationsWhole(hardwareAt(p, d), realizationsRead(d).map(by.named.realization) as Realization[]);

/**
 * The project with what hardware records have from the wiring of their LRU as it is now, such as the bus at a contact. LRUs are
 * edited without them. The same object where nothing of a description is used.
 */
export const withWiring = (p: Project): Project => (p.records ? withInstalled(hardwareAt(p, p.records), p) : p);

/** Why an edit of a project cannot be taken: hardware of an LRU is a part of a description that the LRU would not have any more. */
export function hardwareLost(p: Project, next: Project): string | undefined {
  const uses = (x: Project) => ({ interfaces: x.records?.interfaces ?? [], devices: x.devices, connectors: x.connectors, realizations: x.realizations, discreteLinks: x.discreteLinks });
  return next.records === p.records && next.devices === p.devices ? undefined : lostBetween(uses(p), uses(next), (x) => x)[0];
}

type Hard = { realizations?: Realization[]; discreteLinks?: DiscreteLink[]; connectors?: Connector[] };
/**
 * What an import of a spreadsheet makes of one record that it gives another value: the record with what the LRU sets for
 * itself put where it is kept, or why the change cannot be taken (`ownTaken`).
 */
export function importedRecord<T extends Connector | DiscreteLink | AnalogChannel>(p: Project, collection: keyof WholeDesign, was: T | undefined, next: T): { is: T } | { problem: string } {
  const of = (x: T | undefined): WholeDesign => ({ realizations: [], discreteLinks: [], connectors: [], ...(x ? { [collection]: [collection === 'realizations' ? { id: '', channels: [x] } : x] } : {}) });
  if (!p.records || (!usesHardware(of(was)) && !usesHardware(of(next)))) return { is: next };
  try {
    const h = hardwareAt(p, p.records);
    const is = was ? ownTaken(h, collection, was, next) : next;
    heldAgainst(h, p.records.interfaces, of(was), of(is));
    return { is };
  } catch (e) { if (e instanceof EditRefused) return { problem: e.message }; throw e; }
}

/**
 * Carries out an edit of hardware records, given whole. A shared value that it changes is refused unless `say` tells whom
 * for. Where nothing of a description is used, the records are put into the project as they are.
 */
function hard(given: Project, change: (p: Project) => Hard, say?: Say): Project {
  const p = withWiring(given);
  const next = change(p);
  const before: WholeDesign = p;
  const after = { realizations: p.realizations, discreteLinks: p.discreteLinks, connectors: p.connectors, ...next };
  if (!p.records || (!usesHardware(before) && !usesHardware(after))) {
    const { realizations, ...wires } = next;
    const q = realizations ? turned(p, realizations.map((r, i) => (r === p.realizations[i] ? undefined : r))) : p;
    return Object.keys(wires).length ? { ...q, ...(wires as Partial<Pick<Project, 'discreteLinks' | 'connectors'>>) } : q;
  }
  const held = heldAgainst(hardwareAt(p, p.records), p.records.interfaces, before, after, say);
  return reread(p, held.after, held.interfaces);
}
/** Hardware records with uses, read again by these descriptions. */
function reread(p: Project, after: WholeDesign, interfaces: Records['interfaces']): Project {
  const [was, by] = [hardwareAt(p, p.records!), oneByOne(namesFor(p))];
  const connectors = connectorsKept(was, after.connectors);
  const links = discreteLinksKept(was, after.discreteLinks);
  const bare = after.realizations.map((r, i) => (r === p.realizations[i] ? undefined : realizationKept(was, r) as Realization));
  const now = hardwareOf({ interfaces, devices: p.devices, connectors });
  const q = { ...p, connectors: asGiven(after.connectors, connectorsRead(now, connectors)), discreteLinks: asGiven(after.discreteLinks, discreteLinksRead(now, links)), records: interfaces === p.records!.interfaces ? p.records : { ...p.records!, interfaces } } as Project;
  // What the transmissions read as follows the connectors and the descriptions, so that is no edit of one.
  const held = { ...q, realizations: carriedOver(p.realizations, onBuses(p, p.records!, by), onBuses(q, q.records!, by), 'a message on a bus') } as Project;
  return turned(held, bare);
}
/** The same objects for what reads as it was given. */
const asGiven = <T extends object>(given: T[], read: T[]): T[] => { const next = read.map((x, i) => (alike(x, given[i]) ? given[i] : x)); return next.every((x, i) => x === given[i]) ? given : next; };
/** Transmissions in the place of those that are there, but where there is none given. */
const turned = (p: Project, to: (Realization | undefined)[]): Project =>
  through(p, (d, by) => to.reduce<Records>((x, r, i) => (r ? setTransmission(x, i, by.stored.realization(r)) : x), d));

/** Changes one use as such: the mode it is in, or what is set here. `place` is where `usesOf` has it. */
export const editHardwareUse = (p: Project, place: string, change: (u: HardwareUse) => HardwareUse): Project => {
  const q = withWiring(p);
  return q.records ? reread(q, useChanged(hardwareAt(q, q.records), q, place, change), q.records.interfaces) : p;
};
/** Gives LRUs what the descriptions say of their hardware as values of their own, so that they can do without the description. */
export const withOwnHardware = (p: Project, which: (device: string) => boolean): Project => {
  const q = withWiring(p);
  const own: WholeDesign = ownEverything(q, which);
  return own === q || !q.records ? p : reread(q, own, q.records.interfaces);
};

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
  return carried({ ...linksWithSuccessors(p, new Map([[from, to]])), mappings, records }, { devices: new Map([[from, to]]), subscriptions });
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

/** The same for the descriptions of LRUs. What LRUs have of them is read again. */
export function editDescriptions(p: Project, change: (r: InterfaceRevision) => InterfaceRevision): Project {
  const old = p.records?.interfaces ?? [];
  const interfaces = old.map((x) => {
    const revisions = x.revisions.map((r) => (r.state === 'released' ? r : change(r)));
    return revisions.every((r, i) => r === x.revisions[i]) ? x : { ...x, revisions };
  });
  if (interfaces.every((x, i) => x === old[i])) return p;
  const q = withWiring(p);
  return reread(q, q, interfaces);
}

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
export const transmit = (p: Project, r: Realization): Project => {
  const uses = p.records && usesHardware({ realizations: [r], discreteLinks: [], connectors: [] });
  const h = uses ? hardwareAt(p, p.records!) : undefined;
  if (h) heldAgainst(h, p.records!.interfaces, { ...p, realizations: [] }, { ...p, realizations: [r] });
  return through(p, (d, by) => addTransmission(d, by.stored.realization(h ? realizationKept(h, r) as Realization : r)));
};

const changeEach = (p: Project, change: (r: Realization) => Realization, say?: Say): Project => hard(p, (q) => ({ realizations: q.realizations.map(change) }), say);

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
export const editTransmission = (p: Project, at: Which<Realization>, change: (r: OwnPart) => OwnPart, say?: Say): Project => {
  const mine = picks(at);
  return changeEach(p, (r) => {
    if (!mine(r)) return r;
    const next = change(r);
    return next === r ? r : { ...next, frames: r.frames };
  }, say);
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
// Discrete links and connectors (issue 408). Each may be a part of a description: see `hard`. `say` is whom a shared value is changed for.

/** The link in the place of `old`, or at the end when it is a new one. */
export const putDiscreteLink = (p: Project, old: DiscreteLink | undefined, link: DiscreteLink, say?: Say): Project =>
  hard(p, (q) => ({ discreteLinks: old ? q.discreteLinks.map((l) => (l === old ? link : l)) : [...q.discreteLinks, link] }), say);
export const editDiscreteLinks = (p: Project, change: (l: DiscreteLink) => DiscreteLink, say?: Say): Project => hard(p, (q) => ({ discreteLinks: q.discreteLinks.map(change) }), say);
export const removeDiscreteLinks = (p: Project, gone: (l: DiscreteLink) => boolean): Project => hard(p, (q) => ({ discreteLinks: q.discreteLinks.filter((l) => !gone(l)) }));
/** The whole list, as an import of a spreadsheet works it out. */
export const setDiscreteLinks = (p: Project, discreteLinks: DiscreteLink[], say?: Say): Project => withoutLostLinks(p, hard(p, () => ({ discreteLinks }), say));

export const addConnectors = (p: Project, added: Connector[]): Project => hard(p, (q) => ({ connectors: [...q.connectors, ...added] }));
export const editConnectors = (p: Project, change: (c: Connector) => Connector, say?: Say): Project => hard(p, (q) => ({ connectors: q.connectors.map(change) }), say);
export const removeConnectors = (p: Project, gone: (c: Connector) => boolean): Project => hard(p, (q) => ({ connectors: q.connectors.filter((c) => !gone(c)) }));
/** The whole list, as an import of a spreadsheet works it out. */
export const setConnectors = (p: Project, connectors: Connector[], say?: Say): Project => hard(p, () => ({ connectors }), say);
