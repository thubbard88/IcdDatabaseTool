import type { HardwareUse, InstanceDesign, Records } from '../instances/types';
import type { EffectivePolicy } from '../releasePolicy';
import type { Evaluation } from './evaluation';
/**
 * The ICD data model. Three layers, as in the requirements:
 * devices (LRUs and their ports), the logical layer (signals grouped into
 * messages) and the physical layer (buses, and realizations that put a
 * message on a bus).
 */

export type Role = 'P' | 'S' | '';
/** The name of a protocol in lib/protocols, or of a bus type of the project. One that is neither is shown as unknown, and kept. */
export type Protocol = string;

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
  /** Specified delay of the publishing LRU: longest time from a new value existing in it until its message is in the output buffer. */
  latencyMs?: number;
  /** End-to-end limit: longest acceptable time from the publisher having a new value to a receiving LRU using it. */
  endToEndMs?: number;
  /** Largest allowed error at the receiver, plus or minus, in the signal's unit. */
  accuracy?: number;
  bandwidthHz?: number;
  /** Fastest change: the most the value can change in one second, in the signal's unit. Above zero. */
  maxRate?: number;
  enumValues?: EnumValue[];
  owner?: string;
  validWhen?: string;
  staleAfter?: string;
  valueOnLoss?: string;
  positiveDirection?: string;
  /** Requirements this signal answers itself, besides those of its message. */
  requirements?: Requirement[];
  /** Set on a retired signal: the ID of the signal that replaced it. */
  retiredBy?: string;
  /** Set on a replacement: the ID of the signal it replaced. */
  replaces?: string;
  /** What library packages call it, so that the next version finds it. Several, as two suppliers can mean one signal. */
  libraryIds?: string[];
}

export interface Subsystem {
  id: string;
  name: string;
  collapsed?: boolean;
}

/** A requirement kept in another database. */
export interface Requirement {
  id: string;
  title: string;
  /** Where to read it. As stored, so check it with `webAddress` before opening it. */
  url?: string;
}

/** A named grouping of signals. It has no rate of its own. */
export interface Message {
  id: string;
  name: string;
  subsystemId: string;
  description?: string;
  signalIds: string[];
  requirements: Requirement[];
}

/** A setting that buses of a type have. */
export interface BusTypeSetting {
  /** Shown next to its box, and what a bus stores the text under. */
  name: string;
  unit?: string;
  /** What a new bus starts with, without the unit. Left out while nobody has said. */
  value?: string;
  /** What it is, in a sentence. Shown behind the "?" beside it on every bus. */
  description?: string;
}

/**
 * A kind of bus this project defines itself, for one the workbench has no rules for. Buses and ports refer to it by
 * its name, as they do to a protocol. Whatever is left out is not known, and no figure is worked out from it.
 */
export interface BusType {
  /** Unique, also among the protocols: "TTP". */
  name: string;
  description?: string;
  /** Where its rules come from: shared, single-sender, time-triggered or point-to-point, or the name of a protocol it follows. */
  base: string;
  settings: BusTypeSetting[];
  /** Largest payload of one frame. */
  maxPayloadBytes?: number;
  /** Bits sent with every frame besides its payload, the gap before the next one included. */
  overheadBits?: number;
  /** Bits sent for each payload byte: 8, or 10 with a start and a stop bit. */
  bitsPerByte?: number;
  /** What a frame is told apart by. `max` is the largest number, `noun` what it is called. */
  address?: { kind: 'number' | 'text' | 'none'; noun?: string; max?: number };
  color: string;
  fill: string;
}

/** What one port of an LRU type can do. Anything left out has not been defined, which is different from not possible. */
export interface PortType {
  /** Stable within the type: A429-TX2. */
  id: string;
  protocol: Protocol;
  /** "CAN 2.0B" */
  variant?: string;
  direction?: 'Transmit' | 'Receive' | 'Bidirectional';
  /** Bit rates it supports, in bit/s. */
  rates?: number[];
  electrical?: string;
  connectorPins?: string;
  /** Most messages it can handle, when the hardware sets a limit. */
  capacity?: number;
  /** Ports naming the same resource share it, so only one of them can be wired. */
  resource?: string;
}

/** A piece of hardware, defined once and installed as many times as needed. */
export interface DeviceType {
  id: string;
  name: string;
  manufacturer?: string;
  partNumber?: string;
  revision?: string;
  ports: PortType[];
  /** What library packages call it. */
  libraryIds?: string[];
  /** Why its ports were changed while a released specification was in use on it. */
  portChanges?: { text: string; reason: string }[];
}

export interface Port {
  name: string;
  /** Name of the bus it is wired to; '' while it is not wired. */
  bus: string;
  /** PortType.id in the device's type. */
  portId?: string;
  /** For single-transmitter links. */
  role?: 'Transmitter' | 'Receiver';
  /** "P1": the port itself, whatever it is called. Given when the project is saved, and never used again in the device. */
  id?: string;
}

