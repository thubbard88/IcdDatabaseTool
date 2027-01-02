/**
 * A chart (state machine) as it is checked and run. chartOf in record.ts makes it from the record. What a chart means is the
 * numbered list in docs/design/software-blocks-charts.md. Names in comments such as R7 are the rules there.
 *
 * Two people can change a chart at the same time, and Git or the database joins their lists in any order. So the place in a
 * list never has a meaning (R29): each state and transition has a permanent ID, and an order is always a number of its own.
 */

/** An enumeration as the project has it. The type below it is the `type` of the port, and its numbers are in that type. */
export interface ChartEnumeration {
  /** Permanent. Two ports have the same type only when this is the same. */
  id: string;
  /** As conditions and actions write it, in front of "::". */
  name: string;
  /** `number` is text, so that all 64 bits stay exact. */
  values: readonly { id: string; name: string; number: string }[];
}

export interface ChartPort {
  /** Permanent. */
  id: string;
  /** As conditions and actions write it. */
  name: string;
  direction: 'in' | 'out';
  /** boolean, int8 to int64, uint8 to uint64, float32 or float64. Another text is a type that a chart cannot read or set. */
  type: string;
  unit?: string;
  /** Then `type` is the whole number type below it, as in the files of the traces. */
  enumeration?: ChartEnumeration;
  /** The value of an out port before it is set for the first time: a number, true, false, or the ID of a value (R16). */
  initial?: string;
}

/** Sets one out port. A state sets a port at most once in each of its three lists, so the order of a list says nothing (R15). */
export interface ChartAction {
  /** Permanent. */
  id: string;
  /** Here the name of the out port. The record has its permanent ID, and chartOf turns that into the name. */
  port: string;
  /** A number, true, false, a value such as Mode::Standby, or the name of an in port. */
  value: string;
  /** When the value is a number: the unit that the out port had when it was written. Absent: it had none (R31). */
  unit?: string;
}

export interface ChartState {
  /** Permanent. */
  id: string;
  name: string;
  /** The ID of the state that it is inside. Without it, the state is at the top level. */
  outer?: string;
  /** The default transition (the dot) inside this state: the ID of one of its substates. */
  start?: string;
  entry?: ChartAction[];
  during?: ChartAction[];
  exit?: ChartAction[];
}

export interface ChartTransition {
  /** Permanent. */
  id: string;
  /** IDs of states. */
  from: string;
  to: string;
  /** In the language of condition.ts. Empty or absent is always true (R9). */
  condition?: string;
  /** By the ID of the port: the unit that it had when a number was written beside it. A port without a unit is not in it (R31). */
  units?: Record<string, string>;
  /** The lowest number is looked at first. It counts among the transitions that leave one state, or among its inner ones (R5, R7). */
  order: number;
}

/** As in docs/design/software-blocks.md, and with the ports of its block: nobody can step a chart without their types. */
export interface Chart {
  ports: ChartPort[];
  states: ChartState[];
  transitions: ChartTransition[];
  /** The default transition of the top level: the ID of a state that is not inside another. */
  start?: string;
}
