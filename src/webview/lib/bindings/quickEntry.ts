import type { Project } from '../../model/types';
import type { Column, Written } from './columns';
import { allTargets } from './data';
import type { ValueRow } from './rows';

/** What is typed in a cell: a path for its column, or `key:path` for the target with that key. */

export type Entry =
  | (Written & { column: Column; path: string; unknown?: never })
  /** The text begins like a key that no target has. */
  | { unknown: string; path: string; project?: never; refused?: never; column?: never };

/** The text before the first single colon, where it could be a key. `model::cas` has none. */
const PREFIXED = /^(\w+):(?!:)(.*)$/s;

export function enterCell(p: Project, columns: Column[], row: ValueRow, typed: Column, text: string): Entry {
  const [, head, rest] = PREFIXED.exec(text) ?? [];
  let column = typed;
  let path = text;
  if (head !== undefined) {
    const target = allTargets(p).find((t) => t.key?.toLowerCase() === head.toLowerCase());
    if (!target) return { unknown: head, path: rest };
    path = rest;
    const found = columns.find((c) => c.target === target.id);
    if (!found) {
      const why = target.retired ? `${target.name} is retired. Restore it under Manage targets.` : `${target.name} records, and bindings of recorders come later.`;
      return { refused: why, column: typed, path };
    }
    column = found;
    if (!path.trim()) return { refused: `Type a path after ${head}:`, column, path };
  }
  return { ...column.write(p, row, column.fields[0].key, path), column, path };
}
