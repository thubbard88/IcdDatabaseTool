import { plural } from '../core/routing';

/** What every command gives back, and what the program ends with. docs/cli.md describes both. */

/**
 * 1 is also what Node itself ends with when it cannot run a program, so it stands for a fault and never for a result.
 */
export const EXIT = { ok: 0, fault: 1, usage: 2, failing: 20, unassessed: 21, stale: 22, invalid: 30 } as const;
export type ExitCode = (typeof EXIT)[keyof typeof EXIT];
export const OUTCOME: Record<ExitCode, string> = { 0: 'ok', 1: 'fault', 2: 'usage', 20: 'failing', 21: 'not assessed', 22: 'not the same', 30: 'invalid' };

/** The command cannot be carried out, for a reason that is no fault of the tool. */
export class Refusal extends Error {
  constructor(readonly code: typeof EXIT.usage | typeof EXIT.invalid, message: string) { super(message); }
}

/** What `--fail-on` can name for a command, and whether it stands for something wrong or for something nobody can tell. */
export type Classes = Record<string, 'failing' | 'unassessed'>;

export interface Result {
  /** For --json, beside what every command has. */
  data: Record<string, unknown>;
  /** For people. */
  text: string[];
  /** How many there are of each class. Only those that --fail-on names decide the exit code. */
  counts: Record<string, number>;
  /** Things to know about how the project was read. */
  notes?: string[];
  /** Classes of which nobody can tell whether there are any, as what they need was not read. One that --fail-on names is never ok. */
  unjudged?: string[];
  /** Files that were asked for could not be written. */
  fault?: boolean;
  /** Fails whatever --fail-on names: a package that lacks what its release policy asks for. */
  incomplete?: boolean;
  /** A check found that files in a folder are not what would be written now. */
  stale?: boolean;
}

/** Something known to be wrong comes before something nobody can tell. */
export function exitCode(r: Result, failOn: string[], classes: Classes): ExitCode {
  if (r.fault) return EXIT.fault;
  if (r.incomplete) return EXIT.failing;
  if (r.stale) return EXIT.stale;
  const hit = failOn.filter((c) => r.counts[c]);
  if (hit.some((c) => (classes[c] ?? 'failing') === 'failing')) return EXIT.failing;
  return hit.length || failOn.some((c) => r.unjudged?.includes(c)) ? EXIT.unassessed : EXIT.ok;
}

/** By code unit, so that the order is the same whatever the language of the computer. */
export const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
export const byKey = (a: { key: string }, b: { key: string }) => compare(a.key, b.key);

/** A heading with the lines below it, or nothing when there are none. */
export const section = (title: string, lines: string[]) => (lines.length ? ['', title, ...lines.map((l) => `  ${l}`)] : []);
export const counted = (parts: [number, string, string?][]) => parts.map(([n, one, many]) => plural(n, one, many)).join(', ');
