/**
 * A chart (state machine) in memory. It is not stored yet: #428 and the second part of #445 do that. What a chart means is
 * the numbered list in docs/design/software-blocks-charts.md. Names in comments such as R7 are the rules there.
 *
 * Two people can change a chart at the same time, and Git or the database joins their lists in any order. So the place in a
 * list never has a meaning (R29): each state and transition has a permanent ID, and an order is always a number of its own.
 */

export interface ChartPort {
  /** As conditions and actions write it. */
  name: string;
  direction: 'in' | 'out';
  /** boolean, int8 to int64, uint8 to uint64, float32 or float64. A chart cannot read or set another type yet. */
  type: string;
  unit?: string;
}

/** Sets one out port. A state sets a port at most once in each of its three lists, so the order of a list says nothing (R15). */
export interface ChartAction {
  /** Permanent. */
  id: string;
  port: string;
  /** A number, true, false, or the name of an in port. */
  value: string;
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
