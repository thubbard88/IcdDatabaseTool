export const STANDARDS: string[];
export const FLAGS: string[];
export const NO_CONTRACT: { file: string; flag: string };
export const OPTIMIZED: string;
export const GENERATORS: Generator[];
export const COMPILERS: string[];
export const SOURCE: string;
export const HEADERS: string[];
export interface Options { compilers: string[] | null; jobs: number; timeout: number; require: boolean; root: string }
export interface Result { code: number | null; signal: string | null; stdout: string; stderr: string; timedOut: boolean }
export type Exec = (program: string, args: string[], options: { cwd: string; timeout: number }) => Promise<Result>;
export interface Case { kind: 'cases' | 'mustNotCompile'; name: string; dir: string; errors?: Record<string, string> }
export type Generator = (at: { testCase: Case; folder: string; root: string }) => unknown;
export class UsageError extends Error {}
export function parseArgs(args: string[]): Options;
export const run: Exec;
export function identify(macros: string): { family: 'gcc' | 'clang' | 'unknown'; version: string };
export function readCases(root: string): Case[];
export function pool<T, R>(items: T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]>;
export function check(options: Options, deps?: { exec?: Exec; log?: (text: string) => void; generators?: Generator[]; temp?: string }): Promise<number>;
