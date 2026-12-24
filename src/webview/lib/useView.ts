import { useCallback } from 'react';
import { useProject } from '../model/store';
import { belongTo, keepView, useKept } from './router';

/**
 * State of a screen that is no part of the project: its search, grouping and
 * sorting. It outlives the screen, and Back and Forward bring it back as it was
 * when that place was left. The key is the ID of the screen, or starts with it
 * and a slash. It goes with the data folder it was used on.
 */
export function useView<V>(key: string, initial: V): [V, (next: V) => void] {
  belongTo(useProject().opening);
  const kept = useKept<V>(key);
  return [kept ?? initial, useCallback((next: V) => keepView(key, next), [key])];
}
