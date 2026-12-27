import type { AnalogChannel, AnalogEnd, AnalogReceiverEnd, AnalogSourceEnd, Connector, Design, Device, Discrete, DiscreteLink, Frame, Message, Port, Realization, Requirement, SoftwareMapping } from '../model/types';

/**
 * The records of docs/design/redundancy.md: what a message is stands once, in
 * a definition, and each LRU that sends it has a published instance of its own.
 *
 * This is what is stored. The workbench reads what present.ts works out from
 * it. The records are in stored form: devices and buses are referred to by ID.
 */

/** Where a revision that came with a library package is from. See docs/design/supplier-libraries.md. */
export interface Origin {
  /** Its ID in every package: "example-avionics-482137/ICD-IFC-0001-R2". */
  id: string;
  /** Its label there. The project may already have had one of its own. */
  label: string;
  supplier: string;
  /** The supplier's document: "ICD-500 rev C". */
  source?: string;
  /** Hash of the package that brought it. */
  hash: string;
}

export type RevisionState = 'working' | 'released';

/** What revisions of interfaces and of message definitions have in common. */
export interface RevisionHead {
  /** ICD-DEF-0142-R1. Parts keep their IDs from one revision to the next; the revision itself has a new one. */
  id: string;
  /** For people: "1.2". Unique among the revisions of one definition. */
  label: string;
  state: RevisionState;
  /** Set when it is released. The checksum covers everything but the state. */
  released?: { by: string; date: string; checksum: string };
  /** The revision it was copied from. */
  basedOn?: string;
  /** Set once, by the import that adds it, and covered by the checksum. A revision made from it in the project has none. */
  origin?: Origin;
}

/** What an installation may set for itself, where its interface says so. */
export type Setting = 'address' | 'rate' | 'layout';

/** One frame of an encoding: a frame as it is today, but shared. Its ID is the same in every revision that has it. */
export type EncodingFrame = Frame;

/** One way of putting the message on a bus. */
export interface Encoding {
  id: string;
  name?: string;
  frames: EncodingFrame[];
}

export interface DefinitionContent {
  /** Part of the revision, because generated code uses it. */
  name: string;
  subsystemId: string;
  description?: string;
  signalIds: string[];
  requirements: Requirement[];
  encodings: Encoding[];
  /** Values of an older folder that are not known here, kept as they were. */
  aside?: Record<string, unknown>;
}
export type DefinitionRevision = RevisionHead & DefinitionContent;
export interface MessageDefinition {
  id: string;
  revisions: DefinitionRevision[];
}

export interface InterfaceOutput {
  id: string;
  /** DefinitionRevision.id */
  definition: string;
  required: boolean;
  /** PortType.id: where it may be sent. */
  ports: string[];
  /** Encodings of the definition it may use. The first is the default. */
  encodings: string[];
  configurable: Setting[];
}
export interface InterfaceInput {
  id: string;
  /** "Air data 1" */
  name: string;
  /** DefinitionRevision.id: every revision it can read. */
  accepts: string[];
  required: boolean;
  ports: string[];
  /** Limits of this unit, by its document. Each takes the place of what the aircraft requires, at this receiver only. */
  minRateHz?: number;
  /** The unit takes the value as lost when nothing came for this long. */
  timeoutMs?: number;
  /** The coarsest step of a signal that is enough for this unit, in the unit of the signal. */
  resolution?: { signalId: string; value: number }[];
  /** What each installed unit has of its own: the ID that it is strapped to. */
  configurable?: 'address'[];
}
export interface InterfaceContent {
  name: string;
  description?: string;
  /** DeviceType.id: the hardware it runs on. */
  typeIds: string[];
  outputs: InterfaceOutput[];
  inputs: InterfaceInput[];
  /** What each unit has the same: docs/design/shared-hardware.md. Only where `typeIds` names one LRU type. */
  hardware?: HardwareContent;
}
/** A new row of a supplier's sheet that a person left out. */
export interface LeftRow {
  /** Row of the sheet, and the page of the document where the sheet has a column for it. */
  row: number; page?: string;
  /** ID of the supplier. */
  id?: string;
  name: string;
  /** All else that the row said, as a text to compare with. */
  says: string;
  reason: string;
}
/** One sheet of a supplier that a revision was made from. See docs/design/supplier-revision.md, section 4. */
export interface SupplierSheet {
  /** PortType.id */
  port: string;
  /** Number of the supplier's document, and its revision. Empty where nobody typed them. */
  document: string; revision: string;
  file: string; sheet: string;
  /** SHA-256 of the file. */
  sum: string;
  /** "2026-12-27" */
  date: string;
  /** "EncodingFrame.id/Signal.id", row, ID of the supplier and page, parted by tabs and sorted: core/supplier/kept.ts. They lead to nothing that has to exist. */
  rows: string[];
  left?: LeftRow[];
}
/** `supplierSheets` is of the import that made this revision. One that is made from it has none: `basedOn` leads there. */
export type InterfaceRevision = RevisionHead & InterfaceContent & { supplierSheets?: SupplierSheet[] };
export interface InterfaceDefinition {
  id: string;
  revisions: InterfaceRevision[];
}

