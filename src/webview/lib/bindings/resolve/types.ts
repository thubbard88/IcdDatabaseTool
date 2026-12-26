import type { AnalogChannel } from '../../../model/types';

/**
 * What the resolver finds (docs/design/signal-bindings.md, section 8). Records are referred to by their permanent IDs,
 * never by name, and every list is sorted by them. Names appear only in the sentences of the diagnostics.
 */

export type Level = 'error' | 'warning' | 'note' | 'not-checked';

export type Code =
  | 'configuration-gone' | 'lru-gone' | 'target-gone' | 'target-retired' | 'target-is-observer'
  | 'no-publisher' | 'no-path' | 'publisher-not-settled' | 'source-off'
  | 'unbound' | 'duplicate-binding' | 'source-not-named' | 'path-not-assigned' | 'field-twice'
  | 'path-empty' | 'type-not-checked' | 'type-mismatch' | 'range-too-small' | 'unit-not-stated' | 'unit-unknown' | 'unit-incompatible' | 'signal-without-unit'
  | 'written-twice' | 'read-and-written' | 'frame-not-received' | 'frame-not-encoded' | 'analog-not-encoded' | 'set-aside'
  // Of discretes.
  | 'discrete-not-stored' | 'discrete-not-wired'
  // Against the list of names of an endpoint.
  | 'name-not-listed' | 'name-read-only' | 'name-type-differs'
  // Step 9: of what observers record.
  | 'observer-no-source' | 'no-read-path' | 'tap-not-shown' | 'channel-twice' | 'faster-than-source';

/** Why a binding is set aside. */
export type SetAside = 'lru-gone' | 'signal-gone' | 'subscription-gone' | 'not-sent' | 'not-received'
  // Of a variable of the design that does not say whether it is for a value that is sent or received.
  | 'not-handled'
  // The LRU has the value, but not by this path: its frame is gone, has the signal no longer, does not come by the port, or is not chosen.
  | 'frame-gone' | 'not-carried' | 'port-gone' | 'not-chosen'
  // Of a name of a discrete.
  | 'discrete-gone' | 'discrete-rewired';

export interface Diagnostic {
  code: Code;
  level: Level;
  /** The ID of what it is about: a signal binding, a configuration, a frame, an analog channel, or where none of these is, the signal or subscription. */
  record: string;
  /** With `signal`, `subscription`, `frame`, `port` and `target`: the cell of the page. */
  lru?: string;
  signal?: string;
  /** In place of `signal`, `subscription` and the path. */
  discrete?: string;
  subscription?: string;
  /** The path that it is about. Absent where it is about the value, or a name that says no path. */
  frame?: string;
  /** Of the receiver. */
  port?: string;
  target?: string;
  /** What the endpoint calls it. Only of what a list of names says. */
  name?: string;
  /** Of `set-aside` only. */
  reason?: SetAside;
  /** It is about what an observer records: it never changes whether the connections are ready. */
  observer?: true;
  /** What is wrong and what to do, for a person. */
  message: string;
}

export type Runs = 'software' | 'hardware' | 'off';

export interface Lru { id: string; runs: Runs; target?: string }

export interface Line { scale: number; offset: number }

export interface Variable {
  /** The binding's ID. A variable of the design has none: target, LRU, signal, subscription, frame and port stand for it. */
  id: string;
  lru: string;
  signal: string;
  subscription?: string;
  /** The one frame, or analog channel, that it fills or is written from. */
  frame: string;
  /** The port of the receiver. Only of a variable that is written. */
  port?: string;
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

/** One subscription by one frame at one port. */
export interface Delivery extends Analog {
  subscription: string;
  transmission: string;
  frame: string;
  lru: string;
  /** The LRU it comes from. Absent where several that are on publish it, or none is named. */
  publisher?: string;
  bus: string;
  port: string;
  writes: { signal: string; variable: string }[];
  /** The receiver is real hardware. */
  external: boolean;
  /** So is the publisher: the route is the wiring of the aircraft alone. */
  physical: boolean;
}

/** A port at which real hardware sends or receives. */
export interface External { lru: string; port: string; bus: string; direction: 'sends' | 'receives'; frames: string[] }

/** What a variable that an observer reads is: that of the software that runs the LRU. */
export interface Read {
  /** As Variable.id. */
  id: string;
  target: string;
  path: string;
  type?: string;
  unit?: string;
  /** ICD value = variable × scale + offset. */
  toIcd: Line;
  basis: Variable['basis'];
}

/** One path that an observer records, from the variable of the software or from the wire. */
export interface Observation extends Analog {
  /** The binding's ID. */
  id: string;
  target: string;
  lru: string;
  signal: string;
  subscription?: string;
  /** The path of its binding: the frame or analog channel, and the port of a receiver. */
  frame: string;
  port?: string;
  point: 'variable' | 'wire';
  /** Where it goes: what the observer calls it. */
  path: string;
  type?: string;
  unit?: string;
  icdUnit?: string;
  /** Recorded = ICD value × scale + offset. Absent while it cannot be worked out. */
  fromIcd?: Line;
  basis: Variable['basis'];
  sample: 'update' | { rateHz: number };
  optional?: true;
  /** Of `variable`: what it is read from. */
  reads?: Read;
  /** Of `wire`: where the frame is. */
  transmission?: string;
  bus?: string;
}

/** One discrete of the design: who sets it and who reads it, and what the software at either end calls it. */
export interface DiscreteConnection {
  discrete: string;
  /** The discrete link. */
  bus: string;
  from: string;
  to: string;
  activeState: 'Ground' | 'Open';
  unpoweredSource: 'Ground' | 'Open';
  /** Both ends are on and wired, and each that is software has its variable. */
  complete: boolean;
  /** The receiver is real hardware. */
  external: boolean;
  /** So is the one that sets it. */
  physical: boolean;
  /** `read` from the software that sets it, `write` into the software that reads it. */
  variables: { id: string; lru: string; target: string; access: 'read' | 'write'; path: string }[];
  /** The ends that are software and have no variable, each with why. */
  unnamed: { lru: string; target: string; reason: 'not-entered' | 'not-stored' }[];
  observed: { id: string; target: string; lru: string; path: string; point: 'variable' | 'wire'; sample: 'update' | { rateHz: number }; reads?: string; optional?: true }[];
}

export interface Resolved {
  configuration?: string;
  lrus: Lru[];
  variables: Variable[];
  frames: Frame[];
  deliveries: Delivery[];
  external: External[];
  observations: Observation[];
  discretes: DiscreteConnection[];
  /** The observers that the configuration has on, whether or not anything of theirs can be recorded. */
  recording: string[];
  diagnostics: Diagnostic[];
  /** No connection has an error. */
  ready: boolean;
  observersReady: boolean;
}
