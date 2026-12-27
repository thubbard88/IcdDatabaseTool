import type { Project, Signal } from './model/types';
import { sortFindings } from './dispositions';
import type { CheckReport } from './checks';
import { attentionOf, changed, changeProblems, fixedFor, formOf, replaceSignals } from './editSignal';
import { same } from './diff';
import { definitionChanges } from './instances/sharedChange';
import { releasedChange } from './instances/edit';
import { isNumeric, type Problems, type SignalForm } from './newSignal';
import { signalById } from './routing';
import { recordsBehind } from './stored/records';

/**
 * Changing values of several signals as one edit (issue 411). Each follows the rule of its own page: edited in place, or
 * replaced by a new one once it is committed. The tables that change many signals all go through `changeSignals`.
 */

export type SignalKey = 'unit' | 'min' | 'max' | 'resolution' | 'accuracy' | 'rateHz' | 'latencyMs' | 'endToEndMs' | 'description';
export type SignalCells = Partial<Record<SignalKey, string>>;

/** Why a signal has no such value. */
export function without(s: Signal, key: SignalKey): string | undefined {
  if (key === 'rateHz' && s.onChange) return 'On change';
  if (['unit', 'min', 'max', 'resolution', 'accuracy'].includes(key) && !isNumeric(s.type)) return 'Not a number';
  return undefined;
}
export const stored = (s: Signal, key: SignalKey): string => formOf(s)[key];

export interface SignalOutcome {
  /** Absent when nothing changes. */
  way?: 'edit' | 'replace';
  /** ID of the new signal, when it is replaced. */
  newId?: string;
  /** Why the signal cannot be changed, whatever the values are. */
  closed?: string;
  /** What is wrong with the values, by column. */
  problems?: Problems;
}

/**
 * Works out the change without making it. A signal that is closed or has a problem is left as it is; the caller decides
 * whether the others may still be changed. `project` is the same one when nothing changes.
 */
export function changeSignals(p: Project, edits: ReadonlyMap<string, SignalCells>, { refuseReleased = true } = {}): { project: Project; outcomes: Map<string, SignalOutcome> } {
  const outcomes = new Map<string, SignalOutcome>();
  const inPlace = new Map<string, Signal>();
  const replaced = new Map<string, SignalForm>();
  for (const [id, cells] of edits) {
    const s = signalById(p, id);
    if (!s || s.retiredBy) { outcomes.set(id, { closed: s ? 'It is retired.' : 'It is no longer in this project.' }); continue; }
    const differ = (Object.entries(cells) as [SignalKey, string][]).filter(([k, v]) => !without(s, k) && v.trim() !== stored(s, k));
    outcomes.set(id, {});
    if (!differ.length) continue;
    const form: SignalForm = { ...formOf(s), ...Object.fromEntries(differ.map(([k, v]) => [k, v.trim()])) };
    // The name stays, so no other signal has a say. Without them, this does not go through all signals for each one.
    const problems = changeProblems({ ...p, signals: [s] }, s, form);
    if (Object.keys(problems).length) { outcomes.set(id, { problems }); continue; }
    const next = changed(p, s, form);
    if (same(s, next)) continue;
    // The description is no part of what is fixed, so it is changed where it is.
    if (differ.every(([k]) => k === 'description') || !fixedFor(p, id, form)) { inPlace.set(id, next); outcomes.set(id, { way: 'edit' }); } else replaced.set(id, form);
  }

  const base = inPlace.size ? { ...p, signals: p.signals.map((s) => inPlace.get(s.id) ?? s) } : p;
  const before = recordsBehind(base);
  const close = (id: string, why: string) => { replaced.delete(id); outcomes.set(id, { closed: why }); };
  const released = (r: { name: string; label: string }) => `${r.name} ${r.label} is released and has this signal. Make a new revision of it first.`;
  // A released message names the signal, and cannot name another. Its newest revision counts also where no LRU has it.
  if (refuseReleased && replaced.size) {
    for (const { revisions } of before.definitions) {
      const last = revisions.at(-1)!;
      if (last.state === 'released') for (const id of last.signalIds) if (replaced.has(id)) close(id, released(last));
    }
  }
  let project = replaceSignals(base, replaced);
  while (refuseReleased && replaced.size) {
    const after = recordsBehind(project);
    const held = definitionChanges(before, after).released.flatMap(({ before: r }) => r.signalIds.filter((id) => replaced.has(id)).map((id) => [id, r] as const));
    for (const [id, r] of held) close(id, released(r));
    if (!held.length) {
      const no = releasedChange(before, before, after);
      if (!no) break;
      for (const id of [...replaced.keys()]) close(id, no);
    }
    project = replaceSignals(base, replaced);
  }
  for (const id of replaced.keys()) outcomes.set(id, { way: 'replace', newId: signalById(project, id)!.retiredBy });
  return { project, outcomes };
}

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

