import type { BusProtocol } from './busEdit';

/**
 * Every explanation shown behind a "?" button, in one place so that the wording
 * can be reviewed. A hint says what the program really does: when a rule
 * changes, its hint changes with it. test/hints.test.tsx holds the bus settings
 * to that.
 */

export interface Hint {
  /** What it is about. The button is called "About ..." after it. */
  title: string;
  text: string;
  /** What in the tool it changes, or that it changes nothing. Shown after "What it changes:". */
  changes?: string;
  /** Anything else worth a second paragraph. */
  more?: string;
}

/** What a bus setting has a say in. With none, it is only recorded. */
export type Affects = 'load' | 'timing' | 'checks' | 'code';

export interface SettingHint {
  text: string;
  affects: readonly Affects[];
  changes: string;
}

const LOAD: readonly Affects[] = ['load', 'timing', 'checks'];
const RECORDED = 'Nothing. It is only recorded: load, timing, checks and generated code do not use it.';

const speed = (what: string): SettingHint => ({
  text: what,
  affects: LOAD,
  changes: 'Load and transmission time: at half the speed, both double. Checks compare it with the rates each connected port supports.',
});

const LOAD_LIMIT: SettingHint = {
  text: 'The most of this bus that its messages may use.',
  affects: ['checks'],
  changes: 'Checks reports an error when the load is over it, and an error blocks a release. Without a limit the load is not judged below 100%. It does not change the load itself.',
};

/** By protocol, then by the label of the setting as stored with the bus. */
export const BUS_SETTING_HINTS: Record<BusProtocol, Record<string, SettingHint>> = {
  CAN: {
    'Bit rate': speed('How many bits the bus sends in a second.'),
    'Identifier length': {
      text: 'How long the ID at the start of every frame is: 11 or 29 bits.',
      affects: [...LOAD, 'code'],
      changes: 'Load and timing, because 29-bit frames are longer. It also sets the largest frame ID allowed. A frame with a larger one is an error, and is left out of generated code.',
    },
    Variant: {
      text: 'Classic CAN carries up to 8 bytes in a frame, and CAN FD up to 64.',
      affects: ['timing', 'checks', 'code'],
      changes: 'The largest payload allowed, and which ports fit this bus. CAN FD frames are not modelled: the load figure stays that of classic CAN and is only an estimate, and no proven delay is given.',
    },
    'Sample point': {
      text: 'How far into each bit a controller reads the wire. It has to suit the cable length and the controllers. It is not how often a device samples its inputs, which is set on Devices.',
      affects: [],
      changes: RECORDED,
    },
    Termination: { text: 'The resistors that stop reflections at the ends of the cable.', affects: [], changes: RECORDED },
    'Load limit': LOAD_LIMIT,
  },
  'ARINC 429': {
    Speed: speed('High speed is 100 kbit/s and low speed is 12.5 kbit/s.'),
    Transmitter: { text: 'The one device that sends on this link.', affects: [], changes: 'Nothing. This text is only recorded. The sender that the tool uses comes from Routing and from the ports of the attached devices.' },
    Receivers: { text: 'How many devices listen, out of the most allowed.', affects: [], changes: 'Nothing. This text is only recorded and is not counted for you. The attached devices are listed below.' },
    Parity: { text: 'How bit 32 of every word is set, so that a receiver can notice an error.', affects: [], changes: 'Nothing. It is only recorded. The bit is always counted, and a proposed layout always describes it as odd.' },
    'Minimum word gap': {
      text: 'The quiet time between two words, in bit times. The standard asks for at least 4.',
      affects: LOAD,
      changes: 'Load and transmission time. Each word takes 32 bit times and this gap.',
    },
    'Load limit': LOAD_LIMIT,
  },
  Ethernet: {
    Speed: speed('How many bits the link sends in a second. 100BASE-TX is 100 Mbit/s.'),
    Duplex: { text: 'Whether both ends can send at the same time.', affects: [], changes: 'Nothing. It is only recorded. The load adds up the messages in both directions, even when this says full.' },
    Transport: {
      text: 'The headers around every payload: UDP over IPv4 or over IPv6.',
      affects: [...LOAD, 'code'],
      changes: 'Load and timing, because IPv6 headers are 20 bytes longer. It also changes the largest payload that fits. A frame that does not fit is an error, and is left out of generated code.',
    },
    VLAN: { text: 'Tags that keep the traffic of several networks apart on one cable.', affects: LOAD, changes: 'Load and timing. Each tag adds 4 bytes to every frame.' },
    MTU: {
      text: 'The largest packet the network carries, IP and UDP headers included.',
      affects: ['checks', 'code'],
      changes: 'The largest payload allowed. A frame above it is an error, and is left out of generated code. Load and timing do not change.',
    },
    'Load limit': LOAD_LIMIT,
  },
  'RS-422': {
    'Baud rate': speed('How many bits the link sends in a second.'),
    'Data bits': { text: 'How many bits of data each character carries.', affects: LOAD, changes: 'Load and transmission time. Every payload byte is counted as one start bit, these bits, parity and stop bits.' },
    Parity: { text: 'An extra bit in each character, so that a receiver can notice an error.', affects: LOAD, changes: 'Load and transmission time. Any choice but None adds one bit to every byte. Odd and even count the same.' },
    'Stop bits': { text: 'The quiet time that ends each character: 1, 1.5 or 2 bits.', affects: LOAD, changes: 'Load and transmission time. They are added to every byte.' },
    Duplex: { text: 'Whether both ends can send at the same time.', affects: [], changes: 'Nothing. It is only recorded. The load adds up the messages in both directions, even when this says full.' },
    'Load limit': LOAD_LIMIT,
  },
};

