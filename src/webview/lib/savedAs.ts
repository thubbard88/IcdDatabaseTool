import type { Project } from '../../core/model/types';

/**
 * Which versions of a project differ only by a save. A save is no edit, but it gives the project again as a new object,
 * so whatever remembers "the project I was worked out from" asks here rather than comparing the objects.
 */
const content = new WeakMap<Project, object>();

/** `stored` is `from` as a save left it. Only the store calls this. */
export function savedAs(stored: Project, from: Project): void {
  const same = content.get(from) ?? {};
  content.set(from, same);
  content.set(stored, same);
}

/** True when nothing was edited between the two: they are one object, or saves lie between them. */
export const unedited = (a: Project | undefined, b: Project | undefined): boolean => a === b || (!!a && !!b && content.has(a) && content.get(a) === content.get(b));
