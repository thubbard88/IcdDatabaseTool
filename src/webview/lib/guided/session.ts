import { useSyncExternalStore } from 'react';
import { unedited } from '../savedAs';
import { emptyProject } from '../../../core/model/empty';
import type { Project } from '../../../core/model/types';
import type { ScreenId, Target } from '../../../core/places';
import { NUMBERS } from '../../../core/newNumbers';
import { leaving } from '../openEdits';
import { navigate, type Route } from '../router';
import { usedIds } from '../../../core/usedIds';
import type { StagedEdit } from '../../../core/hardware';
import type { Confirmed, Step } from './steps';

/**
 * The drafts being worked on, one for each guided workflow. They are held
 * outside the project and outside any screen, so following a finding elsewhere
 * and coming back keeps them, and nothing in them can become an Undo step or an
 * unsaved change.
 *
 * A workflow that needs something that does not exist can open another one for
 * it. That one works on the project with what the first has staged, and hands
 * back what it made: an ID and the edits that make it. They are staged in the
 * first draft, so all of it is still one edit, or none.
 */

export interface Place {
  opening: object;
  folder?: string;
}

export interface Origin {
  screen: ScreenId;
  param?: string;
  /** The exact record that was open there. */
  target?: Target;
}

/** The draft that asked for something, by the key of its workflow, and what it called it there. */
export interface Caller {
  key: string;
  ask: string;
}

/** What a workflow hands back to the draft that asked for it. */
export interface Made {
  /** What other records refer to it by. */
  id: string;
  edits: StagedEdit[];
}

export interface Session<D, S extends number, H = undefined> extends Place {
  draft: D;
  /** The draft as it was opened, to tell whether anything would be lost. */
  initial: D;
  /** What everything in the draft was checked against: the working copy, with what the caller has staged. */
  base: Project;
  /** The working copy at that moment. */
  seen: Project;
  step: S;
  confirmed: Confirmed<S>;
  origin: Origin;
  caller?: Caller;
  /** Verdict.evidence as it stood when the open errors were accepted. */
  accepted?: string;
  /** Set once applied: the project it made. Undo makes the draft current again. */
  applied?: { project: Project; id: string };
  /** What a recheck against a changed project had to alter. */
  notes: string[];
  /** Asked for while another draft was open. Gone once somebody goes on with this one. */
  asked?: Start<H>;
  /** What this draft was started with. */
  how?: H;
  /** A form inside the step that is open. It closes when another step is opened. */
  setup?: unknown;
}

/** How a draft is started. */
export interface Start<H> {
  origin: Origin;
  /** What it starts with. */
  how?: H;
  caller?: Caller;
}

/** What one workflow has to say about itself. */
export interface Rules<D, S extends number, H> {
  key: string;
  /** Its address, below a screen. Nothing on that screen may be called this. */
  at: { screen: ScreenId; param: string };
  /** "signal" */
  noun: string;
  /** "Adding a signal" */
  doing: string;
  steps: Step<S>[];
  /** The steps this draft goes through, where it does not need them all. The first and the last always count. */
  stepsOf?: (d: D) => Step<S>[];
  start: (p: Project, how?: H) => D;
  /** The record it makes, and what it is called so far. */
  idOf: (d: D) => string;
  nameOf: (base: Project, d: D) => string | undefined;
  /** Whether what was applied is still in the project. */
  isIn: (live: Project, d: D) => boolean;
  confirm: (base: Project, d: D, step: S, so: Confirmed<S>) => Confirmed<S>;
  /** Moves the draft to another version of the project. What was entered stays. */
  rebase: (p: Project, d: D) => { draft: D; notes: string[] };
  /** What is filled in when a step is opened. */
  enter?: (base: Project, d: D, step: S) => D;
  /** The project with what the draft has staged so far, for a workflow it calls. */
  staged?: (base: Project, d: D) => Project;
  /** Takes what a workflow it called has made for it. */
  take?: (d: D, ask: string, made: Made) => D;
  /** Fills in what a draft kept by an earlier version lacks. */
  mend?: (d: D) => void;
  /** Where the project has moved on and the workflow can go on with that at once: what is said on the other screens, and on the button there. `resume` does it. */
  onward?: (live: Project, d: D) => { says: string; label: string } | undefined;
  resume?: (live: Project, at: Place) => void;
  /** Whether what the draft is for was done in another way since, so that it goes. `base` is absent for one that was kept while the workbench was closed. */
  over?: (live: Project, s: { draft: D; initial: D; base?: Project }) => boolean;
  /** Goes through every step, so that a draft the screens could not show fails here instead. */
  probe: (base: Project, d: D, so: Confirmed<S>) => void;
}

