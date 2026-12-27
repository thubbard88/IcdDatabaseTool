import { useRef, useState, type ReactNode } from 'react';
import type { SourceNeed } from '../../../core/model/types';
import { AS_MODELLED, COUNTS_SOURCES } from '../../../core/sourceWords';
import { Editing } from '../readOnly/Editing';
import { useDone } from '../useDone';
import { NeedForm, type Asked } from './NeedForm';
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
  const [said, setSaid] = useDone();
  const status = useRef<HTMLParagraphElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const has = lines.some((l) => l.need);
  const say = (text: string) => { setSaid(text); setTimeout(() => status.current?.focus(), 0); };
  const ask = (next: Asked) => { opener.current = document.activeElement as HTMLElement; setSaid(''); setAsked(next); };
  const close = () => { setAsked(undefined); setTimeout(() => (opener.current?.isConnected ? opener.current : status.current)?.focus(), 0); };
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
            </li>
          )))}
        </ul>
      )}
      {add && !asked && <Editing><div><button type="button" className={has ? 'btn' : 'btn quiet'} onClick={() => ask(add)}>Add a need for sources</button></div></Editing>}
      {asked && <Editing><NeedForm key={`${asked.signalId} ${asked.receiver}`} asked={asked} onCancel={close} onDone={(entered) => { setAsked(undefined); if (entered) say('The need was added. Undo takes it back.'); else close(); }} /></Editing>}
      <p ref={status} tabIndex={-1} aria-live="polite" className={said ? 'ok' : 'sr-only'}>{said}</p>
    </div>
  );
}
