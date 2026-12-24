import { screenLabel } from './dispositions';
import { frameName } from './frames';
import { guideAt } from './guided';
import type { Route, Target } from './router';
import type { ScreenId } from './checks';
import { busByName, deviceById, messageById, signalById } from './routing';
import type { Project } from '../model/types';

/**
 * What is selected on a screen, read from its address and nowhere else. A
 * screen with a list names the record in the target of its own address, so a
 * link, Back, a reload and a click in the list all select in the same way.
 * See docs/design/inspector.md.
 */
export interface Selected {
  kind: 'signal';
  /** Permanent ID. */
  id: string;
  /** Which way to the record is looked at: message, realization, frame and receiver. */
  path: Target;
}

/** The screens that have the properties panel, and what their address selects. */
const SELECTS: Partial<Record<ScreenId, (r: Route) => Selected | undefined>> = {
  signals: ({ param, target: { signal, ...path } = {} }) => (param === undefined && signal ? { kind: 'signal', id: signal, path } : undefined),
};

export const selectedOn = (r: Route): Selected | undefined => SELECTS[r.screen]?.(r);
export const keyOf = (s: Pick<Selected, 'kind' | 'id'>) => `${s.kind}:${s.id}`;

/** What a record is called, or its ID once it is gone. */
export const nameOf = (p: Project, s: Pick<Selected, 'kind' | 'id'>) => signalById(p, s.id)?.name ?? s.id;

/** Screens that are a list while their address names no record, and what the list is called. */
export const LISTS: Partial<Record<ScreenId, string>> = { signals: 'Signal catalogue', devices: 'Device catalogue' };

export interface Crumb {
  label: string;
  /** The list to go up to. */
  up?: ScreenId;
}

/** Where a place is, from the screen down to the receiver. What is gone is named by its ID and never by another record. */
export function crumbsOf(p: Project, r: Route): Crumb[] {
  const t = r.target ?? {};
  const list = LISTS[r.screen];
  const out: Crumb[] = [{ label: list ?? screenLabel(r.screen), ...(list && r.param !== undefined ? { up: r.screen } : {}) }];
  const record = (id: string) => signalById(p, id)?.name ?? messageById(p, id)?.name ?? deviceById(p, id)?.id ?? busByName(p, id)?.name;
  const guide = guideAt(r);
  if (guide) out.push({ label: `New ${guide.rules.noun}` });
  else if (r.param !== undefined) {
    const [head, signal] = r.param.split('~');
    out.push({ label: record(head) ?? head });
    if (signal) out.push({ label: record(signal) ?? signal });
  }
  if (t.signal && t.signal !== r.param) out.push({ label: record(t.signal) ?? `${t.signal}, not in the project` });
  const home = p.realizations.find((x) => (t.realization ? x.id === t.realization : x.frames.some((f) => f.id === t.frame)));
  if (home) {
    const message = home.messageId === r.param ? undefined : messageById(p, home.messageId)?.name;
    const frame = home.frames.find((f) => f.id === t.frame);
    out.push({ label: [[message, home.bus].filter(Boolean).join(' on '), frame && frameName(busByName(p, home.bus), frame)].filter(Boolean).join(', ') });
  } else if (t.realization ?? t.frame) out.push({ label: `${t.realization ?? t.frame}, not in the project` });
  if (t.receiver) out.push({ label: `to ${t.receiver}` });
  return out;
}
export const placeText = (p: Project, r: Route) => crumbsOf(p, r).map((c) => c.label).join(' › ');
