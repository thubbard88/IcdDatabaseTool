import { useSyncExternalStore } from 'react';
import type { RequirementRead } from '../../core/requirementsList/report';

/**
 * What the host last said of the requirement files of the open project (#444). It is not part of the project, and nothing of
 * it is saved. Undefined: the project names no files, or there is no host.
 */
let read: RequirementRead | undefined;
const listeners = new Set<() => void>();

export function keepRequirementFiles(next: RequirementRead | undefined): void {
  if (next === read) return;
  read = next;
  listeners.forEach((l) => l());
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export const useRequirementFiles = (): RequirementRead | undefined => useSyncExternalStore(subscribe, () => read);
