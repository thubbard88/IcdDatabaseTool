import { useEffect, useMemo, useRef } from 'react';
import { bindingEffect } from '../../core/bindings/follow';
import { frameAddress, frameName, frameWord } from '../../core/frames';
import { remove, removalOf } from '../../core/removeRealization';
import { busByName, list, plural, signalById } from '../../core/routing';
import { useProject } from '../model/store';
import { calledWithSource } from '../../core/sources';
import { useEdit } from './instances/SharedGate';
import { Editing } from './readOnly/Editing';

/** What is to be removed: a whole realization, or one of its frames. */
export interface Removing {
  realization: string;
  frame?: string;
}

/** Asks before a realization or a frame is removed, and says what goes with it. */
export function RemoveRealization({ asked, onRemoved, onCancel }: { asked: Removing; onRemoved: (text: string) => void; onCancel: () => void }) {
  const { project: p } = useProject();
  const edit = useEdit();
  const box = useRef<HTMLDivElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  // The safe answer has the focus, so Enter pressed once too often removes nothing.
  useEffect(() => {
    keep.current?.focus();
    box.current?.scrollIntoView?.({ block: 'nearest' });
  }, [asked]);
  const x = removalOf(p, asked.realization, asked.frame);
  const names = useMemo(() => bindingEffect(p, remove(p, asked.realization, asked.frame)), [p, asked]);
  if (!x) return null;
  const { realization: r, frame, frames } = x;
  const bus = busByName(p, r.bus);
  const message = x.message ? calledWithSource(p, x.message) : r.messageId;
  const word = frameWord(bus);
  const nameOf = (f: (typeof frames)[number]) => frameName(bus, f) || `only ${word}`;
  const title = frame ? `Remove ${nameOf(frame)} from ${message} on ${r.bus}?` : `Take ${message} off ${r.bus}?`;
  const go = () => {
    edit((q) => remove(q, asked.realization, asked.frame), () => onRemoved(`Removed ${frame ? `${nameOf(frame)} (${frame.id})` : `${message} from ${r.bus} (${r.id})`}. Undo brings it back until you save.`));
  };
  return (
    <div
      ref={box} className="callout warn msg-remove" role="alertdialog" aria-labelledby="msg-remove-title" aria-describedby="msg-remove-text"
      onKeyDown={(e) => { if (e.key === 'Escape') onCancel(); }}
    >
      <h3 id="msg-remove-title">{title}</h3>
      <div id="msg-remove-text">
        {x.problem ? <p>{x.problem}</p> : (
          <ul>
            {x.channels.length > 0 && <li>{plural(x.channels.length, 'analog channel')}, with every figure stated for {x.channels.length === 1 ? 'it' : 'them'}: {list(x.channels.map((c) => `${signalById(p, c.signalId)?.name ?? c.signalId} (${c.id})`))}</li>}
            {frames.length > 0 && <li>
              {frame ? `${word[0].toUpperCase()}${word.slice(1)}` : plural(frames.length, word)}:{' '}
              {list(frames.map((f) => `${nameOf(f)} (${[f.id, frameAddress(bus, f) ?? 'no Frame ID'].join(', ')})`))}
            </li>}
            {r.example && <li>It is only an example, so no receiver depends on it.</li>}
            {x.lose.length > 0 && <li><strong>{list(x.lose)} will no longer receive {message}.</strong></li>}
            {x.partly.map((d) => <li key={d.device}><strong>{d.device} will no longer receive {list(d.signals)}.</strong></li>)}
            {x.keep.length > 0 && <li>{list(x.keep.map((d) => `${d.device} on ${list(d.buses)}`))} {x.keep.length === 1 ? 'keeps' : 'keep'} everything received now.</li>}
            {!r.example && !x.lose.length && !x.partly.length && !x.keep.length && <li>No receiver gets {message} on {r.bus}.</li>}
            {x.dropped.length > 0 && <li>No longer carried in {message} on any bus: {list(x.dropped)}.</li>}
            {x.unstated.length > 0 && <li>The data does not say which signals {list(x.unstated)} {x.unstated.length === 1 ? 'carries' : 'carry'}, so more may be lost than is listed here.</li>}
            {names.map((t) => <li key={t}>{t}</li>)}
            {frame && r.note && <li>The note on {r.id} stays as written, so check that it still holds: “{r.note}”</li>}
            <li>{frame ? `The ID of the ${word} is` : !frames.length && !x.channels.length ? `${r.id} is` : `${r.id} and its ${x.channels.length ? 'channel' : word} ${frames.length + x.channels.length === 1 ? 'ID are' : 'IDs are'}`} never used again.</li>
          </ul>
        )}
      </div>
      <div className="row">
        <Editing>{!x.problem && <button type="button" className="btn danger" onClick={go}>{frame ? `Remove ${word}` : 'Confirm removal'}</button>}</Editing>
        <button ref={keep} type="button" className="btn" onClick={onCancel}>{x.problem ? 'Close' : 'Keep it'}</button>
      </div>
    </div>
  );
}
