import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { unedited } from '../../lib/savedAs';
import type { HelpPage } from '../../lib/help';
import { HowTo } from '../HowTo';
import { callerOf, handBack, isElsewhere, useDrafts, waitsFor, type AnyGuide, type Guide, type Made, type Session, type Start } from '../../lib/guided/session';
import type { Act } from '../../../core/lasting';
import { lastStep, type Applied, type Problem, type StepState, type Verdict } from '../../lib/guided/steps';
import { navigate } from '../../lib/router';
import type { Target } from '../../../core/places';
import { list } from '../../../core/routing';
import { useProject } from '../../model/store';
import { Page, Panel } from '../ui';
import { controlId, focusFirst } from './fields';
import { useSharedChange } from './SharedChange';
import { Editing, useNoRelease, useReadOnly } from '../readOnly/Editing';
import './guided.css';

/** The frame around every guided workflow: its steps, its messages and the bar at the bottom. What a step asks is up to the workflow. */

/** Leaves a draft, for the one that asked for it or else for the screen it was started from. */
export function leave(guide: AnyGuide): void {
  const s = guide.current();
  if (!s) return;
  const to = callerOf(s);
  guide.end();
  if (to) navigate(to.rules.at.screen, to.rules.at.param);
  else navigate(s.origin.screen, s.origin.param, s.origin.target);
}

const draftName = (g: AnyGuide) => { const s = g.current(); return s && (g.rules.nameOf(s.base, s.draft) as string | undefined); };

/** The page of a workflow: its draft, or why it cannot be worked on. `first` is how it starts when it is opened by its address, and `target` what that address asks for. */
export function Guided<D, S extends number, H, X extends object>({ guide: own, first, target, done, free, children }: { guide: Guide<D, S, H, X>; first: Start<H>; target?: Target; done: ReactNode; /** Not off without the right to edit: the workflow changes nothing that way. */ free?: boolean; children: ReactNode }) {
  const guide = own as unknown as AnyGuide;
  const { project, opening, source } = useProject();
  const s = guide.use();
  const place = { opening, folder: source.folder };
  // Reached by its address, with no draft yet.
  useEffect(() => { if (!s) guide.open(project, { opening, folder: source.folder }, first); }, [s, guide, project, opening, source.folder]);
  // Asked for from the Command Palette. What is not finished is gone on with; what is, or was never begun, makes room.
  useEffect(() => {
    if (target?.show === 'new' && s && !waitsFor(guide.rules.key) && !callerOf(s) && (guide.isApplied(s, project) || (!guide.isModified(s) && guide.isStale(s, project, place)))) guide.open(project, place, first);
    // Only when the link arrives, or what was added could never be seen to be there.
  }, [target]);
  // The one it waits for can be given up.
  useDrafts();
  const waits = waitsFor(guide.rules.key);
  // A draft that was applied is finished. Its page stays to say what was made and to take it back, and it goes with the page,
  // whichever way that is left: kept, it would be announced again wherever what it made is not.
  const finished = useRef<object | undefined>(undefined);
  finished.current = s && guide.isApplied(s, project) ? s : undefined;
  useEffect(() => () => { if (finished.current && guide.current() === finished.current) guide.end(); }, [guide]);
  const body = !s ? <p className="muted">Opening a draft…</p>
    : guide.isApplied(s, project) ? done
      : isElsewhere(s, place) ? <Elsewhere guide={guide} />
        : waits ? <Waiting guide={guide} for={waits} />
          : free ? <Free.Provider value>{children}</Free.Provider>
          : <>{source.readOnly && <p className="callout warn">{source.readOnly} What you entered stays here.</p>}{children}</>;
  return <Page><div className="as">{body}</div></Page>;
}

const Free = createContext(false);
/** What a draft would change the project with. Off and not taken away without the right to edit: what is typed in a form of a step is held by the form alone. The way back and out is never in it. */
const Changing = ({ children }: { children: ReactNode }) => (useContext(Free) ? <>{children}</> : <Editing>{children}</Editing>);