/* ---------- Hardware that is described once (issue 408) ---------- */

export interface HardwareContent {
  connectors?: SharedConnector[];
  discretes?: SharedDiscrete[];
  analog?: SharedAnalog[];
}
export interface HardwarePart {
  /** ICD-IFC-0001-H1. The same in every revision that has it. */
  id: string;
  /** "Enable input" */
  name: string;
  /** Fields that an LRU may set for itself, as `fieldsOfPart` in hardware.ts calls them: "invalidBelow", "errors.offset", "Reads ground below". */
  configurable: string[];
}
/** What a contact is for: a port, or a word such as "Power". */
export interface SharedPin { name: string; /** PortType.id */ port?: string; use?: string; direction: string }
export interface SharedConnector extends HardwarePart {
  /** What it is called on the unit: "J1". An LRU can call it otherwise. */
  ref: string;
  /** ConnectorType.id */
  type: string;
  gender: Connector['gender'];
  pins: Record<string, SharedPin>;
}
/** One wire of a discrete port. */
export interface SharedWire {
  /** ICD-IFC-0001-H1-W1 */
  id: string;
  name: string;
  activeState?: Discrete['activeState'];
  /** What the output does without power. */
  unpowered?: Discrete['unpoweredSource'];
  contact?: { /** HardwarePart.id of a connector. */ connector: string; pin: string };
}
export interface SharedDiscrete extends HardwarePart {
  /** PortType.id */
  port: string;
  side: 'source' | 'receiver';
  /** At least one. Its ID is ICD-IFC-0001-H1-M1. */
  modes: { id: string; name: string; rows: [label: string, value: string][] }[];
  wires: SharedWire[];
}
export type SharedEnd = Omit<Partial<AnalogSourceEnd & AnalogReceiverEnd>, 'device' | 'port' | 'description' | 'use'> & Pick<AnalogEnd, 'kind' | 'wiring'>;
export interface SharedAnalog extends HardwarePart {
  /** PortType.id */
  port: string;
  side: 'source' | 'receiver';
  /**
   * At least one. `pins.connector` of an end is the HardwarePart.id of a connector. The scaling is of a source, for one signal:
   * at an input it belongs to the sensor.
   */
  modes: { id: string; name: string; quantity: AnalogChannel['quantity']; end: SharedEnd; scaling?: { signalId: string } & NonNullable<AnalogChannel['scaling']> }[];
}
/** A value that one LRU has for itself. */
export interface OwnValue { field: string; /** null: not stated here. */ value: unknown; reason: string }
/** Which part an installed connector, input or output is. What the part says stands there and nowhere else. */
export interface HardwareUse {
  /** HardwarePart.id, looked up in the revision that the LRU is on. */
  of: string;
  /** Always there for a discrete and an analog end, also when there is only one. */
  mode?: string;
  own?: OwnValue[];
}

type Absent<T, K extends keyof T> = Omit<T, K> & Partial<Pick<T, K>>;
/** An analog end as it is stored. With a `use` it has nothing but that, its device and its description. */
export type StoredEnd<E extends AnalogEnd> = Absent<E, 'kind' | 'wiring'>;
/** With a `use` at the source the quantity is not here, and neither is a scaling that the description states for this signal. */
export interface StoredChannel extends Omit<AnalogChannel, 'quantity' | 'source' | 'receivers'> {
  quantity?: AnalogChannel['quantity'];
  source: StoredEnd<AnalogSourceEnd>;
  receivers: StoredEnd<AnalogReceiverEnd>[];
}
/** Without the two states where the wire of the source states them. */
export type StoredDiscrete = Absent<Discrete, 'activeState' | 'unpoweredSource'>;
/** The rows of an end with a use are an empty list. */
export interface StoredLink extends Omit<DiscreteLink, 'discretes'> { discretes: StoredDiscrete[] }
/** With a `use` it has no type and gender, and of a contact that the description has only the wire and where it goes. */
export type StoredConnector = Absent<Connector, 'type' | 'gender'>;

