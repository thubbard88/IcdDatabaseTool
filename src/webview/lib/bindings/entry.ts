import type { Project } from '../../../core/model/types';
import { list } from '../routing';
import type { Column, Written } from './columns';
import { isBuiltIn } from './data';
import { isObserver } from './edit';
import { inDesign } from './fill';
import { pathWords } from './pathText';
import { newTypeAndUnit } from './namePattern';
import { isDiscrete, isNoPath, pathRows, subjectOf, type GridRow } from './rows';
import { sameName } from './table';

/** Entering the name of a variable for one path or for several, each time as one edit. columns.ts writes each of them. */

/** The paths that an entry in a cell is for: all of them while they have one name, and the first while none has one. */
function pathsFor(p: Project, rows: GridRow[], column: Column): GridRow[] {
  return rows.length > 1 && column.read(p, rows[0], column.fields[0].key) && sameName(p, rows, column) ? rows : rows.slice(0, 1);
}

/** The variables that were just written, with the type and unit where they state none. */
function stated(p: Project, before: Project, { type, unit }: ReturnType<typeof newTypeAndUnit>): Project {
  const old = new Set(before.mappings);
  return { ...p, mappings: p.mappings.map((m) => (old.has(m) ? m : { ...m, type: m.type || type, ...(!m.unit && unit ? { unit } : {}) })) };
}

/**
 * One field of what a cell holds, for each of the paths that it stands for. With `typed`, a name where none was is given
 * the type and unit that Fill many would give it.
 */
export function writeNames(p: Project, rows: GridRow[], column: Column, field: string, value: string, typed = false): Written {
  let project = p;
  const names = column.fields[0].key;
  for (const row of pathsFor(p, rows, column)) {
    const fresh = typed && field === names && !!value.trim() && !column.read(p, row, names) && !isDiscrete(row);
    const made = column.write(project, row, field, value);
    if (made.refused !== undefined) return made;
    project = made.project;
    if (!fresh) continue;
    const given = newTypeAndUnit(row.signal, row.mapping);
    if (inDesign(column)) {
      // In the edit of the name: each further edit of the design has every path worked out once more.
      if (column.fields.some((f) => f.key === 'type')) project = stated(project, p, given);
      continue;
    }
    for (const key of ['type', 'unit'] as const) {
      if (!given[key] || !column.fields.some((f) => f.key === key) || column.read(p, row, key)) continue;
      const next = column.write(project, row, key, given[key]!);
      if (next.refused !== undefined) return next;
      project = next.project;
    }
  }
  return { project };
}

/**
 * The path of the same signal whose name can be used here too, in one press: only for a signal that is sent. A receiver is
 * written by each path, and a recorder has one channel for each name.
 */
export function usableHere(p: Project, row: GridRow, others: GridRow[], column: Column): GridRow | undefined {
  if (row.role !== 'Sends' || isNoPath(row) || isObserver(p, column.target)) return undefined;
  return others.find((x) => column.read(p, x, column.fields[0].key));
}

/** The name of one path for another one as well, with all that is said of it. */
export function copyNameTo(p: Project, from: GridRow, to: GridRow, column: Column): Written {
  let project = p;
  for (const f of [...column.fields.map((x) => x.key), ...(column.apart ? ['scale', 'offset'] : [])]) {
    const value = column.read(p, from, f);
    if (!value) continue;
    const made = column.write(project, to, f, value);
    if (made.refused !== undefined) return made;
    project = made.project;
  }
  return { project };
}

/** What an edit did, in words. A name in it is an object, to be set in another face. */
export interface Confirmed {
  /** It changed the ICD, and waits for a commit. */
  inIcd: boolean;
  parts: (string | { name: string })[];
}

const NUMBERS = ['', 'One path of it is', 'Two paths of it are', 'Three paths of it are'];

/** For the project after the edit. `edited` are the paths that it was for, and `field` what was entered. */
export function confirmation(p: Project, edited: GridRow[], column: Column, field: string): Confirmed {
  const [row] = edited;
  const names = column.fields[0].key;
  const own = row.role === 'Sends' && !isDiscrete(row) ? pathRows(p, row.device).filter((x) => x.value === row.value) : [pathRows(p, row.device).find((x) => x.key === row.key) ?? row];
  const here = own.find((x) => x.key === row.key) ?? own[0] ?? row;
  const name = column.read(p, here, names);
  const inIcd = isBuiltIn(column.target);
  const subject = subjectOf(row).name;
  const alike = name ? own.filter((x) => column.read(p, x, names) === name) : own.filter((x) => edited.some((e) => e.key === x.key));
  // Two ports on one bus are told apart by the whole path.
  const buses = alike.map((x) => (x.path ? pathWords(p, x.path).bus : ''));
  const where = isDiscrete(row) ? '' : ` on ${list(new Set(buses).size === buses.length && own.length === new Set(own.map((x) => x.path?.bus)).size ? buses : alike.map((x) => (x.where)))}`;
  const open = name ? own.filter((x) => !column.read(p, x, names)).length : 0;
  const rest = open ? ` ${NUMBERS[open] ?? `${open} paths of it are`} still open.` : '';
  const requirement = column.fields.some((f) => f.key === 'requirement') ? column.read(p, here, 'requirement') : '';
  const waits = `${column.name} is part of the ICD: this is a change that waits for a commit${requirement ? `, and requirement ${requirement} follows it` : ''}.`;
  const end = inIcd ? ` ${waits}` : ' Nothing in the ICD changed.';
  if (!name) return { inIcd, parts: [`${subject} has no variable in ${column.name}${where} now.${end}`] };
  if (field !== names) {
    const label = (column.fields.find((f) => f.key === field)?.label ?? field).replace(/^Software /, '').toLowerCase();
    const value = column.read(p, here, field);
    return { inIcd, parts: [{ name }, ` in ${column.name}${where} ${value ? `has the ${label} ` : `has no ${label}`}`, ...(value ? [{ name: value }] : []), ` now.${end}`] };
  }
  if (inIcd) return { inIcd, parts: [`The variable of ${subject} in ${column.name}${where} will be `, { name }, `.${rest}${end}`] };
  return { inIcd, parts: [{ name }, ` is the variable of ${subject} in ${column.name}${where}.${rest}${end}`] };
}
