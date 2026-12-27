import { useMemo } from 'react';
import { labelSheetsOf } from '../../lib/sheets/labelSheet';
import { applyImport, filesOf, importProblems, importStates, planOf, reviewImport, type SheetDraft, type StepId } from '../../lib/sheets/draft';
import { UNITS } from '../../../core/sheets/cells';
import type { Plan } from '../../../core/sheets/plan';
import { sheetGuide } from '../../lib/sheets/session';
import type { Session } from '../../lib/guided/session';
import type { Problem } from '../../lib/guided/steps';
import { plural } from '../../../core/routing';
import { ROWS_LEFT_OUT } from '../../../core/sheets/planner';
import { navigate } from '../../lib/router';
import type { Target } from '../../../core/places';
import { useProject } from '../../model/store';
import type { Project } from '../../../core/model/types';
import { Applied, Frame, Guided } from '../guided/Guided';
import { PreviewConflicts, PreviewCounts, PreviewKept, PreviewNotes, PreviewRows } from '../guided/ImportPreview';
import { EditsPanel, FindingsPanel, OneEdit } from '../guided/ReviewParts';
import { Panel } from '../ui';
import { ColumnsStep } from './ColumnsStep';
import { FilesStep } from './FilesStep';
import { WITHOUT_WORDS } from './LabelSheets';
import { LeftOutRows, ReadAs } from './ReadAs';

export interface StepProps {
  base: Project;
  draft: SheetDraft;
  edit: (change: (d: SheetDraft) => SheetDraft) => void;
  problems: Problem[];
}

const HEAD: Record<StepId, [title: string, lede: string]> = {
  1: ['Choose a workbook or CSV files', 'One .xlsx workbook, or CSV files with one sheet in each. Nothing in the project changes yet.'],
  2: ['Say what the sheets and columns are', 'Files written by ICD Workbench are known. For any other, check what each column is read as.'],
  3: ['Compare it with the project', 'What is new, what changes, what is in conflict and what is left out, each with its row in the file.'],
  4: ['Review and apply', 'All of it becomes one edit.'],
};
const CONFLICTS: Record<string, string> = {
  twice: 'One record in several rows that differ', name: 'The same ID with another name', other: 'The same name with another ID', several: 'A name that several records have', gone: 'IDs that were used before',
  fixed: 'Signals with a fixed definition', unit: 'Another unit', publisher: 'Another publisher', source: 'Another source for a need',
};
const NONE_LEFT = 'Every cell of the file was understood and has a place.';

/** Guided import of a workbook or CSV files, at baselines/import:spreadsheet. */
export function ImportSheets({ target }: { target?: Target }) {
  const s = sheetGuide.use();
  return <Guided guide={sheetGuide} target={target} first={{ origin: { screen: 'baselines' } }} done={<Done />}>{s && <Workflow session={s} />}</Guided>;
}

function Workflow({ session: s }: { session: Session<SheetDraft, StepId> }) {
  const { base, draft, step, confirmed, accepted, seen } = s;
  const problems = useMemo(() => importProblems(base, draft), [base, draft]);
  const states = useMemo(() => importStates(base, draft, confirmed, problems), [base, draft, confirmed, problems]);
  // Paste rows takes such a table whole, so going on here is the second choice.
  const instead = useMemo(() => { const files = step === 1 ? filesOf(draft) : undefined; return files && labelSheetsOf(files).length ? WITHOUT_WORDS : undefined; }, [step, draft]);
  const review = useMemo(() => (step === 4 ? reviewImport(base, draft) : undefined), [step, base, draft]);
  return (
    <Frame guide={sheetGuide} instead={instead} states={states} problems={problems} head={HEAD} review={review} apply={(live) => applyImport(live === seen, base, draft, accepted)} made={() => ({ id: '', edits: [] })}>
      {(shown, go) => {
        const props = { base, draft, edit: sheetGuide.edit, problems: shown };
        switch (step) {
          case 1: return <FilesStep {...props} />;
          case 2: return <ColumnsStep {...props} />;
          case 3: return <CompareStep {...props} />;
          case 4: return review?.plan && (
            <div className="as-body two">
              <div className="as-main">
                <PreviewCounts rows={review.plan.rows} />
                <ComeReleased released={review.plan.released} />
                <NoSender unsent={review.plan.unsent} />
                <ReadAs draft={draft} />
                <LeftOutRows rows={review.plan.rows} />
                <PreviewNotes notes={review.plan.notes.filter((n) => n.what !== ROWS_LEFT_OUT)} none={review.plan.rows.some((r) => r.state === 'out') ? 'No cell, column or sheet beside the rows above.' : NONE_LEFT} />
                <FindingsPanel review={review} accepted={accepted} onAccept={(x) => sheetGuide.patch({ accepted: x })} onStep={go} />
              </div>
              <aside className="as-side" aria-label="About the change"><EditsPanel of={review} /><OneEdit /></aside>
            </div>
          );
        }
      }}
    </Frame>
  );
}

