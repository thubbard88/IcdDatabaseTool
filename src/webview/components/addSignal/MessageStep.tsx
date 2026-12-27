import { useState } from 'react';
import { allReceivers, audienceImpact, draftPublishers, messageIdOf, provisional, provisionalProblem, publisherOf, releasedProblem, signalOf, type MessageForm } from '../../lib/addSignal';
import { existingMessage, withSubsystems } from '../../lib/addSignalReview';
import { unmade } from '../../lib/addSignalSession';
import { list, messageById, plural, publishersOf, realizationsOf, signalById, subscribersOf } from '../../../core/routing';
import { keptDesign } from '../../../core/stored/records';
import { reachText } from '../../../core/frameReach';
import { usesInstances } from '../../../core/instances/shown';
import { StepByStep } from '../addLru/StepByStep';
import { ChipGroup, KeyValue, Panel } from '../ui';
import { calledWithSource } from '../../../core/sources';
import { MessageFields } from './MessageFields';
import { Check, controlId, Pick, problemOf } from '../guided/fields';
import type { StepProps } from './SignalStep';

export function MessageStep({ base, draft, edit, problems }: StepProps) {
  const f = draft.message;
  const set = (part: Partial<MessageForm>) => edit((d) => ({ ...d, message: { ...d.message, ...part } }));
  const m = f.mode === 'existing' ? messageById(base, f.existing) : undefined;
  const subs = m ? subscribersOf(base, m) : [];
  const absent = provisional(base, draft);
  const missing = unmade(base, draft);
  const subsystems = withSubsystems(base, draft).subsystems;
  const lrus = [...base.devices.map((d) => d.id), ...absent];
  const publishers = draftPublishers(base, draft);
  const fixed = !!m && publishersOf(base, m).length > 0;
  const impact = audienceImpact(base, draft);
  const instances = usesInstances(keptDesign(base));
  const senders = (x: (typeof base.messages)[number]) => (instances && publishersOf(base, x).length ? `${list(publishersOf(base, x))}, ` : '');
  const released = m && releasedProblem(base, m.id);
  const separate = () => set({ mode: 'new', publisher: publisherOf(base, draft), accepted: undefined, subsystem: f.subsystem || m?.subsystemId || '' });
  const modeErrors = problemOf(problems, 'mode');

  return (
    <div className="as-body two">
      <div className="as-main">
        <Panel title="Message">
          <div id={controlId('mode')} tabIndex={-1}>
            <ChipGroup<MessageForm['mode']> label="Message" options={[{ value: 'new', label: 'Create a message' }, { value: 'existing', label: 'Use an existing message' }]} value={f.mode} onChange={(mode) => (mode === 'new' ? separate() : set({ mode }))} />
          </div>
          {modeErrors.length > 0 && <p className="as-error" style={{ marginTop: 6 }}>{modeErrors.join(' ')}</p>}
          {f.mode === 'existing' && (
            <div className="as-form as-gap">
              <Pick wide field="existing" label="Existing message" value={f.existing} problems={problems} onChange={(id) => set(existingMessage(base, id))}>
                <option value="">Choose a message</option>
                {base.subsystems.map((s) => (
                  <optgroup key={s.id} label={s.name}>{base.messages.filter((x) => x.subsystemId === s.id).map((x) => <option key={x.id} value={x.id}>{senders(x)}{x.name}, {x.id}</option>)}</optgroup>
                ))}
              </Pick>
            </div>
          )}
          {released && !problemOf(problems, 'existing').length && <p className="warn as-gap">{released}</p>}
          {f.mode === 'new' && (
            <div className="as-form as-gap">
              <MessageFields value={f} subsystems={subsystems} problems={problems} onChange={set} />
            </div>
          )}
        </Panel>

        {f.mode && (f.mode === 'new' || m) && (
          <Panel title="Publisher and receivers" note="Roles belong to the message">
            <div className="as-form">
              {fixed ? <div className="field"><span>{publishers.length > 1 ? 'Publishers' : 'Publisher'}</span><div className="readonly">{list(publishers)}</div></div> : (
                <Pick field="publisher" label="Publisher" value={f.publisher} problems={problems} onChange={(id) => set({ publisher: id, receivers: f.receivers.filter((x) => x !== id) })}>
                  <option value="">{lrus.length ? 'Choose an LRU' : 'None yet, name one below'}</option>
                  {lrus.map((id) => <option key={id} value={id}>{id}{missing.includes(id) ? ', not in the project yet' : absent.includes(id) ? ', defined in this draft' : ''}</option>)}
                </Pick>
              )}
            </div>
            <fieldset className="as-gap" id={controlId('receivers')} tabIndex={-1}>
              <legend>LRUs this signal is meant for</legend>
              <div className="as-picks">
                {lrus.filter((id) => !publishers.includes(id)).map((id) => (
                  <label key={id} className="as-check">
                    <input type="checkbox" checked={f.receivers.includes(id)} onChange={(e) => set({ receivers: e.target.checked ? [...f.receivers, id] : f.receivers.filter((x) => x !== id) })} />
                    <span>{id}{subs.includes(id) ? <span className="muted"> receives it now</span> : missing.includes(id) ? <span className="warn"> not in the project yet</span> : absent.includes(id) ? <span className="muted"> defined in this draft</span> : null}</span>
                  </label>
                ))}
              </div>
              {!lrus.some((id) => !publishers.includes(id)) && <p className="muted">None to choose yet. Name one below.</p>}
              {problemOf(problems, 'receivers').map((x) => <p key={x} className="as-error">{x}</p>)}
            </fieldset>
            {missing.length > 0 && (
              <div className="as-gap" style={{ fontSize: 13 }}>
                <p>{list(missing)} {missing.length === 1 ? 'has' : 'have'} no hardware yet. Define {missing.length === 1 ? 'it' : 'them'} now, or go on and do it in step 3.</p>
                <div className="row" style={{ marginTop: 6 }}>{missing.map((id) => <StepByStep key={id} name={id} />)}</div>
              </div>
            )}
            <Provisional none={!lrus.length} onAdd={(id, role) => set(role === 'P' ? { publisher: id } : { receivers: [...f.receivers, id] })} problem={(id) => provisionalProblem(base, draft, id)} canPublish={!fixed} />
          </Panel>
        )}

        {impact && m && (
          <Panel title="Effect on this message">
            <div className="stack" style={{ fontSize: 13 }}>
              {impact.shared && <p><strong>{list(impact.shared.senders)}</strong> send {impact.shared.name}. The signal is added to the definition, so it reaches {reachText(impact.shared.uses)}.</p>}
              {impact.extra.length > 0 && <p><strong>{list(impact.extra)}</strong> {impact.extra.length === 1 ? 'receives' : 'receive'} {calledWithSource(base, m)} already and will receive this signal too. Nobody is removed from the message.</p>}
              {impact.added.length > 0 && <p><strong>{list(impact.added)}</strong> will start to receive the whole message, which also carries {list(impact.carried)}.</p>}
              <Check field="accepted" problems={problems} checked={f.accepted === impact.evidence} onChange={(on) => set({ accepted: on ? impact.evidence : undefined })}>I have reviewed this effect</Check>
              <div><button type="button" className="btn" onClick={separate}>Create a separate message instead</button></div>
            </div>
          </Panel>
        )}
      </div>
      <aside className="as-side" aria-label="About this message">
        {m && (
          <Panel title={`${calledWithSource(base, m)} now`}>
            <KeyValue rows={[['ID', <span className="mono">{m.id}</span>], ['Published by', list(publishersOf(base, m)) || undefined], ['Received by', list(subs) || undefined], ['Signals', m.signalIds.length ? <>{m.signalIds.map((id) => <div key={id}>{signalById(base, id)?.name ?? id}</div>)}</> : 'None']]} />
            <h3 className="as-gap">Sent on</h3>
            {realizationsOf(base, m.id).length ? <ul className="as-list">{realizationsOf(base, m.id).map((r) => <li key={r.id}>{r.bus}, {r.channels?.length ? plural(r.channels.length, 'analog channel') : plural(r.frames.length, 'frame')} <span className="mono muted">{r.id}</span></li>)}</ul> : <p className="muted" style={{ fontSize: 13 }}>No bus yet.</p>}
          </Panel>
        )}
        <Panel title="Who sends and who receives">
          <div className="scroll-x">
            <table className="t" aria-label="Who sends and who receives">
              <thead><tr><th scope="col">LRU</th><th scope="col">{f.mode === 'existing' ? (m ? calledWithSource(base, m) : 'Message') : f.name.trim() || 'New message'}</th></tr></thead>
              <tbody>
                {[...publishers, ...allReceivers(base, draft)].map((id, i) => <tr key={id}><th scope="row">{id}</th><td>{i < publishers.length ? 'P, publishes' : 'S, receiver'}</td></tr>)}
                {!publishers.length && !allReceivers(base, draft).length && <tr><td colSpan={2} className="muted">Nobody yet.</td></tr>}
              </tbody>
            </table>
          </div>
          <p className="as-hint as-gap">{signalOf(base, draft)?.name || 'The signal'} goes to every LRU marked S. {f.mode === 'new' && <>The message will be <span className="mono">{messageIdOf(draft)}</span>.</>}</p>
        </Panel>
      </aside>
    </div>
  );
}