/** The hint of one setting. A folder can hold settings that no protocol here defines, and those get a plain answer too. */
export function settingHint(protocol: string, label: string): Hint {
  const known = (BUS_SETTING_HINTS as Record<string, Record<string, SettingHint>>)[protocol]?.[label];
  return known ? { title: label, text: known.text, changes: known.changes }
    : { title: label, text: `This setting came with the data. It is not one the tool knows for ${protocol}.`, changes: 'Load and timing do not use it.' };
}

export const HINTS = {
  draft: {
    title: 'Draft',
    text: 'A reminder that this bus is not settled yet. New buses start as drafts. Clear the box when the bus is agreed.',
    changes: 'Only the word "draft" beside its name on other screens. A draft bus counts in load, timing, checks, generated code and releases like any other. Changing it is an edit to commit.',
  },
  load: {
    title: 'Bus loading',
    text: 'The share of each second the bus spends sending. For every frame routed here it takes the bits on the wire, overhead included, times its rate, and divides the sum by the speed of the bus.',
    more: 'It rests on payload sizes, rates and those settings above whose hint names the load. Settings that are only recorded, and Draft, have no effect on it.',
  },
  suggestNames: {
    title: 'Suggest names',
    text: 'Fills the empty Software variable, Type and Simulation signal boxes. It never changes a box with text in it, and leaves Requirement to you. Nothing is stored until you press Apply.',
    more: 'The device that sends the signal and the name of the signal make the variable: for ADC-1, adc_out.airspeed_kt in ADC-1 itself and adc_in.airspeed_kt in every receiver. A number is added if the device already uses that name. The type follows the signal type. All devices share one simulation name: the first one already in these boxes, or else one such as sim/adc1/airspeed_kt.',
  },
  specification: {
    title: 'Specification',
    text: 'What every message and bus that carries this signal has to deliver.',
    more: 'Range and resolution are checked against each field that holds the signal. Update rate is checked against the rate it is sent at, and max latency against the slowest delay. Bandwidth is used to estimate the error from sampling. Accuracy is judged on analog links only.',
  },
  bitOrder: {
    title: 'Bit display order',
    text: 'Turns the drawing around, so that the lowest bit number is on the right or on the left.',
    changes: 'Only this drawing. Bit numbers, positions, byte order and generated code stay as they are.',
  },
  structMembers: {
    title: 'Struct members',
    text: 'Engineering values hold a quantity in its unit, such as knots. Raw counts hold the number exactly as it is on the bus. The comment beside each member gives the scale and offset between the two.',
    changes: 'Only the types in the generated header. The bits on the bus are the same.',
  },
  discreteReads: {
    title: 'What the receiver reads',
    text: 'Works out what the receiver concludes when the source or the wire fails, from the active state and the state of an unpowered source.',
    more: 'A condition is not safe when a fault looks the same as the active state. The receiver then needs another way to tell.',
  },
  importCsv: {
    title: 'Import CSV',
    text: 'Rows are matched by the signal_id column. A row replaces everything mapped for that signal in this device, and an empty cell clears what was there. Signals that are not in the file keep their mapping.',
    more: 'A file without a type or requirement column clears those too. Export first to get a file with every column. Undo takes an import back.',
  },
  workingCopy: {
    title: 'Working copy',
    text: 'The design as you see it now, with every edit.',
    more: 'Save writes it to the data folder. Commit, on Changes, records what changed and why. A release freezes the last commit, so edits that are not committed are never in one.',
  },
} satisfies Record<string, Hint>;