type Sessions = Record<string, unknown>;
let sessions: Sessions = {};
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => { listeners.add(l); return () => void listeners.delete(l); };
const put = (key: string, next: unknown) => {
  const { [key]: _was, ...rest } = sessions;
  sessions = next ? { ...rest, [key]: next } : rest;
  listeners.forEach((l) => l());
};
/** A new object whenever any draft changes. */
export const useDrafts = () => useSyncExternalStore(subscribe, () => sessions);

/** `X` is what a workflow keeps besides; the keys in `keep` also outlive closing the workbench. */
export function createGuide<D, S extends number, H = undefined, X extends object = object>(rules: Rules<D, S, H>, keep: (keyof X & string)[] = []) {
  type Mine = Session<D, S, H> & Partial<X>;
  const { key } = rules;
  const current = () => sessions[key] as Mine | undefined;
  const set = (next: Mine | undefined) => put(key, next);
  const patch = (part: Partial<Mine>) => { const s = current(); if (s) set({ ...s, ...part }); };
  const entered = (s: Mine, step: S) => rules.enter?.(s.base, s.draft, step) ?? s.draft;

  const isModified = (s: Mine) => JSON.stringify(s.draft) !== JSON.stringify(s.initial);
  /** Applied, and not undone since: neither by Undo, nor by giving up every unsaved edit. */
  const isApplied = (s: Mine, live: Project) => !!s.applied && live !== s.seen && rules.isIn(live, s.draft);
  const isStale = (s: Mine, live: Project, at: Place) => !isApplied(s, live) && (s.seen !== live || s.opening !== at.opening);

  const extras = (from: object): Partial<X> => Object.fromEntries(keep.map((k) => [k, (from as Record<string, unknown>)[k]])) as Partial<X>;
  const begin = (live: Project, at: Place, { origin, how, caller }: Start<H>, extra: Partial<X> = {}) => {
    waitsFor(key)?.end();
    const base = baseFor(caller, live);
    const draft = rules.start(base, how);
    set({ opening: at.opening, folder: at.folder, draft, initial: draft, base, seen: live, step: rules.steps[0].id, confirmed: {}, origin, ...(how === undefined ? {} : { how }), ...(caller ? { caller } : {}), notes: [], ...extra } as unknown as Mine);
  };
  const stepsOf = (d: D) => rules.stepsOf?.(d) ?? rules.steps;
  const guide = {
    rules, stepsOf, current, patch, isModified, isApplied, isStale, extras,
    use: () => useSyncExternalStore(subscribe, current),
    open: begin,
    /** From a button that starts the workflow. A draft with something in it is never replaced unasked. */
    start(live: Project, at: Place, how: Start<H>, extra: Partial<X> = {}): void {
      leaving(() => {
        const s = current();
        // Asked for what the draft is about already, there is nothing to say: it is shown.
        const same = how.how !== undefined && JSON.stringify(how.how) === JSON.stringify(s?.how) && how.caller?.key === s?.caller?.key && how.caller?.ask === s?.caller?.ask;
        if (s && !isApplied(s, live) && isModified(s)) patch({ asked: same ? undefined : how } as Partial<Mine>);
        else begin(live, at, how, extra);
        navigate(rules.at.screen, rules.at.param);
      });
    },
    edit: (change: (d: D) => D) => { const s = current(); if (s) set({ ...s, draft: change(s.draft), asked: undefined }); },
    /** What was being made for this draft goes with it: it rests on what the draft had staged. */
    end(): void { waitsFor(key)?.end(); set(undefined); },
    /** Marks a step as finished and opens another. */
    finish(step: S, next: S): void {
      const s = current();
      if (s) set({ ...s, confirmed: rules.confirm(s.base, s.draft, step, s.confirmed), step: next, setup: undefined, asked: undefined, draft: entered(s, next) });
    },
    go: (step: S) => { const s = current(); if (s) set({ ...s, step, setup: undefined, asked: undefined, draft: entered(s, step) }); },
    /** Checks the draft against the project as it is now. Never against another folder. */
    recheck(live: Project, at: Place): void {
      const s = current();
      if (!s || isElsewhere(s, at)) return;
      const base = baseFor(s.caller, live);
      const { draft, notes } = rules.rebase(base, s.draft);
      set({ ...s, draft, notes, base, seen: live, opening: at.opening, accepted: undefined, applied: undefined });
    },
    /** A save is no edit: the draft that was checked against what was saved is checked still. */
    followSave(live: Project): void {
      const s = current();
      if (s && !s.applied && s.seen !== live && unedited(s.seen, live)) set({ ...s, seen: live, base: baseFor(s.caller, live) });
    },
    markApplied: (project: Project) => { const s = current(); if (s) set({ ...s, applied: { project, id: rules.idOf(s.draft) } }); },

    /** What has to be kept so that closing the workbench does not lose the draft. */
    kept(s: Mine): object {
      const { folder, draft, initial, step, confirmed, origin, caller } = s;
      return { folder, draft, initial, step, confirmed, origin, ...(caller ? { caller } : {}), ...extras(s) };
    },
    /**
     * Opens a kept draft again. Nothing it was checked against is kept with it: it is checked against the project as it is
     * now, or, when it was started in another folder, held back until that one is open. False when it cannot be read, for
     * example because another version of the workbench wrote it.
     */
    restore(kept: object, live: Project, at: Place): boolean {
      // Something was started since. It is never replaced unasked.
      const now = current();
      if (now && isModified(now)) return true;
      try {
        const k = kept as Mine;
        for (const d of [k.draft, k.initial]) rules.mend?.(d);
        const caller = k.caller && sessions[k.caller.key] ? k.caller : undefined;
        const here = k.folder === at.folder;
        const base = here ? baseFor(caller, live) : emptyProject();
        if (here && rules.over?.(live, { draft: k.draft, initial: k.initial })) return true;
        const { draft, notes } = here ? rules.rebase(base, k.draft) : { draft: k.draft, notes: [] };
        const next = {
          ...(here ? at : { opening: {}, folder: k.folder }), draft, initial: k.initial, base, seen: here ? live : base, step: k.step, confirmed: k.confirmed, origin: k.origin,
          ...(caller ? { caller } : {}), ...extras(k), notes: ['This draft was kept while the workbench was closed.', ...notes],
        } as unknown as Mine;
        rules.probe(base, draft, next.confirmed);
        // A draft that asked for something may have nothing in it itself.
        if (!next.origin.screen || !stepsOf(draft).some((x) => x.id === next.step)) return false;
        set(next);
        return true;
      } catch {
        return false;
      }
    },
  };
  guides.set(key, guide as unknown as AnyGuide);
  return guide;
}

