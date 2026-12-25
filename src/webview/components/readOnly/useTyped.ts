import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { useUnapplied } from '../Unapplied';

/** Text that was not applied, with what it takes to know whether it still may be. */
export interface Typed {
  text: string;
  /** What was stored when the typing began. */
  base?: string;
  /** It was held through a time without the right to edit. */
  held?: boolean;
}

interface Options {
  /** What is stored. */
  value: string;
  readOnly?: string;
  /** What was typed to open the box. */
  seed?: string;
  box: RefObject<HTMLInputElement | null>;
  /** Which box this is, for the question that is asked on leaving. */
  key: string;
  name: string;
  /** What a box that stood here before kept, where the page holds on to that. */
  earlier?: Typed;
  /** Hands the page what is not applied, or nothing. Without it the text goes with the box, and leaving asks. */
  keep?: (typed?: Typed) => void;
  /** Puts the text in the project. Gives why it would not be taken, and then does nothing. */
  apply: (text: string) => string | undefined;
  /** After it was applied without anybody at the box, as when the right to edit came back. */
  onReturned?: () => void;
}

/**
 * The text of a box that is applied as it is left. Without the right to edit it stays. It is applied when the right is
 * back, unless somebody else changed the value in the meantime: then it is only applied by Enter, on seeing that.
 */
export function useTyped({ value, readOnly, seed, box, key, name, earlier, keep, apply, onReturned }: Options) {
  const [draft, setDraft] = useState(seed);
  const [note, setNote] = useState<string>();
  const typed = useRef(seed);
  const base = useRef(value);
  const held = useRef(false);
  /** The value of somebody else that has been said, so that Enter is then meant to replace it. */
  const told = useRef<string>(undefined);
  /** What is not applied: what is typed here, or else what was kept of before. */
  const now = (): Typed | undefined => (typed.current === undefined ? earlier : { text: typed.current, base: base.current, held: held.current });
  const changed = () => { const x = now(); return x !== undefined && x.text !== value; };
  const conflicts = () => { const x = now(); return !!x?.held && value !== x.base && told.current !== value; };
  const hand = () => { const x = now(); if (x && (x.text !== earlier?.text || x.base !== earlier?.base || x.held !== earlier?.held)) keep?.(x); };
  const hold = () => { held.current = true; if (typed.current === undefined && earlier) { typed.current = earlier.text; base.current = earlier.base ?? value; setDraft(earlier.text); } hand(); };
  const drop = () => { typed.current = undefined; held.current = false; told.current = undefined; setDraft(undefined); setNote(undefined); if (earlier) keep?.(); };
  const type = (text: string) => {
    if (typed.current === undefined) { base.current = value; held.current = false; }
    typed.current = text;
    setDraft(text);
    setNote(undefined);
  };
  /** False when the text stays in the box. `meant` when Enter or Save asked for it. */
  const commit = (meant = false): boolean => {
    const x = now();
    if (!x || x.text === value) { drop(); return true; }
    if (readOnly) { hold(); return false; }
    if (x.held && value !== x.base && !(meant && !conflicts())) {
      told.current = value;
      setNote(`Somebody else changed this to ${value === '' ? 'nothing' : value}. What you typed is not applied. Press Enter to apply it, or Escape to drop it.`);
      hand();
      return false;
    }
    const no = apply(x.text);
    if (no !== undefined) { setNote(no); hand(); return false; }
    drop();
    return true;
  };
  /** Whether Enter would leave the text in the box. */
  const stays = () => changed() && (!!readOnly || conflicts());

  useEffect(() => {
    if (readOnly) { if (changed()) hold(); return; }
    // With the box in hand, leaving it applies the text, as always.
    if (now()?.held && document.activeElement !== box.current && commit()) onReturned?.();
  }, [readOnly]);
  // The box goes without being left, as when its row does: what is in it stays.
  const last = useRef(() => {});
  last.current = () => { if (typed.current !== undefined && typed.current !== value) hand(); };
  useLayoutEffect(() => () => last.current(), []);
  useUnapplied(key, name, !keep && draft !== undefined && draft !== value && (!!readOnly || held.current));
  return { draft, note, type, drop, commit, changed, stays, keeps: () => held.current || (!!readOnly && changed()) };
}
