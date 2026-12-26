import { isPacked, lackingOn, type Sent } from '../../lib/descriptions/packings';
import type { Missing } from '../../lib/eligibility';
import { Go } from '../../lib/router';
import { plural } from '../../lib/routing';
import { useProject } from '../../model/store';
import { Panel } from '../ui';

/** Each thing that is not stated, as a way to where it is entered. Alike things are told apart by what they are about. */
export function MissingLinks({ missing }: { missing: Missing[] }) {
  const seen = new Set<string>();
  const all = missing.filter((x) => { const k = `${x.about} ${x.lacks} ${JSON.stringify(x.at)}`; return !seen.has(k) && !!seen.add(k); });
  return (
    <>
      {all.map((x, i) => (
        <span key={`${x.about} ${x.lacks} ${JSON.stringify(x.at)}`}>
          {i > 0 && '; '}
          {/* The way back is to the section the link was followed from, which is in the address. */}
          <Go to={x.at.screen} param={x.at.param} target={x.at.target} comeBack={{ label: 'the description', row: `missing ${x.about} ${x.lacks}` }}>{x.about ? `${x.about} ${x.lacks}` : x.lacks}</Go>
        </span>
      ))}
    </>
  );
}

export const completeText = (sent: Sent[]): string => (sent.length ? `${sent.filter((x) => x.complete).length} of ${sent.length}` : 'No message yet');

/** Whether each message is completely defined: its logical properties, and its packing on each port. Nothing of an aircraft is asked. */
export function Complete({ sent }: { sent: Sent[] }) {
  const { project } = useProject();
  if (!sent.length) return null;
  return (
    <Panel title="Is each definition complete?" note="Logical properties, and packing on its ports">
      <div className="scroll-x">
        <table className="t" aria-label="Definition complete" style={{ minWidth: 680 }}>
          <thead><tr><th scope="col">Message</th><th scope="col">Signals</th><th scope="col">Logical layer</th><th scope="col">Packing on its ports</th><th scope="col">Definition</th></tr></thead>
          <tbody>
            {sent.map((s) => (
              <tr key={s.output.id}>
                <th scope="row">{s.message ? <>{s.message.name} {s.message.label}</> : <span className="error">{s.output.definition} (does not exist)</span>}</th>
                <td>{s.message?.signalIds.length ?? 0}</td>
                <td>{!s.message ? null : s.logical.length ? <MissingLinks missing={s.logical} /> : <span className="ok">{plural(s.message.signalIds.length, 'signal')} complete</span>}</td>
                <td>
                  {s.message && s.ports.filter(isPacked).map((port) => {
                    const lacking = lackingOn(project, s, port);
                    return <div key={port.id}>{port.id}: {lacking.length ? <MissingLinks missing={lacking} /> : <span className="ok">{plural(s.packings.filter((x) => x.ports.includes(port.id)).reduce((n, x) => n + x.encoding.frames.length, 0), 'frame or word', 'frames or words')}</span>}</div>;
                  })}
                  {s.message && !s.ports.filter(isPacked).length && (s.ports.length ? <span className="muted">Channel and scaling come with the installed LRU</span> : <span className="warn">No port chosen</span>)}
                  {/* What no port accounts for. */}
                  {s.message && !s.ports.filter(isPacked).length && s.packings.some((x) => x.missing.some((m) => m.layer === 'physical')) && <div><MissingLinks missing={s.packings.flatMap((x) => x.missing.filter((m) => m.layer === 'physical'))} /></div>}
                </td>
                <td>{s.complete ? <span className="badge ok">Complete</span> : <span className="badge warn">Incomplete</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
