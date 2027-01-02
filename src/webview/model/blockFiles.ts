import { useSyncExternalStore } from 'react';
import type { Agreed, BlocksCompared } from '../../core/blocks/compared';
import { host } from './host';

/**
 * What the host last said of the files of the blocks of the open project (#436), and what the page asks it. Not part of the
 * project, and nothing of it is saved.
 */
export interface BlocksSaid { text: string; bad?: true; ask?: Agreed[]; place?: string }
export interface BlockFilesState {
  /** Of the opening that is on screen. Undefined: there is no host. */
  session?: number;
  /** Undefined: nothing was compared yet. */
  compared?: BlocksCompared;
  /** The project was saved after that, and the host compares it again. */
  again?: true;
  said?: BlocksSaid;
  /** What `said` answers: the ID of the block whose source was asked for, or "write". */
  about?: string;
}

let state: BlockFilesState = {};
const listeners = new Set<() => void>();
function keep(next: BlockFilesState): void {
  state = next;
  listeners.forEach((l) => l());
}

/** Another project was opened, or the same one again. */
export const resetBlockFiles = (session?: number): void => keep({ session });
export function heardCompared(compared: BlocksCompared): void {
  if (compared.session === state.session) keep({ ...state, compared, again: undefined });
}
/** What was compared is of the version before. */
export const heardSaved = (): void => { if (state.compared) keep({ ...state, again: true }); };
export function heardSaid({ session, type: _type, ...said }: { type: 'blocksSaid'; session: number } & BlocksSaid): void {
  if (session === state.session) keep({ ...state, said });
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const useBlockFiles = (): BlockFilesState => useSyncExternalStore(subscribe, () => state);

type Ask = { ask: 'compare' } | { ask: 'write'; agreed: Agreed[]; place?: string } | { ask: 'open'; block: string };
export function askBlocks(ask: Ask): void {
  if (state.session === undefined) return;
  // What was said before is of what was asked before.
  keep({ ...state, said: undefined, about: ask.ask === 'open' ? ask.block : ask.ask === 'write' ? 'write' : undefined });
  host()?.postMessage({ type: 'blocks', session: state.session, ...ask });
}
