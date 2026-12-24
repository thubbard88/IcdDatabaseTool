import type { EncodedField, Encoding, FrameEntry, MessageEntry, SignalEntry, SimulationFile } from '../../src/webview/lib/simulation/file';

/** For the tests of the workbench. The harness itself needs none of this. */

/** A bigint is a whole number that a number cannot hold exactly. */
export type Value = number | bigint | boolean | null;
export interface FrameEvent { tMs: number; n: number; message: MessageEntry; source: string; transmission: string; bus: string; frame: FrameEntry }
export type Cut = ({ lru: string; port: string } | { bus: string }) & { fromMs?: number; toMs?: number };
export interface Options {
  untilMs?: number;
  values?: (e: FrameEvent, signal: SignalEntry) => Value;
  drop?: (e: FrameEvent) => boolean;
  freeze?: (e: FrameEvent) => boolean;
  jitterMs?: (e: FrameEvent) => number;
  phaseMs?: (frame: FrameEntry) => number;
  readPhaseMs?: (lru: SimulationFile['lrus'][number]) => number;
  cuts?: Cut[];
  onFrame?: (e: FrameEvent, bytes: Uint8Array | undefined) => void;
}
export interface Read { tMs: number; lru: string; subscription: string; source: string | null; signal: string; state: 'none' | 'ok' | 'unjudged' | 'invalid' | 'stale'; value: Value; ageMs?: number }
export interface Outcome {
  sent: { tMs: number; frame: string; message: string; source: string; bus: string; bytes?: Uint8Array; lost?: 'dropped' | 'cut' }[];
  received: { tMs: number; frame: string; subscription: string; lru: string; source: string | null }[];
  reads: Read[];
  assumptions: string[];
}
export function readFile(text: string): SimulationFile;
export function encode(encoding: Omit<Encoding, 'fields'> & { fields: EncodedField[] }, address: number | undefined, values: Record<string, Value>): Uint8Array;
export function decode(encoding: Encoding, bytes: Uint8Array): Record<string, Value>;
export function run(file: SimulationFile, options?: Options): Outcome;
