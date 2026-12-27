import type { Project } from '../../../core/model/types';
import type { Column, Written } from './columns';
import { allTargets } from './data';
import type { AnyRow } from './rows';

/** What is typed in a cell: a path for its column, or `key:path` for the target with that key. */

export type Entry =
  | (Written & { column: Column; path: string; unknown?: never })
  /** The text begins like a key that no target has. */
  | { unknown: string; path: string; project?: never; refused?: never; column?: never };

/** The text before the first single colon, where it could be a key. `model::cas` has none. */
const PREFIXED = /^(\w+):(?!:)(.*)$/s;

export function enterCell(p: Project, columns: Column[], row: AnyRow, typed: Column, text: string): Entry {
  const [, head, rest] = PREFIXED.exec(text) ?? [];
  let column = typed;
  let path = text;
  if (head !== undefined) {
    const target = allTargets(p).find((t) => t.key?.toLowerCase() === head.toLowerCase());
    if (!target) return { unknown: head, path: rest };
    path = rest;
    const found = columns.find((c) => c.target === target.id);
    if (!found) {
      // Every target has a column but a retired one.
      return { refused: `${target.name} is retired. Restore it on the page Endpoints.`, column: typed, path };
    }
    column = found;
    if (!path.trim()) return { refused: `Type a name after ${head}:`, column, path };
  }
  return { ...column.write(p, row, column.fields[0].key, path), column, path };
}

/** The first column of what was copied from a spreadsheet, one entry for each line. */
export const columnOf = (text: string): string[] => text.replace(/\r?\n$/, '').split(/\r?\n/).map((line) => line.split('\t')[0].trim());
