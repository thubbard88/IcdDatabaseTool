import type { InstanceDesign, InterfaceRevision } from '../instances/types';

/** What a description is called: the unit that it is for, or its own name where it is for several or none. */
export const titled = (d: Pick<InstanceDesign, 'deviceTypes'>, r: InterfaceRevision): string => (r.typeIds.length === 1 ? d.deviceTypes?.find((t) => t.id === r.typeIds[0])?.name : undefined) ?? r.name;
