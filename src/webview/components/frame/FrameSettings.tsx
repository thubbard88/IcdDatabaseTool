import { useId, useMemo, useState } from 'react';
import { limitUnread, payloadLimit } from '../../../core/framing';
import { byPriority, draftOf, editFrame, effectOf, priorityMeaning, type FrameDraft, type FrameEffect } from '../../../core/frameSettings';
import { setFrame } from '../../../core/designEdits';
import { frameAddress } from '../../../core/frames';
import { addressWords, payloadRule, valueOf } from '../../../core/protocols';
import { busByName, list } from '../../../core/routing';
import { Go } from '../../lib/router';
import { useProject } from '../../model/store';
import { useEdit } from '../instances/SharedGate';
import type { Frame, Realization } from '../../../core/model/types';
import './frameSettings.css';
import { differs, useUnapplied } from '../Unapplied';
import { Editing } from '../readOnly/Editing';

const OTHERS_SHOWN = 8;

/**
 * Name, priority, jitter and payload size of one frame. What is typed stays
 * here, with what it would do to the delays on the bus, until it is applied.
 */
export function FrameSettings({ realization: r, frame: f }: { realization: Realization; frame: Frame }) {
  const { project, update } = useProject();
  const make = useEdit();
  const [typed, setTyped] = useState<Partial<FrameDraft>>({});
  /** The values last applied. Undo can take them back, and then they are no longer said to be applied. */
  const [applied, setApplied] = useState<string>();
  const uid = useId();
  const bus = busByName(project, r.bus);
  const edit = useMemo(() => editFrame(project, f.id, { ...draftOf(f), ...typed }), [project, f, typed]);
  const changed = edit.project !== project;
  useUnapplied('frame', 'Frame settings', differs(typed, draftOf(f)));
  const effect = useMemo(() => (changed ? effectOf(project, edit.project, r, f.id) : undefined), [changed, project, edit, r, f.id]);
  if (!bus) return null;
  const draft = { ...draftOf(f), ...typed };
  const problems = edit.problems;
  const done = !changed && applied === JSON.stringify(draftOf(f));
  const fixed = valueOf(payloadRule(bus.protocol))?.fixed;
  const can = byPriority(bus);
  const id = frameAddress(bus, f);
  const limit = payloadLimit(bus);
  const unread = limitUnread(bus);

  const field = (key: keyof FrameDraft, label: string, help: string, placeholder = 'Not set') => (
    <div className="field frame-setting">
      <label className="field">
        <span>{label}</span>
        <input
          type="text" autoComplete="off" data-box={`${key}:${f.id}`} value={draft[key]} placeholder={placeholder} aria-invalid={!!problems[key]} aria-describedby={`${uid}${key}`}
          onChange={(e) => { setTyped({ ...typed, [key]: e.target.value }); setApplied(undefined); }}
        />
      </label>
      <span id={`${uid}${key}`} className={problems[key] ? 'error' : 'muted'}>{problems[key] ?? help}</span>
    </div>
  );

  return (
    <Editing>
    <form
      className="frame-settings" aria-label="Frame settings"
      onSubmit={(e) => {
        e.preventDefault();
        if (!changed) return;
        make((p) => editFrame(p, f.id, draft).project, () => {
          setTyped({});
          const now = edit.project.realizations.flatMap((x) => x.frames).find((x) => x.id === f.id);
          setApplied(now && JSON.stringify(draftOf(now)));
        });
      }}
    >
      <div className="frame-setting-row">
        {!addressWords(bus).isName && field('label', 'Short name', 'Tells it apart when the message has several frames.')}
        {can && (!id || draft.priority !== '' || typed.priority !== undefined
          ? field('priority', 'Priority', priorityMeaning(bus, f))
          : <div className="field frame-setting"><span>Priority</span><div className="readonly mono">Set by frame ID {id}</div><span className="muted">{priorityMeaning(bus, f)}</span></div>)}
        {field('jitter', 'Jitter, ms', 'How late the frame can be queued after its period starts. It adds to the delay of this frame and of those behind it. Blank counts as none.')}
        {fixed
          ? <div className="field frame-setting"><span>Payload</span><div className="readonly">One {fixed.text}</div><span className="muted">Every {bus.protocol} word has this size.</span></div>
          : field('payload', 'Payload, bytes', `Has to hold the layout.${limit ? ` At most ${limit.bytes}: ${limit.why}.` : ''} A layout that fills the payload changes length with it.`)}
      </div>
      {!can && (
        <p className="secondary">
          {priorityMeaning(bus, f)}
          {f.priority !== undefined && <> Priority {f.priority} is recorded on this frame and nothing uses it. <button type="button" className="msg-btn" onClick={() => update((p) => setFrame(p, f.id, 'undecided', { priority: undefined }))}>Clear it</button></>}
        </p>
      )}
      {unread.length > 0 && <p className="warn">The largest payload on {bus.name} is not known, because {list(unread)} cannot be read, so the size is not checked against it. Correct it on <Go to="buses" param={bus.name}>Connections</Go>.</p>}
      {changed && edit.layout && <p className="secondary">The layout goes from {edit.layout.from} to {edit.layout.to} bits. No field moves.</p>}
      {effect && <Effect effect={effect} frameId={f.id} bus={r.bus} />}
      {changed && r.example && <p className="secondary">This is only an example, so it is left out of load and timing.</p>}
      {Object.values(typed).length > 0 && (
        <div className="row">
          <button type="submit" className="btn primary" disabled={!changed}>Apply</button>
          <button type="button" className="btn" onClick={() => setTyped({})}>Reset</button>
          <span className="muted">{changed ? 'Not applied yet.' : Object.keys(problems).length ? 'Fix the marked fields first.' : 'Nothing changed.'}</span>
        </div>
      )}
      <p aria-live="polite" className={done ? 'ok' : 'sr-only'}>{done ? 'Applied.' : ''}</p>
    </form>
    </Editing>
  );
}

