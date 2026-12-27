import { countText, limitedOf, unevenOf, unlimitedText, type Deliveries } from '../../../core/deliveries';
import { Go } from '../../lib/router';
import { list, plural } from '../../../core/routing';
import type { Project } from '../../../core/model/types';
import { Panel } from '../ui';
import { messageText } from '../../../core/sources';

/** Signals named one by one. The findings and Timing have the rest. */
const SHOWN = 8;

/** What has to arrive and what is known of it, with the receivers named where they differ. */
export function DeliveriesPanel({ project, deliveries }: { project: Project; deliveries: Deliveries }) {
  const limited = limitedOf(deliveries);
  const free = [...deliveries.signals.filter((x) => x.signal.endToEndMs === undefined), ...deliveries.discretes];
  if (!limited.length && !free.length) return null;
  const uneven = unevenOf(deliveries);
  const cut = deliveries.discretes.filter((x) => x.state === 'disconnected');
  const proven = limited.length > 0 && limited.every((x) => x.state === 'proven');
  return (
    <Panel title="Required deliveries">
      <p className="secondary" style={{ fontSize: 13, marginBottom: 8 }}>Each signal to each of its receivers, and each discrete. <Go to="health" param="latency">All of them, with their results</Go></p>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13, lineHeight: 1.5 }}>
        {limited.length > 0 && <div className={proven ? 'ok' : 'warn'}>{countText(limited)}</div>}
        {free.length > 0 && <div>{unlimitedText(free)}</div>}
        {uneven.slice(0, SHOWN).map(({ message, signal, groups }) => (
          <div key={`${message.id}/${signal.id}`}>
            <Go to="routing" param={message.id}>{signal.name}</Go> in {messageText(project, message)}: {groups.map((g) => `${list(g.receivers)} ${g.state}`).join('; ')}
          </div>
        ))}
        {uneven.length > SHOWN && <div className="muted">{plural(uneven.length - SHOWN, 'more signal')} with different results or none at a receiver.</div>}
        {cut.slice(0, SHOWN).map((x) => <div key={x.discrete.id}><Go to="discretes" param={x.discrete.id}>{x.discrete.name}</Go> on {x.link}: {x.receiver} disconnected</div>)}
        {cut.length > SHOWN && <div className="muted">{plural(cut.length - SHOWN, 'more discrete')} disconnected.</div>}
      </div>
    </Panel>
  );
}
