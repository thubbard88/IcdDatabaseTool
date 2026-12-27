import type { Description } from '../../../core/descriptions/list';
import type { Sent } from '../../../core/descriptions/packings';
import type { InterfaceRevision } from '../../../core/instances/types';
import { SETTINGS } from '../../../core/instances/values';
import { Go } from '../../lib/router';
import { SETTING_NAMES } from '../instances/InterfaceEditor';
import { RevisionState } from '../instances/Revisions';
import { ChipGroup, KeyValue, Panel } from '../ui';

/** The part, the specification and its revision, and who is installed from it. */
export function Overview({ description: x, revision: r, sent, onRevision }: { description: Description; revision?: InterfaceRevision; sent: Sent[]; onRevision: (id: string) => void }) {
  return (
    <>
      <Panel title="Part" note="The hardware">
        {x.type ? (
          <KeyValue rows={[['Name', x.type.name || undefined], ['Manufacturer', x.type.manufacturer || undefined], ['Part number', x.type.partNumber || undefined], ['Hardware revision', x.type.revision || undefined], ['LRU type', <span className="mono">{x.type.id}</span>]]} />
        ) : <p className="muted">The specification names no hardware that is in the project.</p>}
      </Panel>
      <Panel title="Specification" note="What it sends and needs">
        {r ? (
          <div className="stack">
            {x.owner!.revisions.length > 1 && <ChipGroup label="Revision" value={r.id} onChange={onRevision} options={x.owner!.revisions.map((y) => ({ value: y.id, label: y.label }))} />}
            <KeyValue rows={[['Name', r.name], ['Revision', <>{r.label}: <RevisionState revision={r} /></>], ['Description', <span className="mono">{x.owner!.id}</span>]]} />
            {r.description && <p>{r.description}</p>}
            {r.origin && <p>From {r.origin.supplier}{r.origin.source && `, ${r.origin.source}`}{r.origin.label !== r.label && `, where it is ${r.origin.label}`}. <span className="mono muted" style={{ overflowWrap: 'anywhere' }}>{r.origin.id}</span></p>}
            {sent.length > 0 && (
              <div className="scroll-x">
                <table className="t" aria-label="What each installed LRU may set" style={{ minWidth: 420 }}>
                  <thead><tr><th scope="col">Message</th><th scope="col">Required</th><th scope="col">Each LRU may set</th></tr></thead>
                  <tbody>{sent.map(({ output: o, message }) => <tr key={o.id}><th scope="row">{message ? `${message.name} ${message.label}` : <span className="error">{o.definition} (does not exist)</span>}<div className="mono muted">{o.id}</div></th><td>{o.required ? 'Yes' : 'No'}</td><td>{SETTINGS.filter((s) => o.configurable.includes(s)).map((s) => SETTING_NAMES[s]).join(', ') || <span className="muted">Nothing</span>}</td></tr>)}</tbody>
                </table>
              </div>
            )}
          </div>
        ) : <p className="muted">Nothing yet: so far only the part and its ports are described.</p>}
      </Panel>
      <Panel title="Installed LRUs">
        {x.installed.length ? <ul>{x.installed.map((y) => <li key={y.id}><Go to="devices" param={y.id}>{y.name ?? y.id}</Go></li>)}</ul> : <p className="muted">None yet.</p>}
      </Panel>
      <Panel title="Comes with the installed LRU">
        <p>Wait for the bus, receivers and end-to-end delay depend on the aircraft. They are shown on the installed LRU, and none of them is needed to complete a definition.</p>
      </Panel>
    </>
  );
}
