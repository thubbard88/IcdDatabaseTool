import type { AnalogEnd, Basis, Design, ErrorTerm, DriftTerm, Message } from './model/types';
import type { InstanceDesign, PublishedMessage } from './instances/types';

/**
 * What every field of the design is called on the screens, in one table: the label it has where it is edited. The type
 * asks for each field there is, so that a new one does not compile until somebody has said what it is called.
 * Files, the command line tool's JSON and stored commits keep the names of the format.
 */

/** The label, or the label and the unit that a number is in. */
type Name = string | readonly [label: string, unit: string];
interface Choice<T extends string> { label: string; choices: Record<T, string> }
interface Group<T> {
  label: string;
  parts: Fields<T>;
  /** The labels of its parts say enough without its own before them. */
  plain?: true;
}
/** `one` is what a single element is called, before its ID or name. */
interface List<T> extends Group<T> { one: string }
interface Keyed { label: string; one: string; columns?: readonly string[]; parts?: Table }

type Lists = readonly unknown[];
type Words<T> = [Exclude<T, Lists>] extends [never] ? (T extends readonly (infer X)[] ? ([X] extends [Lists] ? Name : [X] extends [object] ? List<X> : Words<X>) : never)
  : [Extract<T, Lists>] extends [never] ? ([T] extends [object] ? (string extends keyof T ? Keyed : Group<T>) : [T] extends [string] ? (string extends T ? Name : Choice<T>) : Name)
    // One, or a list of the same.
    : List<Exclude<T, Lists>>;
/** Values of another version that are only kept. */
type Kept = 'aside' | 'kept';
type Everywhere<T> = T extends unknown ? keyof T : never;
/** A place on a drawing is one of several shapes, of which each has some of the parts. */
type Drawn<T> = { label: string; parts: Record<Everywhere<T>, Name | Choice<string>> };
export type Fields<T> = { [K in keyof T]-?: K extends Kept ? Name : K extends 'diagram' ? Drawn<NonNullable<T[K]>> : unknown extends T[K] ? Name : Words<NonNullable<T[K]>> };

/** Choices that are words already. */
const asTheyAre = <T extends string>(...xs: T[]) => Object.fromEntries(xs.map((x) => [x, x])) as unknown as Record<T, string>;
const KEPT = 'Kept from another version';
/** There can be thousands, and each is IDs, so they are counted. */
const SHEET_ROWS = 'Rows taken in';
const place = { x: 'Across', y: 'Down' } as const;

const basis = { label: 'Basis', choices: { datasheet: 'Datasheet', measured: 'Measured', assumed: 'Assumed' } } satisfies Choice<Basis>;
const stated = (label: string, unit: string) => ({ label, parts: { value: ['Value', unit], basis, ref: 'Reference' } }) as const;
const span = (label: string) => ({ label, parts: { nominal: ['Nominal', 'ms'], worst: ['Worst', 'ms'], basis, ref: 'Reference' } }) as const;
const term = (label: string) => ({ label, parts: { value: 'Value', unit: { label: 'Unit', choices: { LSB: 'LSB', '%FS': '% of range', ppmFS: 'ppm of range', abs: 'V or mA' } satisfies Record<ErrorTerm['unit'], string> }, basis, ref: 'Reference' } }) as const;
const drift = (label: string) => ({ label, parts: { value: 'Value', unit: { label: 'Unit', choices: { 'LSB/°C': 'LSB per °C', 'ppmFS/°C': 'ppm of range per °C', 'abs/°C': 'V or mA per °C' } satisfies Record<DriftTerm['unit'], string> }, basis, ref: 'Reference' } }) as const;

