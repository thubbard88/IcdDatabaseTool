import type { Bus, Frame, Layout } from '../model/types';
import type { BusBound } from '../../webview/lib/busBound';

/**
 * What one protocol has to say about itself. Everything the tool works out about a bus asks its entry here, so a
 * protocol is added by adding an entry. A rule an entry leaves out is reported as not assessed, never as zero or
 * as no limit: see index.ts, which is the only thing the rest of the program should call.
 */

/** An answer, a reason why the question does not apply, or a reason why nobody knows. */
export type Answer<T> =
  | { status: 'known'; value: T }
  /** Settled: there is no such thing here. RS-422 sets no largest payload. */
  | { status: 'none'; reason: string }
  /** Open: must be shown as not assessed, and must keep a rule from passing. */
  | { status: 'unassessed'; reason: string };

export const known = <T>(value: T): Answer<T> => ({ status: 'known', value });
export const none = (reason: string): Answer<never> => ({ status: 'none', reason });
export const unassessed = (reason: string): Answer<never> => ({ status: 'unassessed', reason });

/** The parts of a bus the rules read. */
export type BusView = Pick<Bus, 'name' | 'protocol' | 'settings' | 'bitRate' | 'loadLimitPct'>;
/** The parts of a frame that its length rests on. */
export type FrameView = Pick<Frame, 'payloadBytes' | 'address'>;

/**
 * How the text of a setting is read. One that cannot be read makes everything that rests on it unknown: it is never
 * replaced by a guess, or by the last value that could be read.
 */
export interface Reader<T = unknown> {
  read: (text: string) => T | undefined;
  /** What to type instead. */
  hint: string;
  /** Used when the bus does not list the setting. Without one it has to be set. */
  usual?: T;
}

/** What a bus setting has a say in. With none, it is only recorded. */
export type Affects = 'load' | 'timing' | 'checks' | 'code';

/** What the "?" beside a setting says. test/hints.test.tsx holds it to what the setting really does. */
export interface SettingHelp {
  /** What the setting means. */
  text: string;
  affects: readonly Affects[];
  /** What in the tool it changes, or that it changes nothing. */
  changes: string;
}

export interface Setting {
  label: string;
  help: SettingHelp;
  /** Text a new bus starts with. */
  initial: string;
  /** Left out where the text is only kept, not calculated with. */
  reader?: Reader;
  /** What is wrong with the text as it is stored, although it can be read. */
  stored?: (bus: BusView) => string | undefined;
}

/** What a new bus starts with. */
export interface Defaults {
  /** Short prefix suggested for a new bus name. */
  prefix: string;
  /** Missing when a bus type of the project gives none. */
  bitRate?: number;
  loadLimitPct?: number;
  color: string;
  fill: string;
  /** The setting that holds the speed stored as the bus's bit rate. Its reader gives bits per second. */
  rateLabel: string;
  settings: Setting[];
  /** Settings a new bus does not start with, but that data can hold. They are only kept. */
  alsoKept?: { label: string; help: SettingHelp }[];
}

/** Bits sent at one rate. */
export interface WirePart {
  what: string;
  bits: number;
  /** Where the bits are so many for each payload byte and nothing else: how they come about. */
  each?: { bytes: number; bits: number };
  /** Missing when the bus has no bit rate. */
  bitRate?: number;
}

export interface Load {
  /** Share of what the bus can carry. */
  pct: number;
  bitsPerSecond: number;
  framesPerSecond: number;
}

/** What a frame is addressed by, from the frame as stored. */
export interface FrameId {
  /** As text: "0x18F", "0206". */
  text?: string;
  /** What to call the frame, when it has a name. */
  name?: string;
  /** Why the stored value cannot be relied on. */
  doubt?: string;
}

export interface AddressRule {
  /** "frame ID", "label" */
  noun: string;
  /** Column heading and field name: "Frame ID". */
  title: string;
  /** An example, shown in an empty box. */
  placeholder: string;
  /** Set when the address is also what the frame is called, as an ARINC 429 label is. */
  isName?: boolean;
  /** Why text that is not empty cannot be used. */
  problem: (bus: BusView, text: string) => string | undefined;
  of: (f: Frame) => FrameId;
  /** What a frame changes when it is given an address. Left out where that is only the address. */
  change?: (f: Frame, text: string) => Partial<Frame>;
  /** Whether two usable addresses would collide on the bus. */
  clash: (a: string, b: string) => boolean;
  /** The same address however it was typed, to show one that collides: 0x18F for 399. Left out where that is the text itself. */
  normal?: (text: string) => string | undefined;
  /** The integer the generated header declares, when that is not the address itself. */
  code?: (text: string) => string | undefined;
}

export interface PayloadRule {
  limit: (bus: BusView) => Answer<{ bytes: number; why: string }>;
  /** Settings the limit rests on. */
  rests?: string[];
  /** Set when every frame is the same size. */
  fixed?: { bytes: number; what: string; text: string };
  /** Set when only some sizes can be sent. `next` is the smallest that holds this many bytes. */
  sizes?: { next: (bytes: number) => number | undefined; what: string };
  /** A frame that carries no data can be meant. Otherwise a size of zero is one nobody has set. */
  mayBeEmpty?: boolean;
  /** Set when a size is written as a length code that equals it: "DLC 8". */
  dlc?: boolean;
}

