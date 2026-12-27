import type { Project } from '../../core/model/types';
import type { InstanceDesign } from './instances/types';

/** The shared definitions and published instances behind what generated code is made of. */
export type CodeRecords = Pick<InstanceDesign, 'definitions' | 'interfaces' | 'messages' | 'realizations'>;

/** Kept in the project beside its present form. Absent on one that was put together by hand. */
export const recordsOf = (p: Project): CodeRecords | undefined => (p as { records?: CodeRecords }).records;

/** What the names of each instance end in, by message: "ADC_L". One without a code keeps the name of its message. */
export const instanceCodes = (p: Project): Map<string, string> => new Map(recordsOf(p)?.messages.flatMap((m) => (m.code ? [[m.id, m.code] as const] : [])));
