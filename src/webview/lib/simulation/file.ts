import type { OnLoss } from './words';

/**
 * The file for simulation and SIL/HIL. docs/simulation.md says what each part means, and docs/simulation.schema.json is
 * its schema. null always stands for something that is needed and not known, and is named in `notModelled`.
 */

export const FORMAT = 'icd-workbench-simulation';
/** Goes up when a reader of the old one would go wrong. A new field does not change it. */
export const FORMAT_VERSION = 1;

export type Kind = 'lru' | 'port' | 'bus' | 'signal' | 'message' | 'transmission' | 'frame' | 'subscription' | 'discrete' | 'analog-channel';
export interface GapItem { kind: Kind; id: string; detail?: string }
export interface Gap {
  code: string;
  /** not-stated: the ICD could say it. words-only: it does, in words that are not read. not-in-file: it does, but this file has no place for it. outside-icd: no ICD says it. */
  why: 'not-stated' | 'words-only' | 'not-in-file' | 'outside-icd';
  text: string;
  items: GapItem[];
}

export type Source =
  | { kind: 'baseline'; label: string; id: string; revision: string; checksum: string }
  /** `baseline` is the one it goes on from. */
  | { kind: 'working copy'; baseline?: string; checksum: string };

export interface Lru {
  id: string;
  name: string;
  title?: string;
  /** Only the other end of what this file is about, with only the ports that matter for it. */
  peer?: true;
  type?: { id: string; name: string };
  interface?: { id: string; name: string; revision: string; revisionId: string };
  /** For people. Nothing follows from it. */
  redundancy?: { group: string; channel: string };
  ports: PortEntry[];
  /** How it reads. Absent: it reads no message of this file. */
  sampling?: {
    /** `assumed` when nobody has chosen one. */
    method: { id: string; label: string; basis: 'stated' | 'assumed'; /** In sample periods. */ delay: { nominal: number; worst: number } } | null;
    rateHz: number | null;
  };
}
export interface PortEntry {
  /** Unique in the LRU. */
  id: string;
  name: string;
  /** Absent: not wired. */
  bus?: string;
  protocol: string | null;
  direction: 'transmit' | 'receive' | 'both' | null;
}
export interface PortRef { lru: string; port: string }

export interface BusEntry { id: string; name: string; protocol: string; draft?: true; /** Absent: it carries no frames. */ bitRate?: number | null; settings: { name: string; value: string }[] }

export interface SignalEntry {
  id: string;
  name: string;
  type: 'float' | 'bool' | 'enum' | 'uint';
  unit?: string;
  min?: number;
  max?: number;
  values?: { value: number; name: string; reserved?: true }[];
  /** The rate that is asked for. What is sent is in the frame. */
  neededRateHz?: number;
  onChange?: true;
  bandwidthHz?: number;
  maxChangePerSecond?: number;
  specifiedDelay: { ms: number; basis: 'stated' } | null;
  endToEndLimitMs?: number;
  validWhen?: string;
  stale: { text?: string; afterMs: number | null };
  loss: { text?: string; use: OnLoss | null };
}

export interface Variable { signal: string; variable: string; type: string; /** Of the variable, where it is stated and is not that of the signal. */ unit?: string; /** Name of the signal in the simulation that stands in for it. */ simulation?: string }
/** A variable for one path of its value, where the paths have variables of their own. */
export interface PathVariable extends Variable { /** FrameEntry.id, or the ID of an analog channel, which this file does not describe. */ frame: string; channel?: true; /** Of the receiver. Absent for a value that is sent. */ port?: string }

/** A message as one LRU publishes it. Two LRUs that send one definition have a message each. */
export interface MessageEntry {
  id: string;
  name: string;
  definition: { id: string; revision: string; revisionId: string } | null;
  publisher: string | null;
  signals: string[];
  /** One for each signal, whatever it is sent in. */
  variables: Variable[];
  /** Only for signals that are not in `variables`: those whose paths have variables of their own. */
  variablesByPath?: PathVariable[];
}

export interface Encoding {
  /** What generated code calls the frame. */
  name: string;
  protocol: string;
  bytes: number;
  extended?: boolean;
  fields: EncodedField[];
  label?: number[];
  parity?: { bit: number; kind: 'odd' | 'even' };
  unused: number[];
}
/** As in docs/wire-codecs.md. */
export interface EncodedField {
  name: string;
  title: string;
  signalId?: string;
  unit?: string;
  bits: number[];
  order?: 'little' | 'big';
  raw: { kind: 'unsigned' | 'signed' | 'float'; type: string };
  value: { kind: 'integer' | 'real' | 'bool' | 'enum'; type: string };
  scale: number;
  offset: number;
  range?: { from: number; to: number };
  limits?: { min: number; max: number };
  values?: { count: number; name: string }[];
  invalid: number[];
  reserved: { from: number; to: number }[];
}

export interface FrameEntry {
  id: string;
  name?: string;
  /** Absent on a bus whose frames have none. `number` is absent where it is only a text. */
  address?: { text: string; number?: number } | null;
  rateHz: number | null;
  jitterMs: number | null;
  payloadBytes: number | null;
  signals: string[] | null;
  /** The frame alone, and the longest from being queued to being received. */
  busTime: { transmissionMs: number; worstMs: number; basis: 'bounded' | 'estimated' } | null;
  encoding: Encoding | null;
}
/** One message on one bus. */
export interface TransmissionEntry { id: string; message: string; bus: string; /** Ports it can be sent by. */ from: PortRef[]; frames: FrameEntry[] }

/** One LRU reading one message, and so one source. */
export interface SubscriptionEntry {
  id: string;
  lru: string;
  message: string;
  /** The LRU it comes from. */
  source: string | null;
  input?: { id: string; name: string; required: boolean };
  /** Each transmission that reaches it, by which ports. Empty: nothing does. */
  paths: { transmission: string; from: PortRef[]; to: PortRef[] }[];
  variables: Variable[];
  /** As in MessageEntry. */
  variablesByPath?: PathVariable[];
}

export interface SimulationFile {
  format: typeof FORMAT;
  formatVersion: typeof FORMAT_VERSION;
  generator: string;
  source: Source;
  scope: { kind: 'system' } | { kind: 'lru'; lru: string };
  lrus: Lru[];
  buses: BusEntry[];
  signals: SignalEntry[];
  messages: MessageEntry[];
  transmissions: TransmissionEntry[];
  subscriptions: SubscriptionEntry[];
  notModelled: Gap[];
}
