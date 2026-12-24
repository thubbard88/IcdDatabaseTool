import { useMemo, useState } from 'react';
import { makesMessages, planOf } from '../../lib/dbc/draft';
import type { Conflict, Plan, Row, RowState } from '../../lib/dbc/import';
import { NEW_SUBSYSTEM } from '../../lib/editMessage';
import { pagesOf } from '../../lib/pages';
import { plural } from '../../lib/routing';
import { ChipGroup, Panel } from '../ui';
import { controlId, Pick, problemOf, Text } from '../guided/fields';
import { Paged } from '../Paged';
import type { StepProps } from './ImportDbc';

const WORD: Record<RowState, string> = { new: 'New', changed: 'Changed', conflict: 'In conflict', out: 'Left out', same: 'No change' };
const ORDER: RowState[] = ['conflict', 'new', 'changed', 'out', 'same'];
const TONE: Record<RowState, string> = { new: 'ok', changed: 'warn', conflict: 'error', out: 'muted', same: 'secondary' };

const countOf = (plan: Plan, state: RowState, kind: Row['kind']) => plan.rows.filter((r) => r.state === state && r.kind === kind).length;

export function Counts({ plan }: { plan: Plan }) {
  return (
    <Panel title="What the import does">
      <table className="t" aria-label="What the import does">
        <thead><tr><th scope="col">In the file</th>{ORDER.map((s) => <th key={s} scope="col">{WORD[s]}</th>)}</tr></thead>
        <tbody>
          <tr><th scope="row">Messages</th>{ORDER.map((s) => <td key={s}>{countOf(plan, s, 'message')}</td>)}</tr>
          <tr><th scope="row">Nodes</th>{ORDER.map((s) => <td key={s}>{countOf(plan, s, 'node')}</td>)}</tr>
        </tbody>
      </table>
      {countOf(plan, 'out', 'message') > 0 && <p className="callout warn as-gap">The messages that are left out are on the real bus too. Its load and its free IDs, as shown here, do not count them.</p>}
    </Panel>
  );
}

