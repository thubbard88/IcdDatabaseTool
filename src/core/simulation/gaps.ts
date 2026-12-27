import type { Gap, GapItem, Kind } from './file';

/** What the file does not hold. Each kind of gap is described once, and lists the records it is about. */

type Why = Gap['why'];
const TEXT = {
  'publisher': ['not-stated', 'It is not settled which one LRU publishes the message.'],
  'no-delivery': ['not-stated', 'The LRU subscribes to the message, but no wiring brings it.'],
  'path-choice': ['not-stated', 'The message reaches the LRU in several ways. Which one it uses is not stated.'],
  'input-open': ['not-stated', 'The interface of the LRU has an input that reads nothing.'],
  'missing-record': ['not-stated', 'It is referred to, but it is not in the ICD.'],
  'port-direction': ['not-stated', 'Whether the port sends or receives is not stated.'],
  'port-protocol': ['not-stated', 'What the port can be wired to is not stated.'],
  'bit-rate': ['not-stated', 'The bit rate of the bus is not stated, or cannot be right.'],
  'frame-address': ['not-stated', 'What the frame is addressed by is not stated, or cannot be used.'],
  'frame-rate': ['not-stated', 'How often the frame is sent is not stated, or cannot be right.'],
  'frame-jitter': ['not-stated', 'How late the frame can be queued is not stated. The times in this file count it as 0.'],
  'frame-size': ['not-stated', 'The size of the payload is not stated, or cannot be right.'],
  'frame-signals': ['not-stated', 'The ICD does not say which signals the frame carries.'],
  'encoding': ['not-stated', 'Where the values are in the frame, or how they are encoded, is not complete.'],
  'encoding-protocol': ['not-in-file', 'Encodings are described for CAN, CAN FD and ARINC 429 only.'],
  'bus-time': ['not-stated', 'There is no figure for the longest time on the bus.'],
  'specified-delay': ['not-stated', 'How long the publisher takes from a new value to the output buffer is not stated.'],
  'stale-after': ['not-stated', 'After what time without a new value the signal is stale is not stated.'],
  'stale-after-words': ['words-only', 'After what time the signal is stale is stated in words that are not read as a time.'],
  'value-on-loss': ['not-stated', 'What a receiver uses in place of a lost value is not stated.'],
  'value-on-loss-words': ['words-only', 'What a receiver uses in place of a lost value is stated in words that are not read as a rule.'],
  'valid-when': ['words-only', 'When the signal is valid is stated in words. Nothing here works it out.'],
  'on-change': ['not-stated', 'The signal is needed on change. Whether the frame is also sent at other times than its rate says is not stated.'],
  'sampling-rate': ['not-stated', 'How often the LRU reads what it receives is not stated, or cannot be right.'],
  'sampling-method': ['not-stated', 'How the LRU turns samples into a value is not known.'],
  'variable-path': ['not-stated', 'The software variable is not assigned to a path of its signal, or the path it had is gone. It is in no entry of this file.'],
  'path-variable': ['not-stated', 'The path has no software variable, and another path of the same signal at this LRU has one of its own.'],
  'analog': ['not-in-file', 'Analog channels are in the ICD and not in this file.'],
  'discrete': ['not-in-file', 'Discrete links are in the ICD and not in this file.'],
  'other-frames': ['not-in-file', 'Other frames on the bus are left out of a file for one LRU. The times in this file count them.'],
  'source-selection': ['outside-icd', 'Which of its sources an LRU uses, how it compares them and how many it can lose.'],
  'sender-values': ['outside-icd', 'What values an LRU sends, when a value changes, and how it fills counters and checksums.'],
  'phase': ['outside-icd', 'When in its period each frame is sent and each LRU reads, how LRUs start, and how far their clocks drift apart.'],
  'bus-behaviour': ['outside-icd', 'The order of frames that wait for a bus, errors on a bus and frames that are sent again. The longest time on the bus is a figure from an analysis without errors, not a model of the bus.'],
  'faults': ['outside-icd', 'How likely a failure is, and what an LRU sends when it fails.'],
} as const satisfies Record<string, [Why, string]>;
export type GapCode = keyof typeof TEXT;
const CODES = Object.keys(TEXT) as GapCode[];
export const gapText = (code: GapCode): string => TEXT[code][1];

export class Gaps {
  private readonly found = new Map<GapCode, Map<string, GapItem>>();
  /** Names a record that something is not known of. Gives the null that stands for it. */
  open(code: GapCode, kind: Kind, id: string, detail?: string): null {
    const items = this.found.get(code) ?? new Map<string, GapItem>();
    this.found.set(code, items);
    items.set(JSON.stringify([kind, id, detail]), { kind, id, ...(detail ? { detail } : {}) });
    return null;
  }
  /** In a fixed order. What lies outside every ICD is always there. */
  list(): Gap[] {
    return CODES.flatMap((code) => {
      const [why, text] = TEXT[code];
      const items = [...(this.found.get(code)?.entries() ?? [])].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, x]) => x);
      return items.length || why === 'outside-icd' ? [{ code, why, text, items }] : [];
    });
  }
}
