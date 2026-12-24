import type { Bus, Frame, Layout } from '../../model/types';
import type { BusBound } from '../busBound';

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

/** The parts of a bus the rules read. The protocol is any text, so that one with no entry can be reported. */
export type BusView = Pick<Bus, 'name' | 'settings' | 'bitRate' | 'loadLimitPct'> & { protocol: string };

export interface Setting {
  label: string;
  /** Text a new bus starts with. */
  initial: string;
  /** Why the text cannot be used. Left out where the text is only kept, not calculated with. */
  problem?: (text: string) => string | undefined;
}

/** What a new bus starts with. */
export interface Defaults {
  /** Short prefix suggested for a new bus name. */
  prefix: string;
  bitRate: number;
  loadLimitPct: number;
  color: string;
  fill: string;
  /** The setting that holds the speed stored as the bus's bit rate. */
  rateLabel: string;
  settings: Setting[];
}

/** Bits sent at one rate. */
export interface WirePart {
  what: string;
  bits: number;
  /** Missing when the bus has no bit rate. */
  bitRate?: number;
}

export interface WireTime {
  /** All bits, at whatever rate. Dividing this by one bit rate is wrong where there are two: use `ms`. */
  bits: number;
  /** Missing when the bus has no bit rate. */
  ms?: number;
  parts: WirePart[];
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
  /** Why text that is not empty cannot be used. */
  problem: (bus: BusView, text: string) => string | undefined;
  of: (f: Frame) => FrameId;
  /** Whether two usable addresses would collide on the bus. */
  clash: (a: string, b: string) => boolean;
  /** The integer the generated header declares. */
  code: (text: string) => number | undefined;
}

export interface PayloadRule {
  limit: (bus: BusView) => Answer<{ bytes: number; why: string }>;
  /** Set when every frame is the same size. */
  fixed?: { bytes: number; what: string };
  /** Set when only some sizes can be sent. `next` is the smallest that holds this many bytes. */
  sizes?: { next: (bytes: number) => number | undefined; what: string };
  /** How a size is shown: "DLC 8", "8 bytes". */
  text: (bytes: number | undefined) => string | undefined;
}

export type DelayRule =
  /** Frames wait for each other in the order of their addresses, lowest first, and are never interrupted. */
  | { kind: 'priority' }
  /** Frames are sent when a schedule says so. */
  | { kind: 'schedule'; bounds: (bus: BusView, frames: Frame[]) => Map<string, BusBound> }
  /** The order is not known. A frame alone on the bus still has a bound. */
  | { kind: 'unknown'; reason: (bus: BusView) => string };

/** How auto-assign fills frames. */
export interface Packing {
  /** Fields side by side in bits, whole-byte fields in one datagram, or one word a number with flags sharing words. */
  style: 'bits' | 'bytes' | 'words';
  /** Bits for signals in one frame. */
  capacityBits: number;
  /** Payload to send for this many bytes of fields. Undefined when it does not fit. */
  payloadFor: (bytes: number) => number | undefined;
}

export interface LoadText {
  /** What one message puts on the wire. `bits` is the size of its first frame. */
  row: (frames: Frame[], bits: number) => string;
  /** Behind the percentage. */
  total: (bus: BusView, load: Load) => string;
  /** Count frames under this name, instead of publishers. */
  counts?: string;
}

export interface Drawing {
  /** An empty layout for a payload, holding only the fields the protocol itself puts there. */
  layout: (payloadBytes: number, address?: string) => Layout;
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
  screen: 'buses' | 'discretes';
  /** Undefined when it is not created on Buses. */
  defaults: Defaults | undefined;
  /** One line shown next to the bus name. */
  kind: (bus: Pick<BusView, 'settings' | 'bitRate'>) => string;
  /** Why the settings cannot be calculated with. Load, payload and delay are then not assessed. */
  unreadable: (bus: BusView) => string | undefined;
  /** Undefined when it carries no frames, so nothing is addressed, sized, timed, packed or drawn. */
  address: AddressRule | undefined;
  payload: PayloadRule | undefined;
  /** Longest the frame can take, with everything that keeps the next one waiting. */
  wire: ((bus: BusView, f: Frame) => Answer<WireTime>) | undefined;
  /** Share of the bus in use. Undefined means the time of each frame at the rate it is sent. */
  load: ((bus: BusView, frames: Frame[]) => Answer<Load>) | undefined;
  loadText: LoadText | undefined;
  delay: DelayRule | undefined;
  assumption: (bus: BusView) => Answer<string>;
  /** True when one device transmits and the rest receive. */
  singleTransmitter: boolean;
  packing: ((bus: BusView) => Answer<Packing>) | undefined;
  drawing: Drawing | undefined;
  ports: PortRule;
}

/** Leaving a key out means nobody has said. Setting it to undefined means there is nothing to say. */
export type ProtocolEntry = { name: string } & Partial<Rules>;
export type CompleteEntry = { name: string } & Rules;
