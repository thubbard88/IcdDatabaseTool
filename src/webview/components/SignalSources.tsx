import { Go } from '../lib/router';
import { list, plural } from '../../core/routing';
import type { ReactNode } from 'react';
import type { Carried } from '../../core/signalPlaces';
import type { Signal } from '../../core/model/types';
import { Id, Panel } from './ui';

/** Who sends the signal, and who gets it from each of them. A receiver that a source does not reach stays in its row: another source does not stand in for it. */
export function SignalSources({ signal, sources, children }: { signal: Signal; sources: Carried[]; children?: ReactNode }) {
  return (
    <Panel title="Sources" note={`${plural(sources.length, 'source')}, one definition`}>
      <div className="scroll-x">
        <table className="t" aria-label={`Sources of ${signal.name}`}>
          <thead><tr><th scope="col">Source</th><th scope="col">Message</th><th scope="col">Receivers</th></tr></thead>
          <tbody>
            {sources.map(({ message: m, publishers, subscribers, lost, places, without }) => {
              const buses = [...new Set([...places.map((x) => x.realization), ...without].filter((r) => !r.example).map((r) => r.bus))];
              return (
                <tr key={m.id}>
                  <th scope="row">{publishers.length ? publishers.map((d) => <div key={d}><Go to="devices" param={d} className="whole">{d}</Go></div>) : <span className="error">No publisher</span>}</th>
                  <td><Go to="messages" param={m.id}>{m.name}</Go><div><Id>{m.id}</Id></div><div className="muted whole">{buses.length ? `on ${list(buses)}` : <span className="warn">Not on a bus</span>}</div></td>
                  <td>
                    {subscribers.length === 0 && <span className="warn">No receiver</span>}
                    <div className="sig-receivers">{subscribers.map((d) => <div key={d}><Go to="devices" param={d} className="whole">{d}</Go>{lost.includes(d) && <> <span className="error">not delivered</span></>}</div>)}</div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {children}
    </Panel>
  );
}
