import { bindingEffect } from '../../../core/bindings/follow';
import type { Project } from '../../../core/model/types';
import { namesFrom } from '../../../core/changeLines';
import { compareDesigns, type ChangedItem } from '../../../core/changes';
import type { CheckReport, Finding, Unassessed } from '../../../core/checks';
import type { NameOf } from '../../../core/fieldWords';
import { checksOf } from '../../../core/shared';
import type { LeftOut } from '../../../core/subscribeGuard';
import { messageText } from '../../../core/sources';
import { missingParts } from '../../../core/targets';

/** What a draft would do to the findings of the project, for the review at the end of a guided workflow. */

export interface Followup<S extends number> {
  finding: Finding;
  /** Step of the draft where it is mended. */
  step?: S;
  /** The first record it is about that is in the project now, and so can be opened. */
  target?: Finding['targets'][number];
  /** The error the project had already about the same message and LRU, when this only restates it. */
  was?: Finding;
}

export interface Effect<S extends number> {
  items: ChangedItem[];
  /** What the IDs in the values of the items are called. */
  nameOf: NameOf;
  added: Followup<S>[];
  resolved: Finding[];
  /** Findings the project had already, that this does not change. */
  existing: number;
  unassessed: Unassessed[];
  /** What it does to signal bindings. */
  bindings: string[];
  /** Subscriptions it does not make, because the message is not defined. */
  left?: LeftOut[];
  /** Set when errors are left that someone has to accept knowingly. */
  evidence?: string;
}

/** A route keeps its subject when the reason it does not work changes, for example from not wired to not assigned. */
export const routeSubject = (f: Finding) => (f.rule.startsWith('routing-') ? f.id.slice(f.rule.length + 1) : undefined);

const gapOf = (u: Unassessed) => u.gap ?? `${u.about ?? u.item}|${u.text}`;
/**
 * What is not judged now, but was judged or absent before. One that was open already is not new because its text now lists or counts the
 * signal being added too, or gives another figure. It is when any other signal joins it.
 */
export function newlyOpen(was: Unassessed[], now: Unassessed[], adding: string | undefined): Unassessed[] {
  const had = new Map<string, Set<string>>();
  for (const u of was) had.set(gapOf(u), new Set([...(had.get(gapOf(u)) ?? []), ...(u.covers ?? [])]));
  return now.filter((u) => {
    const before = had.get(gapOf(u));
    return !before || u.covers?.some((x) => x !== adding && !before.has(x));
  });
}

/** What an edit does to all that Checks shows. */
export interface Outcome {
  /** New, or of another level. */
  comes: Finding[];
  /** There before as well, about the same, and with other words or figures now. */
  other: Finding[];
  /** How many there were before that read as they did. */
  stays: number;
  goes: Finding[];
  /** Not judged any more, or for another reason. */
  open: Unassessed[];
}
const LEVELS = ['Error', 'Warning', 'Info'];
/** A finding that reads as it did is not new, also when what it rests on has changed. One that is there in other words has not gone. `called` is `calledNow`. */
export function outcomeOf(was: CheckReport, now: CheckReport, called = (text: string) => text): Outcome {
  const key = (f: Finding, text = f.text) => JSON.stringify([f.id, f.level, text]);
  const [had, left] = [new Set(was.findings.flatMap((f) => [key(f), key(f, called(f.text))])), new Set(now.findings.map((f) => f.id))];
  const before = new Set(was.findings.map((f) => key(f, '')));
  const differs = now.findings.filter((f) => !had.has(key(f))).sort((a, b) => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level));
  return {
    comes: differs.filter((f) => !before.has(key(f, ''))), other: differs.filter((f) => before.has(key(f, ''))), stays: now.findings.length - differs.length,
    goes: was.findings.filter((f) => !left.has(f.id)), open: newlyOpen(was.unassessed, now.unassessed, undefined),
  };
}

/**
 * How a finding of before reads now, where nothing but what a message is called differs: once a second LRU sends it, its
 * name says from which. Such a finding is the same one.
 */
export function calledNow(base: Project, candidate: Project): (text: string) => string {
  const now = new Map(candidate.messages.map((m) => [m.id, m]));
  const renamed = base.messages.flatMap((m) => {
    const [was, is] = [messageText(base, m), now.has(m.id) ? messageText(candidate, now.get(m.id)!) : undefined];
    return is === undefined || is === was ? [] : [[new RegExp(`(?<![\\w-])${was.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`, 'g'), is] as const];
  });
  return (text) => renamed.reduce((x, [was, is]) => x.replace(was, () => is), text);
}

/** A project without a list, such as LRU types, has an empty one, so that its first record shows as added and by name. */
const withLists = (base: Project, like: Project): Project =>
  ({ ...Object.fromEntries(Object.entries(like).filter(([, v]) => Array.isArray(v)).map(([k]) => [k, []])), ...base });

/** `adding` is the name of a signal being added. */
export function effectOf<S extends number>(base: Project, candidate: Project, stepOf: (f: Finding) => S | undefined, adding?: string): Effect<S> {
  const [was, now] = [checksOf(base), checksOf(candidate)];
  const known = new Map(was.findings.map((f) => [f.id, f.evidence]));
  const left = new Set(now.findings.map((f) => f.id));
  const called = calledNow(base, candidate);
  const same = (f: Finding) => { const had = known.get(f.id); return had !== undefined && (had === f.evidence || called(had) === f.evidence); };
  const added = now.findings.filter((f) => !same(f)).map((finding): Followup<S> => ({
    finding, step: stepOf(finding),
    target: finding.targets.find((t) => (t.param || t.target) && !missingParts(base, t).length),
    was: routeSubject(finding) ? was.findings.find((f) => f.level === 'Error' && routeSubject(f) === routeSubject(finding)) : undefined,
  }));
  const errors = added.filter((x) => x.finding.level === 'Error' && !x.was);
  return {
    items: compareDesigns(withLists(base, candidate), candidate), nameOf: namesFrom(base, candidate), added,
    resolved: was.findings.filter((f) => !left.has(f.id) && !added.some((x) => x.was === f)),
    existing: now.findings.length - added.length,
    unassessed: newlyOpen(was.unassessed, now.unassessed, adding),
    bindings: bindingEffect(base, candidate),
    ...(errors.length ? { evidence: JSON.stringify(errors.map((x) => [x.finding.id, x.finding.evidence])) } : {}),
  };
}
