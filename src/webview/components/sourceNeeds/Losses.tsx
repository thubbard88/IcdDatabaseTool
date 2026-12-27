import { useState, type FormEvent } from 'react';
import { setSourceNeed, sourceNeedProblems } from '../../../core/sourceNeeds';
import { lossKey, type NeedResult } from '../../../core/sourceLoss';
import { list } from '../../../core/routing';
import { leftText, sharedText, unknownText } from '../../../core/sourceWords';
import type { SourceNeed } from '../../../core/model/types';
import { badge, lruName, TONE } from '../../lib/sourceNeeds';
import { useProject } from '../../model/store';
import { Editing } from '../readOnly/Editing';
import { applied } from '../../lib/openEdits';
import { useUnapplied } from '../Unapplied';

/** Why something is not known, every loss that is judged, and what two or more sources depend on. */
export function Losses({ result, need, signal, onSettled }: { result: NeedResult; need: SourceNeed; signal: string; onSettled: (text: string) => void }) {
  const { project } = useProject();
  return (
    <div className="stack">
      {result.unknown.length > 0 && (
        <ul className="src-plain" aria-label="Why it is unknown">
          {result.unknown.map((u) => (
            <li key={`${u.kind} ${u.source}`}>
              <span className="warn">{unknownText(project, signal, u)}</span>
              {u.kind === 'forwards' && <Settle need={need} source={u.source} onSettled={onSettled} />}
            </li>
          ))}
        </ul>
      )}
      {result.losses.length === 0 ? <p className="muted">No loss to list.</p> : (
        <ul className="src-plain" aria-label="Every loss that is judged">
          {result.losses.map((x) => (
            <li key={lossKey(x.loss)}>
              <span className={`badge ${TONE[x.state]}`}>{badge(x.state)}</span> {leftText(result, x)}.
              {x.lost.length > 0 && <> Lost: {list(x.lost)}.</>}
              {x.doubtful.length > 0 && <> In doubt: {list(x.doubtful)}.</>}
            </li>
          ))}
        </ul>
      )}
      {result.shared.length > 0 && (
        <ul className="src-plain" aria-label="What two or more sources depend on">
          {result.shared.map((x) => <li key={lossKey(x.loss)}>{sharedText(result, x)}</li>)}
        </ul>
      )}
    </div>
  );
}

export const settleKey = (need: SourceNeed, source: string): string => `settle ${need.id} ${source}`;

/** A person says that a source makes the value itself, with the reason. */
function Settle({ need, source, onSettled }: { need: SourceNeed; source: string; onSettled: (text: string) => void }) {
  const { project, update } = useProject();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState('');
  const key = settleKey(need, source);
  useUnapplied(key, `Why ${source} makes the value itself`, open && reason.trim() !== '');
  // What was typed goes with the form.
  const close = () => { setOpen(false); setReason(''); setProblem(''); };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const fields = { ...need, own: [...(need.own ?? []).filter((x) => lruName(project, x.device) !== source), { device: source, reason }] };
    const [wrong] = Object.values(sourceNeedProblems(project, fields));
    setProblem(wrong ?? '');
    if (wrong) return;
    applied(key);
    if (update((p) => setSourceNeed(p, fields).project ?? p)) onSettled(`${source} makes the value itself, as you entered. Undo takes it back.`);
  };
  if (!open) return <Editing> <button type="button" className="btn" onClick={() => setOpen(true)}>{source} makes the value itself</button></Editing>;
  return (
    <form className="row" noValidate onSubmit={submit} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } }}>
      <Editing><label className="field src-reason"><span>Why {source} makes the value itself</span><input type="text" autoFocus value={reason} aria-invalid={!!problem} onChange={(e) => setReason(e.target.value)} /></label></Editing>
      {problem && <span className="error" role="alert">{problem}</span>}
      <Editing><button type="submit" className="btn">Enter the reason</button></Editing>
      <button type="button" className="btn" onClick={close}>Cancel</button>
    </form>
  );
}
