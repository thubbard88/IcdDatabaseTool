import type { Frame, Message, Project, Realization, Role } from '../model/types';

/**
 * The one door for edits of roles, messages and what they are sent on. Nothing
 * else puts these into a project, so what is stored behind them can change
 * without a change to whoever edits. See step 3 in section 8 of
 * docs/design/redundancy.md. `npm run typecheck` finds a writer that goes past.
 *
 * What may be edited, and what goes with it, is decided by the caller. These
 * only carry it out, on a new project. The names are those of the edits in
 * lib/instances, which are to do the work later.
 */

/**
 * Whom an edit is meant for, once several LRUs can send one message: all of
 * them, or one. It makes no difference yet. "undecided" is a caller that cannot
 * say: each is in the list in section 8 of the design, with a proposal.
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

/** A copy to calculate with, such as one with a single bus. It must never become the design. */
export const forReading = (p: Project, change: Partial<Plain>): Project => put(p, change);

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
  return put(p, { roles });
}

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
  return put(p, { roles: { ...p.roles, [messageId]: row } });
}

/** Takes a device out of every message, for when it is removed. */
export const unsubscribeAll = (p: Project, device: string): Project => put(p, {
  roles: Object.fromEntries(Object.entries(p.roles).map(([m, row]) => {
    if (!(device in row)) return [m, row];
    const { [device]: _gone, ...rest } = row;
    return [m, rest];
  })),
});

// ---------------------------------------------------------------------------
// What a message is

/** Adds a message, which nobody publishes yet. */
export const addDefinition = (p: Project, message: Message): Project => put(p, { messages: [...p.messages, message] });

/** Changes what a message is: its name, description, subsystem, signals and requirements. For everyone who sends it. */
export const editDefinition = (p: Project, at: Which<Message>, change: (m: Message) => Message): Project => {
  const mine = picks(at);
  return put(p, { messages: p.messages.map((m) => (mine(m) ? change(m) : m)) });
};

/** Removes a message with its roles. What it is sent on has to go first. */
export function removeMessage(p: Project, id: string): Project {
  const { [id]: _row, ...roles } = p.roles;
  return put(p, { messages: p.messages.filter((m) => m.id !== id), roles });
}

// ---------------------------------------------------------------------------
// What it is sent on

/** Sends a message on a bus, in the frames or on the channels it comes with. */
export const transmit = (p: Project, r: Realization): Project => put(p, { realizations: [...p.realizations, r] });

/** Stops sending what is meant. The caller keeps a note of the IDs. */
export const stopTransmitting = (p: Project, at: Which<Realization>): Project => {
  const gone = picks(at);
  return put(p, { realizations: p.realizations.filter((r) => !gone(r)) });
};

/** Puts a newly worked out transmission in the place of one, with frames of its own. */
export const replaceTransmission = (p: Project, at: Which<Realization>, _reach: Reach, next: Realization): Project => {
  const mine = picks(at);
  return put(p, { realizations: p.realizations.map((r) => (mine(r) ? next : r)) });
};

/** What belongs to one transmission and is never shared: its bus, title, notes and analog channels. */
export type OwnPart = Omit<Realization, 'frames'>;
export const editTransmission = (p: Project, at: Which<Realization>, change: (r: OwnPart) => OwnPart): Project => {
  const mine = picks(at);
  return put(p, {
    realizations: p.realizations.map((r) => {
      if (!mine(r)) return r;
      const next = change(r);
      return next === r ? r : { ...next, frames: r.frames };
    }),
  });
};

/** Changes the frames a message is sent in: how many there are, what each carries and where. */
export const editEncoding = (p: Project, at: Which<Realization>, _reach: Reach, change: (frames: Frame[], r: Realization) => Frame[]): Project => {
  const mine = picks(at);
  return put(p, { realizations: p.realizations.map((r) => (mine(r) ? { ...r, frames: change(r.frames, r) } : r)) });
};

/** Sets values of one frame. One that is undefined is taken away. */
export const setFrame = (p: Project, frameId: string, reach: Reach, change: Partial<Omit<Frame, 'id'>>): Project =>
  editEncoding(p, (r) => r.frames.some((f) => f.id === frameId), reach, (frames) => frames.map((f) =>
    (f.id === frameId ? (Object.fromEntries(Object.entries({ ...f, ...change }).filter(([, v]) => v !== undefined)) as unknown as Frame) : f)));
