import { useEffect, useMemo, useRef, useState } from 'react';
import { messageIdOf, signalIdOf, signalOf } from '../../lib/addSignal';
import { applyDraft, problemsByStep, reviewOf, STEPS, stepStates, type StepId } from '../../lib/addSignalReview';
import { checkRoutes } from '../../lib/addSignalRoutes';
import {
  editDraft, endDraft, finishStep, goToStep, isApplied, isElsewhere, isModified, isStale, markApplied, openDraft, patchSession, recheckDraft, useDraft, type Session,
} from '../../lib/addSignalSession';
import { navigate, type Target } from '../../lib/router';
import { deviceById, list, messageById, publishersOf, signalById, subscribersOf } from '../../lib/routing';
import { useProject } from '../../model/store';
import { KeyValue, Page, Panel } from '../ui';
import { focusFirst } from './fields';
import { FrameStep } from './FrameStep';
import { MessageStep } from './MessageStep';
import { ReviewStep } from './ReviewStep';
import { RouteStep } from './RouteStep';
import { Setup } from './Setup';
import { SignalStep } from './SignalStep';
import './addSignal.css';

const HEAD: Record<StepId, [title: string, lede: string]> = {
  1: ['Define the signal', 'What the value means, how finely it is known and how often it is needed. How it is sent comes later.'],
  2: ['Choose the message', 'Which message carries it, which LRU publishes that message and which receive it.'],
  3: ['Check the physical route', 'Whether the publisher can reach each receiver over a bus. Define only what is missing.'],
  4: ['Assign it to a frame', 'Where the value sits on each bus, and how it is encoded.'],
  5: ['Review and apply', 'What changes, and what it does to delay, load and the other signals.'],
};

/** Guided Add signal, at signals/add-signal. */
export function AddSignal({ target }: { target?: Target }) {
  const { project, opening, source } = useProject();
  const s = useDraft();
  const place = { opening, folder: source.folder };
  // Reached by its address, with no draft yet.
  useEffect(() => { if (!s) openDraft(project, { opening, folder: source.folder }, { screen: 'signals' }); }, [s, project, opening, source.folder]);
  // Asked for from the Command Palette. What is not finished is gone on with; what is, or was never begun, makes room.
  useEffect(() => {
    if (target?.show === 'new' && s && (isApplied(s, project) || (!isModified(s) && isStale(s, project, place)))) openDraft(project, place, { screen: 'signals' });
    // Only when the link arrives, or a signal could never be seen to have been added.
  }, [target]);
  if (!s) return <Page><p className="muted">Opening a draft…</p></Page>;
  if (isApplied(s, project)) return <Page><div className="as"><Done session={s} /></div></Page>;
  return <Page><div className="as">{isElsewhere(s, place) ? <Elsewhere session={s} /> : <Workflow session={s} stale={isStale(s, project, place)} />}</div></Page>;
}

const leave = (s: Session) => { endDraft(); navigate(s.origin.screen, s.origin.param); };

/** The draft was made for a folder that is not open now. Nothing in it may reach this one. */
function Elsewhere({ session: s }: { session: Session }) {
  return (
    <Panel title="This draft belongs to another data folder">
      <p>{signalOf(s.base, s.draft)?.name || 'The draft'} was started in {s.folder ?? 'a project that is no longer open'}. It cannot be applied here. Open that folder again to go on with it.</p>
      <div className="row as-gap"><button type="button" className="btn danger" onClick={() => { endDraft(); navigate('signals'); }}>Discard the draft</button></div>
    </Panel>
  );
}

