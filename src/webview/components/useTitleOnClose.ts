import { useEffect, useRef } from 'react';
import { focusTitle } from '../lib/content';

/**
 * A form that closes takes the button that was pressed with it, and the focus falls to the body. It goes to the title of
 * the page then. Where the form put it somewhere else, such as the line that says what was done, it stays there.
 */
export function useTitleOnClose(open: boolean): void {
  const was = useRef(open);
  useEffect(() => {
    if (was.current && !open) focusTitle();
    was.current = open;
  }, [open]);
}
