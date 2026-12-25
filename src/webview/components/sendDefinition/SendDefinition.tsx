import { useMemo } from 'react';
import { expectedText } from '../../lib/expected/carriers';
import { frameAddress } from '../../lib/frames';
import type { Problem } from '../../lib/guided/steps';
import { deviceName, messageLabel, messageOf } from '../../lib/instances/values';
import { navigate, type Target } from '../../lib/router';
import { list, plural, signalById } from '../../lib/routing';
import { applySend, lookUp, reviewSend, sendersOf, sendProblems, sendStates, type SendDraft, type SendReview, type Setup, type StepId } from '../../lib/sendDefinition';
import { sendGuide } from '../../lib/sendDefinitionSession';
import { useProject } from '../../model/store';
import { Check, Pick, problemOf } from '../guided/fields';
import { Applied, Frame, Guided } from '../guided/Guided';
import { EditsPanel, FindingsPanel, OneEdit } from '../guided/ReviewParts';
import { Readers } from '../installLru/TrafficStep';
import { KeyValue, Panel } from '../ui';

const HEAD: Record<StepId, [title: string, lede: string]> = {
  1: ['Choose the definition and the LRU', 'The LRU gets a message of its own, with the signals, layout and values of the definition.'],
  2: ['Choose the buses and receivers', 'Where the message goes out, and who reads it.'],
  3: ['Review and apply', 'What is sent, who gets it, and what that does to the findings.'],
};

/** Add message with a definition that is there, at messages/send:definition. */
export function SendDefinition({ target }: { target?: Target }) {
  const s = sendGuide.use();
  return <Guided guide={sendGuide} first={{ origin: { screen: 'messages' } }} target={target} done={<Done />}>{s && <Workflow />}</Guided>;
}

interface StepProps { at: Setup; draft: SendDraft; edit: (change: (d: SendDraft) => SendDraft) => void; problems: Problem[] }

function Workflow() {
  const { base, draft, step, confirmed, accepted, seen } = sendGuide.use()!;
  const at = useMemo(() => lookUp(base, draft), [base, draft]);
  const problems = useMemo(() => sendProblems(base, draft, at), [base, draft, at]);
  const states = useMemo(() => sendStates(base, draft, confirmed, problems), [base, draft, confirmed, problems]);
  const review = useMemo(() => (step === 3 ? reviewSend(base, draft) : undefined), [step, base, draft]);
  return (
    <Frame
      guide={sendGuide} states={states} problems={problems} head={HEAD} review={review}
      apply={(live) => applySend(live === seen, base, draft, accepted)} made={() => ({ id: draft.id, edits: [] })}
    >
      {(shown, go) => {
        const props = { at, draft, edit: sendGuide.edit, problems: shown };
        switch (step) {
          case 1: return <DefinitionStep {...props} />;
          case 2: return <WayStep {...props} />;
          case 3: return review && <Review at={at} draft={draft} review={review} accepted={accepted} onAccept={(x) => sendGuide.patch({ accepted: x })} onStep={go} />;
        }
      }}
    </Frame>
  );
}

function DefinitionStep({ at: { p, d, revision, device }, draft, edit, problems }: StepProps) {
  // What was chosen for the buses and receivers was for the message or the LRU before.
  const choose = (part: Partial<SendDraft>) => edit((x) => ({ ...x, ...part, ports: undefined, encodings: {}, readers: [] }));
  const revisions = d.definitions.flatMap((x) => x.revisions).sort((a, b) => a.name.localeCompare(b.name));
  return (
    <div className="as-body two">
      <div className="as-main">
        <Panel title="Message">
          <div className="as-form">
            <Pick field="revision" label="Definition" value={revision ? draft.revision : ''} onChange={(id) => choose({ revision: id })} problems={problems}>
              <option value="">Choose a definition</option>
              {revisions.map((r) => <option key={r.id} value={r.id}>{r.name} {r.label}{r.state === 'working' ? ', working' : ''}{expectedText(d, r.id) ? `, ${expectedText(d, r.id)}` : ''}</option>)}
            </Pick>
            <Pick field="publisher" label="LRU that sends it" value={device ? draft.publisher : ''} onChange={(publisher) => choose({ publisher })} problems={problems}>
              <option value="">Choose an LRU</option>
              {d.devices.map((x) => <option key={x.id} value={x.id}>{deviceName(d, x.id)}</option>)}
            </Pick>
          </div>
        </Panel>
      </div>
      <aside className="as-side" aria-label="About the definition">
        {revision && (
          <Panel title={`${revision.name} ${revision.label}`} note={revision.state === 'working' ? 'Working' : 'Released'}>
            <KeyValue rows={[['Sent by', list(sendersOf(d, revision.id)) || 'Nobody yet'], ['Signals', list(revision.signalIds.map((id) => signalById(p, id)?.name ?? id)) || 'None']]} />
            <p className="as-hint as-gap">It is used as it is. {revision.state === 'working' ? 'A later change of it reaches this message too.' : 'A new revision changes nothing here until this message is moved to it.'}</p>
          </Panel>
        )}
      </aside>
    </div>
  );
}