export interface InstalledPort extends Port {
  /** "P1": unique in the device, and never used again in it. */
  id: string;
  aside?: Record<string, unknown>;
}
export interface InstalledDevice extends Omit<Device, 'ports'> {
  ports: InstalledPort[];
  /** InterfaceRevision.id it is pinned to. */
  interfaceRevision?: string;
  /** For people only. No route, subscription or delivery is ever made from it. */
  redundancy?: { group: string; channel: string };
  aside?: Record<string, unknown>;
}

/** A message as one LRU publishes it. Its ID is what `Message.id` is today. */
export interface PublishedMessage {
  id: string;
  /** DefinitionRevision.id */
  definition: string;
  /** One device. Absent while nobody is chosen. */
  publisher?: string;
  /** InterfaceOutput.id, when the publisher has an interface. */
  output?: string;
  /** Ends its names in generated code: "ADC_L". Set once. A migrated message has none, so its names stay. */
  code?: string;
  /** Only from old data that names several publishers. */
  publishersToSettle?: string[];
}

export interface ReceiverBinding {
  realizationId: string;
  /** InstalledPort.id of the receiving device. */
  port: string;
}
/** One receiver of one instance. A device has at most one to an instance. */
export interface Subscription {
  id: string;
  messageId: string;
  device: string;
  /** InterfaceInput.id, when the device has an interface. */
  input?: string;
  /** Without any, the wiring decides. With some, only these count. */
  bindings?: ReceiverBinding[];
}

/** A frame as one installation sends it: which shared frame it is, and what is set here. */
export interface FrameAssignment extends Partial<Omit<Frame, 'id'>> {
  /** ICD-PHY-0401-F1 */
  id: string;
  /** EncodingFrame.id. Absent on a frame whose message is gone, which then holds everything itself. */
  of?: string;
}
/** One transmission. */
export interface Transmission extends Omit<Realization, 'frames' | 'channels'> {
  channels?: StoredChannel[];
  /** InstalledPort.id of the publisher. Without one, any port on the bus that can send. */
  port?: string;
  encodingId?: string;
  frames: FrameAssignment[];
  aside?: Record<string, unknown>;
}

export interface SourceMapping extends SoftwareMapping {
  /** Which source the variable is for. Without one it is for the only one. */
  subscriptionId?: string;
  aside?: Record<string, unknown>;
}

/** A role that belongs to no message or says nothing. Kept, because the checksums of old commits cover it. */
export interface UnplacedRole {
  messageId: string;
  /** Absent for a message whose row of roles is empty. */
  device?: string;
  role?: string;
}

/** The design with shared definitions. Everything not named here is as in `Design`. */
export interface InstanceDesign extends Omit<Design, 'messages' | 'roles' | 'realizations' | 'devices' | 'mappings' | 'discreteLinks' | 'connectors' | 'records'> {
  definitions: MessageDefinition[];
  interfaces: InterfaceDefinition[];
  messages: PublishedMessage[];
  subscriptions: Subscription[];
  realizations: Transmission[];
  devices: InstalledDevice[];
  mappings: SourceMapping[];
  discreteLinks: StoredLink[];
  connectors: StoredConnector[];
  unplaced?: UnplacedRole[];
}

/** What a project in memory holds beside its present form, which is worked out from it. */
export type Records = Pick<InstanceDesign, 'definitions' | 'interfaces' | 'messages' | 'subscriptions' | 'realizations' | 'unplaced'>;

/** What a message of today says of itself, without its ID. */
export type MessageContent = Omit<Message, 'id'>;

/** The kinds of record that need a new ID. `within` is the record that a part belongs to. */
export type NewIdKind = 'signal' | 'device' | 'deviceType' | 'message' | 'realization' | 'definition' | 'interface' | 'revision' | 'output' | 'input' | 'encoding' | 'encodingFrame' | 'frame' | 'hardware' | 'hardwareMode' | 'hardwareWire';
/** Gives an ID that was never used. How it is made is not decided here. */
export type NewId = (kind: NewIdKind, within?: string) => string;

/** Something an edit left for a person to settle. */
export interface Note {
  kind: 'output gone' | 'input gone' | 'source not accepted' | 'encoding gone' | 'value lost' | 'value not permitted' | 'choose' | /** The harness no longer fits the hardware of the description. */ 'contact' | /** The other end no longer fits, or what the description says of a wire. */ 'levels';
  /** The LRU it is about. */
  device: string;
  /** The record it is about: an instance, a subscription or a frame. */
  record: string;
  text: string;
}
/** What an edit gives. With a problem nothing is changed, and `design` is the one that was given. */
export interface Edited {
  design: InstanceDesign;
  problems: string[];
  notes: Note[];
}
