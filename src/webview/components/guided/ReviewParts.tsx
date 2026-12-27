import { linesOf } from '../../../core/changeLines';
import { kindLabel } from '../../../core/changes';
import type { Effect, Followup } from '../../lib/guided/review';
import { navigate } from '../../lib/router';
import { plural } from '../../../core/routing';
import { refusal, type LeftOut } from '../../../core/subscribeGuard';
import { BindingLines } from '../bindings/BindingEffect';
import { Level, Panel } from '../ui';
import { Check } from './fields';

/** Parts of the last step that are the same in every guided workflow. */

/** An import can bring thousands, which no page can show at once and nobody reads one by one. */
const MANY = 200;
const More = ({ of }: { of: unknown[] }) => (of.length > MANY ? <li>And {of.length - MANY} more.</li> : null);

export function FindingsPanel<S extends number>({ review: r, accepted, onAccept, onStep }: { review: Effect<S>; accepted?: string; onAccept: (evidence: string | undefined) => void; onStep: (s: S) => void }) {
  const errors = r.added.filter((x) => x.finding.level === 'Error' && !x.was);
  return (
    <Panel title="Findings" note="The project as it would be, against the working copy now">
      <BindingLines of={r.bindings} />
      <Findings title="New" none="No new findings." items={r.added.filter((x) => !x.was)} onStep={onStep} />
      {r.added.some((x) => x.was) && <Findings title="Already there, now for another reason" items={r.added.filter((x) => x.was)} onStep={onStep} />}
      {r.unassessed.length > 0 && <><h3 className="as-gap">Newly not judged</h3><ul className="as-list">{r.unassessed.slice(0, MANY).map((u, i) => <li key={i}>{u.item}: {u.text}</li>)}<More of={r.unassessed} /></ul></>}
      {r.resolved.length > 0 && <><h3 className="as-gap">Resolved</h3><ul className="as-list">{r.resolved.slice(0, MANY).map((f) => <li key={f.id}>{f.item}: {f.text}</li>)}<More of={r.resolved} /></ul></>}
      <p className="as-hint as-gap">{r.existing} {r.existing === 1 ? 'finding was' : 'findings were'} there before and {r.existing === 1 ? 'is' : 'are'} not changed by this.</p>
      {errors.length > 0 && r.evidence && (
        <div className="callout error as-gap"><Check field="errors" checked={accepted === r.evidence} onChange={(on) => onAccept(on ? r.evidence : undefined)}>Apply with {errors.length === 1 ? 'this error' : `these ${errors.length} errors`} open. {errors.length === 1 ? 'It stays' : 'They stay'} in Checks and still {errors.length === 1 ? 'counts' : 'count'} against a release.</Check></div>
      )}
    </Panel>
  );
}

function Findings<S extends number>({ title, none, items, onStep }: { title: string; none?: string; items: Followup<S>[]; onStep: (s: S) => void }) {
  if (!items.length) return none ? <p style={{ fontSize: 13 }}>{none}</p> : null;
  return (
    <>
      <h3 className="as-gap">{title}</h3>
      <ul className="as-list" style={{ paddingLeft: 0, listStyle: 'none' }}>
        {items.slice(0, MANY).map(({ finding: f, step, target }) => (
          <li key={f.id} style={{ marginBottom: 8 }}>
            <Level level={f.level} /> <strong>{f.item}</strong>: {f.text}{' '}
            {step && <button type="button" className="sig-link" aria-label={`Mend in step ${step} of this guide: ${f.item}`} onClick={() => onStep(step)}>Mend in step {step} of this guide</button>}
            {target && <>{step ? ' or ' : ''}<button type="button" className="sig-link" onClick={() => navigate(target.screen, target.param, target.target)}>{step ? 'open' : 'Open'} {target.label} in the project</button></>}
          </li>
        ))}
        <More of={items} />
      </ul>
    </>
  );
}

/** What a workflow does not make of what was chosen, with the reason. */
function LeftOutPanel({ left }: { left: LeftOut[] }) {
  return (
    <Panel title="Left out" note={plural(left.length, 'subscription')}>
      <p>Everything else is made. Each can be made once the reason given for it is mended.</p>
      <ul className="as-list">{left.slice(0, MANY).map((x) => <li key={`${x.messageId} ${x.device}`}>{refusal(x)}</li>)}<More of={left} /></ul>
    </Panel>
  );
}

export function EditsPanel({ of: { items, nameOf, left } }: { of: Pick<Effect<number>, 'items' | 'nameOf' | 'left'> }) {
  return (<>
    {!!left?.length && <LeftOutPanel left={left} />}
    <Panel title="Proposed edits" note={`${items.length}`}>
      <ul className="as-list" style={{ paddingLeft: 0, listStyle: 'none' }}>
        {items.slice(0, MANY).map((i) => (
          <li key={i.key} style={{ marginBottom: 6 }}>
            <details>
              <summary>{kindLabel(i.collection)} {i.kind}: {i.name}</summary>
              {i.kind === 'modified' ? <ul className="as-list">{i.rows.flatMap((r) => linesOf(r, nameOf)).map((l) => <li key={l.key} style={{ overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}>{l.label}: {l.before ?? 'not set'} becomes {l.after ?? 'not set'}</li>)}</ul> : <p className="mono muted" style={{ marginTop: 4 }}>{i.label}</p>}
            </details>
          </li>
        ))}
        <More of={items} />
      </ul>
    </Panel>
  </>);
}

export const OneEdit = () => (
  <Panel title="One edit">
    <p style={{ fontSize: 13 }}>Applying changes the working copy in a single step, and Undo takes all of it back. It does not save, commit or release anything.</p>
  </Panel>
);
