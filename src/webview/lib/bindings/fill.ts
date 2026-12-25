import type { Project, SignalBinding, Target } from '../../model/types';
import { bindingsOf, valueOf } from './bound';
import type { Column } from './columns';
import { allTargets } from './data';
import { addBinding } from './edit';
import { asideOf, bindingsInUse } from './follow';
import { idOf, keyOf, valuesOf } from './resolve/values';
import { valueRows, type ValueRow } from './rows';

/**
 * What copying from a like LRU and the suggestions share: which paths are taken where a path is used once, and how
 * several bindings are written in one edit. Nothing here overwrites what is there.
 */

export interface Made {
  row: ValueRow;
  path: string;
  type?: string;
  unit?: string;
  conversion?: SignalBinding['conversion'];
}

export const pathIn = (p: Project, c: Column, row: ValueRow): string => c.read(p, row, c.fields[0].key);
/** Whether the target has something for the value already, which then stays as it is. */
export const isBound = (p: Project, c: Column, row: ValueRow): boolean => !!pathIn(p, c, row) || !!c.bound(p, row);

/** Columns that can be filled: a recorder's binding also says where and how often it records, which is not made up here. */
export const fillable = (p: Project, columns: Column[]): Column[] =>
  columns.filter((c) => allTargets(p).find((t) => t.id === c.target)?.kind !== 'observer');

export const targetOf = (p: Project, c: Column): Target => allTargets(p).find((t) => t.id === c.target)!;

/**
 * The paths that a binding at this LRU cannot have, each with who has it: those of the LRU, or of the whole target where
 * one program holds all. The same spaces as the resolver's (lib/bindings/resolve/collisions.ts).
 */
export function takenPaths(p: Project, c: Column, device: string): Map<string, string> {
  const everywhere = targetOf(p, c).names === 'target';
  const out = new Map<string, string>();
  const add = (path: string, who: string) => { if (path && !out.has(path)) out.set(path, who); };
  const lru = p.devices.find((d) => d.id === device);
  const field = c.fields[0].key;
  if (field === 'variable' || field === 'simulation') {
    // A name of the design, kept by the name of the LRU.
    for (const m of p.mappings) {
      if (everywhere || m.device === device) add(m[field] ?? '', `${m.device}, ${p.signals.find((s) => s.id === m.signalId)?.name ?? m.signalId}`);
    }
    return out;
  }
  const uid = lru ? idOf(lru) : device;
  const values = new Map(valuesOf(p).map((v) => [keyOf(v.lru, v.signal.id, v.subscription), v]));
  for (const b of bindingsInUse(p)) {
    if (b.target !== c.target || (!everywhere && b.device !== uid) || asideOf(p, b)) continue;
    const of = values.get(keyOf(b.device, b.signalId, b.subscriptionId));
    add(b.path, of ? `${of.device.id}, ${of.signal.name}` : b.device);
  }
  return out;
}

/**
 * Each binding, into what is empty. One that cannot be written is left out, and given back: the design has one name for
 * what an LRU both sends and receives of a signal, so the second of the two finds it taken. The same project where none
 * can be written.
 */
export function written(p: Project, c: Column, made: Made[]): { project: Project; done: number; skipped: Made[] } {
  let project = p;
  let done = 0;
  const skipped: Made[] = [];
  const ofDesign = c.fields[0].key === 'variable' || c.fields[0].key === 'simulation';
  for (const x of made) {
    // The row as it is now: what was just written may be what it shows.
    const row = ofDesign ? valueRows(project, x.row.device).find((r) => r.key === x.row.key) ?? x.row : x.row;
    if (isBound(project, c, row)) { skipped.push(x); continue; }
    if (ofDesign) {
      const first = c.write(project, x.row, c.fields[0].key, x.path).project;
      if (!first) continue;
      project = first;
      if (x.type && c.fields.some((f) => f.key === 'type') && !c.read(project, x.row, 'type')) project = c.write(project, x.row, 'type', x.type).project ?? project;
      if (x.unit && c.fields.some((f) => f.key === 'unit') && !c.read(project, x.row, 'unit')) project = c.write(project, x.row, 'unit', x.unit).project ?? project;
    } else {
      if (bindingsOf(project, c.target, x.row).length) continue;
      const { type, unit, conversion } = x;
      const r = addBinding(project, { target: c.target, ...valueOf(project, x.row), path: x.path, type, unit, ...(conversion ? { conversion: { ...conversion } } : {}) });
      if (r.refused !== undefined) continue;
      project = r.project;
    }
    done += 1;
  }
  return { project, done, skipped };
}
