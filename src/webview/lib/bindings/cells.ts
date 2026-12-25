import type { Project } from '../../model/types';
import { openVariables, type OpenVariable } from '../sources';
import type { Column } from './columns';
import { placesOf } from './places';
import type { ValueRow } from './rows';

/** The five states of a cell (section 11). Each is shown by an icon and words, never by colour alone. */
export type CellState = 'bound' | 'needed' | 'problem' | 'unchecked' | 'unneeded';

export const ICONS: Record<CellState, string> = { bound: '✓', needed: '+', problem: '⚠', unchecked: '?', unneeded: '—' };

export interface Cell {
  state: CellState;
  path: string;
  /** What is wrong with it, or what was not checked. */
  note?: string;
  /** The same as a sentence, with what to do about it. */
  say?: string;
  /** The variable names no source, and these are the ones it can be for. */
  open?: OpenVariable;
}

export function cellsOf(p: Project, device: string, rows: ValueRow[], columns: Column[]): Map<string, Cell[]> {
  const open = openVariables(p, device);
  return new Map(rows.map((row) => {
    let carried: boolean | undefined;
    return [row.key, columns.map((c): Cell => {
      const path = c.read(p, row, c.fields[0].key);
      if (!path) return { state: c.needed ? 'needed' : 'unneeded', path };
      const unnamed = c.key === 'fsw' ? open.find((x) => x.mapping === row.mapping) : undefined;
      if (unnamed) return { state: 'problem', path, note: 'does not say which source', open: unnamed };
      carried ??= placesOf(p, row).length > 0;
      if (!carried) return { state: 'problem', path, note: 'no frame carries it' };
      const found = c.check?.(p, row);
      if (found) return { ...found, path };
      if (c.check) return { state: 'bound', path };
      if (c.fields.some((f) => f.key === 'type') && !c.read(p, row, 'type')) return { state: 'unchecked', path, note: 'type not stated' };
      return { state: 'bound', path };
    })];
  }));
}
