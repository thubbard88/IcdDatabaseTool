import type { Device, Message, Project } from '../../core/model/types';
import { grouped, hasWords, wordsOf, type Group } from '../../core/catalogue';
import { deviceRows } from './deviceCatalogue';
import type { Family, Member, Members } from '../../core/instances/families';
import { busByName, realizationsOf } from '../../core/lookup';
import { searchText } from './messageSearch';

/** What the routing matrix shows, and which part of it is drawn. */

/** Up to this many cells the matrix is drawn whole. */
export const WHOLE = 1000;
export const isLarge = (p: Project) => p.messages.length * p.devices.length > WHOLE;

export type MessageGroup = 'none' | 'subsystem';
const NO_SUBSYSTEM = 'No subsystem';

export interface MatrixView {
  search: string;
  deviceSearch: string;
  bus: string;
  protocol: string;
  /** Subsystem.id */
  subsystem: string;
  device: string;
  /** Only messages with open checks. */
  openOnly: boolean;
  /** Only devices with a role in the messages listed. */
  withRole: boolean;
  group: MessageGroup;
  /** Devices down and messages across. */
  transposed: boolean;
  /** Buses and delivery in words in each cell, which takes more room. */
  detailed: boolean;
  /** Family.id of the definitions whose instances are folded away. */
  folded: string[];
}
const NO_FILTER = { search: '', deviceSearch: '', bus: '', protocol: '', subsystem: '', device: '', openOnly: false, withRole: false };
export const DEFAULT_MATRIX_VIEW: MatrixView = { ...NO_FILTER, group: 'none', transposed: false, detailed: false, folded: [] };
/** The same arrangement with nothing hidden. */
export const unfiltered = (view: MatrixView): MatrixView => ({ ...view, ...NO_FILTER });

/** Whether a message is on that bus, and on a bus of that protocol, and in that subsystem. An empty filter lets everything through. */
export const passesFilter = (p: Project, m: Message, { bus, protocol, subsystem }: Pick<MatrixView, 'bus' | 'protocol' | 'subsystem'>) =>
  (!subsystem || m.subsystemId === subsystem) &&
  ((!bus && !protocol) || realizationsOf(p, m.id).some((r) => (!bus || r.bus === bus) && (!protocol || busByName(p, r.bus)?.protocol === protocol)));

export interface MatrixRow {
  message: Message;
  place: number;
  subsystem: string;
  /** What a search looks through, in lower case. */
  hay: string;
}

export function matrixRows(p: Project): MatrixRow[] {
  const names = new Map(p.subsystems.map((s) => [s.id, s.name]));
  return p.messages.map((message, place) => {
    const subsystem = names.get(message.subsystemId) ?? NO_SUBSYSTEM;
    return { message, place, subsystem, hay: `${searchText(p, message)}\n${subsystem.toLowerCase()}` };
  });
}

/** The messages a search leaves, in project order. */
export function arrangeMessages(rows: MatrixRow[], search: string, group: MessageGroup): Group<Message>[] {
  const words = wordsOf(search);
  return grouped(rows.filter((r) => hasWords(r.hay, words)), (r) => [group === 'subsystem' ? r.subsystem : ''], (a, b) => a.place - b.place, [], NO_SUBSYSTEM)
    .map((g) => ({ title: g.title, rows: g.rows.map((r) => r.message) }));
}

/** What a device can be found by, as in the device catalogue. */
export const deviceTexts = (p: Project) => new Map(deviceRows(p, []).map((r) => [r.device.id, r.hay]));

export function findDevices(devices: Device[], texts: Map<string, string>, search: string): Device[] {
  const words = wordsOf(search);
  return words.length ? devices.filter((d) => hasWords(texts.get(d.id) ?? '', words)) : devices;
}

/** One message, or what stands above the instances of one definition. */
export type MatrixEntry =
  | { message: Message; member?: Member }
  | { family: Family; /** Those that the filters leave. */ messages: Message[]; folded: boolean };
export interface MatrixGroup {
  title: string;
  /** Messages, those that are folded away included. */
  count: number;
  entries: MatrixEntry[];
}

/** Puts the instances of a definition under one heading, where the first of them stands. A message that is the only one of its definition stays as it is. */
export function withFamilies(groups: Group<Message>[], members: Members, folded: readonly string[]): MatrixGroup[] {
  const shut = new Set(folded);
  return groups.map(({ title, rows }) => {
    const entries: MatrixEntry[] = [];
    const heads = new Map<string, Message[]>();
    for (const message of rows) {
      const family = members.get(message.id)?.family;
      const here = family && heads.get(family.id);
      if (here) here.push(message);
      else if (family) {
        const messages = [message];
        heads.set(family.id, messages);
        entries.push({ family, messages, folded: shut.has(family.id) });
      } else entries.push({ message });
    }
    return {
      title, count: rows.length,
      entries: heads.size ? entries.flatMap((e) => ('family' in e && !e.folded ? [e, ...e.messages.map((message) => ({ message, member: members.get(message.id) }))] : [e])) : entries,
    };
  });
}

/** One record that is drawn, or a run of records whose place is only kept free. */
export type Piece = { at: number } | { from: number; to: number };

/** The records `first` to `last`, and `also` wherever it is, with the gaps around them. */
export function pieces(count: number, first: number, last: number, also: number): Piece[] {
  const drawn: number[] = [];
  for (let i = Math.max(0, first); i <= Math.min(count - 1, last); i++) drawn.push(i);
  if (also >= 0 && also < count && !(also >= first && also <= last)) {
    if (also < first) drawn.unshift(also);
    else drawn.push(also);
  }
  const out: Piece[] = [];
  let next = 0;
  for (const at of drawn) {
    if (at > next) out.push({ from: next, to: at });
    out.push({ at });
    next = at + 1;
  }
  if (next < count) out.push({ from: next, to: count });
  return out;
}

/** Which record lies at a distance from the start. `starts` holds where each begins and, last, where all of them end. */
export function recordAt(starts: number[], distance: number): number {
  let [low, high] = [0, Math.max(0, starts.length - 2)];
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (starts[middle] <= distance) low = middle;
    else high = middle - 1;
  }
  return low;
}