/** Names an LRU the project does not have. It has to be installed before the draft can be applied. */
export function Provisional({ onAdd, problem, canPublish, later = 'in step 3', none = false }: { later?: string; /** There is no LRU to choose. */ none?: boolean; onAdd: (id: string, role: 'P' | 'S') => void; problem: (id: string) => string | undefined; canPublish: boolean }) {
  const [name, setName] = useState('');
  const [tried, setTried] = useState(false);
  // Stays open after the first one: a message needs a publisher and a receiver.
  const [open] = useState(none);
  const why = tried ? problem(name) : undefined;
  const add = (role: 'P' | 'S') => {
    if (problem(name)) return setTried(true);
    onAdd(name.trim(), role);
    setName('');
    setTried(false);
  };
  return (
    <details className="as-gap" open={open}>
      <summary>{open ? 'Name an LRU' : 'An LRU is missing from the list'}</summary>
      <div className="row as-gap" style={{ alignItems: 'flex-end' }}>
        <label className="field"><span>Short name of the LRU</span><input value={name} aria-invalid={!!why || undefined} onChange={(e) => setName(e.target.value)} /></label>
        <button type="button" className="btn" onClick={() => add('S')}>Add as receiver</button>
        {canPublish && <button type="button" className="btn" onClick={() => add('P')}>Add as publisher</button>}
      </div>
      {why && <p className="as-error" role="alert">{why}</p>}
      <p className="as-hint" style={{ marginTop: 6 }}>It is only named here. Its hardware is defined {later}.</p>
    </details>
  );
}
