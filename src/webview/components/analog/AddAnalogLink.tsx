import { useState, type FormEvent } from 'react';
import type { AnalogEnd, Project } from '../../../core/model/types';
import { endKind } from '../../../core/analog';
import { linkable, linkProblem, type NewLink } from '../../../core/analogEdit';
import { messageById, publishersOf, subscribersOf } from '../../../core/routing';
import { Panel } from '../ui';
import { useChanged, useUnapplied } from '../Unapplied';
import { Editing } from '../readOnly/Editing';

const KINDS = ['converter', 'direct'] as const;

/** Names what is connected. The electrical figures are entered afterwards, on the channel. */
export function AddAnalogLink({ project: p, onCreate, onCancel }: { project: Project; onCreate: (x: NewLink) => void; onCancel: () => void }) {
  const [x, setX] = useState<NewLink>({ name: 'ANA-', messageId: '', quantity: 'voltage', wiring: 'differential', source: 'converter', receivers: [] });
  const [tried, setTried] = useState(false);
  useUnapplied('analog', 'Add an analog link', useChanged(x));
  const m = messageById(p, x.messageId);
  const pubs = m ? publishersOf(p, m) : [];
  const problem = linkProblem(p, x);
  const submit = (e: FormEvent) => { e.preventDefault(); setTried(true); if (!problem) onCreate(x); };
  const kind = (side: 'source' | 'receiver', label: string, value: AnalogEnd['kind'], onChange: (k: AnalogEnd['kind']) => void) => (
    <label className="field"><span>{label}</span><select value={value} onChange={(e) => onChange(e.target.value as AnalogEnd['kind'])}>{KINDS.map((k) => <option key={k} value={k}>{endKind(side, { kind: k })}</option>)}</select></label>
  );
  return (
    <Panel title="Add an analog link">
      <form onSubmit={submit} noValidate className="stack">
        <Editing><div className="row" style={{ alignItems: 'flex-end', gap: '12px 16px' }}>
          <label className="field"><span>Message</span>
            <select autoFocus value={x.messageId} onChange={(e) => { const next = messageById(p, e.target.value); setX({ ...x, messageId: e.target.value, receivers: next ? subscribersOf(p, next).map((device) => ({ device, kind: 'converter' })) : [] }); }}>
              <option value="">Choose a message</option>
              {linkable(p).map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}
            </select>
          </label>
          <label className="field"><span>Name of the link</span><input value={x.name} onChange={(e) => setX({ ...x, name: e.target.value })} /></label>
          <label className="field"><span>Carried as</span><select value={x.quantity} onChange={(e) => setX({ ...x, quantity: e.target.value as NewLink['quantity'] })}><option value="voltage">Voltage</option><option value="current">Current</option></select></label>
          <label className="field"><span>Wiring</span><select value={x.wiring} onChange={(e) => setX({ ...x, wiring: e.target.value as NewLink['wiring'] })}><option value="differential">Differential</option><option value="single-ended">Single-ended</option></select></label>
          {pubs.length === 1 && kind('source', `${pubs[0]} sends with`, x.source, (source) => setX({ ...x, source }))}
        </div>
        {m && (
          <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className="muted" style={{ fontSize: 13, marginBottom: 6 }}>Receivers</legend>
            {subscribersOf(p, m).map((device) => {
              const at = x.receivers.find((r) => r.device === device);
              return (
                <div key={device} className="row" style={{ gap: 16, marginBottom: 6 }}>
                  <label><input type="checkbox" checked={!!at} onChange={(e) => setX({ ...x, receivers: e.target.checked ? [...x.receivers, { device, kind: 'converter' }] : x.receivers.filter((r) => r.device !== device) })} /> {device}</label>
                  {at && kind('receiver', `${device} receives with`, at.kind, (k) => setX({ ...x, receivers: x.receivers.map((r) => (r.device === device ? { device, kind: k } : r)) }))}
                </div>
              );
            })}
          </fieldset>
        )}</Editing>
        <p className="muted" style={{ fontSize: 13 }}>Lists messages with one publisher and a signal of type float or uint. Each of those signals gets a channel.</p>
        {tried && problem && <p className="error" role="alert">{problem}</p>}
        <div className="row"><Editing><button type="submit" className="btn primary">Create link</button></Editing><button type="button" className="btn" onClick={onCancel}>Cancel</button></div>
      </form>
    </Panel>
  );
}
