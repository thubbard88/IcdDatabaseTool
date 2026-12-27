import type { Target } from '../../../../core/model/types';
import type { Source } from '../../simulation/file';
import type { Code, Delivery, Diagnostic, DiscreteConnection, External, Frame, Line, Lru, Observation, Read, Variable } from '../resolve';

/**
 * The connection plan: what one configuration connects, for an adapter. docs/connections.md says what each part means,
 * and docs/connections.schema.json is its schema. Encodings and rates are not in it: they are in the file for
 * simulation, under the same IDs. The scaling of an analog channel is, because that file has no channels.
 */

export const FORMAT = 'icd-workbench-connections';
/**
 * Goes up when a reader of the old one would go wrong. A new field does not change it. It is 2 since a value can have a
 * variable for each of its paths: a reader of 1 finds a variable by LRU, signal and subscription.
 */
export const FORMAT_VERSION = 2;
/** Of a plan with a name for a discrete, which a reader of 2 would leave out without a word. */
export const FORMAT_VERSION_DISCRETES = 3;

/** A conversion with where its numbers are from. */
export type PlanLine = Line & { basis: Variable['basis'] };
export type PlanVariable = Omit<Variable, 'toIcd' | 'fromIcd' | 'basis'> & { toIcd?: PlanLine; fromIcd?: PlanLine };
export type PlanRead = Omit<Read, 'toIcd' | 'basis'> & { toIcd: PlanLine };
export type PlanObservation = Omit<Observation, 'fromIcd' | 'basis' | 'reads'> & { fromIcd?: PlanLine; reads?: PlanRead };
export type PlanTarget = Pick<Target, 'id' | 'key' | 'name' | 'kind' | 'names'>;

/** Whether the names of one endpoint were held against a list of the names that its software has. */
export interface PlanSymbols {
  target: string;
  checked: boolean;
  /** Of one that was checked: the list, and what it found. The sentences are in `diagnostics`. */
  list?: { file: string; read: string; names: number };
  wrong?: { code: Code; record: string; lru: string; name: string }[];
}

export interface ConnectionPlan {
  format: typeof FORMAT;
  formatVersion: typeof FORMAT_VERSION | typeof FORMAT_VERSION_DISCRETES;
  generator: string;
  /** As the file for simulation of the same source has it. */
  source: Source;
  /** Of the file for simulation of the whole system, from the same source and by the same version. */
  simulationFile: { sha256: string };
  integration: { sha256: string };
  configuration: { id: string; name: string };
  ready: boolean;
  observersReady: boolean;
  /** Always this. What was held against a list of names is in `symbolLists`, a new field, so that a reader of this one goes on. */
  symbols: 'not checked';
  /** Of each endpoint that the configuration runs or records with. Absent where none of them has a list of names. */
  symbolLists?: PlanSymbols[];
  lrus: (Lru & { name: string })[];
  targets: PlanTarget[];
  variables: PlanVariable[];
  frames: Frame[];
  deliveries: Delivery[];
  external: External[];
  observations: PlanObservation[];
  diagnostics: Diagnostic[];
  /** Apart from all above, which a reader that knows no discretes takes as before. Absent where there is none. */
  discretes?: DiscreteConnection[];
  /** What the design has that the plan does not hold, by ID. Absent where there is none. */
  notInPlan?: { discretes: string[] };
}
