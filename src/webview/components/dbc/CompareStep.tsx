import { makesMessages, planOf } from '../../lib/dbc/draft';
import type { Conflict, Plan } from '../../lib/dbc/import';
import { NEW_SUBSYSTEM } from '../../lib/editMessage';
import type { PreviewRow } from '../../lib/guided/importPreview';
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
      <PreviewRows
        title="Messages and nodes of the file" rows={rowsOf(plan)} without={draft.without}
        onTake={(key, on) => edit((d) => ({ ...d, without: on ? d.without.filter((k) => k !== key) : [...d.without, key] }))}
      />
      <PreviewKept kept={plan.kept} />
      <LeftOut plan={plan} />
    </div>
  );
}

const KIND: Record<Conflict['kind'], string> = {
  classic: 'Classic frames on a CAN FD bus', device: 'Which device a node is', port: 'Devices that are not on the bus', name: 'The same ID with another name', moved: 'The same name with another ID', message: 'Messages the project has elsewhere',
  signal: 'Signals the project has already', table: 'One name with different values', fixed: 'Signals with a fixed definition', overlap: 'Places that are taken', publisher: 'Another publisher', shared: 'Messages that several LRUs share',
};

/** What the file holds and the project will not, by kind. */
export const LeftOut = ({ plan }: { plan: Plan }) => <PreviewNotes notes={plan.notes.map((n) => ({ ...n, place: line(n.line) }))} none="Every line of the file was understood and has a place." />;
