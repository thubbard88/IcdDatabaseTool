import type { Project, SignalBinding, Target } from '../../../core/model/types';
import { deviceById } from '../lookup';
import type { Change, Refused } from '../softwareCsv';
import { variablesOfDiscrete, discreteVariables, withDiscreteName } from '../discreteVariables';
import { allTargets, BUILT_IN_TARGETS, isBuiltIn } from './data';
import { bindingsOfDiscrete, discreteEnds, discreteGone, discreteNames, discreteRows } from './discretes';
import { addBinding, changeBinding, isObserver, OBSERVED, removeBinding } from './edit';
import { idOf } from './resolve/values';

/**
 * The rows of discretes in the CSV of Signal bindings (lib/bindings/csv.ts). `signal_id` has the ID of the discrete,
 * `bus` the discrete link, and `frame` and `port` are empty.
 */

type Named = Pick<SignalBinding, 'path' | 'alternates'>;
const cellsOf = (b: Named) => [b.path, '', '', '', b.alternates?.join('; ') ?? ''];
/** What the design calls it, by the endpoint. */
const fieldOf = (target: string) => (target === BUILT_IN_TARGETS[0].id ? 'variable' : 'simulation');

/** The lines of the names that one LRU has for its discretes, those set aside among them. As for a signal, there is one for flight software also without a name, to fill in. */
export function discreteLines(p: Project, device: string, setAside: string, only?: string): string[][] {
  const lru = deviceById(p, device);
  if (!lru) return [];
  const targets = allTargets(p).filter((t) => !t.retired && (only === undefined || t.id === only));
  const line = (id: string, b: Named, t: Target, name: string, from: string, bus: string) => [device, id, name, from, bus, '', '', t.key!, 'value', ...cellsOf(b)];
  const on = discreteRows(p, lru.id).flatMap((row) => targets.flatMap((t) => {
    const names: Named[] = bindingsOfDiscrete(p, t.id, row);
    return (names.length || t.id !== BUILT_IN_TARGETS[0].id ? names : [{ path: '' }]).map((b) => line(row.discrete.id, b, t, row.discrete.name, row.from ?? '', row.link));
  }));
  const called = (id: string) => discreteEnds(p).get(id)?.discrete.name ?? '';
  const off = [
    ...discreteVariables(p).flatMap((m) => (m.device !== lru.id || !discreteGone(p, m) ? [] : targets.flatMap((t) => {
      const path = isBuiltIn(t.id) && m[fieldOf(t.id)];
      return path ? [line(m.discreteId, { path }, t, called(m.discreteId), '', setAside)] : [];
    }))),
    ...discreteNames(p).flatMap((b) => {
      const t = targets.find((x) => x.id === b.target);
      return t && b.device === idOf(lru) && discreteGone(p, b) ? [line(b.discreteId!, b, t, called(b.discreteId!), '', setAside)] : [];
    }),
  ];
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
    /** Why a file does not write a name where the LRU has no such discrete now. */
    const placeProblem = (gone: boolean, had: boolean) => (!gone ? undefined : had ? 'This name is set aside, and a file leaves it as it is. Move or remove it on the page.'
      : cell('bus')?.trim() !== setAside ? `${at.id} neither sends nor receives ${id}.` : undefined);
    const other = ['type', 'unit', 'requirement'].find((f) => cell(f)?.trim());
    if (other) { no(`A discrete has no ${other}.`); continue; }
    const twice = JSON.stringify([at.id, id, target.id]);
    if (seen.has(twice)) { no(`A duplicate of row ${seen.get(twice)}.`); continue; }
    seen.set(twice, row);
    const to = discreteRows(p, at.id).find((r) => r.discrete.id === id);
    if (isBuiltIn(target.id)) {
      if (alternates?.trim()) { no(`${target.name} has one name for a discrete, and no alternates.`); continue; }
      const field = fieldOf(target.id);
      const own = variablesOfDiscrete(p, at.id, id);
      if (own.length > 1) { no(`${at.id} has ${own.length} variables for this discrete, as after a Git merge. Remove all but one.`); continue; }
      const was = own[0]?.[field] ?? '';
      const now = path === undefined || path === was.trim() ? was : path.trim() ? path : '';
      if (was === now) continue;
      const why = placeProblem(!to, own.length > 0);
      if (why) { no(why); continue; }
      project = withDiscreteName(project, at.id, id, { [field]: now });
      changes.push({ row, lru: at.id, signalId: id, target: target.name!, where: to?.where ?? setAside, fields: [{ field: 'path', was, now }] });
      continue;
    }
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
    const why = placeProblem(!to, !!had);
    if (why) { no(why); continue; }
    const made = had && !next.path ? removeBinding(project, had.id)
      : had ? changeBinding(project, had.id, next)
        : addBinding(project, { target: target.id, device: idOf(at), ...({ discreteId: id } as Pick<SignalBinding, 'signalId' | 'discreteId'>), ...(isObserver(p, target.id) ? OBSERVED : {}), ...next });
    if (made.refused !== undefined) { no(made.refused); continue; }
    project = made.project;
    changes.push({ row, lru: at.id, signalId: id, target: target.name!, where: to?.where ?? setAside, fields });
  }
  return { project, changes, refused };
}