/** The draft was made for a folder that is not open now. Nothing in it may reach this one. */
function Elsewhere({ guide }: { guide: AnyGuide }) {
  const s = guide.current()!;
  return (
    <Panel title="This draft belongs to another data folder">
      <p>{draftName(guide) || 'The draft'} was started in {s.folder ?? 'a project that is no longer open'}. It cannot be applied here. Open that folder again to go on with it.</p>
      <div className="row as-gap"><button type="button" className="btn danger" onClick={() => { guide.end(); navigate(guide.rules.at.screen); }}>Discard draft</button></div>
    </Panel>
  );
}

/** The draft asked for something that is being made now. */
function Waiting({ guide, for: other }: { guide: AnyGuide; for: AnyGuide }) {
  return (
    <Panel title={`This draft waits for the ${other.rules.noun}`}>
      <p>You are defining the {other.rules.noun}{draftName(other) ? ` ${draftName(other)}` : ''} for {draftName(guide) || `this ${guide.rules.noun}`}. Finish it, or give it up. What you entered here is kept.</p>
      <div className="row as-gap">
        <button type="button" className="btn primary" onClick={() => navigate(other.rules.at.screen, other.rules.at.param)}>Go to the {other.rules.noun}</button>
        <button type="button" className="btn danger" onClick={() => other.end()}>Give the {other.rules.noun} up</button>
      </div>
    </Panel>
  );
}

/** The one thing said above a step about how the project has moved on. `covers`: the fields of the problems that say the same. */
export interface Notice { text: ReactNode; covers: string[]; /** What the button does. `field` is that of the problem it settles. */ act?: { label: string; field: string; go: () => void } }

interface FrameProps<D, S extends number, H, X extends object> {
  guide: Guide<D, S, H, X>;
  states: Record<S, StepState>;
  problems: Partial<Record<S, Problem[]>>;
  head: Record<S, [title: string, lede: string]>;
  /** Only at the last step. */
  review?: Verdict<S>;
  /** Works the change out once more from the project as it is. */
  apply: (live: Parameters<Guide<D, S, H, X>['isApplied']>[1]) => Applied;
  /** What it hands back, when another draft asked for it. */
  made: () => Made;
  /** A form that is open inside the step, with its own heading. */
  setup?: [title: string, lede: string];
  /** The how-to page of this workflow, linked under the title of each step. */
  howTo?: HelpPage;
  /** The step has a better way to go on, with a main button of its own. Then this is on the button that goes on here. */
  instead?: string;
  /** What the project has become meanwhile, where the workflow follows it by itself. It takes the place of the question whether to check the draft again. */
  notice?: Notice;
  /** On the button that ends it, and what is said beside it, where applying does more than edit the working copy. */
  applyLabel?: string;
  /** What applying does when it is stored at once, and not an edit. */
  act?: Act;
  /** Where the server of a governed project does it at once, in place of a save. `send` gives why it was not asked. */
  server?: { why?: string; send: (done: (how: { ok: true } | { ok: false; why: string }) => void) => string | undefined };
  promise?: string;
  /** "and everything staged in it", said when the draft is given up. */
  besides?: string;
  /** `tries` counts the times someone tried to go on and could not, for a step that shows one part at a time. */
  children: (shown: Problem[], go: (to: S) => void, tries: number) => ReactNode;
}