/** One needed value for several signals. A released message is no obstacle here: whoever makes the edit is asked about it then. */
export function changeMany(p: Project, ids: string[], key: SharedKey, value: string): ManyChange {
  const { unit } = SHARED.find((x) => x.key === key)!;
  const { project, outcomes } = changeSignals(p, new Map(value.trim() ? ids.map((id) => [id, { [key]: value }]) : []), { refuseReleased: false });
  let problem: string | undefined;
  const rows = ids.flatMap((id): ManyRow[] => {
    const s = signalById(p, id);
    if (!s) return [];
    const row = { id, name: s.name, before: key === 'rateHz' && s.onChange ? 'On change' : s[key] === undefined ? 'Not set' : `${s[key]} ${unit}` };
    if (s.retiredBy) return [{ ...row, why: 'It is retired.' }];
    if (without(s, key)) return [{ ...row, why: 'It is sent on change, so it has no rate.' }];
    if (!value.trim()) { problem = 'Enter a value.'; return [{ ...row, why: 'No value yet.' }]; }
    const { way, newId, problems } = outcomes.get(id)!;
    if (problems) {
      if (problems[key]) problem = problems[key];
      return [{ ...row, why: problems[key] ?? 'Its definition has a problem. Edit it by itself.' }];
    }
    return [way ? { ...row, way, ...(newId ? { newId } : {}) } : { ...row, why: 'It has this value already.' }];
  });
  return problem ? { project: p, rows, problem } : { project, rows };
}

/** What needs a look after such an edit: by replaced signal what was made for the old one, and once what the checks say that they did not say before. */
export function attentionAfter([p, had]: [Project, CheckReport], [after, has]: [Project, CheckReport], ids: string[]): { name: string; lines: string[] }[] {
  const pairs = ids.flatMap((id) => { const old = signalById(p, id), now = signalById(after, signalById(after, id)?.retiredBy ?? ''); return old && now && !old.retiredBy ? [{ old, now }] : []; });
  const none = (r: CheckReport): CheckReport => ({ ...r, findings: [], unassessed: [] });
  const own = pairs.map(({ old, now }) => ({ name: old.name, lines: attentionOf([p, none(had)], [after, none(has)], old, now) }));
  // A problem that was there before is the same one under the new ID.
  const was = new Map(pairs.map(({ old, now }) => [now.id, old.id]));
  const line = (x: { item: string; text: string }) => `${x.item}: ${x.text}`.replace(/ICD-SIG-\d+/g, (id) => was.get(id) ?? id);
  const known = new Set([...had.findings, ...had.unassessed].map(line));
  const accepted = new Set(sortFindings(had, p.dispositions).accepted.map((a) => a.finding.id));
  const lines = [
    ...[...has.findings.filter((f) => f.level !== 'Info'), ...has.unassessed].filter((x) => !known.has(line(x))).map((x) => `${x.item}: ${x.text}`),
    ...sortFindings(has, after.dispositions).stale.filter((s) => accepted.has(s.finding.id)).map((s) => `The accepted warning on ${s.finding.item} opens again.`),
  ];
  return [...own, { name: 'Checks', lines: [...new Set(lines)] }].filter((x) => x.lines.length);
}
