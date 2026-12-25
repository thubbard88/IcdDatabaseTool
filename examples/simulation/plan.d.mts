import type { ConnectionPlan } from '../../src/webview/lib/bindings/plan/file';
import type { SimulationFile } from '../../src/webview/lib/simulation/file';
import type { Options, Outcome, Read } from './harness.mjs';

/** For the tests of the workbench. The reader itself needs none of this. */

export interface Row { tMs: number; lru: string; variable: string; value: number | boolean | null; unit?: string }
export interface Write { tMs: number; lru: string; variable: string; value: number | boolean | null; unit?: string; state: Exclude<Read['state'], 'none'>; ageMs?: number }
export interface Sample { tMs: number; sampleMs: number; observation: string; target: string; lru: string; variable: string; value: number | boolean | null; unit?: string; state: Exclude<Read['state'], 'none'> }
export interface PlanOutcome {
  records: Sample[];
  writes: Write[];
  problems: { tMs: number; lru: string; variable: string; message: string }[];
  sent: Outcome['sent'];
  leftOut: string[];
  assumptions: string[];
}
export function readPlan(planText: string, simulationBytes: Uint8Array): { file: SimulationFile; plan: ConnectionPlan };
export function readTable(text: string): Row[];
export function runPlan(file: SimulationFile, plan: ConnectionPlan, rows: Row[], options?: Omit<Options, 'values'>): PlanOutcome;
