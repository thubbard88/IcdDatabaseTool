/** The tables that describe the aircraft, and the few functions that write their rows. Everything here is invented. */

export interface Sig {
  name: string;
  type: 'float' | 'uint' | 'bool' | 'enum';
  rateHz: number;
  desc: string;
  unit?: string;
  min?: number;
  max?: number;
  res?: number;
  values?: string[];
  /** A systems engineer's word on what is critical: valid when, stale after, value on loss and an end-to-end limit. */
  crit?: boolean;
  /** Name of the signal that says this one can be used. */
  valid?: string;
  onLoss?: string;
  bw?: number;
  maxRate?: number;
  up?: string;
  latencyMs?: number;
  /** In place of the generous one that a critical signal gets by itself. */
  endToEndMs?: number;
  accuracy?: number;
}
type More = Partial<Sig>;

/** A number with a range and a resolution. */
export const F = (name: string, unit: string, min: number, max: number, res: number, rateHz: number, desc: string, more: More = {}): Sig =>
  ({ name, type: 'float', unit, min, max, res, rateHz, desc, ...more });
/** A count. */
export const U = (name: string, unit: string, max: number, rateHz: number, desc: string, more: More = {}): Sig =>
  ({ name, type: 'uint', unit, min: 0, max, res: 1, rateHz, desc, ...more });
export const B = (name: string, rateHz: number, desc: string, more: More = {}): Sig => ({ name, type: 'bool', rateHz, desc, ...more });
/** An enumeration: "OFF ARMED ACTIVE". */
export const E = (name: string, values: string, rateHz: number, desc: string, more: More = {}): Sig =>
  ({ name, type: 'enum', values: values.split(' '), rateHz, desc, ...more });

/** One message that a unit sends. `via` is one bus, or two where it takes two paths; `{n}` is the number of the LRU. */
export interface Out {
  key: string;
  via: string[];
  signals: Sig[];
  /** Added in revision 1.1 of the description, so that an LRU on 1.0 does not send it. */
  newer?: boolean;
  desc?: string;
  /** For a message whose identifiers a supplier document fixes: the CAN ID, and the ARINC 429 labels in the order of the words. */
  canId?: number;
  labels?: string[];
  /** Sent at another rate than the signal asks for. */
  sendHz?: (signal: string, protocol: string) => number;
}
export const O = (key: string, via: string | string[], signals: Sig[], more: Partial<Out> = {}): Out => ({ key, via: [via].flat(), signals, ...more });

export interface Lru { name: string; title: string; channel?: string; /** Stays on revision 1.0. */ old?: boolean }
/** One description, and the LRUs installed from it. */
export interface Unit {
  key: string;
  /** LRU type: the hardware. Units that name the same one share it. */
  type: string;
  subsystem: string;
  name: string;
  group?: string;
  /** How often it reads its inputs, in Hz. */
  sample?: number;
  /** Has software variables for what it sends and receives. */
  software?: boolean;
  lrus: Lru[];
  outs: Out[];
}

/** Who reads what: each of `to` reads the messages `outs` of the LRU `from`. */
export interface Read {
  to: string[];
  from: string;
  outs: string[];
  /** On every bus of the message, not on the first alone. */
  both?: boolean;
  /** Name of the input, for units whose LRUs read from different sources. Followed by the message. */
  as?: string;
}
export const R = (to: string | string[], from: string, outs: string, more: Partial<Read> = {}): Read => ({ to: [to].flat(), from, outs: outs.split(' '), ...more });

/** A hard-wired signal from one LRU to another. */
export interface Disc { from: string; to: string; names: [name: string, on: string, off: string][] }
/** A signal on a wire pair of its own. */
export interface Ana { from: string; out: string; volts: [number, number] }

export interface System { units: Unit[]; reads: Read[]; discretes?: Disc[] }