/** What a change to a frame does to its bus, before it is applied. */
export function Effect({ effect: e, frameId, bus }: { effect: FrameEffect; frameId: string; bus: string }) {
  const others = e.rows.filter((x) => x.frameId !== frameId);
  const shown = e.rows.slice(0, OTHERS_SHOWN + 1);
  const mine = e.rows.find((x) => x.frameId === frameId);
  return (
    <div className="callout stack" role="group" aria-label="Effect of the change">
      <div className="scroll-x">
        <table className="t" style={{ minWidth: 420 }}>
          <caption>Longest time to get across {bus}, from being queued to being received</caption>
          <thead><tr><th scope="col">Frame</th><th scope="col">Now</th><th scope="col">After</th></tr></thead>
          <tbody>
            {shown.map((x) => (
              <tr key={x.frameId}>
                <th scope="row">{x.name}{x.frameId === frameId && <span className="muted"> (this frame)</span>}</th>
                <td>{x.before}</td>
                <td>{x.before === x.after ? <>{x.after} <span className="muted">no change</span></> : <span className={x.worse === undefined ? undefined : x.worse ? 'warn' : 'ok'}>{x.after}{x.worse === undefined ? '' : x.worse ? ', longer' : ', shorter'}</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {e.rows.length > shown.length && <p className="secondary">And {e.rows.length - shown.length} more on this bus.</p>}
      {!others.length && mine?.before !== mine?.after && <p className="secondary">No other frame on {bus} is affected.</p>}
      {e.reason && <p className="warn">There is no proven figure for this frame. {e.reason}{e.estimated && ` ${e.estimated}`}</p>}
      {e.load && <p>Bus load goes from {e.load.before} to {e.load.after}.</p>}
      {e.late.length > 0 && <p className="error">Goes over its end-to-end limit: {list(e.late)}.</p>}
      {e.cured.length > 0 && <p className="ok">No longer over its end-to-end limit: {list(e.cured)}.</p>}
    </div>
  );
}