/**
 * A device. The screens and lib/ read a project in which `id` is its short name, as in every reference to it, and `uid`
 * its permanent ID. In stored data `id` is the permanent ID and `name` the short name. See core/stored/names.ts.
 */
export interface Device {
  /** Short name, unique: ADC-1, FCC-A. In stored data the permanent ID: ICD-DEV-0001. */
  id: string;
  /** Permanent ID, which outlives the name. Never stored, and absent on a device of an old baseline. */
  uid?: string;
  /** Short name. Only in stored data. */
  name?: string;
  /** What requirement IDs call it. Set once, so that they stay when the name changes. */
  code?: string;
  /** Values of an older folder under names that now mean something else, kept as they were. */
  kept?: Record<string, unknown>;
  title: string;
  /** Subsystem.id: the part of the aircraft it belongs to. */
  subsystemId?: string;
  /** DeviceType.id: the hardware this is an installation of. */
  typeId?: string;
  ports: Port[];
  /** InterfaceRevision.id it is installed from. */
  interfaceRevision?: string;
  /** Which of several alike it is. For people only. */
  redundancy?: { group: string; channel: string };
  /** The frame ID that this unit is strapped to. `input` is an InterfaceInput.id whose input says that each unit has its own. */
  strapped?: { input: string; address: string }[];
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
 * Delays are in sample periods. The value error is factor · fastest change ·
 * period for order 1, and factor · sharpest bend · period² for order 2.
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
  /** Short name, unique: CAN-A. Other records refer to it by this, and in stored data by `id`. */
  name: string;
  /** Permanent. */
  id: string;
  /** What requirement IDs call it. Set once, so that they stay when the name changes. */
  code?: string;
  /** Values of an older folder under names that now mean something else, kept as they were. */
  kept?: Record<string, unknown>;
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

/** Raw counts, both ends included. */
export interface CodeRange {
  from: number;
  to: number;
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
  /** The signal this entry carries, when one layout field packs several. */
  signalId?: string;
  /** Raw counts that say the value is not valid. They decode to no engineering value. */
  invalid?: number[];
  /** Raw counts set aside. A sender never uses them and a receiver treats them as invalid. */
  reserved?: CodeRange[];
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
  /** Order of the bytes in a value that spans more than one, whether the layout is in bits or bytes. Absent when it is not recorded. */
  byteOrder?: 'little' | 'big';
  /**
   * Which end of its byte the first bit is at: the least significant (lsb0,
   * as in Intel order) or the most significant (msb0). Absent when it is not
   * recorded. Bit n is always in byte n / 8. Needed for a value that spans
   * bytes without filling them; it must then go with little and big in turn.
   */
  bitNumbering?: 'lsb0' | 'msb0';
  colLeft: string;
  colRight: string;
  tickNote: string;
  fields: LayoutField[];
}

/** One frame, word or datagram as sent on the wire. */
export interface Frame {
  /** Unique and never reused: ICD-PHY-0301-F1. */
  id: string;
  /** A429 label, or a short name when a realization has several frames. */
  label?: string;
  /** Identifier on the wire, as a C integer: 0x18F, 0206. Absent until one is chosen. */
  address?: string;
  rateHz: number;
  payloadBytes?: number;
  /** Signals it carries. May be left out when it is the only frame: it then carries the whole message. */
  signalIds?: string[];
  layout?: Layout;
  /** How the frame appears in generated code. */
  code?: { name?: string; bytes: number; icdId?: string };
  /** Stands in for the order on a CAN bus, lowest first, while there is no address. The bus goes by the address, so nothing else may be proven from this. */
  priority?: number;
  /** How late a frame can be queued after its period starts. */
  jitterMs?: number;
}

/** How a figure is known. A figure that is absent is missing, which is not the same as zero. */
export type Basis = 'datasheet' | 'measured' | 'assumed';

export interface Stated {
  value: number;
  basis: Basis;
  /** Document, test report or reason. */
  ref?: string;
}

/** A delay in ms. The nominal is taken to equal the worst when it is left out. */
export interface StatedSpan {
  nominal?: number;
  worst: number;
  basis: Basis;
  ref?: string;
}

/** abs is in the channel's electrical unit: V for voltage, mA for current. FS is the end's own range. */
export interface ErrorTerm extends Stated {
  unit: 'LSB' | '%FS' | 'ppmFS' | 'abs';
}
export interface DriftTerm extends Stated {
  unit: 'LSB/°C' | 'ppmFS/°C' | 'abs/°C';
}

/** Static errors of one end. Enter 0 with a note in `ref` for a term that does not apply. */
export interface AnalogErrors {
  offset?: ErrorTerm;
  gain?: ErrorTerm;
  /** Integral non-linearity of a converter; linearity of a transducer. */
  linearity?: ErrorTerm;
  /** Recorded and checked, not summed. */
  dnl?: ErrorTerm;
  reference?: ErrorTerm;
  /** RMS. */
  noise?: ErrorTerm;
  offsetDrift?: DriftTerm;
  gainDrift?: DriftTerm;
  referenceDrift?: DriftTerm;
  /** Operating range and the temperature the other terms are stated at. */
  tempC?: { min: number; max: number; statedAt: number };
  /** Effective number of bits, when a datasheet gives one. Shown, not used in a check. */
  enob?: Stated;
}

export interface AnalogFilter {
  /** 'butterworth' of order 1 is a single-pole RC. */
  response: 'none' | 'butterworth' | 'other';
  order?: number;
  cutoffHz?: Stated;
  /** Needed for every filter except 'none' and a butterworth of order 1. */
  delayMs?: StatedSpan;
  /** Attenuation the project requires at the lowest frequency that aliases, with the reason in `ref`. */
  requiredRejectionDb?: Stated;
}

export interface AnalogConverter {
  bits: number;
  coding: 'unsigned' | 'twos-complement';
  description?: string;
}

export interface AnalogEnd {
  /** Device.id */
  device: string;
  /** Port.name on that device. */
  port?: string;
  description?: string;
  /** 'converter' is a D/A output on a source and an A/D input on a receiver. */
  kind: 'converter' | 'direct';
  converter?: AnalogConverter;
  wiring: 'single-ended' | 'differential';
  /** Range at the connector pins, in V or mA. */
  range?: { low: number; high: number };
  /** Output impedance of a source, input impedance of a receiver. */
  impedanceOhm?: Stated;
  errors?: AnalogErrors;
  filter?: AnalogFilter;
  pins?: { connector: string; high: string; low?: string; shield?: string };
  /** Response of an end with no converter. */
  responseMs?: StatedSpan;
  /** The part of the description that the rest of this end is worked out from, but for `description` (issue 408). */
  use?: HardwareUse;
}

export interface AnalogSourceEnd extends AnalogEnd {
  updateRateHz?: number;
  transferMs?: StatedSpan;
  convertMs?: StatedSpan;
  settleMs?: StatedSpan;
  /** Whether the output is limited to the signal's range. */
  clamp?: boolean;
  /** What the pins do with the source unpowered. */
  unpowered?: 'zero' | 'open';
  /** Largest voltage a current output can drive. */
  complianceV?: Stated;
}

export interface AnalogReceiverEnd extends AnalogEnd {
  sampleRateHz?: number;
  /**
   * 'free-running': converted on the converter's own schedule and read later by software.
   * 'software': converted inside the receiving software's cycle and used in that cycle.
   */
  trigger?: 'free-running' | 'software';
  /** Channels sharing the converter in one scan; 1 when it is not multiplexed. */
  channelsInScan?: number;
  muxMs?: StatedSpan;
  acquireMs?: StatedSpan;
  convertMs?: StatedSpan;
  transferMs?: StatedSpan;
  /** Sense resistor of a current input. Its tolerance and drift go in `errors.gain` and `errors.gainDrift`. */
  senseOhm?: Stated;
  /** What the input reads with the wire open. */
  openInput?: 'low' | 'high' | 'floating';
  /** Electrical values outside which the receiver declares the signal invalid. */
  invalidBelow?: number;
  invalidAbove?: number;
  onInvalid?: string;
}

/** One signal on one wire pair, from one source to one or more receivers. */
export interface AnalogChannel {
  /** Unique and never reused: ICD-PHY-0308-A1. */
  id: string;
  signalId: string;
  /** Plain text with LaTeX maths, as Signal.description. */
  description?: string;
  quantity: 'voltage' | 'current';
  /** Two points of a straight line between engineering and electrical values. */
  scaling?: { engLow: number; engHigh: number; elecLow: number; elecHigh: number };
  source: AnalogSourceEnd;
  receivers: AnalogReceiverEnd[];
  cable?: { description?: string; resistanceOhm?: Stated };
  /** Name in generated code. */
  code?: { name?: string };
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
  /** On an analog link: one per signal of the message. `frames` is then empty. */
  channels?: AnalogChannel[];
  /** A layout from an earlier version that could not be matched to a frame. */
  unassignedLayout?: Layout;
}

/** A flight software variable: of a signal, or with `discreteId` of a discrete. core/discreteVariables.ts tells the two apart. */
export interface SoftwareMapping {
  device: string;
  /** Absent beside a `discreteId`, as `type` and `requirement` are. */
  signalId: string;
  variable: string;
  type: string;
  requirement: string;
  /** What the variable is in. Without one it is in the unit of the signal. */
  unit?: string;
  /** Name of the signal in the simulation that stands in for this variable. */
  simulation?: string;
  /** Subscription.id: which source the variable is for. Without one it is for the only one, or for a value that the LRU sends. */
  subscriptionId?: string;
  /** A frame ID or an analog channel ID: the physical path that the variable is for. Without one it is read by the paths there are. */
  frameId?: string;
  /** InstalledPort.id: where the LRU receives that frame. Absent for a value it sends. */
  port?: string;
  /** In place of `frameId`: it belongs to no path until a person gives it one. */
  unassigned?: true;
  /**
   * Discrete.id, in place of the signal and its path: what the software calls a discrete that the LRU sets or reads. It is
   * true or false, so nothing but `variable` and `simulation` stands beside it.
   */
  discreteId?: string;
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
  /** SharedWire.id in the part that the source of the link uses, and in that of the receiver. */
  fromWire?: string;
  toWire?: string;
}

export interface DiscreteLink {
  bus: string;
  from: string;
  to: string;
  discretes: Discrete[];
  /** Label and value; an empty value is not set yet. JSON has no undefined, so unset is ''. */
  source: [string, string][];
  receiver: [string, string][];
  /** The part of the description that the rows of an end are worked out from (issue 408). */
  sourceUse?: HardwareUse;
  receiverUse?: HardwareUse;
}

/** signal name, interface, direction, wire, goes to */
export type PinDef = [string, string, string, string, string];

export interface Connector {
  dev: string;
  ref: string;
  type: string;
  gender: 'pin' | 'socket';
  pins: Record<string, PinDef>;
  /** The part of the description that its type, contacts and what each is for are worked out from (issue 408). */
  use?: HardwareUse;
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

/** One value that changed, by item key and field path. See core/diff.ts. */
export interface FieldChange {
  path: string[];
  before?: unknown;
  after?: unknown;
  prev?: string;
}

/** A commit. Newest first in the project's history. */
export interface Revision {
  /** Label for people, given in order. Two people can both make an r120, so it does not identify the commit. */
  rev: string;
  /** Form of what `changes` and `design` describe: 2 refers to devices and buses by ID. Absent on a commit from before, which names them. */
  format?: number;
  /** Tells commits apart wherever they were made. Absent on revisions recorded before this was kept. See core/commits.ts. */
  id?: string;
  /** IDs of the commits it was made on: one, or several when it is the first after two lines were combined. */
  parents?: string[];
  /** Checksum of the whole committed design it left behind. */
  design?: string;
  message: string;
  author?: string;
  date?: string;
  /** Change request the commit answers. */
  request?: string;
  /** Exactly what it changed. Absent on revisions recorded before this was kept. */
  changes?: FieldChange[];
}

export type LossKind = 'lru' | 'bus' | 'connection';

/**
 * How many independent sources of a signal one LRU needs (issue #406, docs/design/source-loss.md). At most one for each signal
 * and LRU. It is a requirement, so it is in the design. LRUs go by permanent ID, also in memory. Only core/sourceNeeds.ts writes one.
 */
export interface SourceNeed {
  /** ICD-SRC-0611-0009: made of the signal and the LRU, so that two people who enter the same need change one record. */
  id: string;
  signalId: string;
  /** The LRU that receives the signal. */
  receiver: string;
  /** Independent sources while nothing is lost. */
  nominal: number;
  /** Independent sources that have to be left after any one of the losses. From 1 up to `nominal`. */
  minimum: number;
  /** While nothing is lost, `nominal` sources each arrive by a bus that none of the others needs. Absent where it is not asked. */
  separateBuses?: true;
  /** Which losses are looked at. Without it all of them. An empty list: only the delivery while nothing is lost. */
  losses?: LossKind[];
  /** LRUs that receive the signal and send it, and of which somebody states that they make the value themselves. Absent while there are none. */
  own?: { device: string; reason: string }[];
}

/**
 * How a design writes the IDs of its generated requirements. Part of the design, so that a release and an earlier commit
 * keep giving the IDs they gave: one without it numbers them by order, as every version up to 0.0.21 did.
 */
export interface RequirementIds {
  /** 2: made of permanent IDs. There is no other. */
  scheme: number;
  /** The latest commit when an existing project changed to this. Its design tells what every requirement was called before. */
  from?: string;
  /** What IDs call a device or bus, by its ID, where its code could not be told from that of another one. */
  codes?: Record<string, string>;
}

/* The software of a project as blocks (issue #428, docs/design/software-blocks.md). References go by permanent ID, in memory too. Every list is kept sorted by ID, and its order says nothing. */

/** In the design. A diagram of software, or one box in it. */
export interface SoftwareBlock {
  /** ICD-BLK-nnnnnn. Each part of a block has an ID that begins with it. */
  id: string;
  /** A C++ identifier. One under each parent, also without regard to case. */
  name: string;
  kind: BlockKind;
  description?: string;
  /** ID of a parent block. Absent: a root block, which is one program. */
  parent?: string;
  /** Root only: permanent IDs (Device.uid) of the LRUs that run it. */
  lrus?: string[];
  /** More than 0. Absent: the rate of its parent. */
  rateHz?: number;
  /** Whole, from 1: the step of the parent at which it runs first. Absent: 1. */
  startStep?: number;
  /** Whole, from 1, among its neighbours. Absent: follows the data. */
  order?: number;
  ports: BlockPort[];
  /** Kind code only. */
  source?: BlockSource;
  /** Kind chart only. */
  chart?: Chart;
  /** Kind logic only. */
  logic?: LogicDiagram;
  /** Low-level requirements that it owns. */
  lowLevel?: BlockRequirement[];
  /** High-level requirements that are allocated to it. */
  highLevel?: BlockRequirement[];
}
/** `parent` holds other blocks, `code` is written by hand, `chart` and `logic` are drawn and generated. */
export type BlockKind = 'parent' | 'code' | 'chart' | 'logic';

export interface BlockPort {
  /** <block ID>-Pnnnnnn */
  id: string;
  /** A C++ identifier, one in each block. Of an out port it is the variable name, which is the name of the signal. */
  name: string;
  /** Why it is as it is, for who reads the program later. */
  description?: string;
  /** Whole, from 1: the order on screen and in code. Of two with one place the lower ID comes first. */
  place: number;
  direction: 'in' | 'out';
  /** Absent: not set yet. Never set for a call port. */
  type?: DataType;
  /** The line that feeds this port: the ID of the port, or of the logic element, that it comes from. */
  from?: string;
  /** The line of a call port: the ID of the next port on the way to the provider. */
  calls?: string;
  /** Makes it a call port: `out` calls, `in` provides. */
  call?: CallSignature;
  /** In: may have no line. */
  optional?: true;
  /** In: reads the value of the last step. */
  delayed?: true;
  /** In: the line may join two rates here. Of a bound in port of a root block, which has no line: the signal may arrive at another rate than it is read. */
  rateChange?: true;
  /** Out, code block: ID of the in port that it hands on unchanged. */
  passesOn?: string;
  /** Out: the value before the first step. Optional in: the value without a line. Of an enumeration the ID of a value. */
  initial?: string;
  /** Root only: which value of the ICD it is, for each LRU. */
  icd?: PortBinding[];
}

/** `base` is one of `BASIC_TYPES`, or the ID of a `BlockType`. With a `length` it is an array. */
export interface DataType { base: string; length?: number; unit?: string }
export const BASIC_TYPES = ['bool', 'int8', 'uint8', 'int16', 'uint16', 'int32', 'uint32', 'int64', 'uint64', 'float', 'double'] as const;
export type BasicType = (typeof BASIC_TYPES)[number];

/** Where the hand-written code of a block is. */
export interface BlockSource {
  form: 'function' | 'class';
  /** Relative to the source root, with "/". */
  path?: string;
  /** Of a class its full name. Absent for a function, as the block header fixes it. */
  symbol?: string;
  /** Bazel label of the library with this code: //src/nav:nav_filter */
  target?: string;
}

/** What a call port calls or provides. The function has the name of the port. */
export interface CallSignature { parameters: CallParameter[]; returns?: DataType }
/** `id` is <port ID>-Annnnnn. */
export interface CallParameter { id: string; name: string; place: number; type: DataType; direction: 'in' | 'out' }

/** What of the ICD a port of a root block is. `id` is <port ID>-Bnnnnnn, `lru` a Device.uid, absent: the same for all LRUs of the block. Either `signal`, with `message` if it must be a certain one, or `discrete`. */
export interface PortBinding { id: string; lru?: string; signal?: string; message?: string; discrete?: string }
/** `id` as the requirements tool has it. */
export interface BlockRequirement { id: string; title?: string; url?: string }

/** In the design. A data type of blocks that is not a basic one. */
export interface BlockType {
  /** ICD-BTY-nnnnnn */
  id: string;
  /** A C++ identifier, one in the project. */
  name: string;
  kind: 'struct' | 'enum' | 'opaque';
  description?: string;
  /** Struct. */
  members?: BlockTypeMember[];
  /** Enum: int8 to uint64, the C++ type below it. */
  base?: string;
  /** Enum: at least one. */
  values?: BlockEnumValue[];
  /** A type that exists in hand-written code: what to include. An opaque type such as `void*` needs none. For struct and enum both this and `cppName`, or neither. */
  header?: string;
  /** Its full C++ name, without "::" in front. */
  cppName?: string;
  /** Bazel label of the library with this header. */
  target?: string;
  /** Opaque and existing struct: a C++ expression, written into the program as it is. Absent: T{} */
  initial?: string;
}
/** `id` is <type ID>-Vnnnnnn. `number` is whole, as text. */
export interface BlockEnumValue { id: string; name: string; place: number; number: string; description?: string }
/** `id` is <type ID>-Mnnnnnn. */
export interface BlockTypeMember { id: string; name: string; place: number; type: DataType; initial?: string }

/** `start` is the state with the dot. */
export interface Chart { start?: string; states: ChartState[]; transitions: ChartTransition[] }
export interface ChartState {
  /** <block ID>-Snnnnnn */
  id: string;
  name: string;
  /** Why it is as it is, for who reads the program later. */
  description?: string;
  /** ID of the state around it. */
  outer?: string;
  /** The dot inside this state: ID of a substate. */
  start?: string;
  entry?: ChartAction[];
  during?: ChartAction[];
  exit?: ChartAction[];
}
/** Sets an out port. `id` is <state ID>-Annnnnn, `port` the ID of the port, `value` as typed, `unit` the one that it was typed in. */
export interface ChartAction { id: string; port: string; value: string; unit?: string }
export interface ChartTransition {
  /** <block ID>-Tnnnnnn */
  id: string;
  /** Why it is as it is, for who reads the program later. */
  description?: string;
  from: string;
  to: string;
  /** As typed, without [ ]. Absent: always true. */
  condition?: string;
  /** By port ID: the unit in which the numbers of the condition were written. */
  units?: Record<string, string>;
  /** Whole, from 1: among those of one state that leave it, or among its inner ones. */
  order: number;
}

export interface LogicDiagram { elements: LogicElement[] }
export interface LogicElement {
  /** <block ID>-Ennnnnn */
  id: string;
  name?: string;
  /** Why it is as it is, for who reads the program later. */
  description?: string;
  /** Any text is stored. Checks says when it is not on the list. */
  kind: string;
  /** Its lines: by port number, from '1', the ID of an in port of the block or of an element. */
  from?: Record<string, string>;
  /** Gates but NOT: how many in ports, from 1. */
  inputs?: number;
  /** compare */
  op?: '==' | '!=' | '<' | '<=' | '>' | '>=';
  /** constant, multiply, compare: one entry, or one for each element of a vector. */
  value?: string[];
  /** compare: == and != on float and double only. */
  tolerance?: string;
  /** constant, unit-delay, and compare with `value` or `tolerance`: what the number is, with its unit. */
  type?: DataType;
  /** unit-delay, latch: the value before the first step. */
  start?: string;
  /** latch. Absent: reset. */
  wins?: 'reset' | 'set';
  edge?: 'rising' | 'falling' | 'both';
  /** on-delay, off-delay */
  time?: { value: number; unit: 'ms' | 's' };
}

/** Beside the design. Where the boxes inside one block stand. `id` is that of the block, and `at` goes by the ID of what is drawn in it. */
export interface BlockPlaces { id: string; at: Record<string, { x: number; y: number }> }
/** Beside the design. Where files are, relative to the project folder, with "/", and how lists of requirements are read. */
export interface BlockSettings {
  sourceRoot?: string;
  generatedFolder?: string;
  /** Absent: BUILD.bazel is written. */
  bazel?: false;
  /** Who may use the libraries of BUILD.bazel, as labels. Absent: everybody. */
  bazelVisibility?: string[];
  /** Absent: the test programs are written. */
  tests?: false;
  requirementFiles?: string[];
  /** StrictDoc blocks that count as requirements beside REQUIREMENT, such as LOW_LEVEL. Without [ ]. */
  requirementBlocks?: string[];
  requirementLevels?: { by: 'id' | 'file'; high: string[]; low: string[] };
  retiredStatuses?: string[];
}

/** The parts of a project that make up the design, as opposed to its bookkeeping. */
export interface Design {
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
  /** Sampling methods this project adds to the standard ones. */
  samplingMethods?: SamplingMethod[];
  /** Hardware definitions. A device without one has ports whose capabilities are unknown. */
  deviceTypes?: DeviceType[];
  /** Kinds of bus this project defines itself. */
  busTypes?: BusType[];
  /** Absent on a design whose requirement IDs are numbered by order. */
  requirementIds?: RequirementIds;
  /** By ID. Absent while there are none. */
  sourceNeeds?: SourceNeed[];
  /** Blocks of software, and their types. By ID. Each is absent while there are none. */
  blocks?: SoftwareBlock[];
  blockTypes?: BlockType[];
  /**
   * What is stored of messages, roles and realizations, which are worked out from it: see lib/instances. By ID, whatever
   * the form of the rest. Absent on a design that was put together by hand, and on one from before format 4.
   */
  records?: Records;
}

/** Who a project is as a supplier of library packages. */
export interface LibrarySource {
  /** "example-avionics-482137": comes before every ID in its packages, as two projects can both have an ICD-DEF-0142. */
  namespace: string;
  /** Name of the supplier: "Example Avionics". */
  supplier: string;
}

/** A released, frozen copy of the committed design. */
export interface Baseline {
  label: string;
  /**
   * Form of `snapshot`: 4 holds the records of format 4, and 2 messages with their content, roles and whole frames. Absent on a
   * release from before devices and buses were referred to by ID. Each stays as it was released: see core/stored/oldNames.ts.
   */
  format?: number;
  state: 'Released' | 'Superseded';
  date?: string;
  /** Unique identity of this release: label, revision and checksum of its content. */
  id?: string;
  /** Revision it was made from. */
  revision?: string;
  actor?: string;
  checksum?: string;
  /** Version of the tool that made it. */
  generator?: string;
  /**
   * How the checks stood. `warnings` are the open ones; `reopened` is the part of them accepted before on other evidence.
   * `accepted` is absent on releases made before decisions were kept: `warnings` then counts every warning.
   * `decisions` also has those about coverage lost since the release before, which `accepted` does not count.
   */
  validation?: { errors: number; warnings: number; unassessed?: number; accepted?: number; reopened?: number; decisions?: Disposition[] };
  /** Approvals that counted for this content, and roles asked for that had none. Absent on releases made before this was kept. */
  approvals?: { given: ApprovalRecord[]; missing: string[] };
  /** The release policy it was judged by, in full. Absent on a release of a project without one, as are the next two. */
  policy?: { number: number; /** Of `effective`. */ checksum: string; effective: EffectivePolicy };
  /** What was found by that policy, as the workbench that released it reported it, or as the checker did where `checked` is there. */
  evaluation?: Evaluation;
  /** The second check by an account of its own (issue 405). Only on a release of a governed project, and `null` on one that asked for none. */
  checked?: Checked | null;
  /** Absent on baselines recorded before snapshots were kept; those cannot be exported. */
  snapshot?: Design | InstanceDesign;
}

/** The evidence that a governed release rests on, as the server writes it: section 4 of docs/design/release-policy.md. */
export interface Checked {
  /** The account that checked it. */
  name: string;
  /** When, in UTC. */
  date: string;
  /** The checker, as it said of itself: its version and the checksum of its file. */
  version: string;
  sha256: string;
  /** The number of the event that holds the evidence. */
  event: number;
}

/** A warning someone decided to live with. Applies only while the evidence is what they saw. */
export interface Disposition {
  /** Finding.id: the rule and the record it is about. */
  finding: string;
  /** As shown when it was accepted. */
  item: string;
  text: string;
  /** Finding.evidence at that moment. */
  evidence: string;
  reason: string;
  reviewer: string;
  date: string;
}

/** Someone's approval of one exact content of the design. A note, not a signature. See core/approvals.ts. */
export interface ApprovalRecord {
  /** One of Project.approvals. */
  role: string;
  name: string;
  date: string;
  revision: string;
  /** Checksum of the committed design it was given for. */
  checksum: string;
  /** Checksum of the effective release policy it was given under. Absent in a project without one. */
  policy?: string;
}

/** Who last saved a change to a record. A recorded name, not proof of who someone is. See core/people.ts. */
export interface LastChange {
  by: string;
  at: string;
  /** Start of the checksum of the record as it was saved, which shows whether something else changed it since. Absent when the save removed it. */
  content?: string;
}

/** What devices and buses were called when references to them became IDs, with their IDs. Old commits and releases are read with it. */
export interface OldNames {
  devices: Record<string, string>;
  buses: Record<string, string>;
}

/** Empty here. types/oneDoorClosed.d.ts fills it in for the check that finds whoever writes past core/designEdits.ts. */
export interface OneDoor {}
/** Private, so that a copy made with a spread does not have it. */
declare class ThroughTheDoor { private readonly mark: true }
/** No value in it can be set. Lists stay lists, or every function that takes one would have to say that it only reads. */
type Fixed<T> = T extends (infer X)[] ? (number extends T['length'] ? Fixed<X>[] : T) : T extends object ? { readonly [K in keyof T]: Fixed<T[K]> } : T;
/**
 * Written by core/designEdits.ts only. In that check a value from elsewhere does not fit, and in all others this is just T.
 * Where a whole design takes the place of another, as when a project is opened, `as Project` says so.
 */
export type Edited<T> = OneDoor extends { closed: true } ? Fixed<T> & ThroughTheDoor : T;

/** A project put together from a whole design, before it is taken for one with `as Project`. */
export type WholeProject = Omit<Project, keyof Design> & Design;

/* Integration data: docs/design/signal-bindings.md sections 5 and 6. Saved with the project, and no part of the design. */

/** A piece of software with its own names for signals. One that is built in holds only what was changed of name, key and place. */
export interface Target {
  id: string;
  key?: string;
  name?: string;
  kind?: 'software' | 'observer';
  /** `lru`: each LRU is a program of its own, so two may use one path. `target`: one program holds all. */
  names?: 'lru' | 'target';
  place?: number;
  description?: string;
  adapter?: string;
  retired?: boolean;
}

/** What one target calls one value at one LRU. `device`, `signalId` and `subscriptionId` are permanent IDs, also in memory. */
export interface SignalBinding {
  id: string;
  target: string;
  device: string;
  /** Absent only beside a `discreteId`. Such a binding is stored and kept, and `ofSignals` in core/bindings/data.ts leaves it out for all that show or read bindings. */
  signalId: string;
  subscriptionId?: string;
  /** A frame ID or an analog channel ID: the physical path that the name is for. Without one it is read by the paths there are. */
  frameId?: string;
  /** InstalledPort.id: where the LRU receives that frame. Absent for a value it sends. */
  port?: string;
  /** In place of `frameId`: it belongs to no path until a person gives it one. */
  unassigned?: true;
  /** Discrete.id, in place of `signalId` and the path. */
  discreteId?: string;
  field?: 'value';
  path: string;
  type?: string;
  unit?: string;
  conversion?: { scale: number; offset: number };
  requirement?: string;
  note?: string;
  optional?: boolean;
  point?: 'variable' | 'wire';
  /** The transmission it reads from. Only in records without a `frameId`. */
  via?: string;
  sample?: 'update' | { rateHz: number };
  alternates?: string[];
}

/** For each LRU whether it runs as software of one target, is real hardware or is off, and which recorders are on. */
export interface Configuration {
  id: string;
  name: string;
  /** A target's ID, `hardware` or `off`, as is each value of `lrus`. */
  default: string;
  lrus: Record<string, string>;
  observers?: string[];
}

/** One name that the software really has. */
export interface ListedSymbol {
  name: string;
  type?: string;
  /** Absent where the list does not say. */
  access?: 'read' | 'write' | 'both';
}

/** The list of names of one endpoint, as it was read from a file. Integration data: no part of the design. */
export interface SymbolList {
  /** The ID of the endpoint. */
  id: string;
  /** The name of the file, without a folder. */
  file: string;
  /** When it was read, in UTC. */
  read: string;
  symbols: ListedSymbol[];
}

export interface Project extends Design {
  /** Integration data, each list by ID and absent while it is empty. Only core/bindings/edit.ts changes it. */
  targets?: Target[];
  signalBindings?: SignalBinding[];
  /** The names that the software of an endpoint really has, one list for an endpoint that has one (issue 339). */
  symbolLists?: SymbolList[];
  configurations?: Configuration[];
  /** Where the blocks of software are drawn, by ID, and where their files are. Not part of the design, so a move ends no approval. Absent while there is nothing to say. */
  blockPlaces?: BlockPlaces[];
  blockSettings?: BlockSettings;
  /** The format of integration data that is stored and too new to read. It is then left as it is. Never stored. */
  integrationNewer?: number;
  messages: Edited<Message[]>;
  realizations: Edited<Realization[]>;
  roles: Edited<Record<string, Record<string, Role>>>;
  discreteLinks: Edited<DiscreteLink[]>;
  connectors: Edited<Connector[]>;
  blocks?: Edited<SoftwareBlock[]>;
  blockTypes?: Edited<BlockType[]>;
  /** Absent only on data in which some devices have no permanent ID yet. */
  oldNames?: OldNames;
  /** By collection and key: "signals/ICD-SIG-0611". Set by the extension host on every save. */
  lastChanged?: Record<string, LastChange>;
  /** What a missing approval does to a release. Absent on projects from before there was a choice, which warn. */
  missingApprovals?: 'warn' | 'block';
  /**
   * What blocks a release, as it is stored, whatever it holds: `policyIn` of core/releasePolicy.ts reads it, or says why it
   * cannot be read. Not part of the design, so it is in no checksum and in no commit. Absent in a project without one.
   */
  releasePolicy?: unknown;
  /**
   * Only in a governed project with a release policy: whether people may approve their own work, as the server said when it
   * was read. The checksum of the policy is of this too, see `effectivePolicy`. It is never stored with a project.
   */
  selfApproval?: boolean;
  /** Set when the project first exports a library package. Never changed after that, or the next version would not be recognised where the last one was imported. */
  library?: LibrarySource;
  /** Review decisions. Not part of the design, so they are not pending changes. */
  dispositions?: Disposition[];
  /**
   * IDs of records and frames taken out of the project, each with what it was: ICD-PHY-0308, "AirData_Rates on A429-TX3".
   * Kept so that they are never given out again, also when they were removed before being committed.
   * What requirement IDs called a device or a bus is kept beside it, as "code/ICD-DEV-0009".
   */
  removedIds?: Record<string, string>;
  baselineLabel: string;
  baseline: string;
  nextRelease: string;
  /** The design as last committed, always in its stored form. Pending changes are the difference from it. */
  committed: Design;
  commitDraft: string;
  history: Revision[];
  baselines: Baseline[];
  /** Roles whose approval is asked for: "Systems approval". */
  approvals: string[];
  /** Approvals given. Not part of the design, so they are not pending changes. */
  approvalRecords?: ApprovalRecord[];
}
