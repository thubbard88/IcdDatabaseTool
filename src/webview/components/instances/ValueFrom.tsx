import type { ReactNode } from 'react';

/** A value of one installation and where it is from: "0x18F from 1.2", "50 Hz · inherited" or "0x190 set here". */
export function ValueFrom({ children, here, from, refused }: {
  children?: ReactNode;
  /** Set on this LRU. Otherwise it is the shared one. */
  here: boolean;
  /** Label of the revision that has the shared value. Without one, what is not set here reads "inherited". */
  from?: string;
  /** Set here although the interface does not permit it. */
  refused?: boolean;
}) {
  const word = refused ? 'set here, not permitted' : here ? 'set here' : from === undefined ? 'inherited' : `from ${from}`;
  return <>{children}{children !== undefined && (!here && from === undefined ? ' · ' : ' ')}<span className={refused ? 'error' : here ? 'value-here' : 'muted'}>{word}</span></>;
}
