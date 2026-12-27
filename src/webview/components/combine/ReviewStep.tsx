import { namesOfAll, type CombineDraft, type StepId } from '../../lib/combine';
import type { CombineReview } from '../../lib/combineReview';
import type { InstanceDesign } from '../../../core/instances/types';
import { deviceOf, interfaceRevision } from '../../../core/instances/values';
import { list, plural } from '../../../core/routing';
import { EditsPanel, FindingsPanel, OneEdit } from '../guided/ReviewParts';
import { RouteChanges } from '../interfaces/RouteChanges';
import { Requirements } from '../replaceLru/ReviewStep';
import { KeyValue, Panel } from '../ui';

export function ReviewStep({ d, draft, review: r, accepted, onAccept, onStep }: { d: InstanceDesign; draft: CombineDraft; review: CombineReview; accepted?: string; onAccept: (evidence: string | undefined) => void; onStep: (s: StepId) => void }) {
  const { plan } = r;
  const after = plan.design;
  const pin = after && interfaceRevision(after, deviceOf(after, draft.model)?.interfaceRevision);
  const here = plan.compared.flatMap((x) => x.comparison.differences).filter((y) => y.outcome === 'set here').length;
  return (
    <div className="as-body two">
      <div className="as-main">
        {after && pin && (
          <Panel title={`${namesOfAll(d, draft)} share ${pin.name} ${pin.label}`}>
            <KeyValue rows={[
              ['LRU type', after.deviceTypes?.find((t) => t.id === deviceOf(after, draft.model)?.typeId)?.name],
              ['Shared messages', plan.shared.length ? list(plan.shared) : 'None'],
              ['Definitions', `${d.definitions.length} become ${after.definitions.length}`],
              ['Set for one LRU', here ? plural(here, 'value') : 'Nothing'],
              ['Names that change', plan.names.length ? <button type="button" className="sig-link" onClick={() => onStep(6)}>{plural(plan.names.length, 'name')}</button> : 'None'],
              ['Stays', `Every ID, ${plural(r.transmissions, 'message on a bus', 'messages on a bus')}, all subscriptions, all software variables and all wiring`],
            ]} />
            {plan.notes.length > 0 && <ul className="as-list as-gap">{plan.notes.map((n) => <li key={n.record + n.text}>{n.text}</li>)}</ul>}
          </Panel>
        )}
        <Panel title="Sent and received">
          <RouteChanges changes={r.routes} />
          <p className="as-gap" style={{ fontSize: 13 }}>{r.delays.length ? `${plural(r.delays.length, 'delay')} would change.` : 'No delay changes.'}</p>
        </Panel>
        <Panel title="Generated descriptions and requirements">
          <ul className="as-list">
            <li>{r.headers.length ? `Different code would be generated for ${list(r.headers)}, because of the names.` : r.headersOf ? `The generated code of their ${plural(r.headersOf, 'bus', 'buses')} stays the same.` : 'No code is generated for their buses.'}</li>
            <Requirements changes={r.requirements} />
          </ul>
        </Panel>
        <FindingsPanel review={r} accepted={accepted} onAccept={onAccept} onStep={onStep} />
      </div>
      <aside className="as-side" aria-label="About the change">
        <EditsPanel of={r} />
        <OneEdit />
      </aside>
    </div>
  );
}
