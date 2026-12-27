import type { Project } from '../../core/model/types';
import { changeProblems, editSignal, fixedFor, formOf, replacementOf, replaceSignal } from './editSignal';
import type { SignalForm } from './newSignal';
import { signalById } from './routing';

/** Setting one needed value on several signals at once. Each follows its own rule: edited in place, or replaced once it is committed. */

export type SharedKey = 'rateHz' | 'latencyMs' | 'endToEndMs';
export const SHARED: { key: SharedKey; label: string; unit: string }[] = [{ key: 'rateHz', label: 'Required rate', unit: 'Hz' }, { key: 'latencyMs', label: 'Specified delay', unit: 'ms' }, { key: 'endToEndMs', label: 'End-to-end limit', unit: 'ms' }];

export interface ManyRow {
  id: string;
  name: string;
  before: string;
  /** Undefined when this signal is left as it is. */
  way?: 'edit' | 'replace';
  /** ID of the new signal, when it is replaced. */
  newId?: string;
  /** Why it is left as it is. */
  why?: string;
}

export interface ManyChange {
  project: Project;
  rows: ManyRow[];
  problem?: string;
}

const formWith = (p: Project, id: string, key: SharedKey, value: string): SignalForm => ({ ...formOf(signalById(p, id)!), [key]: value.trim() });

/** Works out the change without making it. What `project` holds is one edit. */
export function changeMany(p: Project, ids: string[], key: SharedKey, value: string): ManyChange {
  const { unit } = SHARED.find((x) => x.key === key)!;
  let project = p;
  let problem: string | undefined;
  const rows = ids.flatMap((id): ManyRow[] => {
    const s = signalById(p, id);
    if (!s) return [];
    const row = { id, name: s.name, before: key === 'rateHz' && s.onChange ? 'On change' : s[key] === undefined ? 'Not set' : `${s[key]} ${unit}` };
    if (s.retiredBy) return [{ ...row, why: 'It is retired.' }];
    if (key === 'rateHz' && s.onChange) return [{ ...row, why: 'It is sent on change, so it has no rate.' }];
    if (!value.trim()) { problem = 'Enter a value.'; return [{ ...row, why: 'No value yet.' }]; }
    const form = formWith(project, id, key, value);
    const wrong = changeProblems(project, s, form);
    if (Object.keys(wrong).length) {
      if (wrong[key]) problem = wrong[key];
      return [{ ...row, why: wrong[key] ?? 'Its definition has a problem. Edit it by itself.' }];
    }
    const fixed = !!fixedFor(project, id, form);
    const next = fixed ? replaceSignal(project, id, form) : editSignal(project, id, form);
    if (next === project) return [{ ...row, why: 'It has this value already.' }];
    project = next;
    return [{ ...row, ...(fixed ? { way: 'replace', newId: next.signals[next.signals.length - 1].id } : { way: 'edit' }) }];
  });
  return problem ? { project: p, rows, problem } : { project, rows };
}

/** What needs a look after the replacements, by signal. Slower, so only for the review. */
export function manyAttention(p: Project, ids: string[], key: SharedKey, value: string): { name: string; lines: string[] }[] {
  let q = p;
  return changeMany(p, ids, key, value).rows.flatMap((row) => {
    if (!row.way) return [];
    const form = formWith(q, row.id, key, value);
    const lines = row.way === 'replace' ? replacementOf(q, row.id, form)?.attention ?? [] : [];
    q = row.way === 'replace' ? replaceSignal(q, row.id, form) : editSignal(q, row.id, form);
    return lines.length ? [{ name: row.name, lines }] : [];
  });
}
