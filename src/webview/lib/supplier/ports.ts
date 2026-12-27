import type { InstanceDesign, InterfaceRevision } from '../../../core/instances/types';
import type { DeviceType, PortType, Project } from '../../../core/model/types';
import { heldOn } from '../../../core/supplier/held';
import { canRepack } from '../descriptions/repack';

/** The ports through which a revision sends words or frames, so that a sheet can be compared with them. */
export function portsToCompare(p: Project, d: InstanceDesign, r: InterfaceRevision): { type?: DeviceType; ports: PortType[] } {
  const type = d.deviceTypes?.find((t) => r.typeIds.includes(t.id));
  return { type, ports: (type?.ports ?? []).filter((x) => x.direction !== 'Receive' && canRepack(x) && heldOn(p, d, r, x).length > 0) };
}
