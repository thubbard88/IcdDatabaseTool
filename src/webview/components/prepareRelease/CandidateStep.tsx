import { useMemo } from 'react';
import { baselineDesign, candidateOf, sameDesignText } from '../../../core/baselines';
import { comparedOf, pendingCount } from '../../../core/shared';
import { clashWords, namesFrom } from '../../../core/changeLines';
import { kindLabel, type ShownConflict } from '../../../core/changes';
import type { Problem } from '../../lib/guided/steps';
import { moment } from '../../../core/people';
import { movedText, unsavedEdits, type ReleaseDraft } from '../../lib/prepareRelease';
import { Go } from '../../lib/router';
import { markOf } from '../../../core/governed';
import { RecordedWith } from '../governed/RecordedWith';
import { Editing } from '../readOnly/Editing';
import { useProject } from '../../model/store';
import { list, plural } from '../../../core/routing';
import type { Project } from '../../../core/model/types';
import { ComparedItems } from '../ComparedItems';
import { controlId, Pick, problemOf, Text } from '../guided/fields';
import { KeyValue, Panel } from '../ui';
import { NameField, type useYourName } from '../YourName';
import { WorkingRevisions } from './WorkingRevisions';

/** Lines of a list before the rest is only counted. */
const FIRST = 8;

interface Props {
  base: Project;
  /** The same with the accepted warnings that the release will hold. */
  recorded?: Project;
  draft: ReleaseDraft;
  edit: (change: (d: ReleaseDraft) => ReleaseDraft) => void;
  problems: Problem[];
  you: ReturnType<typeof useYourName>;
  saved: Project;
  dirty: boolean;
  conflicts: ShownConflict[];
  /** Why the storage cannot be used at the moment. */
  trouble?: string;
  /** The latest commit, as it is called. */
  revision: string;
  onTake: () => void;
}

export function CandidateStep({ base, recorded = base, draft, edit, problems, you, saved, dirty, conflicts, trouble, revision, onTake }: Props) {
  const moved = movedText(base, draft);
  const now = useMemo(() => candidateOf(base), [base]);
  const unchanged = useMemo(() => sameDesignText(recorded), [recorded]);
  const latest = base.history[0];
  const { governed } = useProject().source;
  const author = latest?.author && (governed ? `${latest.author} ${markOf(governed, 'commits', 0)}` : latest.author);
  const by = latest && [author, latest.date && moment(latest.date)].filter(Boolean).join(', ');
  const unsaved = useMemo(() => unsavedEdits(base, saved), [base, saved]);
  const pending = useMemo(() => pendingCount(base), [base]);
  const before = useMemo(() => (draft.against ? baselineDesign(base, draft.against) : undefined), [base, draft.against]);
  const compared = useMemo(() => before && comparedOf(before, base), [before, base]);
  const nameErrors = problemOf(problems, 'by');
  return (
    <div className="as-body">
      <div className="as-main">
        <Panel title="Candidate" note="The latest commit. Only that can be released">
          {moved && (
            <div className="callout warn" role="alert" style={{ marginBottom: 12 }}>
              <p>{moved}</p>
              <button id={controlId('candidate')} type="button" className="btn" style={{ marginTop: 8 }} onClick={onTake}>Review {now.revision} from the start</button>
            </div>
          )}
          {unchanged && !moved && !pending && <p className="callout warn" role="status" style={{ marginBottom: 12 }}>{unchanged}</p>}
          <KeyValue rows={[
            ['Revision', <span className="mono">{moved ? draft.candidate.revision : revision}</span>],
            ['Checksum', <span className="mono" style={{ overflowWrap: 'anywhere' }}>{draft.candidate.checksum}</span>],
            ...(!moved && latest ? [['Commit', latest.message] as [string, string]] : []), ...(!moved && by ? [['By', by] as [string, string]] : []),
          ]} />
        </Panel>

        <Panel title="Label">
          <div className="as-form">
            <Text field="label" label="Label of the release" problems={problems} value={draft.label} onChange={(label) => edit((d) => ({ ...d, label }))} hint="It cannot be changed or used again afterwards." />
            <div className="field">
              <div className="row" id={controlId('by')} tabIndex={-1} style={{ alignItems: 'flex-end' }}>{governed ? <RecordedWith account={governed.account} /> : <NameField label="Released by" you={you} style={{ flex: '1 1 140px' }} />}</div>
              {nameErrors.length > 0 && <span className="as-error">{nameErrors.join(' ')}</span>}
            </div>
          </div>
        </Panel>

        <Panel title="Before anything is released">
          <h3>Someone else saved other values</h3>
          {conflicts.length ? (
            <>
              <ul className="as-list error">{conflicts.slice(0, FIRST).map((c) => { const [x, ...more] = c.said; return <li key={c.path.join('/')}>{clashWords(x.path).label}{more.length > 0 && ` and ${more.length} more`}</li>; })}</ul>
              {conflicts.length > FIRST && <p className="as-hint">And {conflicts.length - FIRST} more.</p>}
              <p className="as-hint">Choose which to keep in the bar at the top. Until then nothing can be released.</p>
            </>
          ) : <p style={{ fontSize: 13 }}>Nothing to settle.</p>}
          <h3 style={{ marginTop: 14 }}>Not committed</h3>
          {pending ? <p className="error" style={{ fontSize: 13 }}>{plural(pending, 'change')}. <Go to="changes">Commit or discard on Changes</Go></p> : <p style={{ fontSize: 13 }}>Nothing. The working copy is what is committed.</p>}
          {!governed && <>
          <h3 style={{ marginTop: 14 }}>Not saved</h3>
          {trouble && <p className="error" style={{ fontSize: 13 }}>Nothing can be saved at the moment, so nothing can be released for good. {trouble}</p>}
          {!dirty ? <p style={{ fontSize: 13 }}>Nothing. Everything is stored.</p> : (
            <>
              <ul className="as-list warn">
                {unsaved.items.slice(0, FIRST).map((i) => <li key={i.key}>{kindLabel(i.collection)} {i.kind}: {i.name}</li>)}
                {unsaved.items.length > FIRST && <li>And {plural(unsaved.items.length - FIRST, 'more record')}</li>}
                {unsaved.other.length > 0 && <li>{list(unsaved.other)}</li>}
              </ul>
              <p className="as-hint">Releasing saves these too. To store them by themselves, press Save above first.</p>
            </>
          )}
          </>}
        </Panel>

        {/* A governed release is not off without the right to edit, but releasing a revision changes the design. */}
        {governed ? <Editing><WorkingRevisions base={base} you={you} /></Editing> : <WorkingRevisions base={base} you={you} />}

        <Panel title="Changes since a baseline" note={compared && plural(compared.length, 'item')}>
          <div className="as-form" style={{ marginBottom: 12 }}>
            <Pick field="against" label="Compare with" problems={problems} value={draft.against} onChange={(against) => edit((d) => ({ ...d, against }))}>
              <option value="">No baseline</option>
              {base.baselines.map((b) => { const kept = !!b.snapshot || !!baselineDesign(base, b.label); return <option key={b.label} value={b.label} disabled={!kept}>{b.label}{kept ? '' : ' (content not kept)'}</option>; })}
            </Pick>
          </div>
          {compared ? <ComparedItems items={compared} nameOf={namesFrom(before!, base)} /> : <p className="muted">{base.baselines.length ? 'Choose a baseline to see what changed since.' : 'This is the first release, so there is nothing to compare with.'}</p>}
        </Panel>
      </div>
    </div>
  );
}