export function Frame<D, S extends number, H, X extends object>({ guide, states, problems, head: heads, review, apply, made, setup, applyLabel = 'Apply to working copy', act, server, promise, besides, howTo, instead, notice, children }: FrameProps<D, S, H, X>) {
  const { project, take, settle, current, saving, opening, source } = useProject();
  const any = guide as unknown as AnyGuide;
  const { rules } = guide;
  const s = guide.use() as Session<D, S, H>;
  const { base, draft, step } = s;
  const steps = guide.stepsOf(draft);
  const place = { opening, folder: source.folder };
  useLayoutEffect(() => guide.followSave(project), [guide, project]);
  const stale = any.isStale(s, project, place) && !unedited(s.seen, project);
  const noRelease = useNoRelease();
  const held = server ? server.why : act === 'release' ? noRelease : undefined;
  const last = lastStep(steps);
  const before = steps[steps.length - 2].id;
  const caller = callerOf(s);
  const [tried, setTried] = useState<S>();
  const [tries, setTries] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const [refused, setRefused] = useState<string>();
  const applying = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const name = rules.nameOf(base, draft);

  // A new step starts at its heading, for the keyboard and for a screen reader.
  useEffect(() => { heading.current?.focus({ preventScroll: true }); setRefused(undefined); setLeaving(false); window.scrollTo?.(0, 0); }, [step, s.setup]);
  const modified = any.isModified(s);
  useEffect(() => {
    if (!modified) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [modified]);

  const go = (to: S) => { setTried(undefined); guide.go(to); };
  const at = steps.findIndex((x) => x.id === step);
  const next = () => {
    const wrong = problems[step] ?? [];
    if (wrong.length) {
      setTried(step);
      setTries((n) => n + 1);
      // The controls learn that they are invalid first.
      setTimeout(() => focusFirst(wrong));
      return;
    }
    setTried(undefined);
    guide.finish(step, steps[at + 1].id);
  };
  const finish = () => {
    if (applying.current || (server && held)) return;
    const got = apply(project);
    if (!got.ok) return setRefused(got.text);
    applying.current = true;
    if (caller) return handBack(any, made());
    if (server) {
      const no = server.send((how) => {
        applying.current = false;
        if (how.ok) guide.markApplied(current());
        else setRefused(how.why);
      });
      if (no) { applying.current = false; setRefused(no); }
      return;
    }
    // Otherwise a text box that still has the focus could merge this into its own Undo step.
    (document.activeElement as HTMLElement | null)?.blur?.();
    if (act) {
      return settle({
        act, seen: project, change: () => got.project,
        done: (how) => {
          applying.current = false;
          if (how.ok) guide.markApplied(how.project);
          else setRefused(how.why);
        },
      });
    }
    let done = false;
    let why = '';
    // The review showed what a shared definition does to others, so nobody is asked again.
    const taken = take((live) => { done = live === s.seen; return done ? got.project : live; }, (x) => { why = x; });
    // As it is in the project now: the edit can have written paths into names, or IDs into records.
    if (done && taken) guide.markApplied(current());
    else if (done) { applying.current = false; setRefused(`Nothing was applied. ${why || 'It would change a definition that is released. Make a new revision first.'}`); }
    else { applying.current = false; setRefused('The project changed just now. Nothing was applied. Check the draft against the project as it is.'); }
  };
  /** Where a button takes itself away, the keyboard goes on at the title of the step. */
  const toTitle = () => heading.current?.focus({ preventScroll: true });
  const told = (x: Problem) => !!notice && x.field !== undefined && notice.covers.includes(x.field);
  const cancel = () => (modified ? setLeaving(true) : leave(any));
  const shown = tried === step && step !== last ? (problems[step] ?? []).filter((x) => !told(x)) : [];
  const toMend = review?.blocking.filter((x) => !told(x.problem)) ?? [];
  const [title, lede] = setup ?? heads[step];
  const { changed } = states[step];
  const blockedAt = step === last ? steps.find((x) => x.id !== last && !states[x.id].done) : undefined;
  const change = useSharedChange(base, review?.candidate);
  const ready = !stale && !change?.refused && !!review && !review.blocking.length && !blockedAt && (!review.evidence || review.evidence === s.accepted);

  return (
    <>
      <nav aria-label="Steps">
        <ol className="as-steps">
          {steps.map(({ id, label }, i) => {
            const x = states[id];
            const again = x.changed.length > 0 || (!!s.confirmed[id] && !x.done && id !== last);
            const can = id <= step || x.open;
            return (
              <li key={id} className={x.holds || again ? 'again' : x.done ? 'done' : ''}>
                <button type="button" aria-current={id === step ? 'step' : undefined} disabled={!can} onClick={() => go(id)}>
                  <span className="as-mark" aria-hidden="true">{x.holds || again ? '!' : x.done ? '✓' : i + 1}</span>
                  <span>{label}<span className="as-state">{id === step ? 'You are here' : x.changed.length ? 'Confirm again' : x.holds ?? (again ? 'Confirm again' : x.done ? 'Done' : 'To do')}</span></span>
                </button>
              </li>
            );
          })}
        </ol>
      </nav>
      <div className="page-head">
        <div><h1 ref={heading} tabIndex={-1}>{title}</h1><p className="lede">{lede}{howTo && <> <HowTo page={howTo} /></>}</p></div>
        <p className="mono muted">{rules.idOf(draft) || `No ${rules.noun} chosen`}, draft</p>
      </div>

      {caller && <p className="callout" role="note">Needed for the {caller.rules.noun} {draftName(caller) || 'you are adding'}. When it is ready you go back there with it, and it is applied together with that draft.</p>}
      {s.asked && (
        <div className="callout warn" role="alert">
          <p>You already have a draft open{name ? `: ${name}` : ''}. Go on with it, or discard it and start a new one.</p>
          <div className="row" style={{ marginTop: 8 }}>
            <button type="button" className="btn" onClick={() => { any.patch({ asked: undefined }); toTitle(); }}>Go on with this draft</button>
            <button type="button" className="btn danger" onClick={() => { any.open(project, place, s.asked!, any.extras(s)); toTitle(); }}>Discard it and start new</button>
          </div>
        </div>
      )}
      {notice ? (
        <div className="callout warn" role={notice.act ? 'alert' : 'status'}>
          <p>{notice.text}</p>
          {notice.act && <button id={controlId(notice.act.field)} type="button" className="btn" style={{ marginTop: 8 }} onClick={() => { notice.act!.go(); toTitle(); }}>{notice.act.label}</button>}
        </div>
      ) : stale && (
        <div className="callout warn" role="alert">
          <p><strong>The project has changed since this draft was checked.</strong> Nothing you entered is lost. Check the draft against the project as it is now before you apply it.</p>
          <button type="button" className="btn" style={{ marginTop: 8 }} onClick={() => { guide.recheck(project, place); toTitle(); }}>Check against the project now</button>
        </div>
      )}
      {s.notes.length > 0 && <div className="callout" role="status">{s.notes.map((n) => <p key={n}>{n}</p>)}<button type="button" className="sig-link" onClick={() => { any.patch({ notes: [] }); toTitle(); }}>Dismiss</button></div>}
      {changed.length > 0 && !setup && !notice && <p className="callout warn" role="status">Since you finished this step, {list(changed.map((x) => x.replace(/\bdevice\b/g, 'LRU')))} changed. Your entries are kept. Look them over and continue.</p>}
      {blockedAt && !review?.blocking.length && <p className="callout warn" role="status">Confirm step {blockedAt.id} again before you apply. <button type="button" className="sig-link" onClick={() => go(blockedAt.id)}>Go to step {blockedAt.id}</button></p>}
      {toMend.length > 0 && (
        <div className="callout error" role="alert">
          <strong>This has to be mended before it can be applied</strong>
          <ul className="as-list">{toMend.map((x, i) => <li key={i}>{x.problem.text} <button type="button" className="sig-link" onClick={() => go(x.step)}>Go to step {x.step}</button></li>)}</ul>
        </div>
      )}

      {change?.refused && <p className="callout error" role="alert">{change.refused}</p>}
      <Changing>
        {children(shown, go, tries)}
        {change?.panel}
      </Changing>

      {shown.length > 0 && !setup && (
        <div className="callout error" role="alert"><strong>{shown.length === 1 ? 'One thing to mend' : `${shown.length} things to mend`}</strong><ul className="as-list">{shown.map((x) => <li key={(x.field ?? '') + x.text}>{x.text}</li>)}</ul></div>
      )}
      {refused && <p className="callout error" role="alert">{refused}</p>}
      {held && step === last && <p className="callout warn" role="status">{held}</p>}
      {/* The question takes the place of the buttons, right where the button was pressed: below the page it could be missed, and the draft would stay. */}
      {leaving ? (
        <div className="as-bar" role="alertdialog" aria-label="Discard draft" onKeyDown={(e) => { if (e.key === 'Escape') setLeaving(false); }}>
          <p>Discard this draft{besides ? ` ${besides}` : ''}? {caller ? `The ${caller.rules.noun} it is for is kept as it is.` : 'The project is not affected.'}</p>
          <span className="spacer" />
          <button type="button" className="btn danger" onClick={() => leave(any)}>Discard draft</button>
          <button type="button" className="btn" autoFocus onClick={() => setLeaving(false)}>Keep editing</button>
        </div>
      ) : (
        <div className="as-bar" role="group" aria-label="Draft">
          <button type="button" className="btn" disabled={at === 0 && !setup} onClick={() => (setup ? any.patch({ setup: undefined }) : go(steps[at - 1].id))}>Back</button>
          <button type="button" className="btn" onClick={cancel}>Discard draft</button>
          <span className="as-hint">{promise ?? `Draft only. The project is not changed until you apply${caller ? ` the ${caller.rules.noun}` : ''}.`}</span>
          <span className="spacer" />
          <Changing>{!setup && (step === last
            // Where the server is asked it stays reachable while off, so that the focus is still on it when a refusal comes.
            ? <button type="button" className="btn primary" disabled={!ready || (!server && ((!!act && saving) || !!held))} aria-disabled={server && held ? true : undefined} title={held} onClick={finish}>{(act || server) && saving ? 'Saving…' : caller ? `Use it for the ${caller.rules.noun}` : applyLabel}</button>
            : <button type="button" className={instead ? 'btn' : 'btn primary'} onClick={next}>{instead ?? (step === before ? 'Continue to review' : 'Continue')}</button>)}</Changing>
        </div>
      )}
    </>
  );
}

/** What follows once a draft is applied: what was made, where to go with it, and the way to take it back. */
export function Applied<D, S extends number, H, X extends object>({ guide, title, undo: undoText, actions, onClose, children }: { guide: Guide<D, S, H, X>; title: string; undo: string; actions: ReactNode; /** Where the origin is not the place to go back to any more. */ onClose?: () => void; children: ReactNode }) {
  const { project, undo, dirty, edits } = useProject();
  // A save is no edit. It takes the undo steps with it, so then there is nothing to offer.
  const same = unedited(project, guide.current()?.applied?.project);
  const readOnly = useReadOnly();
  const head = useRef<HTMLHeadingElement>(null);
  useEffect(() => { head.current?.focus({ preventScroll: true }); }, []);
  return (
    <>
      <div className="page-head"><div><h1 ref={head} tabIndex={-1}>{title}</h1><p className="lede">{dirty ? 'It is not saved yet. Use Save above when you are ready.' : 'It is saved.'}</p></div></div>
      {children}
      <div className="row">
        {actions}
        {(!same || edits > 0) && <Editing><button type="button" className="btn" disabled={!same} onClick={undo}>{undoText}</button></Editing>}
        <button type="button" className="btn" onClick={onClose ?? (() => leave(guide as unknown as AnyGuide))}>Close</button>
      </div>
      {readOnly && <p className="as-hint">{readOnly}</p>}
      {!same && <p className="as-hint">The project has been edited since. Use Undo above to step back.</p>}
    </>
  );
}
