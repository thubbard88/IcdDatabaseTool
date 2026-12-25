import { useEffect, useRef, useState, type RefObject } from 'react';
import { useUnapplied } from '../Unapplied';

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
  /** Puts the text in the project. Gives why it would not be taken, and then does nothing. */
  apply: (text: string) => string | undefined;
  /** After it was applied without anybody at the box, as when the right to edit came back. */
  onReturned?: () => void;
}

/**
 * The text of a box that is applied as it is left. Without the right to edit it stays in the box, and leaving the page
 * asks. It is applied when the right is back, unless somebody else changed the value in the meantime: then it is only
 * applied by Enter, on seeing that.
 */
export function useTyped({ value, readOnly, seed, box, key, name, apply, onReturned }: Options) {
  const [draft, setDraft] = useState(seed);
  const [note, setNote] = useState<string>();
  const typed = useRef(seed);
  /** What was stored when the typing began. */
  const base = useRef(value);
  /** It was held through a time without the right. */
  const held = useRef(false);
  /** The value of somebody else that has been said, so that Enter is then meant to replace it. */
  const told = useRef<string>(undefined);
  const conflicts = () => held.current && value !== base.current && told.current !== value;
  const drop = () => { typed.current = undefined; held.current = false; told.current = undefined; setDraft(undefined); setNote(undefined); };
  const type = (text: string) => {
    if (typed.current === undefined) base.current = value;
    typed.current = text;
    setDraft(text);
    setNote(undefined);
  };
  /** False when the text stays in the box. `meant` when Enter or Save asked for it. */
  const commit = (meant = false): boolean => {
    const text = typed.current;
    if (text === undefined || text === value) { drop(); return true; }
    if (readOnly) { held.current = true; return false; }
    if (held.current && value !== base.current && !(meant && !conflicts())) {
      told.current = value;
      setNote(`Somebody else changed this to ${value === '' ? 'nothing' : value}. What you typed is not applied. Press Enter to apply it, or Escape to drop it.`);
      return false;
    }
    const no = apply(text);
    if (no !== undefined) { setNote(no); return false; }
    drop();
    return true;
  };
  const changed = () => typed.current !== undefined && typed.current !== value;
  useEffect(() => {
    if (readOnly) { if (changed()) held.current = true; return; }
    // With the box in hand, leaving it applies the text, as always.
    if (held.current && document.activeElement !== box.current && commit()) onReturned?.();
  }, [readOnly]);
  useUnapplied(key, name, draft !== undefined && draft !== value && (!!readOnly || held.current));
  /** Whether Enter would leave the text in the box. */
  const stays = () => changed() && (!!readOnly || conflicts());
  return { draft, note, type, drop, commit, changed, stays, keeps: () => held.current || (!!readOnly && changed()) };
}
