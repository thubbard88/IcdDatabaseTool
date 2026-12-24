import { useState } from 'react';
import { SIGNAL, stagedIn, takeBack } from '../../lib/addMessage';
import { messageGuide } from '../../lib/addMessageSession';
import { defineSignalFor } from '../../lib/addSignalSession';
import { canSend } from '../../lib/sendDefinition';
import { beginSend } from '../../lib/sendDefinitionSession';
import { list, signalById } from '../../lib/routing';
import { useProject } from '../../model/store';
import { MessageFields } from '../addSignal/MessageFields';
import { typeLabel } from '../addSignal/SignalStep';
import { controlId, problemOf } from '../guided/fields';
import { StagedPanel } from '../guided/StagedPanel';
import { Panel } from '../ui';
import { messageTexts } from '../../lib/sources';
import type { StepProps } from './AddMessage';

/** As many as can be looked through. A search finds the others. */
const MOST = 100;

export function ContentStep({ base, draft, edit, problems, staged }: StepProps & { staged: { index: number; text: string }[] }) {
  const { project, opening, source } = useProject();
  const session = messageGuide.current();
  const sendExisting = () => {
    const origin = session?.origin ?? { screen: 'messages' as const };
    messageGuide.end();
    beginSend(project, { opening, folder: source.folder }, origin, { publisher: draft.publisher || undefined });
  };
  const [search, setSearch] = useState('');
  const hardware = stagedIn(base, draft);
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const made = new Set(draft.staged.flatMap((e) => (e.kind === SIGNAL ? [e.signal.id] : [])));
  const found = base.signals.filter((s) => (!s.retiredBy || draft.signals.includes(s.id)) && words.every((w) => `${s.name} ${s.id} ${s.unit ?? ''} ${s.description ?? ''}`.toLowerCase().includes(w)));
  const errors = problemOf(problems, 'signals');
  const uses = (id: string) => messageTexts(base, base.messages.filter((m) => m.signalIds.includes(id)));
  const toggle = (id: string, on: boolean) => edit((d) => ({ ...d, signals: on ? [...d.signals, id] : d.signals.filter((x) => x !== id) }));
  const takeOut = (id: string) => (made.has(id) ? edit((d) => takeBack(base, d, d.staged.findIndex((e) => e.kind === SIGNAL && e.signal.id === id))) : toggle(id, false));
  return (
    <div className="as-body two">
      <div className="as-main">
        {session && !session.caller && !messageGuide.isModified(session) && canSend(base) && (
          <div className="callout" role="note">
            <p>Is the message defined already? Another LRU can send the same definition, with nothing to lay out.</p>
            <button type="button" className="btn" style={{ marginTop: 8 }} onClick={sendExisting}>Send an existing definition</button>
          </div>
        )}
        <Panel title="Message"><div className="as-form"><MessageFields value={draft} subsystems={hardware.subsystems} problems={problems} onChange={(part) => edit((d) => ({ ...d, ...part }))} /></div></Panel>
        <Panel title="Signals from the catalogue" note="A signal can be in several messages">
          <div className="stack">
            <label className="field"><span>Search the catalogue</span><input type="search" value={search} onChange={(e) => setSearch(e.target.value)} /></label>
            <fieldset className="as-choices" id={controlId('signals')} tabIndex={-1} aria-describedby={errors.length ? controlId('signals') + '-error' : undefined}>
              <legend className="sr-only">Signals in the message</legend>
              {found.slice(0, MOST).map((s) => {
                const also = uses(s.id);
                return (
                  <label key={s.id} className="as-check">
                    <input type="checkbox" checked={draft.signals.includes(s.id)} onChange={(e) => toggle(s.id, e.target.checked)} />
                    <span>{s.name} <span className="mono muted">{s.id}</span>{also.length > 0 && <span className="muted"> also in {list(also)}</span>}</span>
                  </label>
                );
              })}
              {!found.length && <p className="muted">No signals match.</p>}
              {found.length > MOST && <p className="as-hint">{found.length - MOST} more. Search to find them.</p>}
            </fieldset>
            {errors.length > 0 && <span id={controlId('signals') + '-error'} className="as-error">{errors.join(' ')}</span>}
            <div><button type="button" className="btn" onClick={() => defineSignalFor(messageGuide.rules.key, project, { opening, folder: source.folder })}>Define a new signal</button></div>
          </div>
        </Panel>
      </div>
      <aside className="as-side" aria-label="About this message">
        <Panel title="In this message" note={`${draft.signals.length}`}>
          {!draft.signals.length ? <p className="muted" style={{ fontSize: 13 }}>No signal yet.</p> : (
            <ul className="as-list">
              {draft.signals.map((id) => {
                const s = signalById(hardware, id);
                return <li key={id}>{s?.name ?? id}{s && <span className="muted">, {String(typeLabel(s.type)).toLowerCase()}{s.rateHz !== undefined && !s.onChange ? ` at ${s.rateHz} Hz` : ''}{made.has(id) ? ', defined in this draft' : ''}</span>} <button type="button" className="sig-link" aria-label={`Take out ${s?.name ?? id}`} onClick={() => takeOut(id)}>Take out</button></li>;
              })}
            </ul>
          )}
          <p className="as-hint as-gap">The message will be <span className="mono">{draft.id}</span>.</p>
        </Panel>
        {draft.staged.length > 0 && <StagedPanel hardware={hardware} staged={draft.staged} problems={staged} onRemove={(i) => edit((d) => takeBack(base, d, i))} />}
      </aside>
    </div>
  );
}