export function CompareStep({ base, draft, edit, problems }: StepProps) {
  const plan = planOf(base, draft);
  const [show, setShow] = useState<RowState | 'all'>('all');
  const [page, setPage] = useState(0);
  const rows = useMemo(() => (plan?.rows ?? []).filter((r) => show === 'all' || r.state === show), [plan, show]);
  const pages = useMemo(() => pagesOf([rows.length]), [rows]);
  if (!plan) return null;
  const at = Math.min(page, pages.length - 1);
  const answer = (cs: Conflict[], value: string) => edit((d) => ({ ...d, answers: { ...d.answers, ...Object.fromEntries(cs.map((c) => [c.key, value])) } }));
  return (
    <div className="as-main">
      <Counts plan={plan} />
      {plan.conflicts.length > 0 && <Conflicts plan={plan} problems={problems} onAnswer={answer} />}
      {makesMessages(base, plan) && (
        <Panel title="Subsystem of the new messages" note="A DBC file has none">
          <div className="as-form">
            <Pick field="subsystem" label="Subsystem" value={draft.subsystem} problems={problems} onChange={(v) => edit((d) => ({ ...d, subsystem: v }))}>
              <option value="">Choose a subsystem</option>
              {base.subsystems.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              <option value={NEW_SUBSYSTEM}>New subsystem</option>
            </Pick>
            {draft.subsystem === NEW_SUBSYSTEM && <Text field="newSubsystem" label="Name of the new subsystem" value={draft.newSubsystem} problems={problems} onChange={(v) => edit((d) => ({ ...d, newSubsystem: v }))} />}
          </div>
        </Panel>
      )}
      <Panel title="Messages and nodes of the file">
        <ChipGroup label="Show" options={[{ value: 'all' as const, label: `All ${plan.rows.length}` }, ...ORDER.map((s) => ({ value: s, label: `${WORD[s]} ${plan.rows.filter((r) => r.state === s).length}` }))]} value={show} onChange={(v) => { setShow(v); setPage(0); }} />
        <Paged what="rows" pages={pages} page={at} onPage={setPage}>
          <div className="scroll-x as-gap">
            <table className="t" aria-label="Messages and nodes of the file" style={{ minWidth: 640 }}>
              <thead><tr><th scope="col">Take</th><th scope="col">Name</th><th scope="col">ID</th><th scope="col">Line</th><th scope="col">State</th><th scope="col">What happens</th></tr></thead>
              <tbody>{pages[at].flatMap((s) => rows.slice(s.from, s.to)).map((r) => <FileRow key={r.key} row={r} without={draft.without.includes(r.key)} onTake={(on) => edit((d) => ({ ...d, without: on ? d.without.filter((k) => k !== r.key) : [...d.without, r.key] }))} />)}</tbody>
            </table>
          </div>
        </Paged>
      </Panel>
      {plan.kept.length > 0 && (
        <Panel title="On the bus and not in the file" note={plural(plan.kept.length, 'frame')}>
          <p>They stay as they are. An import deletes nothing.</p>
          <details className="as-gap"><summary>Show them</summary><ul className="as-list">{plan.kept.map((x, i) => <li key={i}>{x}</li>)}</ul></details>
        </Panel>
      )}
      <LeftOut plan={plan} />
    </div>
  );
}

function FileRow({ row: r, without, onTake }: { row: Row; without: boolean; onTake: (on: boolean) => void }) {
  return (
    <tr>
      <td><input type="checkbox" aria-label={`Take ${r.name}`} checked={!without} onChange={(e) => onTake(e.target.checked)} /></td>
      <th scope="row">{r.name}</th><td className="mono">{r.id ?? 'Node'}</td><td className="mono">{r.line}</td><td className={TONE[r.state]}>{WORD[r.state]}</td>
      <td>{r.details.length > 0 && <Details row={r} />}</td>
    </tr>
  );
}

function Details({ row: { details, name } }: { row: Row }) {
  const items = <ul className="as-list" style={{ marginTop: 0 }}>{details.map((d, i) => <li key={i}>{d.text} <span className="muted">Line {d.line}</span></li>)}</ul>;
  return details.length < 4 ? items : <details><summary aria-label={`${details.length} points about ${name}`}>{details.length} points</summary>{items}</details>;
}

/** One kind at a time, with one answer for all of it where the same choice is open to each. */
function Conflicts({ plan, problems, onAnswer }: { plan: Plan; problems: StepProps['problems']; onAnswer: (cs: Conflict[], value: string) => void }) {
  const kinds = [...new Set(plan.conflicts.map((c) => c.kind))].map((kind) => plan.conflicts.filter((c) => c.kind === kind));
  const open = plan.conflicts.filter((c) => !c.choice).length;
  return (
    <Panel title="Conflicts to decide" note={open ? `${open} open` : 'All decided'}>
      {kinds.map((cs) => {
        const shared = cs.length > 1 ? cs[0].options.filter((o) => cs.every((c) => c.options.some((x) => x.value === o.value && x.label === o.label))) : [];
        return (
          <div key={cs[0].kind} className="as-route" role="group" aria-label={KIND[cs[0].kind]}>
            <div className="as-route-head">
              <strong>{KIND[cs[0].kind]}</strong>
              {shared.map((o) => <button key={o.value} type="button" className="btn" onClick={() => onAnswer(cs, o.value)}>For all {cs.length}: {o.label}</button>)}
            </div>
            {cs.map((c) => {
              const errors = problemOf(problems, c.key);
              return (
                <div key={c.key} className="field">
                  <label htmlFor={controlId(c.key)}>{c.text} <span className="muted">Line {c.line}</span></label>
                  <select id={controlId(c.key)} value={c.choice ?? ''} aria-invalid={errors.length > 0 || undefined} onChange={(e) => onAnswer([c], e.target.value)}>
                    <option value="">Decide</option>
                    {c.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                  {errors.length > 0 && <span className="as-error">{errors.join(' ')}</span>}
                </div>
              );
            })}
          </div>
        );
      })}
    </Panel>
  );
}
const KIND: Record<Conflict['kind'], string> = {
  classic: 'Classic frames on a CAN FD bus', device: 'Which device a node is', port: 'Devices that are not on the bus', name: 'The same ID with another name', moved: 'The same name with another ID', message: 'Messages the project has elsewhere',
  signal: 'Signals the project has already', table: 'One name with different values', fixed: 'Signals with a fixed definition', overlap: 'Places that are taken', publisher: 'Another publisher', shared: 'Messages that several LRUs share',
};

/** What the file holds and the project will not, by kind. */
export function LeftOut({ plan }: { plan: Plan }) {
  const kinds = new Map<string, Plan['notes']>();
  for (const n of plan.notes) kinds.set(n.what, [...(kinds.get(n.what) ?? []), n]);
  return (
    <Panel title="Not taken over from the file" note={plural(plan.notes.length, 'line')}>
      {!kinds.size && <p>Every line of the file was understood and has a place.</p>}
      {[...kinds].map(([what, notes]) => (
        <details key={what}>
          <summary>{what}: {notes.length === 1 ? `line ${notes[0].line}` : plural(notes.length, 'line')}</summary>
          <ul className="as-list">{notes.map((n, i) => <li key={i}>Line {n.line}: {n.text}</li>)}</ul>
        </details>
      ))}
    </Panel>
  );
}
