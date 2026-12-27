import type { Project } from '../../../core/model/types';
import { NO_PATH, type Column } from '../../../core/bindings/columns';
import { isNoPath, type GridRow } from '../../../core/bindings/rows';
import { tabRows } from '../../../core/csv';
import { plural } from '../../../core/routing';
import type { Plan, PlanCell, PlanRow } from './plan';

/** A block of cells as a spreadsheet copies it. Empty lines and cells stay, as each stands for one of the table. */
export function block(text: string): string[][] {
  return tabRows(text.replace(/\r\n?/g, '\n').replace(/\n$/, '')).map((r) => r.map((x) => x.trim()));
}

/** What of a pasted block lies beyond the last row or column of the table. */
export function beyond(pasted: string[][], rows: number, columns: number): string[] {
  const over = pasted.slice(rows).filter((r) => r.some(Boolean)).length;
  const wide = Math.max(0, ...pasted.slice(0, rows).map((r) => r.slice(columns).filter(Boolean).length));
  return [...(over ? [`${plural(over, 'pasted line')} without a row.`] : []), ...(wide ? [`${plural(wide, 'pasted column')} without a column here.`] : [])];
}

/**
 * Names of software endpoints, pasted from one cell on to the right and down. An empty cell leaves what is there. `rows` and
 * `columns` are as they were when it was pasted: one that is gone since is undefined, so that no name moves to another cell.
 */
export function planNames(p: Project, rows: (GridRow | undefined)[], columns: (Column | undefined)[], pasted: string[][], nameOf: (r: GridRow) => string): Plan {
  let project = p;
  let invalid = false;
  const out = rows.slice(0, pasted.length).flatMap((row, i): PlanRow[] => {
    const given = columns.flatMap((c, k) => (pasted[i][k] ? [{ c, value: pasted[i][k] }] : []));
    if (!given.length) return [];
    const cells = given.map(({ c, value }): PlanCell => {
      const no = (problem: string, before = '') => { invalid = true; return { column: c?.name ?? '', before, after: value, problem }; };
      if (!row || !c) return no(row ? 'This column is not there any more.' : 'This row is not there any more.');
      const field = c.fields[0].key;
      const before = c.read(p, row, field);
      if (isNoPath(row)) return { column: c.name, before, after: value };
      const x = c.write(project, row, field, value);
      if (x.refused !== undefined) return no(x.refused, before);
      project = x.project;
      return { column: c.name, before, after: value };
    });
    return [{ key: row?.key ?? `line ${i + 1}`, name: row ? nameOf(row) : `Line ${i + 1}`, cells, ...(row && isNoPath(row) ? { readOnly: NO_PATH } : {}) }];
  });
  return { project: invalid ? p : project, rows: out, notes: beyond(pasted, rows.length, columns.length) };
}

/**
 * Whether a paste needs no look first: one column, and each name is valid and goes into an empty cell. Then it is as if each
 * had been typed, and Undo takes them all back.
 */
export const isPlain = (plan: Plan, pasted: string[][], hidden: number): boolean =>
  !hidden && !plan.notes.length && pasted.every((r) => r.length < 2) && plan.rows.every((r) => !r.readOnly && r.cells.every((c) => !c.problem && (!c.before || c.before === c.after)));