const requirements = { label: 'Linked system requirements', one: 'Requirement', parts: { id: 'Requirement ID', title: 'Title', url: 'Web address' } } as const;
const code = {
  label: 'In code', one: 'Code entry',
  parts: {
    name: 'Name in code', unit: 'Unit in code', value: 'Type in code', raw: 'Raw type', scale: 'Scale', offset: 'Offset', startBit: 'Value start bit', bitLength: 'Value bit length', signalId: 'Signal',
    invalid: 'Invalid codes', reserved: { label: 'Reserved codes', one: 'Codes', parts: { from: 'From', to: 'To' } },
  },
} as const;
const layout = {
  label: 'Layout',
  parts: {
    unit: { label: 'Positions in', choices: { bit: 'Bits', byte: 'Bytes' } }, total: 'Layout length', perRow: 'Units in a row', major: 'Heavier line every', reversed: 'Highest unit on the left', origin: 'First position',
    byteOrder: { label: 'Byte order', choices: { little: 'Little-endian', big: 'Big-endian' } }, bitNumbering: { label: 'Bit 0 is', choices: { lsb0: 'Least significant', msb0: 'Most significant' } },
    colLeft: 'Heading on the left', colRight: 'Heading on the right', tickNote: 'Note on the scale',
    fields: { label: 'Fields', one: 'Field', parts: { tag: 'Short mark', name: 'Name', start: 'Start', len: 'Width', color: 'Colour', detail: 'Detail', signalId: 'Signal', code } },
  },
} as const;
const frame = {
  id: 'ID', label: 'Short name', address: 'Frame ID', rateHz: ['Rate', 'Hz'], payloadBytes: ['Payload', 'bytes'], signalIds: 'Signals', layout, priority: 'Priority', jitterMs: ['Jitter', 'ms'],
  code: { label: 'In code', plain: true, parts: { name: 'Name in code', bytes: ['Size in code', 'bytes'], icdId: 'ID in code' } },
} as const;
const end = (impedance: string, filter: string) => ({
  device: 'LRU', port: 'Port', description: 'Description', kind: { label: 'Kind', choices: { converter: 'Converter', direct: 'No converter' } },
  converter: { label: 'Bits and coding', plain: true, parts: { bits: 'Bits', coding: { label: 'Coding', choices: { unsigned: 'Unsigned', 'twos-complement': 'Two’s complement' } }, description: 'Part' } },
  wiring: { label: 'Wiring', choices: { 'single-ended': 'Single-ended', differential: 'Differential' } }, range: { label: 'Range at the pins', parts: { low: 'Low', high: 'High' } }, impedanceOhm: stated(impedance, 'ohms'),
  errors: {
    label: 'Errors',
    parts: {
      offset: term('Offset'), gain: term('Gain'), linearity: term('Linearity'), dnl: term('Differential non-linearity'), reference: term('Reference'), noise: term('Noise, RMS'),
      offsetDrift: drift('Offset drift'), gainDrift: drift('Gain drift'), referenceDrift: drift('Reference drift'),
      tempC: { label: 'Operating temperature', parts: { min: ['Lowest', '°C'], max: ['Highest', '°C'], statedAt: ['Stated at', '°C'] } }, enob: stated('Effective number of bits', 'bits'),
    },
  },
  filter: {
    label: filter,
    parts: {
      response: { label: 'Response', choices: { none: 'No filter', butterworth: 'Butterworth', other: 'Other' } }, order: 'Order',
      cutoffHz: stated('Filter cutoff', 'Hz'), delayMs: span('Filter delay'), requiredRejectionDb: stated('Required attenuation', 'dB'),
    },
  },
  pins: { label: 'Pins', parts: { connector: 'Connector', high: 'High', low: 'Low', shield: 'Shield' } }, responseMs: span('Response'),
}) as const satisfies Fields<Omit<AnalogEnd, 'use'>>;
const sourceEnd = {
  ...end('Output impedance', 'Output filter'), updateRateHz: ['Update rate', 'Hz'], transferMs: span('Transfer to the converter'), convertMs: span('Conversion'), settleMs: span('Settling'),
  clamp: 'Held to the range of the signal', unpowered: { label: 'When unpowered', choices: { zero: 'Output goes to zero', open: 'Output is open' } }, complianceV: stated('Compliance voltage', 'V'),
} as const;
const receiverEnd = {
  ...end('Input impedance', 'Input filter'), sampleRateHz: ['Sample rate', 'Hz'], trigger: { label: 'Conversion started by', choices: { 'free-running': 'Its own schedule, read later by software', software: 'The software cycle that uses it' } }, channelsInScan: 'Channels in the scan',
  muxMs: span('Multiplexer settling'), acquireMs: span('Acquisition'), convertMs: span('Conversion'), transferMs: span('Transfer to software'), senseOhm: stated('Sense resistor', 'ohms'),
  openInput: { label: 'With the wire open', choices: { low: 'Reads the low end of its range', high: 'Reads the high end of its range', floating: 'Floats' } }, invalidBelow: 'Invalid below', invalidAbove: 'Invalid above', onInvalid: 'What it does then',
} as const;
const scaling = { engLow: 'Low value', engHigh: 'High value', elecLow: 'Low on the wire', elecHigh: 'High on the wire' } as const;
const quantity = { label: 'Carried as', choices: { voltage: 'Voltage', current: 'Current' } } as const;
const contacts = { label: 'Contacts', choices: { pin: 'Pins', socket: 'Sockets' } } as const;
/** Which part of its description an installed connector, input or output is. */
const use = (label: string) => ({ label, parts: { of: 'Part', mode: 'Mode', own: { label: 'Set here', one: 'Field', parts: { field: 'Field', value: 'Value', reason: 'Reason' } } } }) as const;
const port = { id: 'Port ID', name: 'Port', bus: 'Bus', portId: 'Port of the type', role: { label: 'Role', choices: asTheyAre('Transmitter', 'Receiver') }, aside: KEPT } as const;
const head = {
  id: 'ID', label: 'Label', state: { label: 'State', choices: { working: 'Working', released: 'Released' } },
  released: { label: 'Release', parts: { by: 'Released by', date: 'Date', checksum: 'Checksum' } }, basedOn: 'Made from',
  origin: { label: 'Came from', parts: { id: 'ID in the library', label: 'Label there', supplier: 'Supplier', source: 'Source document', hash: 'Hash of the package' } },
} as const;
const level = { Ground: 'Ground', Open: 'Open' } as const;
const hardwarePart = { id: 'ID', name: 'Name', configurable: 'Each LRU may set its own' } as const;
const side = { label: 'It is', choices: { source: 'A sender', receiver: 'A receiver' } } as const;
const { device: _device, port: _port, description: _description, ...sharedEnd } = { ...sourceEnd, ...receiverEnd, impedanceOhm: stated('Impedance', 'ohms'), filter: { ...sourceEnd.filter, label: 'Filter' }, transferMs: span('Transfer') } as const;
const hardware = {
  label: 'Hardware', plain: true,
  parts: {
    connectors: {
      label: 'Connectors', one: 'Connector',
      parts: { ...hardwarePart, ref: 'Connector', type: 'Type', gender: contacts, pins: { label: 'Pins', one: 'Pin', parts: { name: 'Signal name', port: 'Port', use: 'Use', direction: 'Direction' } } },
    },
    discretes: {
      label: 'Discrete ends', one: 'Discrete',
      parts: {
        ...hardwarePart, port: 'Port', side, modes: { label: 'Modes', one: 'Mode', parts: { id: 'ID', name: 'Name', rows: 'Electrical properties' } },
        wires: {
          label: 'Wires', one: 'Wire',
          parts: { id: 'ID', name: 'Name', activeState: { label: 'Active when the wire is', choices: level }, unpowered: { label: 'Without power it is', choices: level }, contact: { label: 'Contact', parts: { connector: 'Connector', pin: 'Pin' } } },
        },
      },
    },
    analog: {
      label: 'Analog ends', one: 'Analog',
      parts: { ...hardwarePart, port: 'Port', side, modes: { label: 'Modes', one: 'Mode', parts: { id: 'ID', name: 'Name', quantity, end: { label: 'Properties', plain: true, parts: sharedEnd }, scaling: { label: 'Scaling', parts: { signalId: 'Signal', ...scaling } } } } },
    },
  },
} as const;

