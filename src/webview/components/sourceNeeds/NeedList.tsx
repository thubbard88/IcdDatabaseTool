import { useRef, useState, type ReactNode } from 'react';
import type { SourceNeed } from '../../../core/model/types';
import { AS_MODELLED, COUNTS_SOURCES } from '../../../core/sourceWords';
import { Editing } from '../readOnly/Editing';
import { useDone } from '../useDone';
import { leaving } from '../../lib/openEdits';
import { NeedForm, needKey, type Asked } from './NeedForm';
import { NeedLine } from './NeedLine';
import './sourceNeeds.css';

export interface Line {
  /** Stays while names change. */
  key: string;
  what: string;
  head: ReactNode;
  signal: string;
  need?: SourceNeed;
  /** What a new need for this line starts with. Without it none can be added, as for a retired signal. */
  add?: Asked;
}

/**
 * The needs of one signal or of one LRU. Where there is none yet, only a small way to add one is shown.
 * `add` asks which end the new need is for.
 */
export function NeedList({ label, lines, add, frame, title }: { label: string; lines: Line[]; add?: Asked; frame?: boolean; title?: ReactNode }) {
  const [asked, setAsked] = useState<Asked>();
  // Counts the forms asked for, so that each begins empty.
  const [turn, setTurn] = useState(0);
  const [said, setSaid] = useDone();
  const status = useRef<HTMLParagraphElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const has = lines.some((l) => l.need);
  const say = (text: string) => { setSaid(text); setTimeout(() => status.current?.focus(), 0); };
  const ask = (next: Asked) => {
    const button = document.activeElement as HTMLElement;
    const go = () => { opener.current = button; setSaid(''); setAsked(next); setTurn((n) => n + 1); };
    // Another one takes the place of the form that is open.
    if (asked) leaving(go, needKey(asked));
    else go();
  };
  const close = () => { setAsked(undefined); setTimeout(() => (opener.current?.isConnected ? opener.current : status.current)?.focus(), 0); };
  // Under the line whose button opened it. With `add`, or where that line is gone, below all.
  const under = asked && lines.find((l) => !l.need && l.add && needKey(l.add) === needKey(asked))?.key;
  const form = asked && <NeedForm key={turn} asked={asked} onCancel={close} onDone={(entered) => { setAsked(undefined); if (entered) say('The need was added. Undo takes it back.'); else close(); }} />;
  if (!has && !add && !said) return null;

  return (
    <div className={frame && has ? 'panel stack' : 'stack'} role="group" aria-label={label}>
      {has && title}
      {has && <p className="muted">{COUNTS_SOURCES} {AS_MODELLED}</p>}
      {has && (
        <ul className="src-plain">
          {lines.map((l) => (l.need ? <NeedLine key={l.key} need={l.need} what={l.what} head={l.head} signal={l.signal} onSaid={say} /> : (
            <li key={l.key} className="src-need">
              <div>{l.head} <span className="muted">No need for sources</span></div>
              {l.add && <Editing><button type="button" className="btn" aria-label={`Add a need for ${l.what}`} onClick={() => ask(l.add!)}>Add</button></Editing>}
              {under === l.key && form}
            </li>
          )))}
        </ul>
      )}
      {add && !asked && <Editing><div><button type="button" className={has ? 'btn' : 'btn quiet'} onClick={() => ask(add)}>Add a need for sources</button></div></Editing>}
      {!under && form}
      <p ref={status} tabIndex={-1} aria-live="polite" className={said ? 'ok' : 'sr-only'}>{said}</p>
    </div>
  );
}
