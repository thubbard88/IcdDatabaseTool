import type { AnalogChannel } from '../../../model/types';

/**
 * What the resolver finds (docs/design/signal-bindings.md, section 8). Records are referred to by their permanent IDs,
 * never by name, and every list is sorted by them. Names appear only in the sentences of the diagnostics.
 */

export type Level = 'error' | 'warning' | 'note' | 'not-checked';

export type Code =
  | 'configuration-gone' | 'lru-gone' | 'target-gone' | 'target-retired' | 'target-is-observer'
  | 'no-publisher' | 'no-path' | 'publisher-not-settled' | 'source-off'
  | 'unbound' | 'duplicate-binding' | 'source-not-named'
  | 'path-empty' | 'type-not-checked' | 'type-mismatch' | 'range-too-small' | 'unit-not-stated' | 'unit-unknown' | 'unit-incompatible'
  | 'written-twice' | 'read-and-written' | 'frame-not-received' | 'several-paths' | 'frame-not-encoded' | 'analog-not-encoded' | 'set-aside'
  | 'observers-not-worked-out';

/** Why a binding is set aside. */
export type SetAside = 'lru-gone' | 'signal-gone' | 'subscription-gone' | 'not-sent' | 'not-received';

export interface Diagnostic {
  code: Code;
  level: Level;
  /** The ID of what it is about: a signal binding, a configuration, a frame, an analog channel, or where none of these is, the signal or subscription. */
  record: string;
  /** With `signal`, `subscription` and `target`: the cell of the page. */
  lru?: string;
  signal?: string;
  subscription?: string;
  target?: string;
  /** Of `set-aside` only. */
  reason?: SetAside;
  /** What is wrong and what to do, for a person. */
  message: string;
}

export type Runs = 'software' | 'hardware' | 'off';

export interface Lru { id: string; runs: Runs; target?: string }

export interface Line { scale: number; offset: number }

export interface Variable {
  /** The binding's ID. A variable of the design has none: target, LRU, signal and subscription stand for it. */
  id: string;
  lru: string;
  signal: string;
  subscription?: string;
  target: string;
  /** The adapter reads what the software sends, and writes what it receives. */
  access: 'read' | 'write';
  path: string;
  type?: string;
  unit?: string;
  icdUnit?: string;
  /** Of a variable that is read: ICD value = variable × scale + offset. Absent while it cannot be worked out. */
  toIcd?: Line;
  /** Of a variable that is written: variable = ICD value × scale + offset. */
  fromIcd?: Line;
  /** Where the numbers are from: the units, a person, the ICD unit assumed, or nothing to convert. */
  basis: 'units' | 'stated' | 'assumed' | 'none';
}

export interface Field { signal: string; variable?: string }

/**
 * What an analog channel has in place of a frame. `scaling` is two points of a straight line between the value, in the
 * unit of the signal, and the wire, in V for a voltage and mA for a current. Absent where the design states no line.
 */
export interface Analog {
  channel?: true;
  quantity?: AnalogChannel['quantity'];
  scaling?: AnalogChannel['scaling'];
}

/** A frame, or an analog channel, that software sends: once, however many receive it. */
export interface Frame extends Analog {
  transmission: string;
  /** Frame.id, or AnalogChannel.id. */
  frame: string;
  lru: string;
  bus: string;
  ports: string[];
  fields: Field[];
}

/** One subscription by one path. */
export interface Delivery extends Analog {
  subscription: string;
  transmission: string;
  frame: string;
  lru: string;
  /** The LRU it comes from. Absent where several that are on publish it, or none is named. */
  publisher?: string;
  bus: string;
  ports: string[];
  writes: { signal: string; variable: string }[];
  /** The receiver is real hardware. */
  external: boolean;
  /** So is the publisher: the route is the wiring of the aircraft alone. */
  physical: boolean;
}

/** A port at which real hardware sends or receives. */
export interface External { lru: string; port: string; bus: string; direction: 'sends' | 'receives'; frames: string[] }

export interface Resolved {
  configuration?: string;
  lrus: Lru[];
  variables: Variable[];
  frames: Frame[];
  deliveries: Delivery[];
  external: External[];
  /** Observers are not worked out yet: step 9 of section 8, issue #291. */
  observations: never[];
  diagnostics: Diagnostic[];
  /** No connection has an error. */
  ready: boolean;
  observersReady: boolean;
}