/* Blocks of software: section 2 of docs/design/software-blocks.md has the words. */
const dataType = (label: string) => ({ label, parts: { base: 'Type', length: 'Length', unit: 'Unit' } }) as const;
const direction = { label: 'Direction', choices: { in: 'In', out: 'Out' } } as const;
const blockActions = (label: string) => ({ label, one: 'Action', parts: { id: 'ID', port: 'Sets', value: 'To', unit: 'Unit it was written in' } }) as const;
const blockRequirements = (label: string) => ({ label, one: 'Requirement', parts: { id: 'Requirement ID', title: 'Title', url: 'Web address' } }) as const;
const EXISTING = { header: 'Header file', cppName: 'Full C++ name', target: 'Bazel label' } as const;
const logicElements = {
  label: 'Elements', one: 'Element',
  parts: {
    id: 'ID', name: 'Name', description: 'Description', kind: 'Kind', from: { label: 'Lines', one: 'Line to port' }, inputs: 'Number of in ports', op: { label: 'Comparison', choices: { '==': '=', '!=': '≠', '<': '<', '<=': '≤', '>': '>', '>=': '≥' } },
    value: 'Value', tolerance: 'Tolerance', type: dataType('Type of the value'), start: 'Value before the first step', wins: { label: 'When both are true', choices: { reset: 'Reset wins', set: 'Set wins' } },
    edge: { label: 'Edge', choices: { rising: 'Rising', falling: 'Falling', both: 'Both' } }, time: { label: 'Time', parts: { value: 'Time', unit: { label: 'Unit', choices: { ms: 'ms', s: 's' } } } },
  },
} as const;

