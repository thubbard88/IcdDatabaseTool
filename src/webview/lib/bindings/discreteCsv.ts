import type { Project, SignalBinding, Target } from '../../model/types';
import { deviceById } from '../lookup';
import type { Change, Refused } from '../softwareCsv';
import { allTargets, noDiscretes } from './data';
import { bindingsOfDiscrete, discreteEnds, discreteGone, discreteNames, discreteRows } from './discretes';
import { addBinding, changeBinding, isObserver, OBSERVED, removeBinding } from './edit';
import { idOf } from './resolve/values';

/**
 * The rows of discretes in the CSV of Signal bindings (lib/bindings/csv.ts). `signal_id` has the ID of the discrete,
 * `bus` the discrete link, and `frame` and `port` are empty.
 */

const cellsOf = (b: SignalBinding) => [b.path, '', '', '', b.alternates?.join('; ') ?? ''];

/** The lines of the names that one LRU has for its discretes, those set aside among them. */
export function discreteLines(p: Project, device: string, setAside: string, only?: string): string[][] {
  const lru = deviceById(p, device);
  if (!lru) return [];
  const targets = allTargets(p).filter((t) => !t.retired && (only === undefined || t.id === only));
  const line = (b: SignalBinding, t: Target, name: string, from: string, bus: string) => [device, b.discreteId!, name, from, bus, '', '', t.key!, 'value', ...cellsOf(b)];
  const on = discreteRows(p, lru.id).flatMap((row) => targets.flatMap((t) =>
    noDiscretes(t.id) ? [] : bindingsOfDiscrete(p, t.id, row).map((b) => line(b, t, row.discrete.name, row.from ?? '', row.link))));
  const off = discreteNames(p).flatMap((b) => {
    const t = targets.find((x) => x.id === b.target);
    return t && b.device === idOf(lru) && discreteGone(p, b) ? [line(b, t, discreteEnds(p).get(b.discreteId!)?.discrete.name ?? '', '', setAside)] : [];
  });
  return [...on, ...off];
}

export const isDiscreteId = (p: Project, id: string): boolean => discreteEnds(p).has(id) || /^ICD-DSC-\d+$/.test(id);

const alternatesOf = (text: string) => text.split(';').map((x) => x.trim()).filter(Boolean);

/** The rows of discretes of a file, written into the project. */
export function readDiscretes(p: Project, device: string, head: string[], body: { row: number; cells: string[] }[], setAside: string): { project: Project; changes: Change[]; refused: Refused[] } {
  let project = p;
  const changes: Change[] = [];
  const refused: Refused[] = [];
  const seen = new Map<string, number>();
  for (const { row, cells } of body) {
    const no = (why: string) => refused.push({ row, why });
    const cell = (name: string) => (head.includes(name) ? cells[head.indexOf(name)] ?? '' : undefined);
    const lru = cell('lru')?.trim() || device;
    const at = deviceById(p, lru);
    if (!at) { no(`${lru} is not an LRU of this project.`); continue; }
    const id = cell('signal_id')!.trim();
    const key = cell('target')!.trim();
    const target = allTargets(p).find((t) => t.key!.toLowerCase() === key.toLowerCase());
    if (!target) { no(key ? `No endpoint has the key ${key}.` : 'No endpoint.'); continue; }
    if (target.retired) { no(`${target.name} is retired. Restore it to change its bindings.`); continue; }
    const [path, alternates] = [cell('path'), cell('alternates')];
    const other = ['type', 'unit', 'requirement'].find((f) => cell(f)?.trim());
    const not = noDiscretes(target.id);
    if (not) { if (path?.trim() || other || alternates?.trim()) no(not); continue; }
    if (other) { no(`A discrete has no ${other}.`); continue; }
    const twice = JSON.stringify([at.id, id, target.id]);
    if (seen.has(twice)) { no(`A duplicate of row ${seen.get(twice)}.`); continue; }
    seen.set(twice, row);
    const to = discreteRows(p, at.id).find((r) => r.discrete.id === id);
    const all = discreteNames(p).filter((b) => b.target === target.id && b.device === idOf(at) && b.discreteId === id);
    if (all.length > 1) { no(`${target.name} has ${all.length} bindings for this discrete, as after a Git merge. Remove all but one.`); continue; }
    const [had] = all;
    const next = {
      path: path === undefined ? had?.path ?? '' : path.trim() ? path : '',
      alternates: alternates === undefined || alternates === had?.alternates?.join('; ') ? had?.alternates ?? [] : alternatesOf(alternates),
    };
    const fields = (['path', 'alternates'] as const).flatMap((field) => {
      const [was, now] = [had?.[field], next[field]].map((x) => (Array.isArray(x) ? x.join('; ') : x ?? ''));
      return was === now || was === now.trim() ? [] : [{ field: field as string, was, now }];
    });
    if (!fields.length || (!had && !next.path)) continue;
    if (!to) {
      if (had) { no('This name is set aside, and a file leaves it as it is. Move or remove it on the page.'); continue; }
      if (cell('bus')?.trim() !== setAside) { no(`${at.id} neither sends nor receives ${id}.`); continue; }
    }
    const made = had && !next.path ? removeBinding(project, had.id)
      : had ? changeBinding(project, had.id, next)
        : addBinding(project, { target: target.id, device: idOf(at), ...({ discreteId: id } as Pick<SignalBinding, 'signalId' | 'discreteId'>), ...(isObserver(p, target.id) ? OBSERVED : {}), ...next });
    if (made.refused !== undefined) { no(made.refused); continue; }
    project = made.project;
    changes.push({ row, lru: at.id, signalId: id, target: target.name!, where: to?.where ?? setAside, fields });
  }
  return { project, changes, refused };
}
