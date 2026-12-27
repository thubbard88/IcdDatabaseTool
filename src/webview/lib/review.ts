import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { useProject } from '../model/store';
import type { Project } from '../../core/model/types';
import type { Finding } from '../../core/checks';
import type { Sorted } from '../../core/dispositions';
import { href, keepView, useKept, viewOf } from './router';
import type { Target, Place } from '../../core/places';
import { messageById } from '../../core/routing';
import { missingParts, type MissingPart } from '../../core/targets';

/**
 * Where a reviewer is in the list of findings, kept while they are on another
 * screen. It lives here and not in the project: it is never saved and never an
 * Undo step.
 */

export type Filter = 'all' | Finding['level'];

/** The finding a link was followed from, as it was at that moment. */
export interface Opened {
  finding: string;
  item: string;
  place?: Place;
  /** What the link was called, when the finding had several. */
  label?: string;
  /** Findings listed at the time, in order, to find the next one from. */
  order: string[];
}

export interface ReviewContext {
  filter: Filter;
  /** The message in context, and whether the list is narrowed to it. */
  message?: string;
  narrowed: boolean;
  selected?: string;
  /** Scroll position of the page and of the list. */
  pageY: number;
  listY: number;
  /** `data-review` of the element to focus on return. */
  focus?: string;
  opened?: Opened;
  /** Finding ID to the evidence it had when someone followed it and came back. Says "looked at", never "accepted". */
  reviewed: Record<string, string>;
}

const START: ReviewContext = { filter: 'all', narrowed: false, pageY: 0, listY: 0, reviewed: {} };

/** The opening of a data folder that `context` belongs to. For any other, the review starts afresh. */
let owner: object | undefined;
let context = START;
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/** What the list is narrowed to, which the history keeps for each place in it. */
type Look = Pick<ReviewContext, 'filter' | 'message' | 'narrowed'>;
const LOOK = 'checks/look';

export function useReview(): [ReviewContext, (change: Partial<ReviewContext>) => void] {
  const { opening } = useProject();
  const held = useSyncExternalStore(subscribe, () => (owner === opening ? context : START));
  const look = useKept<Look>(LOOK);
  const review = useMemo(() => ({ ...held, ...look }), [held, look]);
  const change = useCallback((next: Partial<ReviewContext>) => {
    context = { ...(owner === opening ? context : START), ...viewOf<Look>(LOOK), ...next };
    owner = opening;
    const { filter, message, narrowed } = context;
    if ('filter' in next || 'message' in next || 'narrowed' in next) keepView(LOOK, { filter, message, narrowed });
    listeners.forEach((l) => l());
  }, [opening]);
  return [review, change];
}

/**
 * For a link to the list that names a message. A finding followed some time ago
 * would otherwise take the list back to itself. The one this screen was opened
 * from is kept, since going to the list is then the way back to it.
 */
export function useForgetOther(): (finding: string | undefined) => void {
  const [review, change] = useReview();
  return (finding) => {
    if (review.opened && review.opened.finding !== finding) change({ opened: undefined });
  };
}

/** Messages a finding is directly about, from its targets. A bus or a device alone is about none. */
export function messagesOf(p: Project, f: Finding): string[] {
  return [...new Set(f.targets.flatMap((t) => {
    const r = p.realizations.find((x) => x.id === t.target?.realization);
    if (r) return [r.messageId];
    return (t.screen === 'messages' || t.screen === 'routing') && t.param && messageById(p, t.param) ? [t.param] : [];
  }))];
}

/** The parts of an address that every place to look at agrees on. */
export function commonTarget(f: Finding | undefined): Target {
  const [first, ...rest] = f?.targets.map((t) => t.target ?? {}) ?? [];
  if (!first) return {};
  return Object.fromEntries(Object.entries(first).filter(([k, v]) => rest.every((t) => t[k as keyof Target] === v)));
}

const samePlace = (a: Place, b: Place) => href(a.screen, a.param, { ...a.target, finding: undefined }) === href(b.screen, b.param, { ...b.target, finding: undefined });

/** What became of a finding someone went to look at. */
export interface Outcome {
  /** `removed`: no longer reported, but because its record was deleted rather than put right. */
  kind: 'open' | 'accepted' | 'resolved' | 'removed';
  finding?: Finding;
  /** Parts of the followed link that are gone. */
  missing: MissingPart[];
  /** Still open, but the case that was followed is no longer one of those that fail. */
  caseFixed: boolean;
}

export function outcomeOf(p: Project, sorted: Sorted, id: string, place?: Place): Outcome {
  const missing = place ? missingParts(p, place) : [];
  const finding = sorted.open.find((f) => f.id === id);
  if (finding) return { kind: 'open', finding, missing, caseFixed: !!place && !missing.length && !finding.targets.some((t) => samePlace(t, place)) };
  const accepted = sorted.accepted.find((a) => a.finding.id === id)?.finding;
  if (accepted) return { kind: 'accepted', finding: accepted, missing, caseFixed: false };
  return { kind: missing.some((x) => x.deleted) ? 'removed' : 'resolved', missing, caseFixed: false };
}

/** The finding to go on with: the next one down that is still listed, else the nearest above, else the first. */
export function nextAfter(order: string[], id: string, listed: string[]): string | undefined {
  const at = order.indexOf(id);
  const here = new Set(listed);
  return order.slice(at + 1).find((x) => here.has(x)) ?? order.slice(0, Math.max(at, 0)).reverse().find((x) => here.has(x)) ?? listed[0];
}
