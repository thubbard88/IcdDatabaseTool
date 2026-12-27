import { useRef, useState, type ReactNode } from 'react';
import { removeSourceNeed, setSourceNeed } from '../../../core/sourceNeeds';
import type { SourceNeed } from '../../../core/model/types';
import { list, plural } from '../../../core/routing';
import { needText, nominalText, ownText, problemText, worstText } from '../../../core/sourceWords';
import { badge, judgedNeeds, lruName, TONE } from '../../lib/sourceNeeds';
import { leaving } from '../../lib/openEdits';
import { useProject } from '../../model/store';
import { Editing } from '../readOnly/Editing';
import { Losses, settleKey } from './Losses';
import { NeedForm, needKey } from './NeedForm';

/** One need: what it asks, what is left after the worst loss, and every loss below it. `what` tells the lines of one list apart. */
export function NeedLine({ need, what, head, signal, onSaid }: { need: SourceNeed; what: string; head: ReactNode; signal: string; onSaid: (text: string) => void }) {
  const { project, update } = useProject();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const change = useRef<HTMLButtonElement>(null);
  const result = judgedNeeds(project).get(need.id)!;
  const lru = lruName(project, need.receiver);
  const close = () => { setEditing(false); setTimeout(() => change.current?.focus(), 0); };
  const takeBack = (device: string) => {
    const fields = { ...need, own: need.own!.filter((x) => x.device !== device) };
    if (update((p) => setSourceNeed(p, fields).project ?? p)) onSaid('The reason was taken back. Undo brings it back.');
  };
  const remove = () => {
    if (update((p) => removeSourceNeed(p, need.id).project ?? p)) onSaid(`The need for ${what} was removed. Undo brings it back.`);
  };
  const broken = result.problems.length > 0;
  const asked = { need, signalId: need.signalId, receiver: need.receiver, what };
  // The list of losses holds a form for each source that may only pass the signal on. Closing the list closes them.
  const fold = () => {
    const forms = result.unknown.filter((u) => u.kind === 'forwards').map((u) => settleKey(need, u.source));
    // Without a key, leaving would ask about every form there is.
    if (forms.length) leaving(() => setOpen(!open), ...forms);
    else setOpen(!open);
  };

  return (
    <li className="src-need">
      <div>{head} <span className={`badge ${TONE[result.state]}`}>{badge(result.state)}</span></div>
      <div>{needText(need)}</div>
      {result.problems.map((x) => <div key={x} className="error">{problemText({ ...need, receiver: lru }, x)}</div>)}
      {!broken && <div>{nominalText(result)} {worstText(result)}</div>}
      {result.undelivered.length > 0 && <div className="warn">Nothing brings it to {lru} from {list(result.undelivered)}.</div>}
      {need.own?.map((x) => (
        <div key={x.device}>
          {ownText(lruName(project, x.device), x.reason)}{' '}
          <Editing><button type="button" className="btn quiet" aria-label={`Take back the reason for ${lruName(project, x.device)}, ${what}`} onClick={() => takeBack(x.device)}>Take back</button></Editing>
        </div>
      ))}
      <div className="row">
        {!broken && <button type="button" className="btn fold" aria-expanded={open} aria-label={`Every loss for ${what}`} onClick={fold}>{plural(result.losses.length, 'loss', 'losses')}{result.unknown.length ? ', and why it is unknown' : ''}</button>}
        <Editing>
          <button ref={change} type="button" className="btn" aria-expanded={editing} aria-label={`Change the need for ${what}`} onClick={() => leaving(() => setEditing(!editing), needKey(asked))}>Change</button>
          <button type="button" className="btn danger" aria-label={`Remove the need for ${what}`} onClick={remove}>Remove</button>
        </Editing>
      </div>
      {editing && <NeedForm asked={asked} onCancel={close} onDone={(entered) => { if (entered) onSaid('The need was changed. Undo takes it back.'); close(); }} />}
      {open && !broken && <Losses result={result} need={need} signal={signal} onSettled={onSaid} />}
    </li>
  );
}
