import { settingHelp } from './protocols';

/**
 * Every explanation shown behind a "?" button, in one place so that the wording
 * can be reviewed. Those of the bus settings stand beside each setting in
 * lib/protocols. A hint says what the program really does: when a rule changes,
 * its hint changes with it. test/hints.test.tsx holds the bus settings to that.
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

/** The hint of one setting. A folder can hold settings that no protocol here defines, and those get a plain answer too. */
export function settingHint(protocol: string, label: string): Hint {
  const help = settingHelp(protocol, label);
  return help ? { title: label, text: help.text, changes: help.changes }
    : { title: label, text: `This setting came with the data. It is not one the tool knows for ${protocol}.`, changes: 'Load and timing do not use it.' };
}

/** Shown under every box for the fastest change of a signal. */
export const MAX_RATE_HELP = 'The most it can change in one second. An airspeed may reach 10 kt/s. Used to work out how far the value moves between two samples.';

export const HINTS = {
  apartColumn: { title: 'this column', text: 'What this target calls each value is kept beside the design, in the folder integration.', changes: 'Saving it changes no design: no checksum, commit, approval or baseline.' },
  draft: {
    title: 'Provisional',
    text: 'A reminder that this bus is not settled yet. New buses start as provisional. Clear the box when the bus is agreed.',
    changes: 'Only the word "provisional" beside its name on other screens. A provisional bus counts in load, timing, checks, generated code and releases like any other. Changing it is an edit to commit.',
  },
  load: {
    title: 'Bus loading',
    text: 'The share of each second the bus spends sending. For every frame routed here it takes the time its bits need on the wire, overhead included, times its rate, and adds them up. On FlexRay it is the share of static slots in use instead.',
    more: 'It rests on payload sizes, rates and those settings above whose hint names the load. Settings that are only recorded, and Provisional, have no effect on it.',
  },
  suggestNames: {
    title: 'Suggest names',
    text: 'Fills the empty Software variable, Type and Simulation signal boxes. It never changes a box with text in it, and leaves Requirement to you. Nothing is stored until you press Apply.',
    more: 'The LRU that sends the signal and the name of the signal make the variable: for ADC-1, adc_out.airspeed_kt in ADC-1 itself and adc_in.airspeed_kt in every receiver. A number is added if the LRU already uses that name. The type follows the signal type. All LRUs share one simulation name: the first one already in these boxes, or else one such as sim/adc1/airspeed_kt.',
  },
  specification: {
    title: 'Specification',
    text: 'What every message and bus that carries this signal has to deliver.',
    more: 'Range and resolution are checked against each field that holds the signal. Update rate is checked against the rate it is sent at, and against the specified delay, because a value can wait one period before it is sent. The specified delay is the LRU’s own; the delay to a receiver adds the bus and the receiver’s sampling, and is held against the end-to-end limit when one is given. Fastest change is the most the value can change in one second, for example 10 kt/s for an airspeed. It tells how far the value can move between two samples, which Timing shows as the value error. Bandwidth is needed for that too where the receiver draws a line through the samples. Accuracy is judged on analog links only.',
  },
  bitOrder: {
    title: 'Bit display order',
    text: 'Turns the drawing around, so that the lowest bit number is on the right or on the left.',
    changes: 'Only this drawing. Bit numbers, positions, byte order and generated code stay as they are.',
  },
  wireRange: {
    title: 'Values out of range',
    text: 'What the generated code does when it is given an engineering value outside the range of its signal to send. Refuse returns an error and makes no bytes. Clip sends the nearest end of the range. A value that is received out of range is always refused.',
    changes: 'Only the wire codec. The headers of decoded values stay the same.',
  },
  wireLabel: {
    title: 'Label in the word',
    text: 'A label is sent with its most significant bit first, so bit 1 of the word is the highest bit of the label. Many interface cards turn the label round themselves. For those, choose As a number.',
    changes: 'Only the lowest 8 bits of the word in the wire codec.',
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
    text: 'Rows are matched by LRU, signal ID, source and target. A column that is not in the file changes nothing, an empty cell clears what was there, and an empty path removes the binding. What the file does not name stays.',
    more: 'You see what would change, and which rows are refused and why, before anything is applied. A file without a target column, from an earlier version, is read for flight software and simulation. Undo takes an import back.',
  },
  workingCopy: {
    title: 'Working copy',
    text: 'The design as you see it now, with every edit.',
    more: 'Save writes it to the data folder. Commit, on Changes, records what changed and why. A release freezes the last commit, so edits that are not committed are never in one.',
  },
} satisfies Record<string, Hint>;
