import { useMemo } from 'react';
import { applyImport, busOf, importProblems, importStates, reviewImport, type DbcDraft, type StepId } from '../../lib/dbc/draft';
import { dbcGuide } from '../../lib/dbc/session';
import type { Session } from '../../lib/guided/session';
import type { Problem } from '../../lib/guided/steps';
import { navigate } from '../../lib/router';
import type { Target } from '../../../core/places';
import { plural } from '../../../core/routing';
import { useProject } from '../../model/store';
import type { Project } from '../../../core/model/types';
import { Applied, Frame, Guided } from '../guided/Guided';
import { EditsPanel, FindingsPanel, OneEdit } from '../guided/ReviewParts';
import { CompareStep, Counts, LeftOut, Receivers } from './CompareStep';
import { FileStep } from './FileStep';

export interface StepProps {
  base: Project;
  draft: DbcDraft;
  edit: (change: (d: DbcDraft) => DbcDraft) => void;
  problems: Problem[];
}

const HEAD: Record<StepId, [title: string, lede: string]> = {
  1: ['Choose the DBC file and the bus', 'What the file says about the messages of one CAN or CAN FD bus. Nothing in the project changes yet.'],
  2: ['Compare it with the project', 'What is new, what changes, what is in conflict and what is left out, each with its line in the file.'],
  3: ['Review and apply', 'All of it becomes one edit.'],
};

/** Guided import of a DBC file, at buses/import:dbc. */
export function ImportDbc({ target }: { target?: Target }) {
  const s = dbcGuide.use();
  return <Guided guide={dbcGuide} target={target} first={{ origin: { screen: 'buses' } }} done={<Done />}>{s && <Workflow session={s} />}</Guided>;
}

function Workflow({ session: s }: { session: Session<DbcDraft, StepId, string> }) {
  const { base, draft, step, confirmed, accepted, seen } = s;
  const problems = useMemo(() => importProblems(base, draft), [base, draft]);
  const states = useMemo(() => importStates(base, draft, confirmed, problems), [base, draft, confirmed, problems]);
  const review = useMemo(() => (step === 3 ? reviewImport(base, draft) : undefined), [step, base, draft]);
  const receivers = review?.plan?.receivers.filter((r) => r.state === 'add').length ?? 0;
  return (
    <Frame
      guide={dbcGuide} states={states} problems={problems} head={HEAD} review={review}
      apply={(live) => applyImport(live === seen, base, draft, accepted)} made={() => ({ id: '', edits: [] })}
      applyLabel={receivers ? `Apply to working copy, with ${plural(receivers, 'new receiver')}` : undefined}
    >
      {(shown, go) => {
        const props = { base, draft, edit: dbcGuide.edit, problems: shown };
        switch (step) {
          case 1: return <FileStep {...props} />;
          case 2: return <CompareStep {...props} />;
          case 3: return review?.plan && (
            <div className="as-body two">
              <div className="as-main">
                <Counts plan={review.plan} />
                <Receivers plan={review.plan} />
                <LeftOut plan={review.plan} />
                <FindingsPanel review={review} accepted={accepted} onAccept={(x) => dbcGuide.patch({ accepted: x })} onStep={go} />
              </div>
              <aside className="as-side" aria-label="About the change"><EditsPanel of={review} /><OneEdit /></aside>
            </div>
          );
        }
      }}
    </Frame>
  );
}

function Done() {
  const { project, opening, source } = useProject();
  const s = dbcGuide.use()!;
  const bus = busOf(project, s.draft);
  if (!bus) return null;
  const { bus: chosen } = s.draft;
  return (
    <Applied
      guide={dbcGuide} title={`${s.applied?.id} is in the working copy`} undo="Undo this import"
      actions={<>
        <button type="button" className="btn primary" onClick={() => { dbcGuide.end(); navigate('buses', bus.name); }}>Open {bus.name}</button>
        <button type="button" className="btn" onClick={() => { dbcGuide.open(project, { opening, folder: source.folder }, { origin: s.origin, how: bus.name }); dbcGuide.edit((d) => ({ ...d, bus: chosen })); }}>Import another file</button>
      </>}
    >
      <p>What the file does not say is still open: how often a receiver needs a signal, how old it may be, and the delay of the LRUs. Checks lists what is missing.</p>
    </Applied>
  );
}
