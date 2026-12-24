import { lruField, nameOf, wiringOf } from '../../lib/installLru';
import { list, plural } from '../../lib/routing';
import { Pick } from '../guided/fields';
import { Panel } from '../ui';
import type { StepProps } from './InstallLru';

export function WiresStep({ at, draft, editLru, problems }: StepProps) {
  return (
    <div className="as-body">
      <div className="as-main">
        {draft.lrus.map((l, i) => {
          const ports = wiringOf(at, draft, l);
          return (
            <Panel key={l.id} title={nameOf(l, i)} note={`${ports.filter((x) => l.wires[x.port.id]).length} of ${plural(ports.length, 'port')} wired`}>
              {!ports.length && <p className="muted">This hardware has no port for a bus.</p>}
              <div className="as-form">
                {ports.map(({ port, sends, reads, buses }) => {
                  const chosen = l.wires[port.id] ?? '';
                  const uses = [sends.length && `Sends ${list(sends)}`, reads.length && `Reads ${list(reads)}`].filter(Boolean).join('. ');
                  return (
                    <Pick
                      key={port.id} field={lruField(l, `wire-${port.id}`)} label={`${port.id}, ${port.protocol}`} value={chosen} problems={problems} hint={uses || 'Not used by the interface'}
                      onChange={(bus) => editLru(l.id, (x) => { const { [port.id]: _was, ...wires } = x.wires; return { ...x, wires: bus ? { ...wires, [port.id]: bus } : wires }; })}
                    >
                      <option value="">Leave it free</option>
                      {buses.filter((b) => !b.why || b.bus.id === chosen).map((b) => <option key={b.bus.id} value={b.bus.id}>{b.bus.name}{b.why ? ' (not possible)' : ''}</option>)}
                    </Pick>
                  );
                })}
              </div>
              {ports.some((x) => x.buses.some((b) => b.why)) && (
                <details className="as-gap">
                  <summary>Buses ruled out</summary>
                  <ul className="as-list">{ports.flatMap((x) => x.buses.filter((b) => b.why).map((b) => <li key={`${x.port.id} ${b.bus.id}`}><strong>{b.bus.name}</strong>: {b.why}</li>))}</ul>
                </details>
              )}
            </Panel>
          );
        })}
      </div>
    </div>
  );
}
