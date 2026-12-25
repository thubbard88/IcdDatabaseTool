import { useMemo, useState } from 'react';
import { baselineProject, exportProblem } from '../lib/baselines';
import { Go } from '../lib/router';
import { saveBytes } from '../lib/saveFile';
import { simulinkFiles } from '../lib/simulink/files';
import { useProject } from '../model/store';
import { Panel } from './ui';
import { UntilChecked } from './UntilChecked';

const WORKING = '';

/** MATLAB files for Simulink, from the working copy or a release. Made only once they are asked for. */
export function SimulinkExport() {
  const [open, setOpen] = useState(false);
  return (
    <Panel title="MATLAB and Simulink" actions={!open && <button type="button" className="btn" onClick={() => setOpen(true)}>Show MATLAB files</button>}>
      <p style={{ fontSize: 13 }}>One MATLAB function for each bus and each LRU. It returns Simulink bus objects with engineering values, others with raw counts, and the units, rates and software mappings that go with them. It replaces nothing in a workspace or data dictionary.</p>
      <p className="as-hint" style={{ marginTop: 6 }}>These files have not been run in MATLAB yet. Try them on a copy first.</p>
      {open && <Choice />}
    </Panel>
  );
}

function Choice() {
  const { project } = useProject();
  const [from, setFrom] = useState(WORKING);
  const [pick, setPick] = useState('');
  const [said, setSaid] = useState<{ text: string; bad: boolean }>();
  const baseline = project.baselines.find((b) => b.label === from);
  const altered = useMemo(() => (baseline ? exportProblem(baseline) : undefined), [baseline]);
  const files = useMemo(() => {
    if (!baseline) return simulinkFiles(project);
    const p = altered ? undefined : baselineProject(project, baseline);
    return p ? simulinkFiles(p, baseline) : [];
  }, [project, baseline, altered]);
  const file = files.find((f) => f.key === pick) ?? files[0];
  const text = useMemo(() => file?.make?.(), [file]);

  const save = async () => {
    if (!file || text === undefined) return;
    const r = await saveBytes(`${file.name}.m`, new TextEncoder().encode(text), 'text/plain');
    setSaid(r.outcome === 'failed' ? { text: `${file.name}.m was not saved. ${r.message}`, bad: true } : r.outcome === 'cancelled' ? undefined : { text: r.outcome === 'saved' ? `${file.name}.m saved.` : `${file.name}.m handed to the browser.`, bad: false });
  };

  return (
    <div style={{ marginTop: 12 }}>
      <div className="row" style={{ marginBottom: 10 }}>
        <select aria-label="Made from" value={baseline ? from : WORKING} onChange={(e) => { setFrom(e.target.value); setSaid(undefined); }} style={{ minHeight: 36 }}>
          <option value={WORKING}>Working copy</option>
          {project.baselines.filter((b) => b.snapshot).map((b) => <option key={b.label} value={b.label}>Baseline {b.label}</option>)}
        </select>
        <select aria-label="Bus or LRU" value={file?.key ?? ''} disabled={!file} onChange={(e) => { setPick(e.target.value); setSaid(undefined); }} style={{ minHeight: 36 }}>
          {(['bus', 'lru'] as const).map((kind) => (
            <optgroup key={kind} label={kind === 'bus' ? 'Buses and links' : 'LRUs'}>
              {files.filter((f) => f.kind === kind).map((f) => <option key={f.key} value={f.key}>{f.of}{f.ready ? '' : ' (not ready)'}</option>)}
            </optgroup>
          ))}
        </select>
        <UntilChecked><button type="button" className={file?.ready ? 'btn primary' : 'btn'} disabled={text === undefined} onClick={() => void save()}>{file?.ready ? 'Save MATLAB file' : 'Save incomplete draft'}</button></UntilChecked>
        <span role="status" className={said?.bad ? 'error' : 'secondary'} style={{ fontSize: 13 }}>{said?.text}</span>
      </div>
      {altered && <p className="callout error">{altered}</p>}
      {!file && !altered && <p className="muted">No message is on a bus.</p>}
      {file && !file.ready && (
        <div className="callout warn" style={{ marginBottom: 10 }}>
          <p>{text === undefined ? 'No file can be made.' : 'Not ready for integration. The file says so at the top, and these are left out of it.'}</p>
          <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
            {file.problems.map((x) => <li key={x}>{x}</li>)}
            {file.parts.filter((x) => x.notes.length).map((x) => <li key={x.id}><Go to="messages" param={x.messageId}>{x.title}</Go> ({x.id}): {x.notes.join(' ')}</li>)}
          </ul>
        </div>
      )}
      {file && text !== undefined && <>
        <div className="mono secondary" style={{ marginBottom: 8 }}>{file.name}.m</div>
        <pre tabIndex={0} aria-label="MATLAB file" style={{ height: 400, margin: 0, padding: 12, overflow: 'auto', background: 'var(--ground)', border: '1px solid var(--line-strong)', borderRadius: 4, fontFamily: 'var(--mono)', fontSize: 12, lineHeight: 1.55 }}>{text}</pre>
      </>}
    </div>
  );
}
