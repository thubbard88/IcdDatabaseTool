import type { InstanceDesign } from '../instances/types';
import type { Design, Project } from '../model/types';

/**
 * A project as it is kept, from format 4 on: in a folder, in a database, and on
 * its way between the extension and the workbench. Devices and buses are
 * referred to by ID, and it holds nothing that can be worked out from the rest:
 * no roles, no message with its content, no whole frames.
 *
 * The order of a list means something, as results name records in it, so
 * storage gives each list back in the order in which it got it.
 */
export type StoredProject = Omit<Project, keyof Design | 'committed'> & InstanceDesign & { committed: InstanceDesign };

/** Everything held for a project, by name, including parts this version does not know. Of any shape: `checked` looks at that. */
export type Content = Record<string, unknown>;
