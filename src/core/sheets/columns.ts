/**
 * The sheets and columns of the workbook, and nothing else: the export, the template, the import and docs/spreadsheet.md
 * all go by this list. What a change does to the project is decided in plan.ts.
 */

/** Goes up when an older version could misread a file of the new form. A new column does not need that: an unknown one is reported and left out. */
export const FORMAT = 2;
export const FORMAT_NAME = 'ICD Workbench spreadsheet';
/** Written in a cell to take a value away. An empty cell says nothing. */
export const NONE = '(none)';

export type Measure = 'frequency' | 'time' | 'speed' | 'percent' | 'address';
/** What a reference leads to. */
export type Ref =
  | 'subsystem' | 'signal' | 'message' | 'type' | 'bus' | 'lru' | 'transmission' | 'frame' | 'channel'
  | 'definition' | 'revision' | 'encoding' | 'sharedFrame' | 'interface' | 'interfaceRevision' | 'output' | 'input';

export interface Column {
  key: string;
  heading: string;
  kind: 'text' | 'name' | 'id' | 'number' | 'whole' | 'yesno' | 'choice' | 'ref' | 'refs' | 'numbers' | 'ranges';
  /** What it is, in one sentence. */
  about: string;
  /** Where the value is in the record. Without one it only says which record is meant. */
  path?: string;
  ref?: Ref;
  measure?: Measure;
  /** Smallest number that can be right. With `above`, it has to be more. */
  min?: number;
  above?: true;
  /** Stored value, what the file says, and what else it may say. */
  choices?: readonly (readonly [value: string, shown: string, ...also: string[]])[];
  /** A new record cannot be made without it. */
  needed?: true;
  /** Other headings it goes by in workbooks of other makes. */
  names?: readonly string[];
  /** Headings that a supplier also uses for something else. They count only where no other heading of the sheet fits. */
  loose?: readonly string[];
  /** Read when a record is new, and never changed after. */
  once?: true;
  /** Of version 2 of the format. Written only where a project has something for it, and read only under its own heading. */
  since?: 2;
}

export interface Sheet {
  key: SheetKey;
  name: string;
  /** One row is one of these. */
  row: string;
  about: string;
  /** The columns that say which record a row is about. */
  own: readonly string[];
  columns: readonly Column[];
  /** Of version 2 of the format: only in a file whose project has something for it. */
  since?: 2;
}

export type SheetKey =
  | 'subsystems' | 'signals' | 'enums' | 'types' | 'typePorts' | 'buses' | 'settings' | 'lrus' | 'ports' | 'messages' | 'members' | 'requirements' | 'routing'
  | 'transmissions' | 'frames' | 'fields' | 'software' | 'connectors' | 'pins' | 'discretes' | 'discreteSettings' | 'channels' | 'ends' | 'figures'
  | 'definitions' | 'definitionSignals' | 'definitionRequirements' | 'definitionFrames' | 'definitionFields' | 'interfaces' | 'outputs' | 'inputs' | 'paths';

const col = (key: string, heading: string, kind: Column['kind'], about: string, more: Partial<Column> = {}): Column => ({ key, heading, kind, about, ...more });
/** A value of the record itself, under the name it has there. */
const val = (path: string, heading: string, kind: Column['kind'], about: string, more: Partial<Column> = {}): Column => ({ key: path, path, heading, kind, about, ...more });

const id = (what: string, form: string): Column => col('id', 'ID', 'id', `Permanent ID of the ${what}, such as ${form}. Leave it empty for a new one.`);
const signalRef = (more: Partial<Column> = {}): Column[] => [
  col('signalId', 'Signal ID', 'id', 'The signal, by its permanent ID.', { names: ['Parameter ID'], ...more }),
  col('signal', 'Signal', 'name', 'The signal, by name. Enough by itself when only one signal has the name.', { names: ['Signal name', 'Parameter', 'Parameter name', 'Label name'] }),
];
const messageRef: Column[] = [
  col('messageId', 'Message ID', 'id', 'The message, by its permanent ID.'),
  col('message', 'Message', 'name', 'The message, by name. Enough by itself when only one message has the name.', { names: ['Message name', 'Msg', 'Msg name', 'Frame name'] }),
];
const lru = (about: string, more: Partial<Column> = {}) => col('lru', 'LRU', 'ref', about, { ref: 'lru', needed: true, names: ['Device', 'Unit name', 'Equipment', 'LRU name'], ...more });
const bus = (about: string, more: Partial<Column> = {}) => col('bus', 'Bus', 'ref', about, { ref: 'bus', needed: true, names: ['Bus name', 'Data bus', 'Network'], ...more });

/** The same column in version 2 only. */
const v2 = (c: Column): Column => ({ ...c, since: 2 });
const REVISION = 'Another revision or a new one can also be named as "AirData_Status 1.3".';

const TYPES = [
  ['float', 'Float', 'real', 'float32', 'float64', 'double', 'single', 'floating point', 'analog'], ['uint', 'Unsigned integer', 'uint', 'unsigned', 'unsigned int', 'uint8', 'uint16', 'uint32', 'u8', 'u16', 'u32'],
  ['bool', 'Boolean', 'bool', 'logical', 'discrete'], ['enum', 'Enumeration', 'enum', 'enumerated'],
] as const;
const BASIS = [['datasheet', 'Datasheet', 'data sheet'], ['measured', 'Measured'], ['assumed', 'Assumed']] as const;
const LEVEL = [['Ground', 'Ground', 'gnd', 'low'], ['Open', 'Open']] as const;

