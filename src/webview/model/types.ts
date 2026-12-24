/**
 * The ICD data model. Three layers, as in the requirements:
 * devices (LRUs and their ports), the logical layer (signals grouped into
 * messages) and the physical layer (buses, and realizations that put a
 * message on a bus).
 */

export type Role = 'P' | 'S' | '';
export type Protocol = 'CAN' | 'ARINC 429' | 'Ethernet' | 'RS-422' | 'Discrete';

export interface EnumValue {
  value: number;
  name: string;
  meaning: string;
  reserved?: boolean;
}

/** A global, uniquely named definition. Its specification is fixed once baselined. */
export interface Signal {
  id: string;
  name: string;
  /**
   * What the signal is, in words and equations: plain text with LaTeX maths as
   * $inline$ or $$display$$. Explanatory, so editing it does not make a new signal.
   */
  description?: string;
  type: 'float' | 'bool' | 'enum' | 'uint';
  unit?: string;
  /** Functional range as written in the ICD. */
  range?: string;
  resolution?: string;
  /** Numeric bounds, when the range is numeric. Used by the range-fit check. */
  min?: number;
  max?: number;
  rateHz?: number;
  onChange?: boolean;
  latencyMs?: number;
  bandwidthHz?: number;
  enumValues?: EnumValue[];
  owner?: string;
  validWhen?: string;
  staleAfter?: string;
  valueOnLoss?: string;
  positiveDirection?: string;
  /** Set on a retired signal: the ID of the signal that replaced it. */
  retiredBy?: string;
  /** Set on a replacement: the ID of the signal it replaced. */
  replaces?: string;
}

export interface Subsystem {
  id: string;
  name: string;
  collapsed?: boolean;
}

export interface Requirement {
  id: string;
  title: string;
}

/** A named grouping of signals. It has no rate of its own. */
export interface Message {
  id: string;
  name: string;
  subsystemId: string;
  description?: string;
  status?: 'Modified' | 'Added';
  signalIds: string[];
  requirements: Requirement[];
}

export interface Port {
  name: string;
  bus: string;
  /** For single-transmitter links. */
  role?: 'Transmitter' | 'Receiver';
}

export interface Device {
  /** Short name, unique: ADC-1, FCC-A. */
  id: string;
  title: string;
  ports: Port[];
  supplier?: string;
  hardwarePart?: string;
  softwarePart?: string;
  assuranceLevel?: string;
  power?: { supply?: string; typical?: string; maximum?: string; holdUp?: string; powerUp?: string };
  /** How this LRU samples the signals it receives, and how often. */
  sampling?: { method: string; rateHz?: number };
  /** Top-left corner on the connectivity diagram. */
  diagram: { x: number; y: number };
}

/**
 * A way of turning received samples into the value an LRU uses.
 * Delays are in sample periods. The value error is factor · w^order · A, where
 * w = 2·pi·bandwidth·period and A is half the signal's range.
 */
export interface SamplingMethod {
  id: string;
  label: string;
  summary: string;
  delay: { nominal: number; worst: number };
  error: { order: 1 | 2; nominal: number; worst: number };
  /** Set on methods defined by the project rather than built in. */
  custom?: boolean;
}

export type BusDiagram =
  | { kind: 'bar'; x: number; y: number; w: number }
  | { kind: 'link'; route: 'over' | 'straight' }
  | { kind: 'stub'; x: number; y: number; w: number };

export interface Bus {
  /** Short name, unique: CAN-A. */
  name: string;
  id: string;
  protocol: Protocol;
  /** One-line description: "CAN, 500 kbit/s". */
  kind: string;
  bitRate?: number;
  loadLimitPct?: number;
  /** Protocol-specific settings, in display order. */
  settings: [label: string, value: string][];
  draft?: boolean;
  color: string;
  fill: string;
  diagram: BusDiagram;
}

/** How one field of a layout appears in generated code. */
export interface CodeField {
  name: string;
  unit?: string;
  /** Type when the struct holds engineering values. */
  value: string;
  /** Type when the struct holds raw counts. */
  raw: string;
  scale?: number;
  offset?: number;
  /** Bit position and length, when they differ from the layout field. */
  startBit?: number;
  bitLength?: number;
}