function Workflow({ session: s, stale }: { session: Session; stale: boolean }) {
  const { project, update, opening, source } = useProject();
  const { base, draft, step, setup } = s;
  const check = useMemo(() => checkRoutes(base, draft), [base, draft]);
  const problems = useMemo(() => problemsByStep(base, draft, check), [base, draft, check]);
  const states = useMemo(() => stepStates(base, draft, s.confirmed, check, problems), [base, draft, s.confirmed, check, problems]);
  const review = useMemo(() => (step === 5 ? reviewOf(base, draft) : undefined), [step, base, draft]);
  const [tried, setTried] = useState<StepId>();
  const [leaving, setLeaving] = useState(false);
  const [refused, setRefused] = useState<string>();
  const applying = useRef(false);
  const head = useRef<HTMLHeadingElement>(null);
  const name = signalOf(base, draft)?.name;

  // A new step starts at its heading, for the keyboard and for a screen reader.
  useEffect(() => { head.current?.focus({ preventScroll: true }); setRefused(undefined); setLeaving(false); window.scrollTo?.(0, 0); }, [step, setup]);
  const modified = isModified(s);
  useEffect(() => {
    if (!modified) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [modified]);

  const go = (to: StepId) => { setTried(undefined); goToStep(to); };
  const next = () => {
    if (step === 5) return;
    if (problems[step].length) {
      setTried(step);
      // The controls learn that they are invalid first.
      setTimeout(() => focusFirst(problems[step]));
      return;
    }
    setTried(undefined);
    finishStep(step, (step + 1) as StepId);
  };
  const apply = () => {
    if (applying.current) return;
    const got = applyDraft(project, base, draft, s.accepted);
    if (!got.ok) return setRefused(got.text);
    applying.current = true;
    // Otherwise a text box that still has the focus could merge this into its own Undo step.
    (document.activeElement as HTMLElement | null)?.blur?.();
    let done = false;
    update((live) => { done = live === base; return done ? got.project : live; });
    if (done) markApplied(got.project);
    else { applying.current = false; setRefused('The project changed just now. Nothing was applied. Check the draft against the project as it is.'); }
  };
  const cancel = () => (modified ? setLeaving(true) : leave(s));
  const shown = tried === step && step !== 5 ? problems[step] : [];
  const props = { base, draft, edit: editDraft, problems: shown };
  const [title, lede] = setup ? ['Complete a definition', 'Only what the route needs. The signal draft is kept as it is.'] : HEAD[step];
  const changed = states[step].changed;
  const blockedAt = step === 5 ? STEPS.find((x) => x.id < 5 && !states[x.id].done) : undefined;
  const ready = !stale && !!review && !review.blocking.length && !blockedAt && (!review.evidence || review.evidence === s.accepted);

  return (
    <>
      <nav aria-label="Steps">
        <ol className="as-steps">
          {STEPS.map(({ id, label }) => {
            const x = states[id];
            const again = x.changed.length > 0 || (!!s.confirmed[id] && !x.done && id !== 5);
            const can = id <= step || x.open;
            return (
              <li key={id} className={x.done ? 'done' : again ? 'again' : ''}>
                <button type="button" aria-current={id === step ? 'step' : undefined} disabled={!can} onClick={() => go(id)}>
                  <span className="as-mark" aria-hidden="true">{x.done ? '✓' : again ? '!' : id}</span>
                  <span>{label}<span className="as-state">{id === step ? 'You are here' : x.done ? 'Done' : again ? 'Confirm again' : 'To do'}</span></span>
                </button>
              </li>
            );
          })}
        </ol>
      </nav>
      <div className="page-head">
        <div><h1 ref={head} tabIndex={-1}>{title}</h1><p className="lede">{lede}</p></div>
        <p className="mono muted">{signalIdOf(draft) || 'No signal chosen'}, draft</p>
      </div>

      {s.asked && (
        <div className="callout warn" role="alert">
          <p>You already have a draft open{name ? `: ${name}` : ''}. Go on with it, or discard it and start a new one.</p>
          <div className="row" style={{ marginTop: 8 }}>
            <button type="button" className="btn" onClick={() => patchSession({ asked: undefined })}>Go on with this draft</button>
            <button type="button" className="btn danger" onClick={() => openDraft(project, { opening, folder: source.folder }, s.asked!.origin, { messageId: s.asked!.messageId, view: s.view })}>Discard it and start new</button>
          </div>
        </div>
      )}
      {stale && (
        <div className="callout warn" role="alert">
          <p><strong>The project has changed since this draft was checked.</strong> Nothing you entered is lost. Check the draft against the project as it is now before you apply it.</p>
          <button type="button" className="btn" style={{ marginTop: 8 }} onClick={() => recheckDraft(project, { opening, folder: source.folder })}>Check against the project now</button>
        </div>
      )}
      {s.notes.length > 0 && <div className="callout" role="status">{s.notes.map((n) => <p key={n}>{n}</p>)}<button type="button" className="sig-link" onClick={() => patchSession({ notes: [] })}>Dismiss</button></div>}
      {changed.length > 0 && !setup && <p className="callout warn" role="status">Since you finished this step, {list(changed)} changed. Your entries are kept. Look them over and continue.</p>}
      {blockedAt && !review?.blocking.length && <p className="callout warn" role="status">Confirm step {blockedAt.id} again before you apply. <button type="button" className="sig-link" onClick={() => go(blockedAt.id)}>Go to step {blockedAt.id}</button></p>}

      {setup ? (
        <Setup key={JSON.stringify(setup)} {...{ base, draft, check }} target={setup} onBack={() => patchSession({ setup: undefined })}
          onStage={(edits) => { editDraft((d) => ({ ...d, staged: [...d.staged, ...edits] })); patchSession({ setup: undefined }); }} />
      ) : step === 1 ? <SignalStep {...props} /> : step === 2 ? <MessageStep {...props} />
        : step === 3 ? <RouteStep {...props} check={check} onSetup={(t) => patchSession({ setup: t })} />
        : step === 4 ? <FrameStep draft={draft} edit={editDraft} check={check} />
        : review && <ReviewStep base={base} draft={draft} review={review} accepted={s.accepted} onAccept={(accepted) => patchSession({ accepted })} onStep={go} />}

      {shown.length > 0 && !setup && (
        <div className="callout error" role="alert"><strong>{shown.length === 1 ? 'One thing to mend' : `${shown.length} things to mend`}</strong><ul className="as-list">{shown.map((x) => <li key={(x.field ?? '') + x.text}>{x.text}</li>)}</ul></div>
      )}
      {refused && <p className="callout error" role="alert">{refused}</p>}
      {leaving && (
        <div className="callout warn" role="alertdialog" aria-label="Discard the draft">
          <p>Discard this draft{draft.staged.length ? ' and everything staged in it' : ''}? The project is not affected.</p>
          <div className="row" style={{ marginTop: 8 }}>
            <button type="button" className="btn danger" onClick={() => leave(s)}>Discard the draft</button>
            <button type="button" className="btn" autoFocus onClick={() => setLeaving(false)}>Keep editing</button>
          </div>
        </div>
      )}
      <div className="as-bar" role="group" aria-label="Draft">
        <button type="button" className="btn" disabled={step === 1 && !setup} onClick={() => (setup ? patchSession({ setup: undefined }) : go((step - 1) as StepId))}>Back</button>
        <button type="button" className="btn" onClick={cancel}>Cancel draft</button>
        <span className="as-hint">Draft only. The project is not changed until you apply.</span>
        <span className="spacer" />
        {!setup && (step === 5
          ? <button type="button" className="btn primary" disabled={!ready} onClick={apply}>Apply to working copy</button>
          : <button type="button" className="btn primary" onClick={next}>{step === 4 ? 'Continue to review' : 'Continue'}</button>)}
      </div>
    </>
  );
}

function Done({ session: s }: { session: Session }) {
  const { project, undo, dirty } = useProject();
  const id = s.applied!.signal;
  const signal = signalById(project, id);
  const message = messageById(project, messageIdOf(s.draft));
  const users = message ? [...publishersOf(project, message), ...subscribersOf(project, message)] : [];
  const unmapped = users.filter((d) => deviceById(project, d) && !project.mappings.some((m) => m.device === d && m.signalId === id && m.variable));
  const same = project === s.applied!.project;
  const head = useRef<HTMLHeadingElement>(null);
  useEffect(() => { head.current?.focus({ preventScroll: true }); }, []);
  const away = (screen: 'signals' | 'software' | 'changes', param?: string) => { endDraft(); navigate(screen, param); };
  const frames = Object.values(s.draft.assignments).filter((a) => project.realizations.some((r) => r.id === a.realizationId && r.frames.some((f) => f.id === a.frameId && f.signalIds?.includes(id))));
  return (
    <>
      <div className="page-head"><div><h1 ref={head} tabIndex={-1}>{signal?.name ?? id} is in the working copy</h1><p className="lede">{dirty ? 'It is not saved yet. Use Save above when you are ready.' : 'It is saved.'}</p></div></div>
      <Panel title="What was added">
        <KeyValue rows={[
          ['Signal', <span className="mono">{id}</span>], ['Message', message?.name],
          ['Received by', message ? list(subscribersOf(project, message)) : undefined],
          ['Sent on', frames.map((a) => <div key={a.bus}>{a.bus}, {a.label ? `label ${a.label}` : a.address || 'no ID'}, {a.rateHz} Hz</div>)],
          ['Software variables', unmapped.length ? <span className="warn">Pending in {list(unmapped)}</span> : 'Complete'],
        ]} />
      </Panel>
      <div className="row">
        <button type="button" className="btn primary" onClick={() => away('signals', id)}>Open signal</button>
        <button type="button" className="btn" onClick={() => away('software', unmapped[0])}>Map software variables</button>
        <button type="button" className="btn" onClick={() => away('changes')}>Review changes</button>
        <button type="button" className="btn" disabled={!same} onClick={undo}>Undo this signal</button>
        <button type="button" className="btn" onClick={() => leave(s)}>Close</button>
      </div>
      {!same && <p className="as-hint">The project has been edited since. Use Undo above to step back.</p>}
    </>
  );
}