/** What a frame says of itself, whether one LRU sends it or several. */
const FRAME: Column[] = [
  val('address', 'ID on the bus', 'text', 'As a C number, 0x18F or 399. On ARINC 429 the octal label.', { measure: 'address', names: ['CAN ID', 'Frame ID', 'Arbitration ID', 'Label', 'Octal label', 'A429 label', 'Address', 'Identifier'] }),
  val('label', 'Short name', 'text', 'Tells the frames of one transmission apart.'), val('rateHz', 'Rate (Hz)', 'number', 'Sent: how often it is sent.', { needed: true, measure: 'frequency', min: 0, above: true, names: ['Transmit rate', 'Rate', 'Cycle time', 'Period', 'Transmit period', 'Frequency'], loose: ['Update rate', 'Refresh rate'] }),
  val('payloadBytes', 'Payload (bytes)', 'whole', 'Size of what it carries.', { min: 0, names: ['DLC', 'Payload bytes', 'Length (bytes)', 'Payload size', 'Size (bytes)'] }), val('jitterMs', 'Jitter (ms)', 'number', 'How late it can be queued after its period starts.', { measure: 'time', min: 0, names: ['Jitter'] }),
  val('priority', 'Priority', 'whole', 'Order on a CAN bus, lowest first, while there is no ID.', { min: 0 }), val('signalIds', 'Signals', 'refs', 'IDs of the signals it carries, with semicolons between. Needed only when a transmission has several frames.', { ref: 'signal' }),
  val('layout.unit', 'Positions in', 'choice', 'What the positions of its fields count.', { choices: [['bit', 'Bits', 'bit'], ['byte', 'Bytes', 'byte']] }), val('layout.total', 'Layout length', 'whole', 'How many of them it has.', { min: 1 }),
  val('layout.origin', 'First position', 'whole', 'The number the first one is shown with, 0 or 1. Start on the sheet Frame fields counts from this.', { min: 0 }),
  val('layout.byteOrder', 'Byte order', 'choice', 'Of a value that spans several bytes.', { choices: [['little', 'Little-endian', 'little', 'intel', 'lsb first'], ['big', 'Big-endian', 'big', 'motorola', 'msb first']], names: ['Endianness'] }),
  val('layout.bitNumbering', 'Bit 0 is', 'choice', 'Which end of its byte the first bit is at.', { choices: [['lsb0', 'Least significant', 'lsb', 'lsb0'], ['msb0', 'Most significant', 'msb', 'msb0']] }),
  val('code.name', 'Name in code', 'text', 'Name of the frame in generated code.'), val('code.bytes', 'Size in code (bytes)', 'whole', 'Size of the buffer in generated code.', { min: 0 }), val('code.icdId', 'ID in code', 'text', 'ID that generated code writes with the frame.'),
];
/** How a layout is drawn. Only for a layout that a definition or one LRU has for itself, so that what was released comes back the same. */
const DRAWN: Column[] = [
  val('layout.perRow', 'Positions per row', 'whole', 'How many positions a row of the drawing has.', { min: 1 }), val('layout.major', 'Heavy line every', 'whole', 'How many positions lie between two heavy lines. 0 for none.', { min: 0 }),
  val('layout.reversed', 'Highest on the left', 'yesno', 'Whether each row begins with its highest position.'), val('layout.colLeft', 'Left heading', 'text', 'Text above the drawing, on the left.'),
  val('layout.colRight', 'Right heading', 'text', 'Text above the drawing, on the right.'), val('layout.tickNote', 'Note on the drawing', 'text', 'Text under the drawing.'),
].map(v2);
const FIELD: Column[] = [
  val('name', 'Field', 'text', 'Name of the field. The name of the signal when it is not given.', { names: ['Field name'] }), val('tag', 'Short mark', 'text', 'The few letters drawn in the layout.'),
  col('start', 'Start', 'whole', 'First position, counted as the frame says.', { needed: true, min: 0, names: ['Start bit', 'Bit position', 'LSB', 'Start byte'] }), col('len', 'Length', 'whole', 'How many positions it takes.', { needed: true, min: 1, names: ['Bits', 'Bit length', 'No. of bits', 'Number of bits', 'Size (bits)', 'Length (bits)'] }),
  val('code.raw', 'Raw type', 'choice', 'Type of the raw number.', { choices: [['u8', 'u8', 'uint8'], ['u16', 'u16', 'uint16'], ['u32', 'u32', 'uint32'], ['u64', 'u64', 'uint64'], ['i8', 'i8', 'int8'], ['i16', 'i16', 'int16'], ['i32', 'i32', 'int32'], ['i64', 'i64', 'int64'], ['float', 'float', 'float32', 'single'], ['double', 'double', 'float64']] }),
  val('code.scale', 'Scale', 'number', 'Sent: the resolution of the encoding, the engineering value of one raw count.', { names: ['LSB value', 'Scale factor', 'Factor', 'LSB weight'], loose: ['Resolution'] }), val('code.offset', 'Offset', 'number', 'Engineering value of raw zero.'), val('code.unit', 'Unit in code', 'text', 'The unit as generated code writes it.'),
  val('code.name', 'Name in code', 'text', 'Name in generated code.'), val('code.value', 'Type in code', 'text', 'Type of the engineering value in generated code.'),
  val('code.startBit', 'Value start bit', 'whole', 'First bit of the value from the start of the payload, when it is not that of the field.', { min: 0 }), val('code.bitLength', 'Value bit length', 'whole', 'Bits of the value, when they are not those of the field.', { min: 1 }),
  val('code.invalid', 'Invalid counts', 'numbers', 'Raw counts that say the value is not valid, with semicolons between.'), val('code.reserved', 'Reserved counts', 'ranges', 'Raw counts nobody sends, such as 250..255, with semicolons between.'), val('detail', 'Detail', 'text', 'The line under the layout.'),
];
const COLOR = v2(val('color', 'Colour', 'text', 'Colour in the drawing, such as #6fb1ff.'));

const revision = (key: 'revision' | 'interfaceRevision', what: string): Column[] => [
  col('revision', 'Revision ID', 'ref', `The revision of the ${what === 'interface' ? 'description' : what}, by its permanent ID. ${REVISION}`, { ref: key, needed: true }), col('revisionName', what === 'interface' ? 'Interface' : 'Message definition', 'name', 'Its name and label, for the reader.'),
];
const head = (what: string, prefix: string, name: string, more: Column[]): Column[] => [
  col('owner', `${name} ID`, 'id', `Permanent ID of the ${what}, such as ${prefix}-0001. Its revisions have the same. Leave it empty for a new one.`), col('id', 'Revision ID', 'id', `Permanent ID of the revision, such as ${prefix}-0001-R1. Leave it empty for a new one.`),
  val('label', 'Revision', 'name', 'What people call the revision, such as 1.2. Unique in its record.', { needed: true }), val('name', 'Name', 'name', 'Name in this revision.', { needed: true }), ...more,
  col('state', 'State', 'choice', 'A released revision is never changed by an import. A new one is taken as released only when it is exactly what its checksum was made for.', { choices: [['working', 'Working'], ['released', 'Released']] }),
  col('releasedBy', 'Released by', 'text', 'Who released it.'), col('releasedOn', 'Released on', 'text', 'The date.'), col('checksum', 'Checksum', 'text', 'Made by the workbench when it was released. Leave it as it is.'),
  col('basedOn', 'Based on', 'name', 'The revision it was made from, by ID or by its label. A new revision without an ID begins as a copy of it.'),
];

