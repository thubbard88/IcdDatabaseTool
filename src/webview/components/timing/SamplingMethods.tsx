import { useState, type FormEvent } from 'react';
import { delayFaults, errorFaults, faultSentence } from '../../../core/inputFaults';
import { addSamplingMethod, DEFAULT_METHOD, methodProblem, removeSamplingMethod, samplingMethods, updateSamplingMethod } from '../../../core/sampling';
import { leaving } from '../../lib/openEdits';
import { useProject } from '../../model/store';
import type { SamplingMethod } from '../../../core/model/types';
import { Panel } from '../ui';
import { useChanged, useUnapplied } from '../Unapplied';
import { Editing } from '../readOnly/Editing';

const num = (text: string) => (text.trim() === '' ? NaN : Number(text));
const factor = (n: number) => Number(n.toPrecision(3)).toString();

const NEW_METHOD = { label: '', summary: '', dn: '0', dw: '0', order: '1', en: '0.5', ew: '1' };

/** The sampling methods on offer, and a form to add one of the project's own or change it. */
export function SamplingMethods() {
  const { project, update } = useProject();
  const [adding, setAdding] = useState(false);
  /** The method being changed. Without one, the form adds one. */
  const [editing, setEditing] = useState<string>();
  const [f, setF] = useState(NEW_METHOD);
  const [tried, setTried] = useState(false);
  useUnapplied('sampling', 'Sampling methods', useChanged(adding ? f : undefined, editing));
  const draft = { label: f.label, summary: f.summary.trim(), delay: { nominal: num(f.dn), worst: num(f.dw) }, error: { order: (f.order === '2' ? 2 : 1) as 1 | 2, nominal: num(f.en), worst: num(f.ew) } };
  const problem = methodProblem(project, draft, editing);
  const close = () => { setAdding(false); setEditing(undefined); setTried(false); setF(NEW_METHOD); };
  const change = (m: SamplingMethod) => {
    setF({ label: m.label, summary: m.summary, dn: String(m.delay.nominal), dw: String(m.delay.worst), order: String(m.error.order), en: String(m.error.nominal), ew: String(m.error.worst) });
    setEditing(m.id);
    setTried(true);
    setAdding(true);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (problem) return;
    update((p) => (editing ? updateSamplingMethod(p, editing, draft) : addSamplingMethod(p, draft)));
    close();
  };
  const box = (key: keyof typeof f, label: string, width = 110) => (
    <label className="field" style={{ flex: `0 1 ${width}px` }}>
      <span>{label}</span>
      <input value={f[key]} onChange={(e) => setF({ ...f, [key]: e.target.value })} />
    </label>
  );
  return (
    <Editing>
    <Panel title="Sampling methods" actions={<button type="button" className="btn" aria-expanded={adding} onClick={() => (adding ? leaving(close, 'sampling') : setAdding(true))}>Add method</button>}>
      {adding && (
        <form onSubmit={submit} noValidate aria-label={editing ? 'Change sampling method' : 'Add sampling method'} style={{ marginBottom: 14, paddingBottom: 14, borderBottom: '1px solid var(--line)' }}>
          <div className="row" style={{ alignItems: 'flex-end', gap: '12px 16px' }}>
            {box('label', 'Name', 200)}
            {box('dn', 'Delay, nominal (samples)', 150)}
            {box('dw', 'Delay, worst (samples)', 150)}
            <label className="field">
              <span>Error grows with</span>
              <select value={f.order} onChange={(e) => setF({ ...f, order: e.target.value })}>
                <option value="1">Speed of change (n = 1)</option>
                <option value="2">Bends in the signal (n = 2)</option>
              </select>
            </label>
            {box('en', 'Error factor, average', 150)}
            {box('ew', 'Error factor, largest', 150)}
            {box('summary', 'What it does', 260)}
            <button type="submit" className="btn primary">{editing ? 'Apply' : 'Add'}</button>
            <button type="button" className="btn" onClick={close}>Cancel</button>
          </div>
          {tried && problem && <p className="error" role="alert" style={{ marginTop: 8, fontSize: 13 }}>{problem}</p>}
        </form>
      )}
      <div className="scroll-x">
        <table className="t" style={{ minWidth: 760 }}>
          <thead>
            <tr>
              <th scope="col" style={{ width: '24%' }}>Method</th><th scope="col">What it does</th>
              <th scope="col" style={{ width: '13%' }}>Delay, samples</th><th scope="col" style={{ width: '17%' }}>Error factor c, average / largest</th>
              <th scope="col" style={{ width: '9%' }}>Used by</th>
            </tr>
          </thead>
          <tbody>
            {samplingMethods(project).map((m) => {
              const users = project.devices.filter((d) => (d.sampling?.method || DEFAULT_METHOD) === m.id).map((d) => d.id);
              return (
                <tr key={m.id}>
                  <th scope="row">{m.label}{m.custom && <div className="muted">Added by this project</div>}</th>
                  <td>{m.summary || <span className="muted">—</span>}</td>
                  <td className="mono">{factor(m.delay.nominal)} / {factor(m.delay.worst)}</td>
                  <td className="mono">{factor(m.error.nominal)} / {factor(m.error.worst)}, n = {m.error.order}{[...delayFaults(m), ...errorFaults(m)].map((x) => <div key={x.field} className="error">{faultSentence(x)}</div>)}</td>
                  <td>
                    {users.length ? users.join(', ') : <span className="muted">None</span>}
                    {m.custom && <div className="row" style={{ gap: 6 }}><button type="button" className="btn" style={{ minHeight: 26, padding: '1px 8px', marginTop: 4 }} aria-label={`Change ${m.label}`} onClick={() => leaving(() => change(m), 'sampling')}>Change</button><button type="button" className="btn danger" style={{ minHeight: 26, padding: '1px 8px', marginTop: 4 }} aria-label={`Remove ${m.label}`} onClick={() => { if (editing === m.id) close(); update((p) => removeSamplingMethod(p, m.id)); }}>Remove</button></div>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Panel>
    </Editing>
  );
}
