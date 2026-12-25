import { useSyncExternalStore } from 'react';

/**
 * The forms on screen with values that are not applied. Leaving one asks first:
 * the router for every change of address, and `leaving` for what closes a form
 * on the page it stands on. A form says so with useUnapplied, in components/Unapplied.tsx.
 */
export interface OpenEdit {
  /** Which form it is, for whoever closes only that one. */
  key: string;
  /** What the question calls it. */
  name: string;
  /** Closes the form, for one that would otherwise stay on screen with what was given up. */
  drop?: () => void;
}
interface Question { go: () => void; keys: string[] }

const open = new Set<OpenEdit>();
let question: Question | undefined;
const listeners = new Set<() => void>();
const put = (next: Question | undefined) => { if (next !== question) { question = next; listeners.forEach((l) => l()); } };

/** The properties panel keeps its forms while the page changes, so only a button of the panel itself, which names the key, asks about them. */
const PANEL = 'panel:';
export const inPanel = (key: string): string => PANEL + key;

const among = (keys: string[]) => [...open].filter((x) => (keys.length ? keys.includes(x.key) : !x.key.startsWith(PANEL)));

/** Returns what takes it off again. */
export function opened(edit: OpenEdit): () => void {
  open.add(edit);
  return () => {
    open.delete(edit);
    // The form has gone some other way, and with it what the question is about.
    if (question && !among(question.keys).length) put(undefined);
  };
}

/** Does it, once no edits are lost by it that the user did not give up. Without keys, those of every form count. */
export function leaving(go: () => void, ...keys: string[]): void {
  if (among(keys).length) put({ go, keys });
  else go();
}

/** The values of this form are in the project now, so that what follows can leave it. */
export function applied(key: string): void {
  for (const x of among([key])) open.delete(x);
}

/** The same for an edit that does not say which form it came from: it is that of the only one open. */
export function appliedAlone(): void {
  const all = among([]);
  if (all.length === 1) open.delete(all[0]);
}

export function answer(discard: boolean): void {
  const was = question;
  put(undefined);
  if (!was || !discard) return;
  for (const x of among(was.keys)) { open.delete(x); x.drop?.(); }
  was.go();
}

/** The forms that the question on screen is about. */
export function useQuestion(): OpenEdit[] | undefined {
  const now = useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => question);
  return now && among(now.keys);
}

export const hasOpenEdits = (): boolean => among([]).length > 0;