/** `noPriority` says what decides the order instead, where a frame has no priority to set. */
export type DelayRule =
  /** Frames wait for each other in the order of their addresses, lowest first, and are never interrupted. `highest` is the largest there is. */
  | { kind: 'priority'; highest: (bus: BusView) => number }
  /** Frames are sent when a schedule says so, whatever their size. */
  | { kind: 'schedule'; noPriority: string; bounds: (bus: BusView, frames: Frame[]) => Map<string, BusBound> }
  /** The order is not known. A frame alone on the bus still has a bound. */
  | { kind: 'unknown'; noPriority: string; reason: (bus: BusView) => string };

/** How auto-assign fills frames. They are never larger than the payload limit, which has only one source. */
export interface PackingRule {
  /** Fields side by side in bits, whole-byte fields in one datagram, or one word a number with flags sharing words. */
  style: 'bits' | 'bytes' | 'words';
  /** Bits for signals in one frame, where the payload limit does not say. */
  capacityBits?: number;
  /** What the engineer should know about the frames proposed. */
  note?: string;
}

export interface LoadText {
  /** What one message puts on the wire. `bits` is the size of its first frame, missing when that is not known. */
  row: (frames: Frame[], bits: number | undefined) => string;
  /** Behind the percentage. */
  total: (bus: BusView, load: Load) => string;
  /** Count frames under this name, instead of publishers. */
  counts?: string;
}

/** What a frame is told from the others by, in a list of them. */
export interface ScheduleId {
  /** As it is written here, also where it cannot be used. */
  text?: string;
  /** Its place in the list. Missing when it cannot be used. */
  order?: number;
  doubt?: string;
  /** A second part that tells two frames with one identifier apart, where the ICD records it. */
  source?: string;
  /** What to say about that part. */
  note?: string;
}

/** For a bus whose frames are listed one by one, as the words of ARINC 429 are, and not only by message. */
export interface ScheduleRule {
  /** "Word schedule" */
  title: string;
  /** What one frame is called. */
  unit: string;
  /** Column of identifiers, and the noun for one. */
  idTitle: string;
  ids: string;
  /** Text of the button that adds one. */
  add: string;
  idOf: (f: Frame) => ScheduleId;
  /** The settings that its times rest on, in words. */
  facts: (bus: BusView) => string[];
  /** Setting in which somebody may have written who transmits. */
  senderSetting: string;
  /** Where the parts usually are, for a frame that nobody has laid out. */
  /** A part that is `stated` has to say what its bits mean, in a layout that lists it. */
  parts: { name: string; start: number; len: number; id?: boolean; data?: boolean; stated?: 'sdi' | 'ssm' }[];
}

export interface Drawing {
  /** The byte order of `layout` is only a proposal, because nobody has said what the bus uses. */
  orderOpen?: boolean;
  /** An empty layout for a payload, holding only the fields the protocol itself puts there. */
  layout: (payloadBytes: number, more?: { address?: string; numeric?: boolean }) => Layout;
  /** The bus sends whole words, so a value has no byte order to state. */
  wholeWords?: boolean;
  /** How positions are counted, when that differs from what the layout says. */
  convention?: (l: Layout) => string;
}

export interface PortRule {
  /** Names that stand for a rate, in lower case: high, low. */
  namedRates?: Record<string, number>;
  /** Text to store for a rate, when it is more than the number. */
  rateSetting?: (bps: number) => string | undefined;
  /** Ports of other protocols that can be wired to this one, by their protocol and variant. */
  accepts?: (protocol: string, variant: string | undefined) => boolean;
}

/** Everything a protocol answers. An entry of our own fills in all of it, which the compiler checks. */
export interface Rules {
  /** Where its links are edited. */
  screen: 'buses' | 'discretes' | 'analog';
  /** Frames, one wire pair for each analog signal, or the level of a single wire. */
  carries: 'frames' | 'channels' | 'levels';
  /** Undefined when it is not created on Buses. */
  defaults: Defaults | undefined;
  /** One line shown next to the bus name. */
  kind: (bus: Pick<BusView, 'settings' | 'bitRate'>) => string;
  /** Why settings that can each be read still cannot be calculated with. Reads on as "..., so its load is not judged". */
  conflict: ((bus: BusView) => string | undefined) | undefined;
  /** Undefined when it carries no frames, so nothing is addressed, sized, timed, packed or drawn. */
  address: AddressRule | undefined;
  payload: PayloadRule | undefined;
  /** Its framing is part of what describes a message: the settings of the link say how the bytes of one are told apart. */
  framing?: true;
  /** Longest the frame can take, with everything that keeps the next one waiting. */
  wire: ((bus: BusView, f: FrameView) => Answer<WirePart[]>) | undefined;
  /** Share of the bus in use. Undefined means the time of each frame at the rate it is sent. */
  load: ((bus: BusView, frames: Frame[]) => Load) | undefined;
  loadText: LoadText | undefined;
  delay: DelayRule | undefined;
  /** What the load and delay figures take for granted. */
  assumption: ((bus: BusView) => string) | undefined;
  /** True when one device transmits and the rest receive. */
  singleTransmitter: boolean;
  packing: PackingRule | undefined;
  drawing: Drawing | undefined;
  /** Undefined where the messages on the bus are list enough. */
  schedule: ScheduleRule | undefined;
  ports: PortRule;
}

/** Leaving a key out means nobody has said. Setting it to undefined means there is nothing to say. */
export type ProtocolEntry = {
  name: string;
  /** Why a rule is left out, where there is more to say than that this version does not know it. */
  because?: (key: keyof Rules) => string | undefined;
} & Partial<Rules>;
export type CompleteEntry = { name: string } & Rules;