type Kinds = Omit<InstanceDesign, 'messages' | 'requirementIds'> & { messages: (PublishedMessage & Message)[] };
type Element<T> = NonNullable<T> extends readonly (infer X)[] ? X : never;
export const FIELDS: { [K in keyof Required<Kinds>]: Fields<Element<Kinds[K]>> } & { requirementIds: Fields<NonNullable<Design['requirementIds']>> } = {
  signals: {
    id: 'ID', name: 'Name', description: 'Description', type: { label: 'Type', choices: { float: 'Float', uint: 'Unsigned integer', bool: 'Boolean', enum: 'Enumeration' } }, unit: 'Unit', range: 'Required range', resolution: 'Resolution', min: 'Minimum', max: 'Maximum',
    accuracy: 'Accuracy, plus or minus', rateHz: ['Required rate', 'Hz'], onChange: 'Sent on change', latencyMs: ['Specified delay', 'ms'], endToEndMs: ['End-to-end limit', 'ms'], bandwidthHz: ['Bandwidth', 'Hz'], maxRate: ['Fastest change', 'per second'],
    enumValues: { label: 'Enumeration values', one: 'Value', parts: { value: 'Raw value', name: 'Name', meaning: 'Meaning', reserved: 'Reserved' } },
    owner: 'Owner', validWhen: 'Valid when', staleAfter: 'Stale after', valueOnLoss: 'Value on loss', positiveDirection: 'Positive direction', requirements, retiredBy: 'Replaced by', replaces: 'Replaces', libraryIds: 'IDs in libraries',
  },
  subsystems: { id: 'ID', name: 'Name', collapsed: 'Folded in the project tree' },
  definitions: {
    id: 'ID',
    revisions: { label: 'Revisions', one: 'Revision', parts: { ...head, name: 'Name', subsystemId: 'Subsystem', description: 'Description', signalIds: 'Signals', requirements, encodings: { label: 'Encodings', one: 'Encoding', parts: { id: 'ID', name: 'Name', frames: { label: 'Frames', one: 'Frame', parts: frame } } }, aside: KEPT } },
  },
  interfaces: {
    id: 'ID',
    revisions: {
      label: 'Revisions', one: 'Revision',
      parts: {
        ...head, name: 'Name', description: 'Description', typeIds: 'LRU types it runs on',
        outputs: { label: 'Sends', one: 'Sent message', parts: { id: 'ID', definition: 'Message', required: 'Required', ports: 'Ports it may be sent through', encodings: 'Encodings it may use', configurable: { label: 'Each LRU may set its own', choices: { address: 'Frame ID and priority', rate: 'Rate and jitter', layout: 'Layout' } } } },
        inputs: { label: 'Needs', one: 'Need', parts: { id: 'ID', name: 'Name', accepts: 'Accepts', required: 'Required', ports: 'Ports it may arrive at', minRateHz: ['Slowest rate it needs', 'Hz'], timeoutMs: ['Times out after', 'ms'], resolution: { label: 'Steps that are enough for it', one: 'Step', parts: { signalId: 'Signal', value: 'Step' } }, configurable: { label: 'ID set on each unit', choices: { address: 'Yes' } } } },
        hardware,
        supplierSheets: {
          label: 'Sheets of the supplier', one: 'Sheet', parts: {
            port: 'Port', document: 'Document', revision: 'Revision of the document', file: 'File', sheet: 'Sheet', sum: 'SHA-256 of the file', date: 'Read on', rows: SHEET_ROWS,
            left: { label: 'Left out', one: 'Row', parts: { row: 'Row', page: 'Page', id: 'ID of the supplier', name: 'Name', says: 'It says', reason: 'Reason' } },
          },
        },
      },
    },
  },
  messages: {
    id: 'ID', name: 'Name', subsystemId: 'Subsystem', description: 'Description', signalIds: 'Signals', requirements,
    definition: 'Definition', publisher: 'Sender', output: 'Message of the description', code: 'Ending of names in code', publishersToSettle: 'Senders to settle',
  },
  subscriptions: { id: 'ID', messageId: 'Message', device: 'LRU', input: 'Need', bindings: { label: 'Paths', one: 'Path', parts: { realizationId: 'Message on a bus', port: 'Port' } } },
  realizations: {
    id: 'ID', messageId: 'Message', bus: 'Bus', example: 'Example', title: 'Title', rateNote: 'Rate note', note: 'Note', unassignedLayout: { ...layout, label: 'Layout set aside' }, port: 'Port', encodingId: 'Encoding', aside: KEPT,
    frames: { label: 'Frames', one: 'Frame', parts: { ...frame, of: 'Shared frame' } },
    channels: {
      label: 'Analog channels', one: 'Channel',
      parts: {
        id: 'ID', signalId: 'Signal', description: 'Description', quantity,
        scaling: { label: 'Scaling', plain: true, parts: scaling },
        cable: { label: 'Cable', parts: { description: 'Description', resistanceOhm: stated('Cable resistance', 'ohms') } }, code: { label: 'In code', plain: true, parts: { name: 'Name in code' } },
        source: { label: 'Source', parts: { ...sourceEnd, use: use('In the description') } },
        receivers: { label: 'Receivers', one: 'Receiver', parts: { ...receiverEnd, use: use('In the description') } },
      },
    },
  },
  devices: {
    id: 'ID', uid: 'Permanent ID', name: 'Name', code: 'Name in requirement IDs', kept: KEPT, title: 'Title', subsystemId: 'Subsystem', typeId: 'LRU type', ports: { label: 'Ports', one: 'Port', parts: port }, interfaceRevision: 'Description',
    redundancy: { label: 'Redundancy group', parts: { group: 'Group', channel: 'Channel' } }, strapped: { label: 'Strapped IDs', one: 'Strapped ID', parts: { input: 'Need', address: 'ID this unit is strapped to' } }, supplier: 'Supplier', hardwarePart: 'Hardware part', softwarePart: 'Software part', assuranceLevel: 'Assurance level',
    power: { label: 'Power', parts: { supply: 'Supply', typical: 'Power, typical', maximum: 'Power, maximum', holdUp: 'Hold-up time', powerUp: 'Power-up to first message' } },
    sampling: { label: 'Sampling', plain: true, parts: { method: 'Sampling method', rateHz: ['Sample rate', 'Hz'] } }, diagram: { label: 'Place on the diagram', parts: place }, aside: KEPT,
  },
  buses: {
    id: 'ID', name: 'Name', code: 'Name in requirement IDs', kept: KEPT, protocol: 'Protocol', kind: 'In short', bitRate: ['Bit rate', 'bit/s'], loadLimitPct: ['Load limit', '%'], settings: 'Settings', draft: 'Provisional', color: 'Colour', fill: 'Colour of the area',
    diagram: { label: 'Place on the diagram', parts: { ...place, w: 'Width', kind: { label: 'Drawn as', choices: { bar: 'A bar', link: 'A line between two LRUs', stub: 'A short bar' } }, route: { label: 'Line', choices: { over: 'Over the LRUs', straight: 'Straight' } } } },
  },
  mappings: { device: 'LRU', signalId: 'Signal', discreteId: 'Discrete', variable: 'Software variable', type: 'Software type', unit: 'Software unit', requirement: 'Software requirement', simulation: 'Simulation signal', subscriptionId: 'Source', frameId: 'Path', port: 'Port', unassigned: 'Not assigned to a path', aside: KEPT },
  sourceNeeds: {
    id: 'ID', signalId: 'Signal', receiver: 'LRU', nominal: 'Sources while nothing is lost', minimum: 'Sources left after any one loss', separateBuses: 'While nothing is lost, each source needs a bus of its own',
    losses: { label: 'Losses to look at', choices: { lru: 'LRU', bus: 'Bus', connection: 'Connection' } }, own: { label: 'LRUs that make the value themselves', one: 'LRU', parts: { device: 'LRU', reason: 'Reason' } },
  },
  blocks: {
    id: 'ID', name: 'Name', kind: { label: 'Kind', choices: { parent: 'Parent block', code: 'Code block', chart: 'Chart block', logic: 'Logic block' } }, description: 'Description', parent: 'Inside', lrus: 'LRUs that run it',
    rateHz: ['Rate', 'Hz'], startStep: 'Start step', order: 'Order',
    ports: {
      label: 'Ports', one: 'Port',
      parts: {
        id: 'ID', name: 'Name', description: 'Description', place: 'Place', direction, type: dataType('Type'), from: 'Line from', calls: 'Calls', call: { label: 'Call', parts: { parameters: { label: 'Parameters', one: 'Parameter', parts: { id: 'ID', name: 'Name', place: 'Place', type: dataType('Type'), direction } }, returns: dataType('Gives back') } },
        optional: 'May have no line', delayed: 'Reads the value of the last step', rateChange: 'Rate change', passesOn: 'Passes on', initial: 'Initial value',
        icd: { label: 'In the ICD', one: 'Link to the ICD', parts: { id: 'ID', lru: 'LRU', signal: 'Signal', message: 'Message', discrete: 'Discrete' } },
      },
    },
    source: { label: 'Source', parts: { form: { label: 'Written as', choices: { function: 'Function', class: 'Class' } }, path: 'File', symbol: 'Name of the class', target: 'Bazel label' } },
    chart: {
      label: 'Chart', plain: true,
      parts: {
        start: 'Starts in',
        states: { label: 'States', one: 'State', parts: { id: 'ID', name: 'Name', description: 'Description', outer: 'Outer state', start: 'Starts in', entry: blockActions('On entry'), during: blockActions('While in it'), exit: blockActions('On exit') } },
        transitions: { label: 'Transitions', one: 'Transition', parts: { id: 'ID', description: 'Description', from: 'From', to: 'To', condition: 'Condition', units: { label: 'Units the numbers were written in', one: 'Port' }, order: 'Order' } },
      },
    },
    logic: { label: 'Logic', plain: true, parts: { elements: logicElements } },
    lowLevel: blockRequirements('Low-level requirements'), highLevel: blockRequirements('High-level requirements'),
  },
  blockTypes: {
    id: 'ID', name: 'Name', kind: { label: 'Kind', choices: { struct: 'Struct', enum: 'Enumeration', opaque: 'Opaque' } }, description: 'Description',
    members: { label: 'Members', one: 'Member', parts: { id: 'ID', name: 'Name', place: 'Place', type: dataType('Type'), initial: 'Initial value' } },
    base: 'Stored as', values: { label: 'Values', one: 'Value', parts: { id: 'ID', name: 'Name', place: 'Place', number: 'Number', description: 'Description' } }, ...EXISTING, initial: 'Initial value',
  },
  unplaced: { messageId: 'Message', device: 'LRU', role: 'Role' },
  discreteLinks: {
    bus: 'Link', from: 'From', to: 'To', source: 'Source output', receiver: 'Receiver input',
    discretes: { label: 'Discretes', one: 'Discrete', parts: { id: 'ID', name: 'Name', type: 'Type', activeState: { label: 'Active when the wire is', choices: level }, unpoweredSource: { label: 'With the source unpowered it is', choices: level }, pins: 'Pins', trueLabel: 'Active means', falseLabel: 'Otherwise it means', fromWire: 'Wire of the source', toWire: 'Wire of the receiver' } },
    sourceUse: use('Source output in the description'), receiverUse: use('Receiver in the description'),
  },
  connectors: { dev: 'LRU', ref: 'Connector', type: 'Type', gender: contacts, use: use('In the description'), pins: { label: 'Pins', one: 'Pin', columns: ['Signal name', 'Interface', 'Direction', 'Wire', 'Goes to'] } },
  connectorTypes: {
    id: 'ID', label: 'Name', family: { label: 'Family', choices: asTheyAre('D-sub', 'D38999', 'Custom') }, standard: 'Standard or part family', shape: { label: 'Shape', choices: { D: 'D-shell', round: 'Circular', rect: 'Rectangular' } }, rows: 'Contacts per row',
    labels: { label: 'Contact labels', choices: { numbers: 'Numbers', letters: 'Letters', list: 'My own list' } }, list: 'Labels, in row order',
  },
  samplingMethods: {
    id: 'ID', label: 'Name', summary: 'What it does', delay: { label: 'Delay', plain: true, parts: { nominal: ['Delay, nominal', 'samples'], worst: ['Delay, worst', 'samples'] } },
    error: { label: 'Error factor', plain: true, parts: { order: 'Error grows with', nominal: 'Error factor, average', worst: 'Error factor, largest' } }, custom: 'Added by this project',
  },
  deviceTypes: {
    id: 'ID', name: 'Name', manufacturer: 'Manufacturer', partNumber: 'Part number', revision: 'Revision', libraryIds: 'IDs in libraries', portChanges: { label: 'Changes under a released description', one: 'Change', parts: { text: 'Change', reason: 'Reason' } },
    ports: {
      label: 'Ports', one: 'Port',
      parts: { id: 'Port ID', protocol: 'Protocol', variant: 'Variant', direction: { label: 'Direction', choices: asTheyAre('Transmit', 'Receive', 'Bidirectional') }, rates: ['Supported rates', 'bit/s'], electrical: 'Electrical', connectorPins: 'Connector pins', capacity: 'Most messages', resource: 'Shared resource' },
    },
  },
  busTypes: {
    name: 'Bus type name', description: 'Description', base: 'Start from', settings: { label: 'Settings of the bus type', one: 'Setting', parts: { name: 'Setting', unit: 'Unit', value: 'Starts with', description: 'What it is' } },
    maxPayloadBytes: ['Largest payload', 'bytes'], overheadBits: ['Overhead of a frame', 'bits'], bitsPerByte: 'Bits for each payload byte',
    address: { label: 'Frames are addressed by', parts: { kind: { label: 'Kind', choices: { number: 'A number', text: 'A text', none: 'Nothing' } }, noun: 'What the ID is called', max: 'Largest ID' } }, color: 'Colour', fill: 'Colour of the area',
  },
  requirementIds: { scheme: 'How requirement IDs are made', from: 'Numbered by order until', codes: { label: 'Names in requirement IDs', one: 'Name of' } },
};

