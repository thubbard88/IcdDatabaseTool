import { channelsOf } from '../../../core/analogPolicy';
import { list, plural, signalById } from '../../../core/routing';
import type { Project } from '../../../core/model/types';
import { Panel } from '../ui';
import { Editing } from '../readOnly/Editing';

/** Says what deleting an analog channel, or with none its link, takes with it. Asked the same way as on Discretes. */
export function DeleteAnalog({ project: p, bus, channel, onDelete, onCancel }: { project: Project; bus: string; channel?: string; onDelete: () => void; onCancel: () => void }) {
  const channels = p.realizations.filter((r) => r.bus === bus).flatMap((r) => channelsOf(p, r)).filter((c) => !channel || c.id === channel);
  const names = list(channels.map((c) => `${signalById(p, c.signalId)?.name ?? c.signalId} (${c.id})`));
  const ports = p.devices.flatMap((d) => d.ports.filter((x) => x.bus === bus).map((x) => `${d.id} ${x.name}`));
  const what = channel ?? bus;
  return (
    <Panel title={`Delete ${what}`}>
      <div role="group" aria-label={`Delete ${what}`} style={{ fontSize: 13 }} onKeyDown={(e) => { if (e.key === 'Escape') onCancel(); }}>
        <ul style={{ margin: 0, paddingLeft: 18 }}>
          {channel ? <li>Deletes the channel of {names}, with the figures of its ends. The link {bus} stays.</li> : <li>Deletes the link {bus}{channels.length ? ` with ${plural(channels.length, 'channel')}: ${names}` : ''}.</li>}
          {!channel && ports.length > 0 && <li>Takes {list(ports)} off the link.</li>}
          {!channel && <li>Connector pins that name the link are left as they are.</li>}
          <li>The signals, messages and roles on Routing stay.</li>
        </ul>
        <div className="row" style={{ marginTop: 12 }}>
          <Editing><button type="button" className="btn danger" onClick={onDelete}>Delete</button></Editing>
          <button type="button" className="btn" onClick={onCancel} autoFocus>Cancel</button>
        </div>
      </div>
    </Panel>
  );
}
