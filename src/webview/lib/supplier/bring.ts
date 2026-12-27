import type { ReadFile } from '../../../core/sheets/files';

/** A file on its way from Import spreadsheet to the comparison. It is taken once, by the description that it is for. */
export interface Brought { /** InterfaceDefinition.id and PortType.id. */ interface: string; port: string; file: ReadFile; /** Which sheet of the file, from 0. */ sheet: number }
let brought: Brought | undefined;
export const bringFile = (x: Brought): void => { brought = x; };
export const isBrought = (owner: string): boolean => brought?.interface === owner;
export function takeFile(owner: string): Brought | undefined {
  if (!isBrought(owner)) return undefined;
  const got = brought;
  brought = undefined;
  return got;
}