export const SHEETS: readonly Sheet[] = [
  {
    key: 'subsystems', name: 'Subsystems', row: 'subsystem', about: 'The parts of the aircraft that group messages and LRUs.', own: ['id', 'name'],
    columns: [id('subsystem', 'air-data'), val('name', 'Name', 'name', 'Unique name.', { needed: true, names: ['Subsystem', 'System'] })],
  },
  {
    key: 'signals', name: 'Signals', row: 'signal', about: 'What each signal is, apart from any bus.', own: ['id', 'name'],
    columns: [
      { ...id('signal', 'ICD-SIG-0611'), names: ['Signal ID', 'Parameter ID'] },
      val('name', 'Name', 'name', 'Unique name. It is stored in square brackets, typed or not.', { needed: true, names: ['Signal', 'Signal name', 'Parameter', 'Parameter name', 'Label name', 'Mnemonic'] }),
      val('type', 'Type', 'choice', 'What kind of value it is.', { needed: true, choices: TYPES, names: ['Data type', 'Signal type'] }),
      val('unit', 'Unit', 'text', 'Engineering unit, as written.', { names: ['Units', 'Engineering unit', 'Engineering units', 'Eng units'] }),
      val('min', 'Minimum', 'number', 'Lowest value, in the unit.', { names: ['Min', 'Min value', 'Minimum value', 'Lower limit', 'Range min', 'Low'] }),
      val('max', 'Maximum', 'number', 'Highest value, in the unit.', { names: ['Max', 'Max value', 'Maximum value', 'Upper limit', 'Range max', 'High'] }),
      val('range', 'Range', 'text', 'The range in words. Made from the minimum and maximum when both are given and this is not.', { names: ['Functional range', 'Valid range'] }),
      val('resolution', 'Resolution', 'text', 'Required by the aircraft: the smallest step it needs, in the unit.', { names: ['Res', 'Required resolution'] }),
      val('accuracy', 'Accuracy', 'number', 'Required by the aircraft: the largest error allowed at the receiver, plus or minus, in the unit.', { min: 0, above: true, names: ['Tolerance', 'Required accuracy'] }),
      val('rateHz', 'Update rate (Hz)', 'number', 'Required by the aircraft: how often a receiver needs a new value.', { measure: 'frequency', min: 0, above: true, names: ['Required rate', 'Required update rate', 'Rate', 'Update rate', 'Refresh rate', 'Frequency', 'Update period', 'Period', 'Refresh period'] }),
      val('onChange', 'Sent on change', 'yesno', 'Yes when it is sent when it changes and not at a rate.', { names: ['On change'] }),
      val('latencyMs', 'Specified delay (ms)', 'number', 'Longest time the publishing LRU takes to put a new value in its message.', { measure: 'time', min: 0, names: ['Latency', 'Delay', 'Max latency', 'Publisher delay'] }),
      val('endToEndMs', 'End-to-end limit (ms)', 'number', 'Longest time from a new value in the publisher to its use in a receiver.', { measure: 'time', min: 0, above: true, names: ['End-to-end latency', 'End to end'] }),
      val('bandwidthHz', 'Bandwidth (Hz)', 'number', 'Highest frequency in the signal that matters.', { measure: 'frequency', min: 0, names: ['Bandwidth'] }),
      val('maxRate', 'Fastest change (per second)', 'number', 'Most the value can change in one second, in the unit.', { min: 0, above: true, names: ['Slew rate', 'Max rate of change'] }),
      val('positiveDirection', 'Positive direction', 'text', 'What a positive value means.', { names: ['Sign convention', 'Positive sense'] }),
      val('validWhen', 'Valid when', 'text', 'When the value can be used.', { names: ['Validity'] }),
      val('staleAfter', 'Stale after', 'text', 'When a value is too old.', { names: ['Timeout'] }),
      val('valueOnLoss', 'Value on loss', 'text', 'What a receiver uses when the signal is lost.', { names: ['Default value', 'Failsafe value'] }),
      val('owner', 'Owner', 'text', 'Who answers for the definition.', { names: ['Responsible'] }),
      val('description', 'Description', 'text', 'What it is, in words. Can hold LaTeX maths.', { names: ['Definition', 'Comment', 'Comments', 'Remarks', 'Notes'] }),
      val('retiredBy', 'Replaced by', 'id', 'On a retired signal, the ID of the one that took its place.', { once: true }),
      val('replaces', 'Replaces', 'id', 'The ID of the retired signal it took the place of.', { once: true }),
    ],
  },
  {
    key: 'enums', name: 'Enum values', row: 'value', about: 'The values of each enumeration.', own: ['signalId', 'signal', 'value'],
    columns: [
      ...signalRef(), col('value', 'Value', 'whole', 'The raw number.', { needed: true, names: ['Raw value', 'Code', 'State'] }), val('name', 'Name', 'text', 'What the value is called.', { needed: true, names: ['Enum name', 'State name', 'Text'] }),
      val('meaning', 'Meaning', 'text', 'What it says about the aircraft.', { names: ['Description'] }), val('reserved', 'Reserved', 'yesno', 'Yes for a value nobody may send.'),
    ],
  },
  {
    key: 'types', name: 'LRU types', row: 'LRU type', about: 'Hardware that is defined once and can be installed several times.', own: ['id', 'name'],
    columns: [
      id('LRU type', 'ICD-LRU-0001'), val('name', 'Name', 'name', 'Unique name.', { needed: true, names: ['Type name', 'Model'] }), val('manufacturer', 'Manufacturer', 'text', 'Who makes it.', { names: ['Vendor', 'Supplier'] }),
      val('partNumber', 'Part number', 'text', 'Part number of the hardware.', { names: ['P/N', 'PN'] }), val('revision', 'Revision', 'text', 'Revision of the hardware.'),
    ],
  },
  {
    key: 'typePorts', name: 'LRU type ports', row: 'port of an LRU type', about: 'What each port of an LRU type can do.', own: ['type', 'id'],
    columns: [
      col('type', 'LRU type', 'ref', 'The LRU type, by name or ID.', { ref: 'type', needed: true }), col('id', 'Port', 'name', 'Name of the port, unique in the type.', { needed: true, names: ['Port name', 'Port ID'] }),
      val('protocol', 'Bus type', 'text', 'Such as CAN or ARINC 429. One the project knows.', { needed: true, names: ['Protocol'] }), val('variant', 'Variant', 'text', 'Such as CAN 2.0B.'),
      val('direction', 'Direction', 'choice', 'Which way it can go.', { choices: [['Transmit', 'Transmit', 'tx', 'output', 'out'], ['Receive', 'Receive', 'rx', 'input', 'in'], ['Bidirectional', 'Both', 'bidirectional', 'in / out', 'tx/rx']] }),
      val('rates', 'Bit rates (bit/s)', 'numbers', 'Every bit rate it supports, with semicolons between.'), val('electrical', 'Electrical', 'text', 'Levels, impedance and the like.'), val('connectorPins', 'Pins', 'text', 'Where it is on the connector.'),
      val('capacity', 'Most messages', 'whole', 'Most messages it can handle, when the hardware sets a limit.', { min: 0 }), val('resource', 'Shares', 'text', 'Ports with the same text here share a resource, so only one of them can be wired.'),
    ],
  },
  {
    key: 'buses', name: 'Buses', row: 'bus', about: 'Every bus and point-to-point link, discrete and analog ones too.', own: ['id', 'name'],
    columns: [
      { ...id('bus', 'ICD-BUS-0001'), names: ['Bus ID'] }, val('name', 'Name', 'name', 'Short unique name: letters, digits, hyphens and underscores.', { needed: true, names: ['Bus', 'Bus name', 'Data bus', 'Network'] }),
      val('protocol', 'Bus type', 'text', 'Such as CAN, ARINC 429 or Ethernet. One the project knows.', { needed: true, once: true, names: ['Protocol', 'Type'] }),
      val('kind', 'In short', 'text', 'One line about it. Made from the settings when it is not given.', { names: ['Summary'] }),
      val('bitRate', 'Bit rate (bit/s)', 'number', 'The rate that load and timing are worked out with.', { measure: 'speed', min: 0, above: true, names: ['Bit rate', 'Baud rate', 'Speed', 'Data rate'] }),
      val('loadLimitPct', 'Load limit (%)', 'number', 'Most of the bus that may be used.', { measure: 'percent', min: 0, above: true, names: ['Load limit', 'Max load'] }),
      val('draft', 'Draft', 'yesno', 'Yes while it is only proposed.'),
    ],
  },
  {
    key: 'settings', name: 'Bus settings', row: 'setting', about: 'What Connections shows of each bus, one setting to a row.', own: ['bus', 'setting'],
    columns: [bus('The bus.'), col('setting', 'Setting', 'name', 'Such as Sample point.', { needed: true, names: ['Name'] }), val('value', 'Value', 'text', 'As text, with its unit.')],
  },
  {
    key: 'lrus', name: 'LRUs', row: 'LRU', about: 'Every LRU that is installed.', own: ['id', 'name'],
    columns: [
      { ...id('LRU', 'ICD-DEV-0001'), names: ['LRU ID', 'Device ID'] }, val('name', 'Name', 'name', 'Short unique name: letters, digits, hyphens and underscores.', { needed: true, names: ['LRU', 'LRU name', 'Device', 'Device name', 'Equipment'] }),
      val('title', 'Title', 'text', 'What it is, in words.', { names: ['Full name', 'Long name', 'Description'] }), val('subsystemId', 'Subsystem', 'ref', 'The subsystem it belongs to, by name.', { ref: 'subsystem', names: ['System'] }),
      val('typeId', 'LRU type', 'ref', 'The LRU type it is one of, by name or ID.', { ref: 'type' }), val('supplier', 'Supplier', 'text', 'Who supplies it.', { names: ['Vendor', 'Manufacturer'] }),
      val('hardwarePart', 'Hardware part', 'text', 'Part number of the hardware.', { names: ['Hardware part number', 'Part number', 'P/N'] }), val('softwarePart', 'Software part', 'text', 'Part number of the software.', { names: ['Software part number'] }),
      val('assuranceLevel', 'Assurance level', 'text', 'Such as DAL A.', { names: ['DAL', 'Design assurance level'] }),
      val('power.supply', 'Power supply', 'text', 'Such as 28 V DC.', { names: ['Power'] }), val('power.typical', 'Typical power', 'text', 'With its unit.'), val('power.maximum', 'Maximum power', 'text', 'With its unit.'),
      val('power.holdUp', 'Hold-up time', 'text', 'How long it runs without power.'), val('power.powerUp', 'Power-up time', 'text', 'How long until it works.'),
      val('sampling.method', 'Sampling method', 'text', 'How it turns received samples into a value. The ID of a method the project knows, such as zoh.'),
      val('sampling.rateHz', 'Sampling rate (Hz)', 'number', 'How often it samples what it receives.', { measure: 'frequency', min: 0, above: true }),
      v2(val('interfaceRevision', 'Interface revision ID', 'ref', 'The revision of the description it is installed from.', { ref: 'interfaceRevision' })), v2(col('interfaceName', 'Interface', 'name', 'Its name and label, for the reader.')),
      v2(val('redundancy.group', 'Redundancy group', 'text', 'What the LRUs that are alike are called together, such as ADC. For people only.')), v2(val('redundancy.channel', 'Redundancy channel', 'text', 'Which of them it is, such as L.')),
    ],
  },
  {
    key: 'ports', name: 'Ports', row: 'port', about: 'The ports of each LRU, and the bus each is wired to.', own: ['lru', 'name'],
    columns: [
      lru('The LRU.'), val('name', 'Port', 'name', 'Name of the port, unique on the LRU.', { needed: true, names: ['Port name', 'Interface'] }), val('bus', 'Bus', 'ref', 'The bus it is wired to. Empty while it is not wired.', { ref: 'bus', names: ['Bus name', 'Connected to'] }),
      val('portId', 'Port of the type', 'text', 'Which port of the LRU type it is.'), val('role', 'Role', 'choice', 'On a link with one transmitter, which end it is.', { choices: [['Transmitter', 'Transmitter', 'tx', 'transmit'], ['Receiver', 'Receiver', 'rx', 'receive']] }),
      v2(col('id', 'Port ID', 'id', 'Permanent ID of the port in its LRU, such as P2. Only where it is not the one that its place gives.')),
    ],
  },
  {
    key: 'messages', name: 'Messages', row: 'message', about: 'Named groups of signals. A message has no rate of its own.', own: ['id', 'name'],
    columns: [
      { ...id('message', 'ICD-MSG-0142'), names: ['Message ID'] }, val('name', 'Name', 'name', 'Unique name.', { needed: true, names: ['Message', 'Message name', 'Msg', 'Msg name', 'Frame name'] }),
      val('subsystemId', 'Subsystem', 'ref', 'The subsystem it belongs to, by name.', { ref: 'subsystem', needed: true, names: ['System'] }), val('description', 'Description', 'text', 'What it is for.', { names: ['Message description'] }),
      v2(col('definition', 'Definition revision ID', 'ref', 'The revision of the message definition that it is sent with. Name, subsystem, description, signals and frames are then those of the definition, and are changed there.', { ref: 'revision' })),
      v2(col('output', 'Interface output ID', 'ref', 'Which output of the description of its publisher it is.', { ref: 'output' })), v2(col('code', 'End of names in code', 'text', 'What its names in generated code end with, such as ADC_L.')),
    ],
  },
  {
    key: 'members', name: 'Message signals', row: 'signal in a message', about: 'Which signals each message holds, in their order.', own: ['messageId', 'message', 'signalId', 'signal'],
    columns: [...messageRef, ...signalRef()],
  },
  {
    key: 'requirements', name: 'Requirements', row: 'link', about: 'Requirements in another database that a message or a signal answers.', own: ['of', 'id'],
    columns: [
      col('of', 'Message or signal ID', 'id', 'The message or signal, by its permanent ID, or by a name that only one has.', { needed: true }), col('ofName', 'Message or signal', 'name', 'Its name, for the reader.'),
      val('id', 'Requirement ID', 'text', 'The ID it has there.', { needed: true, names: ['Requirement', 'Req ID'] }), val('title', 'Title', 'text', 'What it asks for, in short.', { names: ['Requirement title', 'Requirement text'] }), val('url', 'Web address', 'text', 'Where to read it.', { names: ['Link', 'URL'] }),
    ],
  },
  {
    key: 'routing', name: 'Routing', row: 'LRU of a message', about: 'Who publishes each message and who receives it.', own: ['messageId', 'message', 'lru'],
    columns: [
      ...messageRef, col('lru', 'LRU', 'refs', 'The LRU. Several with semicolons between are read too.', { ref: 'lru', needed: true, names: ['Device', 'Source', 'Source LRU', 'Transmitter', 'Sender', 'Publisher', 'Destination', 'Receiver', 'Receivers', 'Sink', 'Subscriber'] }),
      col('role', 'Role', 'choice', 'Whether it publishes or receives the message.', { needed: true, choices: [['P', 'Publishes', 'publisher', 'source', 'transmit', 'tx', 'sender', 'p'], ['S', 'Receives', 'receiver', 'destination', 'sink', 'subscriber', 'receive', 'rx', 's']] }),
      v2(col('input', 'Interface input', 'name', 'Which need of the description of the receiver takes it, by name or ID.')),
    ],
  },
  {
    key: 'transmissions', name: 'Transmissions', row: 'transmission', about: 'Which bus each message is sent on.', own: ['id', 'messageId', 'message', 'bus'],
    columns: [
      { ...id('transmission', 'ICD-PHY-0301'), names: ['Transmission ID'] }, ...messageRef, bus('The bus it is sent on.'), val('note', 'Note', 'text', 'A note of your own.'), val('rateNote', 'Rate note', 'text', 'A note on the rates.'),
      val('example', 'Example', 'yesno', 'Yes for one that only shows what it could look like. Load, timing and routing leave it out.'), val('title', 'Title of an example', 'text', 'One line about it. The title of any other is made from its data.'),
      v2(col('port', 'Sent from port', 'name', 'Port of the publisher, by name.')), v2(col('encoding', 'Encoding ID', 'id', 'Which encoding of the message definition it is sent in.')),
    ],
  },
  {
    key: 'frames', name: 'Frames', row: 'frame', about: 'Every frame, word or datagram as it is on the bus.', own: ['id', 'transmission', 'messageId', 'message', 'bus', 'address', 'label'],
    columns: [
      { ...id('frame', 'ICD-PHY-0301-F1'), names: ['Frame record ID'] }, col('transmission', 'Transmission ID', 'id', 'The transmission it belongs to. The message and the bus say the same.'), ...messageRef, bus('The bus it is sent on.', { needed: undefined }),
      ...FRAME,
      v2(col('of', 'Definition frame ID', 'id', 'The frame of the message definition that it is. Every other value in the row is then one that this LRU has set for itself, and an empty one is as in the definition.')), ...DRAWN,
    ],
  },
  {
    key: 'fields', name: 'Frame fields', row: 'field', about: 'Where each value is in its frame. Several rows with one start and length are values packed in one field.', own: ['frame', 'messageId', 'message', 'bus', 'address', 'start', 'signalId', 'signal', 'code.name'],
    columns: [
      col('frame', 'Frame ID', 'id', 'The frame, by its permanent ID. The message, the bus and the ID on the bus do instead when only one frame fits.'), ...messageRef, bus('The bus the frame is on.', { needed: undefined }),
      col('address', 'ID on the bus', 'text', 'Tells the frames of one message on one bus apart.', { measure: 'address', names: ['CAN ID', 'Arbitration ID', 'Label', 'Octal label', 'A429 label', 'Address', 'Identifier'] }),
      ...signalRef(), ...FIELD, COLOR,
    ],
  },
  {
    key: 'software', name: 'Software', row: 'mapping', about: 'The variable each LRU keeps a signal in.', own: ['lru', 'signalId', 'signal'],
    columns: [
      lru('The LRU whose software it is.'), ...signalRef(), val('variable', 'Variable', 'text', 'Name of the variable.', { names: ['Variable name', 'Software variable'] }), val('type', 'Type', 'text', 'Type of the variable.', { names: ['Variable type'] }),
      v2(val('unit', 'Unit', 'text', 'What the variable is in. Without one it is in the unit of the signal.', { names: ['Variable unit'] })),
      val('requirement', 'Requirement', 'text', 'ID of the software requirement.', { names: ['Software requirement'] }), val('simulation', 'Simulation signal', 'text', 'The signal in the simulation that stands in for it.'),
      v2(col('sourceId', 'Source message ID', 'id', 'Which message brings the value, where the LRU has a variable for each source.')), v2(col('source', 'Source LRU', 'name', 'Who sends that message, for the reader.')),
      v2(col('frameId', 'Frame ID', 'id', 'The frame or analog channel that the variable is for, or “not assigned” where nobody has chosen one. Empty: the row is applied where the signal has one path.')),
      v2(col('port', 'Port', 'name', 'The port at which the LRU receives that frame. Empty for a value that it sends.')),
    ],
  },
  {
    key: 'connectors', name: 'Connectors', row: 'connector', about: 'The connectors of each LRU.', own: ['lru', 'ref'],
    columns: [
      lru('The LRU.'), val('ref', 'Connector', 'name', 'Such as J1.', { needed: true, names: ['Connector name', 'Reference', 'Ref des'] }), val('type', 'Connector type', 'text', 'ID or name of a connector type the project knows, such as DE-9.', { needed: true }),
      val('gender', 'Contacts', 'choice', 'What the LRU side has.', { needed: true, choices: [['pin', 'Pins', 'pin', 'male', 'plug'], ['socket', 'Sockets', 'socket', 'female', 'receptacle']], names: ['Gender'] }),
    ],
  },
  {
    key: 'pins', name: 'Pins', row: 'contact', about: 'What is on each contact.', own: ['lru', 'connector', 'contact'],
    columns: [
      lru('The LRU.'), col('connector', 'Connector', 'name', 'Such as J1.', { needed: true, names: ['Connector name', 'Reference', 'Ref des'] }), col('contact', 'Contact', 'name', 'Number or letter of the contact.', { needed: true, names: ['Pin', 'Pin number', 'Pin no.'] }),
      val('0', 'Signal', 'text', 'Name of what is on it.', { names: ['Signal name', 'Pin name', 'Function'] }), val('1', 'Interface', 'text', 'The bus or link it is part of.', { names: ['Bus'] }), val('2', 'Direction', 'text', 'Such as In, Out or In / out.'),
      val('3', 'Wire', 'text', 'Kind of wire.', { names: ['Wire type'] }), val('4', 'Goes to', 'text', 'Where the wire ends.', { names: ['Destination', 'Mating pin'] }),
    ],
  },
  {
    key: 'discretes', name: 'Discretes', row: 'discrete', about: 'Signals with a wire of their own that is either at ground or open.', own: ['bus', 'id', 'name'],
    columns: [
      bus('The discrete link. It has to be on the sheet Buses or in the project.', { names: ['Link'] }), col('from', 'From', 'ref', 'The LRU that sets it.', { ref: 'lru', needed: true, names: ['Source'] }), col('to', 'To', 'ref', 'The LRU that reads it.', { ref: 'lru', needed: true, names: ['Destination'] }),
      id('discrete', 'ICD-DSC-0001'), val('name', 'Name', 'name', 'Unique name.', { needed: true, names: ['Discrete', 'Signal', 'Signal name'] }), val('type', 'Type', 'text', 'Such as Open / ground.'),
      val('activeState', 'True is', 'choice', 'Level that says true.', { needed: true, choices: LEVEL, names: ['Active state'] }), val('unpoweredSource', 'Source unpowered is', 'choice', 'Level while the source has no power.', { needed: true, choices: LEVEL }),
      val('pins', 'Pins', 'text', 'From where to where it is wired.'), val('trueLabel', 'True means', 'text', 'In words.'), val('falseLabel', 'False means', 'text', 'In words.'),
    ],
  },
  {
    key: 'discreteSettings', name: 'Discrete settings', row: 'setting', about: 'The electrical figures of both ends of a discrete link.', own: ['bus', 'end', 'setting'],
    columns: [
      bus('The discrete link.', { names: ['Link'] }), col('end', 'End', 'choice', 'Which end it is about.', { needed: true, choices: [['source', 'Source'], ['receiver', 'Receiver']] }), col('setting', 'Setting', 'name', 'Such as Debounce.', { needed: true }),
      val('value', 'Value', 'text', 'As text, with its unit.'),
    ],
  },
  {
    key: 'channels', name: 'Analog channels', row: 'analog channel', about: 'One signal on one pair of wires.', own: ['id', 'transmission', 'messageId', 'message', 'bus', 'signalId', 'signal'],
    columns: [
      id('channel', 'ICD-PHY-0308-A1'), col('transmission', 'Transmission ID', 'id', 'The transmission it belongs to. The message and the link say the same.'), ...messageRef, bus('The analog link.', { needed: undefined, names: ['Link'] }), ...signalRef(),
      val('quantity', 'Carried as', 'choice', 'What the wire carries.', { needed: true, choices: [['voltage', 'Voltage', 'v'], ['current', 'Current', 'ma']] }), val('description', 'Description', 'text', 'In words. Can hold LaTeX maths.'),
      val('scaling.engLow', 'Low value', 'number', 'First point of the straight line, in the unit of the signal.'), val('scaling.elecLow', 'Low on the wire', 'number', 'The same point in V or mA.'), val('scaling.engHigh', 'High value', 'number', 'Second point, in the unit of the signal.'), val('scaling.elecHigh', 'High on the wire', 'number', 'The same point in V or mA.'),
      val('cable.description', 'Cable', 'text', 'Type, length, and where the shield is grounded.'), val('code.name', 'Name in code', 'text', 'Name in generated code.'),
    ],
  },
  {
    key: 'ends', name: 'Analog ends', row: 'end of a channel', about: 'The source and every receiver of each analog channel.', own: ['channel', 'end', 'lru'],
    columns: [
      col('channel', 'Channel ID', 'id', 'The analog channel.', { needed: true }), col('end', 'End', 'choice', 'Which end it is.', { needed: true, choices: [['source', 'Source'], ['receiver', 'Receiver']] }), lru('The LRU at this end.'), val('port', 'Port', 'text', 'Name of its port.'),
      val('kind', 'Kind', 'choice', 'Whether a converter is at this end.', { needed: true, choices: [['converter', 'Converter'], ['direct', 'Direct']] }), val('wiring', 'Wiring', 'choice', 'How it is wired.', { needed: true, choices: [['single-ended', 'Single-ended'], ['differential', 'Differential']] }),
      val('description', 'Description', 'text', 'In words.'), val('range.low', 'Range low', 'number', 'At the pins, in V or mA.'), val('range.high', 'Range high', 'number', 'At the pins, in V or mA.'),
      val('converter.bits', 'Converter bits', 'whole', 'Bits of the converter.', { min: 1 }), val('converter.coding', 'Converter coding', 'choice', 'How it counts.', { choices: [['unsigned', 'Unsigned'], ['twos-complement', 'Two’s complement', "two's complement", 'twos complement']] }), val('converter.description', 'Converter part', 'text', 'Which converter it is.'),
      val('pins.connector', 'Connector', 'text', 'Such as J4.'), val('pins.high', 'High pin', 'text', 'Contact of the high wire.'), val('pins.low', 'Low pin', 'text', 'Contact of the low wire.'), val('pins.shield', 'Shield pin', 'text', 'Contact of the shield.'),
      val('filter.response', 'Filter', 'choice', 'Kind of filter.', { choices: [['none', 'No filter'], ['butterworth', 'Butterworth'], ['other', 'Other']] }), val('filter.order', 'Filter order', 'whole', 'Order of the filter.', { min: 1 }),
      val('errors.tempC.min', 'Lowest temperature (°C)', 'number', 'Lowest operating temperature.'), val('errors.tempC.max', 'Highest temperature (°C)', 'number', 'Highest operating temperature.'), val('errors.tempC.statedAt', 'Errors stated at (°C)', 'number', 'Temperature that the errors are stated at.'),
      val('updateRateHz', 'Output rate (Hz)', 'number', 'How often a source converts a new value.', { min: 0, above: true, measure: 'frequency' }), val('clamp', 'Held to the range', 'yesno', 'Whether a source limits its output to the range of the signal.'),
      val('unpowered', 'When unpowered', 'choice', 'What the pins of a source do then.', { choices: [['zero', 'Zero'], ['open', 'Open']] }), val('sampleRateHz', 'Sample rate (Hz)', 'number', 'How often a receiver converts it.', { min: 0, above: true, measure: 'frequency' }),
      val('trigger', 'Conversion started by', 'choice', 'What starts a conversion in a receiver.', { choices: [['free-running', 'Its own schedule'], ['software', 'Software']] }), val('channelsInScan', 'Channels in the scan', 'whole', '1 when the converter is not shared.', { min: 1 }),
      val('openInput', 'With the wire open', 'choice', 'What a receiver reads then.', { choices: [['low', 'Low'], ['high', 'High'], ['floating', 'Floating']] }), val('invalidBelow', 'Invalid below', 'number', 'In V or mA.'), val('invalidAbove', 'Invalid above', 'number', 'In V or mA.'), val('onInvalid', 'What it does then', 'text', 'What a receiver does with an invalid value.'),
    ],
  },
  {
    key: 'figures', name: 'Analog figures', row: 'figure', about: 'Figures of analog channels that come with a source: impedances, errors, delays.', own: ['channel', 'end', 'lru', 'figure'],
    columns: [
      col('channel', 'Channel ID', 'id', 'The analog channel.', { needed: true }), col('end', 'End', 'choice', 'What it is about.', { needed: true, choices: [['source', 'Source'], ['receiver', 'Receiver'], ['cable', 'Cable']] }), lru('The LRU at this end. Empty for the cable.', { needed: undefined }),
      col('figure', 'Figure', 'choice', 'Which figure it is.', { needed: true, choices: [
        ['impedanceOhm', 'Impedance (ohm)'], ['complianceV', 'Compliance voltage (V)'], ['senseOhm', 'Sense resistor (ohm)'], ['resistanceOhm', 'Cable resistance (ohm)'],
        ['errors.offset', 'Offset'], ['errors.gain', 'Gain'], ['errors.linearity', 'Linearity'], ['errors.dnl', 'Differential non-linearity'], ['errors.reference', 'Reference'], ['errors.noise', 'Noise, RMS'],
        ['errors.offsetDrift', 'Offset drift'], ['errors.gainDrift', 'Gain drift'], ['errors.referenceDrift', 'Reference drift'], ['errors.enob', 'Effective number of bits'],
        ['filter.cutoffHz', 'Filter cutoff (Hz)'], ['filter.requiredRejectionDb', 'Required attenuation (dB)'], ['filter.delayMs', 'Filter delay (ms)'],
        ['responseMs', 'Response (ms)'], ['transferMs', 'Transfer (ms)'], ['convertMs', 'Conversion (ms)'], ['settleMs', 'Settling (ms)'], ['muxMs', 'Multiplexer settling (ms)'], ['acquireMs', 'Acquisition (ms)'],
      ] }),
      val('value', 'Value', 'number', 'The figure. For a delay, the longest.', { needed: true }), val('nominal', 'Nominal', 'number', 'For a delay, the usual one.'),
      val('unit', 'Unit', 'choice', 'Of an error. The other figures have theirs in the name.', { choices: [['LSB', 'LSB'], ['%FS', '%FS', '% of range'], ['ppmFS', 'ppmFS'], ['abs', 'V or mA'], ['LSB/°C', 'LSB/°C'], ['ppmFS/°C', 'ppmFS/°C'], ['abs/°C', 'V or mA per °C']] }),
      val('basis', 'Basis', 'choice', 'How it is known.', { needed: true, choices: BASIS }), val('ref', 'Reference', 'text', 'Document, test report or reason.'),
    ],
  },
  {
    key: 'definitions', since: 2, name: 'Message definitions', row: 'revision of a message definition', about: 'What a message is, where several LRUs send it or it has revisions. Other messages are only on the sheet Messages.', own: ['owner', 'id', 'name', 'label'],
    columns: head('message definition', 'ICD-DEF', 'Definition', [
      val('subsystemId', 'Subsystem', 'ref', 'The subsystem it belongs to, by name.', { ref: 'subsystem', needed: true }), val('description', 'Description', 'text', 'What it is for.'),
    ]),
  },
  {
    key: 'definitionSignals', since: 2, name: 'Definition signals', row: 'signal in a message definition', about: 'Which signals each revision holds, in their order.', own: ['revision', 'signalId', 'signal'],
    columns: [...revision('revision', 'message definition'), ...signalRef()],
  },
  {
    key: 'definitionRequirements', since: 2, name: 'Definition requirements', row: 'link', about: 'Requirements in another database that a message definition answers.', own: ['revision', 'id'],
    columns: [
      ...revision('revision', 'message definition'), val('id', 'Requirement ID', 'text', 'The ID it has there.', { needed: true }), val('title', 'Title', 'text', 'What it asks for, in short.'), val('url', 'Web address', 'text', 'Where to read it.'),
    ],
  },
  {
    key: 'definitionFrames', since: 2, name: 'Definition frames', row: 'frame of a message definition', about: 'How each revision is put on a bus. An encoding is one way of doing that, with one or more frames.', own: ['revision', 'encoding', 'id', 'address', 'label'],
    columns: [
      ...revision('revision', 'message definition'), col('encoding', 'Encoding ID', 'id', 'Permanent ID of the encoding, such as ICD-DEF-0001-E1. Needed only when there are several.'), col('encodingName', 'Encoding', 'text', 'What the encoding is called.'),
      col('id', 'Definition frame ID', 'id', 'Permanent ID of the frame, such as ICD-DEF-0001-E1-F1. Leave it empty for a new one.'), ...FRAME, ...DRAWN,
    ],
  },
  {
    key: 'definitionFields', since: 2, name: 'Definition fields', row: 'field', about: 'Where each value is in a frame of a message definition.', own: ['revision', 'frame', 'start', 'signalId', 'signal', 'code.name'],
    columns: [
      ...revision('revision', 'message definition'), col('frame', 'Definition frame ID', 'id', 'The frame. Needed only when the revision has several.'), ...signalRef(), ...FIELD, COLOR,
    ],
  },
  {
    key: 'interfaces', since: 2, name: 'Interfaces', row: 'revision of a description', about: 'What a kind of LRU sends and needs.', own: ['owner', 'id', 'name', 'label'],
    columns: head('interface', 'ICD-IFC', 'Interface', [val('description', 'Description', 'text', 'What it is for.'), val('typeIds', 'LRU types', 'refs', 'The hardware it runs on, by ID or name, with semicolons between.', { ref: 'type' })]),
  },
  {
    key: 'outputs', since: 2, name: 'Interface outputs', row: 'output', about: 'What an LRU with the description sends.', own: ['revision', 'id', 'definition'],
    columns: [
      ...revision('interfaceRevision', 'interface'), col('id', 'Output ID', 'id', 'Permanent ID of the output, such as ICD-IFC-0001-O1. Leave it empty for a new one.'),
      val('definition', 'Definition revision ID', 'ref', 'The revision of the message definition that it sends.', { ref: 'revision', needed: true }), col('message', 'Message', 'name', 'Its name and label, for the reader.'),
      val('required', 'Required', 'yesno', 'Yes when every LRU with the description has to send it.', { needed: true }), val('ports', 'Ports', 'refs', 'Ports of the LRU type where it can be sent, with semicolons between.'),
      val('encodings', 'Encodings', 'refs', 'IDs of the encodings that can be used, the usual one first.', { ref: 'encoding' }), val('configurable', 'Each LRU can set', 'refs', 'What an LRU can set for itself.', { choices: [['address', 'Frame ID'], ['rate', 'Rate'], ['layout', 'Layout']] }),
    ],
  },
  {
    key: 'inputs', since: 2, name: 'Interface inputs', row: 'input', about: 'What an LRU with the description reads.', own: ['revision', 'id', 'name'],
    columns: [
      ...revision('interfaceRevision', 'interface'), col('id', 'Input ID', 'id', 'Permanent ID of the need, such as ICD-IFC-0001-I1. Leave it empty for a new one.'), val('name', 'Input', 'name', 'What it is called, such as Air data 1.', { needed: true }),
      val('accepts', 'Accepts', 'refs', 'Every definition revision it can read, by ID, with semicolons between.', { ref: 'revision' }), val('required', 'Required', 'yesno', 'Yes when it has to have a source.', { needed: true }), val('ports', 'Ports', 'refs', 'Ports of the LRU type where it can arrive, with semicolons between.'),
    ],
  },
  {
    key: 'paths', since: 2, name: 'Receiver paths', row: 'path', about: 'Which transmission a receiver takes, and at which port. Without any, the wiring decides.', own: ['messageId', 'message', 'lru', 'transmission', 'port'],
    columns: [...messageRef, lru('The LRU that receives it.'), col('transmission', 'Transmission ID', 'id', 'The transmission.', { needed: true }), col('port', 'Port', 'name', 'Port of the receiver, by name.', { needed: true })],
  },
];

