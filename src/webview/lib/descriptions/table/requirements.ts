import type { Project, Signal } from '../../../../core/model/types';
import { recordsBehind } from '../../../../storage/records';
import { changeProblems, editSignal, fixedFor, formOf, replaceSignal } from '../../editSignal';
import { releasedChange } from '../../instances/edit';
import { isNumeric, type Problems } from '../../newSignal';
import { signalById } from '../../routing';

/** What is required of several signals, changed in one table. Each signal follows the rule of its page: edited in place, or replaced once it is committed. */

export type ReqKey = 'rateHz' | 'resolution' | 'latencyMs' | 'endToEndMs' | 'description';
export const REQUIREMENTS: { key: ReqKey; label: string }[] = [
  { key: 'rateHz', label: 'Required rate (Hz)' }, { key: 'resolution', label: 'Resolution' }, { key: 'latencyMs', label: 'Specified delay (ms)' },
  { key: 'endToEndMs', label: 'End-to-end limit (ms)' }, { key: 'description', label: 'Description' },
];
export type ReqCells = Partial<Record<ReqKey, string>>;

/** Why a signal has no such value. */
export function without(s: Signal, key: ReqKey): string | undefined {
  if (key === 'rateHz' && s.onChange) return 'On change';
  if (key === 'resolution' && !isNumeric(s.type)) return 'Not a number';
  return undefined;
}
export const stored = (s: Signal, key: ReqKey): string => formOf(s)[key];

const described = (p: Project, id: string, text: string): Project => ({
  ...p, signals: p.signals.map((s) => { if (s.id !== id) return s; const { description: _was, ...rest } = s; return text ? { ...rest, description: text } : rest; }),
});

export interface ReqChange {
  project: Project;
  /** By signal ID, by column. */
  problems: Record<string, Problems>;
  changed: string[];
  /** Those that are committed, so that a new signal takes their place. */
  replaced: string[];
}

export function changeRequirements(p: Project, typed: Record<string, ReqCells>): ReqChange {
  let project = p;
  const problems: Record<string, Problems> = {};
  const changed: string[] = [];
  const replaced: string[] = [];
  for (const [id, cells] of Object.entries(typed)) {
    const s = signalById(project, id);
    if (!s || s.retiredBy) continue;
    const differ = (Object.entries(cells) as [ReqKey, string][]).filter(([k, v]) => !without(s, k) && v.trim() !== stored(s, k));
    if (!differ.length) continue;
    const form = { ...formOf(s), ...Object.fromEntries(differ.map(([k, v]) => [k, v.trim()])) };
    const wrong = changeProblems(project, s, form);
    if (Object.keys(wrong).length) { problems[id] = wrong; continue; }
    // The description is no part of what is fixed, so it is changed where it is.
    const words = differ.every(([k]) => k === 'description');
    const fixed = !words && !!fixedFor(project, id, form);
    const next = words ? described(project, id, form.description) : fixed ? replaceSignal(project, id, form) : editSignal(project, id, form);
    // A released message names the signal, and cannot name another.
    const before = recordsBehind(project);
    const held = fixed ? before.definitions.map((x) => x.revisions.at(-1)!).find((r) => r.state === 'released' && r.signalIds.includes(id)) : undefined;
    const no = held ? `${held.name} ${held.label} is released and has this signal. Make a new revision of it first.` : fixed ? releasedChange(before, before, recordsBehind(next)) : undefined;
    if (no) { problems[id] = { [differ.find(([k]) => k !== 'description')![0]]: no }; continue; }
    if (next === project) continue;
    project = next;
    changed.push(s.name);
    if (fixed) replaced.push(s.name);
  }
  return { project: Object.keys(problems).length ? p : project, problems, changed, replaced };
}
