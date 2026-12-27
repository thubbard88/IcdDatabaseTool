import { deviceMessages } from '../../core/coverage';
import { Go } from '../lib/router';
import { plural, roleOf } from '../../core/routing';
import { useProject } from '../model/store';
import type { Message } from '../../core/model/types';

/** The software mapping of a message in every device that publishes or subscribes to it. */
export function SoftwareTrace({ message }: { message: Message }) {
  const { project: p } = useProject();
  const users = p.devices.filter((d) => roleOf(p, message.id, d.id) !== '');
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {users.map(({ id }) => {
        const dm = deviceMessages(p, id).find((m) => m.message.id === message.id)!;
        const unmapped = dm.signals.length - dm.mapped;
        return (
          <div key={id} role="group" aria-label={`Software mapping of ${id}`}>
            <div className="msg-label">Software mapping · {id}</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13 }}>
              {dm.signals.filter((s) => s.mapping).map(({ signal, mapping }) => (
                <div key={signal.id}>
                  <div>{signal.name}</div>
                  <div className="mono secondary">{mapping!.variable} · {mapping!.requirement}</div>
                </div>
              ))}
              {unmapped > 0 && <div className="warn">{plural(unmapped, 'signal')} not yet mapped</div>}
              <div><Go to="software" param={id}>Open {id} signal bindings</Go></div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