export type AnyGuide = Guide<any, any, any, any>;
export type Guide<D, S extends number, H = undefined, X extends object = object> = ReturnType<typeof createGuide<D, S, H, X>>;
const guides = new Map<string, AnyGuide>();
/** The workflow at an address, if there is one. */
export const guideAt = (r: Route): AnyGuide | undefined => [...guides.values()].find((g) => g.rules.at.screen === r.screen && g.rules.at.param === r.param);

/** Another data folder is open. Without a name there is no telling, so an unnamed one never counts as the same. */
export const isElsewhere = (s: Place, at: Place) => s.opening !== at.opening && (!s.folder || s.folder !== at.folder);

/** The working copy, with what the caller has staged and its own caller before it. */
function baseFor(caller: Caller | undefined, live: Project): Project {
  const guide = caller && guides.get(caller.key);
  const s = guide?.current();
  if (!guide || !s) return live;
  const base = baseFor(s.caller, live);
  return guide.rules.staged?.(base, s.draft) ?? base;
}

export const callerOf = (s: { caller?: Caller }): AnyGuide | undefined => {
  const guide = s.caller && guides.get(s.caller.key);
  return guide?.current() ? guide : undefined;
};
/** The workflow that a draft waits for, because it asked for something there. */
export const waitsFor = (key: string): AnyGuide | undefined => [...guides.values()].find((g) => g.current()?.caller?.key === key);

