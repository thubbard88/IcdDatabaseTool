import type { BusDraft, BusReview, StepId } from '../../lib/addBus';
import { editText, NOT_SET } from '../../lib/guided/hardware';
import { EditsPanel, FindingsPanel, OneEdit } from '../guided/ReviewParts';
import { KeyValue, Panel } from '../ui';
import { Connections, Unavailable } from './ConnectivityStep';

export function ReviewStep({ draft, review: r, accepted, onAccept, onStep }: { draft: BusDraft; review: BusReview; accepted?: string; onAccept: (evidence: string | undefined) => void; onStep: (s: StepId) => void }) {
  const { bus } = r;
  return (
    <div className="as-body two">
      <div className="as-main">
        {bus && (
          <Panel title={bus.name} note="New bus">
            <KeyValue rows={[['Permanent ID', <span className="mono">{bus.id}</span>], ['Protocol', bus.protocol], ...bus.settings.map(([label, value]): [string, string | undefined] => [label, value === NOT_SET ? undefined : value])]} />
          </Panel>
        )}
        <Panel title="Connections">
          <Connections of={r} />
          <p className="as-hint as-gap">No other wiring changes. Ports in use stay where they are.</p>
        </Panel>
        {draft.staged.length > 0 && <Panel title="Hardware defined for it"><ul className="as-list">{draft.staged.map((e, i) => <li key={i}>{editText(r.candidate, e)}</li>)}</ul></Panel>}
        <FindingsPanel review={r} accepted={accepted} onAccept={onAccept} onStep={onStep} />
      </div>
      <aside className="as-side" aria-label="About the change">
        <Unavailable of={r} />
        <EditsPanel items={r.items} />
        <OneEdit />
      </aside>
    </div>
  );
}