function CompareStep({ base, draft, edit, problems }: StepProps) {
  const plan = planOf(base, draft);
  if (!plan) return null;
  return (
    <div className="as-main">
      <PreviewCounts rows={plan.rows} />
      <ComeReleased released={plan.released} />
      <NoSender unsent={plan.unsent} />
      <Speeds speeds={plan.speeds} onChoose={(key, value) => edit((d) => { const { [key]: _was, ...rest } = d.answers; return { ...d, answers: value ? { ...rest, [key]: value } : rest }; })} />
      <PreviewConflicts conflicts={plan.conflicts} kinds={CONFLICTS} problems={problems} onAnswer={(keys, value) => edit((d) => ({ ...d, answers: { ...d.answers, ...Object.fromEntries(keys.map((k) => [k, value])) } }))} />
      <PreviewNotes notes={plan.notes} none={NONE_LEFT} />
      <PreviewRows title="Rows of the file" rows={plan.rows} without={draft.without} onTake={(key, on) => edit((d) => ({ ...d, without: on ? d.without.filter((k) => k !== key) : [...d.without, key] }))} />
      <PreviewKept kept={plan.kept} />
    </div>
  );
}

/** A speed with no unit is never guessed. The rest of the import goes on either way. */
function Speeds({ speeds, onChoose }: { speeds: Plan['speeds']; onChoose: (key: string, unit: string) => void }) {
  if (!speeds.length) return null;
  return (
    <Panel title="Speeds with no unit" note={speeds.every((x) => x.value) ? 'All chosen' : 'Not known until chosen'}>
      {speeds.map((x) => (
        <label key={x.key} className="field as-gap" style={{ overflowWrap: 'anywhere' }}>
          <span>Bus speeds on {x.place}: {x.speeds.slice(0, 5).join(', ')}{x.speeds.length > 5 && ` and ${x.speeds.length - 5} more`}</span>
          <select value={x.value ?? ''} onChange={(e) => onChoose(x.key, e.target.value)}>
            <option value="">Leave them unknown</option>
            {UNITS.speed.map((u) => <option key={u.value} value={u.value}>They are in {u.label}</option>)}
          </select>
        </label>
      ))}
    </Panel>
  );
}

/** Said by itself, as nobody can edit them after the import. */
function ComeReleased({ released }: { released: Plan['released'] }) {
  if (!released.length) return null;
  const one = released.length === 1;
  return (
    <Panel title="Revisions that come in as released" note={String(released.length)}>
      <p><strong>{plural(released.length, 'new revision')} {one ? 'comes' : 'come'} in as released.</strong> {one ? 'It is not in the project yet, and its content is' : 'They are not in the project yet, and their content is'} the one that was released. {one ? 'It' : 'They'} cannot be edited after the import. The names are what the file says, and are not verified.</p>
      <ul className="as-list">{released.map((x, i) => <li key={i} style={{ overflowWrap: 'anywhere' }}>{x.name}{x.by && `, released by ${x.by}`}</li>)}</ul>
    </Panel>
  );
}

/** Said before Apply, as such a message is on no screen of an LRU until a description takes it. */
function NoSender({ unsent }: { unsent: Plan['unsent'] }) {
  if (!unsent.length) return null;
  const one = unsent.length === 1;
  return (
    <Panel title="Messages that no LRU sends yet" note={String(unsent.length)}>
      <p>The file does not say who sends {one ? 'this message' : 'these messages'}. {one ? 'It is' : 'They are'} kept with {one ? 'its' : 'their'} signals as {one ? 'a message definition' : 'message definitions'}, and {one ? 'is' : 'are'} not an error in Checks. To use {one ? 'it' : 'one'}, open the description that sends it and choose it under <strong>Message it belongs to</strong>, in <strong>Add word</strong> or <strong>Add frame</strong>.</p>
      <ul className="as-list">{unsent.slice(0, MANY).map((x, i) => <li key={i} style={{ overflowWrap: 'anywhere' }}>{x.name}, {plural(x.signals, 'signal')}</li>)}{unsent.length > MANY && <li>And {unsent.length - MANY} more.</li>}</ul>
    </Panel>
  );
}
const MANY = 200;

function Done() {
  const { project, opening, source } = useProject();
  const s = sheetGuide.use()!;
  return (
    <Applied
      guide={sheetGuide} title={`${s.draft.files.map((f) => f.name).join(', ')} is in the working copy`} undo="Undo this import"
      actions={<>
        <button type="button" className="btn primary" onClick={() => { sheetGuide.end(); navigate('signals'); }}>Open Signals</button>
        <button type="button" className="btn" onClick={() => sheetGuide.open(project, { opening, folder: source.folder }, { origin: s.origin })}>Import another file</button>
      </>}
    >
      <p>Checks lists what is still missing. Changes shows every value that differs from the last commit.</p>
    </Applied>
  );
}
