import { createContext, useContext, useEffect, useId } from 'react';

/** Told by each editor in the panel whether it is open. Absent outside the panel. */
export const Unfinished = createContext<((editor: string, open: boolean) => void) | undefined>(undefined);

/** For an editor that can stand in the properties panel: while it is open, choosing another record keeps it, with what is typed, instead of dropping it. */
export function useUnfinished(open: boolean): void {
  const tell = useContext(Unfinished);
  const id = useId();
  useEffect(() => {
    if (!tell || !open) return;
    tell(id, true);
    return () => tell(id, false);
  }, [tell, id, open]);
}
