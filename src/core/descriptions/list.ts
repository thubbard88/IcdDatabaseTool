import type { DeviceType } from '../model/types';
import type { InstalledDevice, InstanceDesign, InterfaceDefinition, InterfaceRevision } from '../instances/types';
import type { Target } from '../../webview/lib/router';

/**
 * An LRU description is no record of its own. It is an LRU type, which says the part and its ports, together with an
 * interface, which says what the unit sends and needs. The interface names the types it runs on, so the two are joined
 * here, and every case the data allows has a place:
 *
 * - a type without an interface: a description that says only the ports so far;
 * - an interface without a type that exists: a description that says only the traffic;
 * - an interface that runs on several types: one description for each, which share what is sent and needed;
 * - several interfaces on one type: one description for each, which share the ports.
 */
export interface Description {
  key: string;
  type?: DeviceType;
  owner?: InterfaceDefinition;
  /** LRUs installed from it, whichever revision of the interface they have. */
  installed: InstalledDevice[];
}

export const newest = (x: InterfaceDefinition): InterfaceRevision => x.revisions[x.revisions.length - 1];
const typesOf = (x: InterfaceDefinition) => new Set(x.revisions.flatMap((r) => r.typeIds));

export function descriptionsOf(d: InstanceDesign): Description[] {
  const types = d.deviceTypes ?? [];
  const has = (x: InstalledDevice, owner: InterfaceDefinition) => owner.revisions.some((r) => r.id === x.interfaceRevision);
  const known = new Set(d.interfaces.flatMap((x) => x.revisions.map((r) => r.id)));
  const out = types.flatMap((type): Description[] => {
    const mine = d.devices.filter((x) => x.typeId === type.id);
    const owners = d.interfaces.filter((x) => typesOf(x).has(type.id));
    if (!owners.length) return [{ key: type.id, type, installed: mine.filter((x) => x.interfaceRevision === undefined || !known.has(x.interfaceRevision)) }];
    return owners.map((owner) => ({ key: `${type.id} ${owner.id}`, type, owner, installed: mine.filter((x) => has(x, owner)) }));
  });
  for (const owner of d.interfaces) {
    const placed = out.filter((x) => x.owner === owner);
    const rest = d.devices.filter((x) => has(x, owner) && !placed.some((y) => y.installed.includes(x)));
    if (!placed.length) out.push({ key: owner.id, owner, installed: rest });
    // Its hardware is not one the interface names. That is a finding of Checks; here the LRU is only not lost.
    else placed[0].installed.push(...rest);
  }
  return out;
}

/** LRUs of the hardware of a description that are not installed from any interface. */
export const looseOf = (d: InstanceDesign, x: Description): InstalledDevice[] => (x.type && x.owner ? d.devices.filter((y) => y.typeId === x.type!.id && y.interfaceRevision === undefined) : []);

export const titleOf = (x: Description): string => x.type?.name || (x.owner && newest(x.owner).name) || x.key;
export const targetOf = (x: Description, revision?: string): Target => ({ ...(x.type ? { type: x.type.id } : {}), ...(x.owner ? { interface: x.owner.id } : {}), ...(revision ? { revision } : {}) });

/** The one an address names. A way there from elsewhere names only one half of it. */
export function findDescription(all: Description[], t: Target | undefined): Description | undefined {
  if (!t?.type && !t?.interface) return undefined;
  return all.find((x) => (!t.type || x.type?.id === t.type) && (!t.interface || x.owner?.id === t.interface))
    ?? all.find((x) => !!t.interface && x.owner?.id === t.interface) ?? all.find((x) => !!t.type && x.type?.id === t.type);
}

/** Others that share a half with this one, so that an edit of that half is one of theirs too. */
export const sharing = (all: Description[], x: Description): { ports: Description[]; traffic: Description[] } => ({
  ports: all.filter((y) => y !== x && !!x.type && y.type === x.type), traffic: all.filter((y) => y !== x && !!x.owner && y.owner === x.owner),
});