/** One line of the table, whichever of the shapes above it has. */
export interface Word { label: string; unit?: string; one?: string; plain?: boolean; choices?: Record<string, string>; parts?: Table; columns?: readonly string[] }
export type Table = Readonly<Record<string, unknown>>;
const wordOf = (table: Table | undefined, key: string): Word | undefined => {
  const x = table && Object.hasOwn(table, key) ? table[key] : undefined;
  return x === undefined ? undefined : typeof x === 'string' ? { label: x } : Array.isArray(x) ? { label: x[0] as string, unit: x[1] as string } : (x as Word);
};
/** Who sends and receives a message has no record of its own on the screens: the LRU is the name of the value. */
const ROLES: Word = { label: 'Role', choices: { P: 'Sender', S: 'Receiver', '': 'None' } };

export const tableOf = (collection: string): Table | undefined => (Object.hasOwn(FIELDS, collection) ? FIELDS[collection as keyof typeof FIELDS] : undefined);

/** The labels along a path within a record, and the word for the value at its end. Whatever the table does not know, as from a newer version, keeps the name it has. */
export function wordsAlong(table: Table | undefined, path: readonly string[], name?: (key: string) => string): { labels: string[]; word?: Word } {
  const labels: string[] = [];
  let word: Word | undefined;
  for (let i = 0; i < path.length; i++) {
    word = wordOf(table, path[i]);
    if (!word) { labels.push(...path.slice(i)); break; }
    table = word.parts;
    if (i === path.length - 1) labels.push(word.label);
    else if (word.one !== undefined) {
      const key = path[++i];
      labels.push(name ? name(key) : `${word.one} ${key}`);
      if (i === path.length - 1) word = { label: word.one, parts: word.parts, columns: word.columns };
    } else if (!word.plain) labels.push(word.label);
  }
  return { labels: labels.filter(Boolean), word };
}