export const sheetOf = (key: SheetKey): Sheet => SHEETS.find((s) => s.key === key)!;
export const columnOf = (sheet: SheetKey, key: string): Column => sheetOf(sheet).columns.find((c) => c.key === key)!;

export const INFO = 'ICD';
export const HELP = 'Columns';

/** Figures that are in the unit of their signal, by Column.key. */
export const IN_ITS_UNIT: ReadonlySet<string> = new Set(['min', 'max', 'range', 'resolution', 'accuracy', 'code.scale', 'code.offset']);
/** What an ICD has that is not in the workbook. For docs/spreadsheet.md and the screen. */
export const NOT_IN_IT = [
  'Definitions of bus types, connector types and sampling methods that the project made itself. A file may use those the project it is read into has.',
  'Places on Topology, colours, and how a layout is drawn. A message definition that several LRUs send does come with its drawing and colours.',
  'What generated requirement IDs call an LRU or a bus.',
  'A layout from an earlier version that belongs to no frame.',
  'What a unit needs by its own description (slowest rate, time-out, enough resolution), the ID that it is strapped to, and why the ports of released hardware were changed. A project that has them keeps them.',
  'Flight software variables of discretes. A project that has them keeps them. The CSV of Signal bindings has them.',
  'The hardware that a description says once: which part of it an LRU uses, and why a value differs. The sheets show the whole values of each LRU. A project that has it keeps it.',
  'Which library package a record came from. A project that has it already keeps it.',
  'Commits, releases, approvals, accepted warnings and who changed what.',
  'Software endpoints, signal bindings and configurations. Only the variables of Flight software are on the sheet Software. A project that has them keeps them.',
  'Receivers of a message that is not completely defined, or does not reach them. A project that has them keeps them.',
  'IDs that are not of the form the project gives, such as P-12. An import makes a new one.',
];
