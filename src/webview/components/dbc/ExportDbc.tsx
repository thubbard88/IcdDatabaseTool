import { useMemo, useState } from 'react';
import { baselineProject, exportProblem, inFileName } from '../../../core/baselines';
import { exportDbc, isDbcBus, NO_PLACE } from '../../../core/dbc/export';
import { writeBytes } from '../../../core/dbc/text';
import { list, plural } from '../../../core/routing';
import { saveBytes } from '../../lib/saveFile';
import { useProject } from '../../model/store';
import type { Bus } from '../../../core/model/types';
import { Panel } from '../ui';
import { UntilChecked } from '../UntilChecked';

/** One bus as a DBC file, from the working copy or a baseline. */
export function ExportDbc({ bus: { id, name }, onClose }: { bus: Bus; onClose: () => void }) {
  const { project, dirty } = useProject();
  const [label, setLabel] = useState('');
  const [said, setSaid] = useState<{ text: string; bad?: boolean }>();
  const made = useMemo(() => {
    const b = project.baselines.find((x) => x.label === label);
    const p = b ? baselineProject(project, b) : project;
    const bus = p?.buses.find((x) => (id ? x.id === id : x.name === name));
    if (!p || !bus || !isDbcBus(bus)) return { problem: `Baseline ${label} has no CAN bus ${name}.` };
    const got = exportDbc(p, bus, b ? `Baseline ${b.label}${b.id ? `, ${b.id}` : ''}` : 'Working copy');
    return { ...got, ...writeBytes(got.text), file: `${inFileName(bus.name)}-${b ? inFileName(b.label) : 'working-copy'}.dbc` };
  }, [project, label, id, name]);
  const save = async () => {
    if ('problem' in made) return;
    const got = await saveBytes(made.file, made.bytes, 'application/octet-stream');
    setSaid(got.outcome === 'failed' ? { text: `${made.file} was not saved. ${got.message}`, bad: true } : got.outcome === 'cancelled' ? undefined : { text: got.outcome === 'saved' ? `${made.file} was saved.` : `${made.file} was handed to the browser.` });
  };
  return (
    <Panel title={`Export ${name} as a DBC file`} note="Nothing in the project changes">
      <div className="row" style={{ alignItems: 'flex-end', gap: '12px 16px' }}>
        <label className="field">
          <span>Version</span>
          <select value={label} onChange={(e) => { setLabel(e.target.value); setSaid(undefined); }}>
            <option value="">Working copy{dirty ? ', not saved' : ''}</option>
            {project.baselines.map((b) => { const bad = exportProblem(b); return <option key={b.label} value={b.label} disabled={!!bad}>Baseline {b.label}{bad ? ' (no usable copy)' : ''}</option>; })}
          </select>
        </label>
        <UntilChecked><button type="button" className="btn primary" disabled={'problem' in made || !made.messages} onClick={() => void save()}>Save DBC file</button></UntilChecked>
        <button type="button" className="btn" onClick={onClose}>Close</button>
      </div>
      <p role="status" className={said?.bad ? 'error' : 'ok'} style={{ marginTop: 10 }}>{said?.text}</p>
      {'problem' in made ? <p className="callout warn">{made.problem}</p> : (
        <>
          <p>{made.messages ? `${plural(made.messages, 'message')} will be in the file.` : `No message on ${name} has a frame ID and a length yet, so there is nothing to export.`}</p>
          {made.lost.length > 0 && <p className="callout warn as-gap">DBC files are written in Windows-1252, which has no {list(made.lost)}. A question mark takes the place of each.</p>}
          {made.left.length > 0 && (
            <details open={made.left.length < 6} style={{ marginTop: 10 }}>
              <summary>{plural(made.left.length, 'thing')} the file does not hold</summary>
              <ul style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: 13 }}>{made.left.map((x, i) => <li key={i}><strong>{x.item}</strong>: {x.text}</li>)}</ul>
            </details>
          )}
          <p className="muted" style={{ marginTop: 10, fontSize: 13 }}>{NO_PLACE}</p>
        </>
      )}
    </Panel>
  );
}