export interface LayoutField {
  tag: string;
  name: string;
  /** In layout units (bits or bytes), counted from zero. */
  start: number;
  len: number;
  color: string;
  detail: string;
  /** The catalogue signal this field carries. Absent for protocol fields. */
  signalId?: string;
  code?: CodeField | CodeField[];
}

export interface Layout {
  unit: 'bit' | 'byte';
  total: number;
  perRow: number;
  /** Heavier separator every this many units; 0 for none. */
  major: number;
  /** Highest unit on the left of each row. */
  reversed: boolean;
  /** Number shown for the first unit: 0 or 1. */
  origin: number;
  colLeft: string;
  colRight: string;
  tickNote: string;
  /** The frame or label the layout describes, when a realization has several. */
  frame?: string;
  fields: LayoutField[];
}

/** One frame, word or datagram as sent on the wire. */
export interface Frame {
  /** A429 label, or empty for a single-frame realization. */
  label?: string;
  rateHz: number;
  payloadBytes?: number;
  signalIds?: string[];
}

/** One physical definition of a message on one bus. */
export interface Realization {
  id: string;
  messageId: string;
  bus: string;
  /** Shown for illustration only; left out of loading, timing and routing. */
  example?: boolean;
  title: string;
  rateNote?: string;
  note?: string;
  frames: Frame[];
  layout?: Layout;
  code?: { name?: string; id: string; bytes: number; icdId?: string };
}

export interface SoftwareMapping {
  device: string;
  signalId: string;
  variable: string;
  type: string;
  requirement: string;
  /** Name of the signal in the simulation that stands in for this variable. */
  simulation?: string;
}

export interface Discrete {
  id: string;
  name: string;
  type: string;
  activeState: 'Ground' | 'Open';
  unpoweredSource: 'Ground' | 'Open';
  pins: string;
  trueLabel: string;
  falseLabel: string;
}

export interface DiscreteLink {
  bus: string;
  from: string;
  to: string;
  discretes: Discrete[];
  /** Label and value; an empty value is not set yet. JSON has no undefined, so unset is ''. */
  source: [string, string][];
  receiver: [string, string][];
}

/** signal name, interface, direction, wire, goes to */
export type PinDef = [string, string, string, string, string];

export interface Connector {
  dev: string;
  ref: string;
  type: string;
  gender: 'pin' | 'socket';
  pins: Record<string, PinDef>;
}

export interface ConnectorType {
  id: string;
  label: string;
  family: 'D-sub' | 'D38999' | 'Custom';
  standard: string;
  shape: 'D' | 'round' | 'rect';
  rows: number[];
  labels: 'numbers' | 'letters' | 'list';
  list?: string[];
}

export interface DiffRow {
  item: string;
  ref: string;
  field: string;
  before: string;
  after: string;
}

export interface PendingChange {
  item: string;
  id: string;
  kind: 'modified' | 'added';
  summary: string;
  rows: DiffRow[];
  impact?: { update: string[]; notAffected: string[]; requirements: string[]; warning?: string };
}

export interface Revision {
  rev: string;
  message: string;
  author?: string;
  date?: string;
}

export interface Baseline {
  label: string;
  state: 'Released' | 'Superseded';
  date?: string;
}

export interface CompareRow {
  name: string;
  id: string;
  change: 'Added' | 'Retired' | 'Modified';
  meaning: string;
}

export interface Project {
  baselineLabel: string;
  baseline: string;
  nextRelease: string;
  signals: Signal[];
  subsystems: Subsystem[];
  messages: Message[];
  devices: Device[];
  buses: Bus[];
  realizations: Realization[];
  /** roles[messageId][deviceId] */
  roles: Record<string, Record<string, Role>>;
  mappings: SoftwareMapping[];
  discreteLinks: DiscreteLink[];
  connectors: Connector[];
  connectorTypes: ConnectorType[];
  changes: PendingChange[];
  commitDraft: string;
  history: Revision[];
  baselines: Baseline[];
  approvals: string[];
  compare: CompareRow[];
  /** Sampling methods this project adds to the standard ones. */
  samplingMethods?: SamplingMethod[];
}
