import { deviceName, interfaceRevision } from '../../../core/instances/values';
import type { InstanceDesign } from '../../../core/instances/types';
import { Go } from '../../lib/router';
import { list } from '../../../core/routing';

/** Under the title of an installed LRU: the revision of its description that it is pinned to, and who shares it. */
export function Pinned({ design, device }: { design: InstanceDesign; /** InstalledDevice.id */ device: string }) {
  const x = design.devices.find((d) => d.id === device);
  const own = interfaceRevision(design, x?.interfaceRevision);
  const owner = design.interfaces.find((i) => i.revisions.some((r) => r.id === own?.id));
  if (!x || !own || !owner) return null;
  const type = design.deviceTypes?.find((t) => t.id === x.typeId);
  const shared = design.devices.filter((d) => d.id !== device && d.interfaceRevision === own.id).map((d) => deviceName(design, d.id));
  return (
    <div className="pinned">
      <p>
        Installed LRU of <strong>{own.name}, revision {own.label}</strong>{type && <span className="muted"> · {[type.name, type.partNumber].filter(Boolean).join(', ')}</span>}.{' '}
        <Go to="descriptions" target={{ interface: owner.id, revision: own.id }}>View description</Go>
      </p>
      <p>{shared.length ? `${list(shared)} ${shared.length === 1 ? 'shares' : 'share'} this revision.` : 'No other installed LRU shares this revision.'}</p>
      <p className="muted">Under Sends, a value marked <span className="value-here">set here</span> is of this LRU alone. The others come from the description.</p>
    </div>
  );
}
