import type { Design, Device, Frame, Message, Port, Realization, Requirement, SoftwareMapping } from '../model/types';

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
export interface Transmission extends Omit<Realization, 'frames'> {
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
export interface InstanceDesign extends Omit<Design, 'messages' | 'roles' | 'realizations' | 'devices' | 'mappings' | 'records'> {
  definitions: MessageDefinition[];
  interfaces: InterfaceDefinition[];
  messages: PublishedMessage[];
  subscriptions: Subscription[];
  realizations: Transmission[];
  devices: InstalledDevice[];
  mappings: SourceMapping[];
  unplaced?: UnplacedRole[];
}

/** What a project in memory holds beside its present form, which is worked out from it. */
export type Records = Pick<InstanceDesign, 'definitions' | 'interfaces' | 'messages' | 'subscriptions' | 'realizations' | 'unplaced'>;

/** What a message of today says of itself, without its ID. */
export type MessageContent = Omit<Message, 'id'>;

/** The kinds of record that need a new ID. `within` is the record that a part belongs to. */
export type NewIdKind = 'signal' | 'device' | 'deviceType' | 'message' | 'realization' | 'definition' | 'interface' | 'revision' | 'output' | 'input' | 'encoding' | 'encodingFrame' | 'frame';
/** Gives an ID that was never used. How it is made is not decided here. */
export type NewId = (kind: NewIdKind, within?: string) => string;

/** Something an edit left for a person to settle. */
export interface Note {
  kind: 'output gone' | 'input gone' | 'source not accepted' | 'encoding gone' | 'value lost' | 'value not permitted' | 'choose';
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
