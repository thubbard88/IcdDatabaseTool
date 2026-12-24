import type { InterfaceFit } from '../../lib/replaceInterface';
import { list } from '../../lib/routing';
import { Panel } from '../ui';

/** Whether the interface of the LRU runs on the new hardware. Its messages and sources stay either way. */
export function InterfacePanel({ fit, device, ports = false }: { fit: InterfaceFit; device: string; /** Shows what each message needs. */ ports?: boolean }) {
  return (
    <Panel title="Interface" note={fit.label}>
      {fit.problems.length ? (
        <div className="callout warn" role="status">
          <strong>The interface does not fit this hardware</strong>
          <ul className="as-list">{fit.problems.map((x) => <li key={x}>{x}</li>)}</ul>
          <p>Choose hardware that it is made for, or make a revision of the interface for this hardware first. You can go on, and Checks shows an error until it is settled.</p>
        </div>
      ) : <p style={{ fontSize: 13 }}>{fit.label} is made for this hardware.</p>}
      <p className="as-hint as-gap">{device} keeps its interface, its messages and its sources.</p>
      {ports && fit.needs.length > 0 && (
        <div className="scroll-x as-gap">
          <table className="t" aria-label="What the interface needs">
            <thead><tr><th scope="col">Message or input</th><th scope="col">Ports the interface allows</th><th scope="col">On the new hardware</th></tr></thead>
            <tbody>{fit.needs.map((x) => <tr key={`${x.sent} ${x.name}`}><th scope="row">{x.name}<div className="muted">{x.sent ? 'Sent' : 'Read'}{x.required ? ', required' : ''}</div></th><td>{list(x.ports) || 'None'}</td><td>{list(x.there) || <span className="warn">None of them</span>}</td></tr>)}</tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
