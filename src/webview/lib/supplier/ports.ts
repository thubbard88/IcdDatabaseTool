import type { InstanceDesign, InterfaceRevision } from '../../../core/instances/types';
import type { DeviceType, PortType, Project } from '../../../core/model/types';
import type { Comparison } from '../../../core/supplier/compare';
import { heldOn, type Held } from '../../../core/supplier/held';
import { canRepack } from '../descriptions/repack';

/** The ports through which a revision sends words or frames, so that a sheet can be compared with them. */
export function portsToCompare(p: Project, d: InstanceDesign, r: InterfaceRevision): { type?: DeviceType; ports: PortType[] } {
  const type = d.deviceTypes?.find((t) => r.typeIds.includes(t.id));
  return { type, ports: (type?.ports ?? []).filter((x) => x.direction !== 'Receive' && canRepack(x) && heldOn(p, d, r, x).length > 0) };
}

/** Other ports of the same kind that send a message in which something changes. It is one message, so it changes there too. */
export function changesToo(r: InterfaceRevision, ports: PortType[], port: PortType, c: Comparison, held: Held[]): string[] {
  const keys = new Set([...c.rows.filter((x) => x.state === 'changed').map((x) => x.held!.key), ...c.gone.filter((x) => x.is === 'remove').map((x) => x.held.key)]);
  const encodings = new Set(held.filter((h) => keys.has(h.key)).map((h) => h.encoding));
  const sent = new Set(r.outputs.filter((o) => o.encodings.some((e) => encodings.has(e))).flatMap((o) => o.ports));
  return ports.filter((x) => x.id !== port.id && x.protocol === port.protocol && sent.has(x.id)).map((x) => x.id);
}

/** Signals that leave their word or frame for another label or ID, while others of it are not in the sheet and stay behind. */
export function leftBehind(c: Comparison, held: Held[]): string[] {
  const listed = new Map(c.rows.flatMap((x) => (x.held ? [[x.held.key, x] as const] : [])));
  const waits = new Set(held.filter((h) => !listed.has(h.key)).map((h) => h.frame));
  return c.gone.length ? [] : [...listed.values()].filter((x) => waits.has(x.held!.frame) && x.differences.some((y) => y.is === 'take' && (y.field === 'label' || y.field === 'address'))).map((x) => x.held!.signal.name);
}