function WayStep({ at: { d, revision, device, outs, readers }, draft, edit, problems }: StepProps) {
  if (!revision || !device) return <p className="callout warn">Choose the definition and the LRU in step 1 first.</p>;
  const name = deviceName(d, device.id);
  const toggle = (port: string, on: boolean) => edit((x) => ({ ...x, ports: outs.filter((o) => (o.port === port ? on : o.on)).map((o) => o.port) }));
  return (
    <div className="as-body">
      <Panel title="Sent through" note={name}>
        {!outs.length && <p className="warn">No wired port of {name} can send it. The message is made, but it is not sent on any bus.</p>}
        {outs.map((o) => (
          <div key={o.port} className="as-gap">
            <Check field={`port-${o.port}`} checked={o.on} onChange={(on) => toggle(o.port, on)}>{o.name} on {o.bus.name}</Check>
            {o.on && o.encodings.length > 1 && (
              <div className="as-form">
                <Pick field={`encoding-${o.port}`} label={`Encoding on ${o.bus.name}`} value={o.encoding.id} problems={problems} onChange={(id) => edit((x) => ({ ...x, encodings: { ...x.encodings, [o.port]: id } }))}>
                  {o.encodings.map((e, i) => <option key={e.id} value={e.id}>Encoding {i + 1}, {plural(e.frames.length, 'frame')}</option>)}
                </Pick>
              </div>
            )}
            {o.on && <ul className="as-list">{o.encoding.frames.map((f) => <li key={f.id}><span className="mono">{frameAddress(o.bus, f) ?? 'No ID'}</span>, {f.rateHz} Hz</li>)}</ul>}
          </div>
        ))}
      </Panel>
      <Panel title="Receivers">
        <Readers choices={readers} chosen={draft.readers} title={revision.name} name={name} field={(key) => `reader-${key}`} onChange={(next) => edit((x) => ({ ...x, readers: next }))} />
        {problemOf(problems, 'readers').map((x) => <p key={x} className="as-error">{x}</p>)}
      </Panel>
    </div>
  );
}

function Review({ at, draft, review: r, accepted, onAccept, onStep }: { at: Setup; draft: SendDraft; review: SendReview; accepted?: string; onAccept: (evidence: string | undefined) => void; onStep: (s: StepId) => void }) {
  const { d, revision, device, outs, readers } = at;
  const senders = revision ? sendersOf(d, revision.id) : [];
  return (
    <div className="as-body two">
      <div className="as-main">
        <Panel title={`${device ? deviceName(d, device.id) : ''} sends ${revision?.name ?? ''}`} note={<span className="mono">{draft.id}</span>}>
          <KeyValue rows={[
            ['Definition', `${revision?.name} ${revision?.label}`],
            ['Sent through', list(outs.filter((o) => o.on).map((o) => `${o.name} on ${o.bus.name}`)) || <span className="warn">No bus</span>],
            ['Received by', list(readers.filter((c) => draft.readers.includes(c.key)).map((c) => (c.reached ? c.label : `${c.label} (${c.why})`))) || <span className="muted">Nobody yet</span>],
          ]} />
          {senders.length > 0 && <p className="as-hint as-gap">{list(senders)} {senders.length === 1 ? 'sends the same definition and does' : 'send the same definition and do'} not change.</p>}
        </Panel>
        <FindingsPanel review={r} accepted={accepted} onAccept={onAccept} onStep={onStep} />
      </div>
      <aside className="as-side" aria-label="About the change"><EditsPanel of={r} /><OneEdit /></aside>
    </div>
  );
}

function Done() {
  const { project } = useProject();
  const { draft } = sendGuide.use()!;
  const { d } = lookUp(project, draft);
  const m = messageOf(d, draft.id);
  if (!m) return null;
  return (
    <Applied
      guide={sendGuide} title={`${messageLabel(d, m)} is in the working copy`} undo="Undo this message"
      actions={<button type="button" className="btn primary" onClick={() => { sendGuide.end(); navigate('messages', m.id); }}>Open the message</button>}
    >
      <Panel title="What was added">
        <KeyValue rows={[['Message', <span className="mono">{m.id}</span>], ['Sent', plural(d.realizations.filter((r) => r.messageId === m.id).length, 'message on a bus', 'messages on a bus')], ['Received', plural(d.subscriptions.filter((s) => s.messageId === m.id).length, 'subscription')]]} />
      </Panel>
    </Applied>
  );
}
