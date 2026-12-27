import type { Project } from '../../../core/model/types';
import { NO_PATH, type Column } from '../../../core/bindings/columns';
import { isNoPath, type GridRow } from '../../../core/bindings/rows';
import { csvRows } from '../../../core/csv';
import { plural } from '../../../core/routing';
import type { Plan, PlanCell, PlanRow } from './plan';

/** A block of cells as a spreadsheet copies it. Empty lines and cells stay, as each stands for one of the table. */
export function block(text: string): string[][] {
  const plain = text.replace(/\r\n?/g, '\n').replace(/\n$/, '');
  const { rows, open } = csvRows(plain, '\t');
  // A quotation mark that is never closed is part of a name, and none of the spreadsheet's.
  const cells = open ? plain.split('\n').map((x) => x.split('\t')) : rows;
  return cells.length ? cells.map((r) => r.map((x) => x.trim())) : [[]];
}

/** What of a pasted block lies beyond the last row or column of the table. */
export function beyond(pasted: string[][], rows: number, columns: number): string[] {
  const over = pasted.slice(rows).filter((r) => r.some(Boolean)).length;
  const wide = Math.max(0, ...pasted.slice(0, rows).map((r) => r.slice(columns).filter(Boolean).length));
  return [...(over ? [`${plural(over, 'pasted line')} without a row.`] : []), ...(wide ? [`${plural(wide, 'pasted column')} without a column here.`] : [])];
}

/** Names of software endpoints, pasted from one cell on to the right and down. An empty cell leaves what is there. */
export function planNames(p: Project, rows: GridRow[], columns: Column[], pasted: string[][], nameOf: (r: GridRow) => string): Plan {
  let project = p;
  let invalid = false;
  const out = rows.slice(0, pasted.length).flatMap((row, i): PlanRow[] => {
    const given = columns.flatMap((c, k) => (pasted[i][k] ? [{ c, value: pasted[i][k] }] : []));
    if (!given.length) return [];
    const cells = given.map(({ c, value }): PlanCell => {
      const field = c.fields[0].key;
      const before = c.read(p, row, field);
      if (isNoPath(row)) return { column: c.name, before, after: value };
      const x = c.write(project, row, field, value);
      if (x.refused !== undefined) { invalid = true; return { column: c.name, before, after: value, problem: x.refused }; }
      project = x.project;
      return { column: c.name, before, after: value };
    });
    return [{ key: row.key, name: nameOf(row), cells, ...(isNoPath(row) ? { readOnly: NO_PATH } : {}) }];
  });
  return { project: invalid ? p : project, rows: out, notes: beyond(pasted, rows.length, columns.length) };
}