/** The labels along a path as one: "Errors › Offset". */
export const labelsOf = (table: Table, path: readonly string[]): string => wordsAlong(table, path).labels.join(' › ');

/** The same for a whole path, "signals", "ICD-SIG-0611", "rateHz". */
export function labelled([collection, , ...rest]: readonly string[]): { label: string; word?: Word } {
  if (collection === 'roles' && rest.length === 1) return { label: rest[0], word: ROLES };
  const { labels, word } = wordsAlong(tableOf(collection), rest);
  return { label: labels.join(' › '), word: rest.length ? word : { label: '', parts: tableOf(collection) } };
}

/** The label with its unit, as a form has it: "Required rate (Hz)". */
export const labelWithUnit = (collection: keyof typeof FIELDS, key: string): string => { const w = wordOf(tableOf(collection), key); return w ? `${w.label}${w.unit ? ` (${w.unit})` : ''}` : key; };

/** What a field is called within a sentence: "Required rate", in quotes, as some labels are a phrase of their own. */
export const quoted = (table: Table | undefined, key: string): string => `"${wordOf(table, key)?.label ?? key}"`;

/** What an ID in a field stands for. Undefined for one that is nothing's. */
export type NameOf = (field: string, id: string) => string | undefined;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const inside = (text: string) => text.split('\n').map((l) => `  ${l}`).join('\n');
/** A label with its value, which goes below it when it takes several lines. */
const line = (label: string, text: string) => (text.includes('\n') ? `${label}:\n${inside(text)}` : `${label}: ${text}`);

