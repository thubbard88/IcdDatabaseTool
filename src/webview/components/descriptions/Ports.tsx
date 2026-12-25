import type { DeviceType } from '../../model/types';
import { ratesText } from '../../lib/interfaces';
import { Panel } from '../ui';

/** Each port of the hardware, to read. It is edited in the form of the part and its ports. */
export function Ports({ type }: { type: DeviceType }) {
  const none = <span className="muted">Not stated</span>;
  return (
    <Panel title="Physical ports" note="What the hardware can do. The connector and its type are chosen on the installed LRU.">
      <div className="scroll-x">
        <table className="t" aria-label="Physical ports" style={{ minWidth: 820 }}>
          <thead><tr><th scope="col">Port</th><th scope="col">Protocol</th><th scope="col">Direction</th><th scope="col">Speed</th><th scope="col">Electrical</th><th scope="col">Connector pins</th><th scope="col">Most messages</th><th scope="col">Shared resource</th></tr></thead>
          <tbody>
            {type.ports.length === 0 && <tr><td colSpan={8} className="muted">No ports yet.</td></tr>}
            {type.ports.map((x) => (
              <tr key={x.id}>
                <th scope="row">{x.id}</th>
                <td>{x.protocol}{x.variant && <div className="muted">{x.variant}</div>}</td>
                <td>{x.direction ?? none}</td>
                <td>{x.rates?.length ? ratesText(x.rates) : none}</td>
                <td>{x.electrical ?? none}</td>
                <td>{x.connectorPins ?? none}</td>
                <td>{x.capacity ?? <span className="muted">No limit stated</span>}</td>
                <td>{x.resource ?? <span className="muted">None</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!!type.portChanges?.length && <ul className="as-list" aria-label="Changes under a released specification">{type.portChanges.map((x, i) => <li key={i}>{x.text}. {x.reason}</li>)}</ul>}
    </Panel>
  );
}
