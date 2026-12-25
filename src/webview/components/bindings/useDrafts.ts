import { useMemo } from 'react';
import { useView } from '../../lib/useView';
import type { Draft } from './DraftInput';

/** Which box: the LRU by name, the row, the column and the field. */
export const boxAt = (device: string, row: string, col: string, field: string): string => JSON.stringify([device, row, col, field]);
export const boxOf = (place: string): { device: string; row: string; col: string; field: string } => {
  const [device, row, col, field] = JSON.parse(place) as string[];
  return { device, row, col, field };
};

/** What was typed on the page and not taken, for as long as the folder is open. */
export function useDrafts(): { held: ReadonlyMap<string, Draft>; hold: (place: string, draft?: Draft) => void } {
  const [all, setAll] = useView<Record<string, Draft>>('software/drafts', {});
  return useMemo(() => ({
    held: new Map(Object.entries(all)),
    hold: (place, draft) => {
      const { [place]: _old, ...rest } = all;
      setAll(draft ? { ...rest, [place]: draft } : rest);
    },
  }), [all, setAll]);
}