/** Fields as the table has them, and then those that it does not know. */
export function inTableOrder(table: Table | undefined, fields: string[]): string[] {
  const at = new Map(Object.keys(table ?? {}).map((k, i) => [k, i]));
  return fields.sort((a, b) => (at.get(a) ?? at.size) - (at.get(b) ?? at.size));
}

/** The fields of a record, each with its label and what it holds, in the order of the table. */
export function fieldsOf(table: Table | undefined, record: Record<string, unknown>, nameOf?: NameOf): { key: string; label: string; text: string }[] {
  return inTableOrder(table, Object.keys(record).filter((k) => record[k] !== undefined)).flatMap((k) => {
    const word = wordOf(table, k);
    const v = record[k];
    // What a group is called adds nothing when its parts say it.
    if (word?.plain && word.parts && isObject(v)) return fieldsOf(word.parts, v, nameOf);
    return [{ key: k, label: word?.label ?? k, text: textOf(word, v, k, nameOf) }];
  });
}

/** A value in words: with its unit, choices as the form has them, and records within it line by line under their labels. */
export function textOf(word: Word | undefined, v: unknown, key = '', nameOf?: NameOf): string {
  if (v === undefined || v === null) return '';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'number') return word?.unit ? (word.unit === '%' ? `${v}%` : `${v} ${word.unit}`) : String(v);
  if (typeof v === 'string') return (word?.choices && Object.hasOwn(word.choices, v) ? word.choices[v] : undefined) ?? (v === '' ? '(blank)' : nameOf?.(key, v) ?? v);
  if (Array.isArray(v)) {
    if (!v.length) return 'None';
    if (word?.label === SHEET_ROWS) return String(v.length);
    if (word?.columns) return word.columns.flatMap((c, i) => (v[i] === undefined || v[i] === '' ? [] : [line(c, String(v[i]))])).join('\n') || '(blank)';
    // Settings are pairs of a label and a value.
    if (v.every((x) => Array.isArray(x))) return v.map((x) => line(String(x[0]), textOf(undefined, x[1]))).join('\n');
    if (!v.some(isObject)) return v.map((x) => (word?.unit && typeof x === 'number' ? String(x) : textOf(word, x, key, nameOf))).join(', ') + (word?.unit ? ` ${word.unit}` : '');
    return v.map((x: unknown, i) => (isObject(x) ? elementOf(word, x, i, nameOf) : textOf(word, x, key, nameOf))).join('\n');
  }
  if (!isObject(v)) return String(v);
  // By free keys: the pins of a connector.
  if (word?.one !== undefined && !word.parts) return Object.entries(v).map(([k, x]) => line(`${word.one} ${k}`, textOf({ label: '', columns: word.columns }, x, k, nameOf))).join('\n') || 'None';
  return fieldsOf(word?.parts, v, nameOf).map((f) => line(f.label, f.text)).join('\n') || '(blank)';
}

/** "Port CAN1" with what it says of itself beneath. */
function elementOf(word: Word | undefined, x: Record<string, unknown>, i: number, nameOf?: NameOf): string {
  const key = ['name', 'id', 'tag', 'device'].find((k) => typeof x[k] === 'string' && x[k] !== '');
  const { [key ?? '']: own, ...rest } = x;
  const text = fieldsOf(word?.parts, rest, nameOf).map((f) => line(f.label, f.text)).join('\n');
  const title = `${word?.one ?? 'Item'} ${key === undefined ? i + 1 : String(own)}`;
  return text ? `${title}:\n${inside(text)}` : title;
}