/** Whether a draft is being made, directly or not, for one of another workflow. That one cannot be asked again: it has a draft open. */
export function isFor(key: string, other: string): boolean {
  const s = guides.get(key)?.current();
  const caller = s && callerOf(s);
  return !!caller && (caller.rules.key === other || isFor(caller.rules.key, other));
}

/** Stages what was made in the draft that asked for it, and goes back there. */
export function handBack(from: AnyGuide, made: Made): void {
  const s = from.current();
  const to = s && callerOf(s);
  if (!to) return;
  to.edit((d) => to.rules.take?.(d, s.caller!.ask, made) ?? d);
  from.end();
  navigate(to.rules.at.screen, to.rules.at.param);
}

/** Another project takes the place of this one: a draft that was applied to it is finished, and is not one of the next. */
export function endApplied(live: Project): void {
  for (const g of guides.values()) { const s = g.current(); if (s && g.isApplied(s, live)) g.end(); }
}

/** The project that drafts were started in, which had no folder, has one now. */
export function placeDrafts(at: Place): void {
  for (const g of guides.values()) { const s = g.current(); if (s && s.opening === at.opening && !s.folder) g.patch({ folder: at.folder }); }
}

/** Every open draft that would be lost: those with something in them, not applied, and those waiting for one. */
export function openGuides(live: Project): AnyGuide[] {
  const open = new Set<AnyGuide>();
  for (const g of guides.values()) {
    const s = g.current();
    if (!s || !g.isModified(s) || g.isApplied(s, live)) continue;
    for (let at: AnyGuide | undefined = g; at; at = callerOf(at.current()!)) open.add(at);
  }
  return [...guides.values()].filter((g) => open.has(g));
}

/** The first workflow there was. Its draft alone is kept as it always was, so that an earlier version can still read it. */
const FIRST = 'add-signal';

/** What to keep while the workbench is closed. Undefined when there is nothing to lose. */
export function keptText(live: Project): string | undefined {
  const open = openGuides(live);
  if (!open.length) return undefined;
  // IDs that a step shows without having written them down, such as that of a signal that takes over from another.
  const offered = NUMBERS.offered(usedIds(live));
  const more = Object.keys(offered).length ? { offered } : {};
  if (open.length === 1 && open[0].rules.key === FIRST) return JSON.stringify({ ...open[0].kept(open[0].current()!), ...more });
  return JSON.stringify({ ...more, drafts: Object.fromEntries(open.map((g) => [g.rules.key, g.kept(g.current()!)])) });
}

/** Workflows that are no more, by what their draft was of. One kept by an earlier version is named by that. */
const GONE: Record<string, string> = { 'send-definition': 'message' };

/** Opens what was kept again, and says what could not be read: "signal". */
export function restoreDrafts(text: string, live: Project, at: Place): string[] {
  let drafts: Record<string, { caller?: Caller }>;
  try {
    const kept = JSON.parse(text) as { caller?: Caller; drafts?: typeof drafts; offered?: unknown };
    NUMBERS.offer(kept.offered);
    drafts = kept.drafts ?? { [FIRST]: kept };
  } catch {
    return [guides.get(FIRST)!.rules.noun];
  }
  const failed: string[] = [];
  const done = new Set<string>();
  // One that was asked for by another draft needs that one first.
  const restore = (key: string) => {
    if (done.has(key) || !drafts[key]) return;
    done.add(key);
    const caller = drafts[key].caller?.key;
    if (caller) restore(caller);
    const guide = guides.get(key);
    if (!guide?.restore(drafts[key], live, at)) failed.push(guide?.rules.noun ?? GONE[key] ?? 'record');
  };
  Object.keys(drafts).forEach(restore);
  return failed;
}
