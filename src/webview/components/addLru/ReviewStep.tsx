import { hasRates, NEW_TYPE, type LruDraft, type LruReview, type StepId } from '../../lib/addLru';
import { list } from '../../../core/routing';
import type { Project } from '../../../core/model/types';
import { EditsPanel, FindingsPanel, OneEdit } from '../guided/ReviewParts';
import { RouteChanges } from '../interfaces/RouteChanges';
import { KeyValue, Panel } from '../ui';
import { portFacts } from './AddLru';
import { someOf } from './DeviceStep';
import { TimingInputs } from './WiringStep';

const none = <span className="warn">Not defined</span>;

export function ReviewStep({ base, draft, review: r, accepted, onAccept, onStep }: { base: Project; draft: LruDraft; review: LruReview; accepted?: string; onAccept: (evidence: string | undefined) => void; onStep: (s: StepId) => void }) {
  const { device, type } = r;
  const isNew = draft.typeId === NEW_TYPE;
  const wired = r.ports.filter((x) => x.bus).length;
  return (
    <div className="as-body two">
      <div className="as-main">
        {device && (
          <Panel title={device.id} note="New LRU">
            <KeyValue rows={[
              ['Permanent ID', <span className="mono">{device.uid}</span>], ['What it is', device.title], ['Subsystem', r.candidate.subsystems.find((s) => s.id === device.subsystemId)?.name],
              ['LRU type', type && `${type.name}${type.revision ? `, revision ${type.revision}` : ''}, ${isNew ? 'new' : 'used as it is'}`], ['Manufacturer', type?.manufacturer], ['Part number', type?.partNumber ?? device.hardwarePart],
            ]} />
            {r.others.length > 0 && <p className="as-gap" style={{ fontSize: 13 }}>{someOf(r.others)} {r.others.length === 1 ? 'is' : 'are'} the same type. {r.others.length === 1 ? 'Its' : 'Their'} ports, wiring and sampling stay as they are.</p>}
          </Panel>
        )}
        <Panel title="Ports" note={`${wired} wired, ${r.ports.length - wired} free`}>
          <div className="scroll-x">
            <table className="t" aria-label="Port inventory" style={{ minWidth: 700 }}>
              <thead><tr><th scope="col">Port</th><th scope="col">Protocol</th><th scope="col">Direction</th><th scope="col">Supported rates, bit/s</th><th scope="col">Connector</th><th scope="col">Most messages</th><th scope="col">Wired to</th></tr></thead>
              <tbody>
                {r.ports.map(({ port, bus, open }) => {
                  const f = portFacts(port, hasRates(port.protocol));
                  return (
                    <tr key={port.id}>
                      <th scope="row">{port.id}</th><td>{f.protocol}{open.includes('protocol variant') && <div className="warn">Variant not defined</div>}</td><td>{f.direction ?? none}</td><td>{f.rates ?? none}</td>
                      <td>{port.connectorPins ?? <span className="muted">Not set</span>}</td><td>{port.capacity ?? <span className="muted">No limit given</span>}</td><td>{bus ?? <span className="muted">Free</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Panel>
        <Panel title="Connections affected">
          {r.buses.length ? (
            <ul className="as-list">{r.buses.map((b) => <li key={b.bus}><strong>{b.bus}</strong>: {device?.id} joins with {list(b.ports)}. {b.with.length ? `${someOf(b.with)} ${b.with.length === 1 ? 'stays' : 'stay'} wired as before.` : b.also.length ? '' : 'Nothing else is on it yet.'}{b.also.length > 0 && ` ${someOf(b.also)} ${b.also.length === 1 ? 'is' : 'are'} wired to it by this draft too.`}</li>)}</ul>
          ) : <p style={{ fontSize: 13 }}>None. Every port is free.</p>}
          <div className="as-gap"><RouteChanges changes={r.routes} /></div>
        </Panel>
        <FindingsPanel review={r} accepted={accepted} onAccept={onAccept} onStep={onStep} />
      </div>
      <aside className="as-side" aria-label="About the change">
        <Panel title="Timing inputs"><TimingInputs base={base} draft={draft} /></Panel>
        <EditsPanel of={r} />
        <OneEdit />
      </aside>
    </div>
  );
}
