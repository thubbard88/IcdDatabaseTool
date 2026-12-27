import { useMemo, useState } from 'react';
import { makesMessages, planOf } from '../../lib/dbc/draft';
import type { Conflict, Plan, Receiver } from '../../lib/dbc/import';
import { NEW_SUBSYSTEM } from '../../../core/editMessage';
import { pagesOf } from '../../lib/pages';
import { plural } from '../../../core/routing';
import { Paged } from '../Paged';
import type { PreviewRow } from '../../../core/importPreview';
import { Panel } from '../ui';
import { Pick, Text } from '../guided/fields';
import { PreviewConflicts, PreviewCounts, PreviewKept, PreviewNotes, PreviewRows } from '../guided/ImportPreview';
import type { StepProps } from './ImportDbc';

const line = (n: number) => `Line ${n}`;
const rowsOf = (plan: Plan): PreviewRow[] => plan.rows.map((r) => ({ ...r, kind: r.kind === 'message' ? 'Messages' : 'Nodes', id: r.id ?? 'Node', place: line(r.line), details: r.details.map((d) => ({ text: d.text, place: line(d.line) })) }));

export function Counts({ plan }: { plan: Plan }) {
  return (
    <>
      <PreviewCounts rows={rowsOf(plan)} />
      {plan.rows.some((r) => r.state === 'out' && r.kind === 'message') && <p className="callout warn">The messages that are left out are on the real bus too. Its load and its free IDs, as shown here, do not count them.</p>}
    </>
  );
}

export function CompareStep({ base, draft, edit, problems }: StepProps) {
  const plan = planOf(base, draft);
  if (!plan) return null;
  return (
    <div className="as-main">
      <Counts plan={plan} />
      <PreviewConflicts
        conflicts={plan.conflicts.map((c) => ({ ...c, place: line(c.line) }))} kinds={KIND} problems={problems}
        onAnswer={(keys, value) => edit((d) => ({ ...d, answers: { ...d.answers, ...Object.fromEntries(keys.map((k) => [k, value])) } }))}
      />
      {makesMessages(base, plan) && (
        <Panel title="Subsystem of the new messages and LRUs" note="A DBC file has none">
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
      <Receivers plan={plan} onTake={(keys, on) => edit((d) => ({ ...d, without: [...d.without.filter((k) => !keys.includes(k)), ...(on ? [] : keys)] }))} />
      <LeftOut plan={plan} />
      <PreviewRows
        title="Messages and nodes of the file" rows={rowsOf(plan)} without={draft.without}
        onTake={(key, on) => edit((d) => ({ ...d, without: on ? d.without.filter((k) => k !== key) : [...d.without, key] }))}
      />
      <PreviewKept kept={plan.kept} />
    </div>
  );
}

const HAPPENS: Record<Receiver['state'], string> = { add: 'Becomes a receiver', off: 'Not made a receiver', has: 'Receives it already', no: 'Cannot be a receiver' };

/** The receivers that the file names, each to confirm or with why it cannot be one. Without `onTake` it only says. */
export function Receivers({ plan, onTake }: { plan: Plan; onTake?: (keys: string[], on: boolean) => void }) {
  const [page, setPage] = useState(0);
  // Those that cannot be made come first, as a list of many has pages. A tick moves no row.
  const all = useMemo(() => { const at = (r: Receiver) => (r.state === 'no' ? 0 : r.state === 'has' ? 2 : 1); return [...plan.receivers].sort((a, b) => at(a) - at(b)); }, [plan]);
  if (!all.length) return null;
  const pages = pagesOf([all.length]);
  const at = Math.min(page, pages.length - 1);
  const count = (s: Receiver['state']) => all.filter((r) => r.state === s).length;
  const open = all.filter((r) => r.state === 'add' || r.state === 'off');
  const none = !count('add');
  const said = ([['add', 'to be made'], ['off', 'not to be made'], ['has', 'there already'], ['no', 'that cannot be']] as const).filter(([s]) => count(s)).map(([s, words]) => `${count(s)} ${words}`).join(', ');
  return (
    <Panel title="Receivers named by the file" note={plural(all.length, 'receiver')}>
      <p>{said}. The cycle time of a message is not taken as the rate that a receiver requires.</p>
      {onTake && open.length > 1 && <div className="row as-gap"><button type="button" className="btn" onClick={() => onTake(open.map((r) => r.key), none)}>{none ? `Take all ${open.length}` : 'Take none'}</button></div>}
      <Paged what="receivers" pages={pages} page={at} onPage={setPage}>
        <div className="scroll-x as-gap">
          <table className="t" aria-label="Receivers named by the file">
            <thead><tr>{onTake && <th scope="col">Take</th>}<th scope="col">LRU</th><th scope="col">Message</th><th scope="col">What happens</th></tr></thead>
            <tbody>
              {pages[at].flatMap((s) => all.slice(s.from, s.to)).map((r) => (
                <tr key={r.key}>
                  {onTake && <td>{(r.state === 'add' || r.state === 'off') && <input type="checkbox" aria-label={`Make ${r.lru} a receiver of ${r.message}`} checked={r.state === 'add'} onChange={(e) => onTake([r.key], e.target.checked)} />}</td>}
                  <th scope="row">{r.lru}{r.node && <div className="muted" style={{ fontWeight: 400 }}>{r.node} in the file</div>}</th><td>{r.message} <span className="muted">{line(r.line)}</span></td>
                  <td style={{ overflowWrap: 'anywhere' }}><span className={r.state === 'no' ? 'warn' : undefined}>{HAPPENS[r.state]}</span>{r.why && <div>{r.why}</div>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Paged>
    </Panel>
  );
}

const KIND: Record<Conflict['kind'], string> = {
  classic: 'Classic frames on a CAN FD bus', device: 'Which LRU a node is', port: 'LRUs that are not on the bus', name: 'The same ID with another name', moved: 'The same name with another ID', message: 'Messages the project has elsewhere',
  signal: 'Signals the project has already', table: 'One name with different values', fixed: 'Signals with a fixed definition', overlap: 'Places that are taken', publisher: 'Another publisher', shared: 'Messages that several LRUs share',
};

/** What the file holds and the project will not, by kind. */
export const LeftOut = ({ plan }: { plan: Plan }) => <PreviewNotes notes={plan.notes.map((n) => ({ ...n, place: line(n.line) }))} none="Every line of the file was understood and has a place." />;
