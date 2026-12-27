import { useMemo, useState } from 'react';
import { baselineProject, exportProblem } from '../../core/baselines';
import { saveBytes } from '../lib/saveFile';
import { simulationFiles } from '../../core/simulation/files';
import { useProject } from '../model/store';
import { Panel } from './ui';
import { UntilChecked } from './UntilChecked';

const WORKING = '';
const SYSTEM = '';

/** The file for simulation, SIL and HIL, from the working copy or a release. */
export function SimulationExport() {
  const { project } = useProject();
  const [from, setFrom] = useState(WORKING);
  const [lru, setLru] = useState(SYSTEM);
  const [said, setSaid] = useState<{ text: string; bad: boolean }>();
  const baseline = project.baselines.find((b) => b.label === from);
  const { files, altered } = useMemo(() => {
    const wrong = baseline && exportProblem(baseline);
    const p = !baseline ? project : wrong ? undefined : baselineProject(project, baseline);
    return { files: p ? simulationFiles(p, baseline) : [], altered: wrong };
  }, [project, baseline]);
  // An LRU that this version does not have is not chosen any more.
  const file = files.find((f) => (f.lru ?? SYSTEM) === lru) ?? files[0];

  const save = async () => {
    let text: string;
    try { text = file.make(); } catch (e) { setSaid({ text: `${file.name} was not made. ${e instanceof Error ? e.message : String(e)}`, bad: true }); return; }
    const r = await saveBytes(file.name, new TextEncoder().encode(text), 'application/json');
    setSaid(r.outcome === 'failed' ? { text: `${file.name} was not saved. ${r.message}`, bad: true } : r.outcome === 'cancelled' ? undefined : { text: r.outcome === 'saved' ? `${file.name} saved.` : `${file.name} handed to the browser.`, bad: false });
  };

  return (
    <Panel title="Simulation, SIL and HIL">
      <p style={{ fontSize: 13 }}>One JSON file with the LRUs, buses, messages, frame rates, encodings and receivers, for a simulation or test bench of any make. It lists what the ICD does not say, and models nothing itself.</p>
      <div className="row" style={{ marginTop: 12 }}>
        <select aria-label="Simulation file from" value={baseline ? from : WORKING} onChange={(e) => { setFrom(e.target.value); setSaid(undefined); }} style={{ minHeight: 36 }}>
          <option value={WORKING}>Working copy</option>
          {project.baselines.filter((b) => b.snapshot).map((b) => <option key={b.label} value={b.label}>Baseline {b.label}</option>)}
        </select>
        <select aria-label="Simulation file for" value={file?.lru ?? SYSTEM} disabled={!file} onChange={(e) => { setLru(e.target.value); setSaid(undefined); }} style={{ minHeight: 36 }}>
          <option value={SYSTEM}>Whole system</option>
          {files.flatMap((f) => (f.lru === undefined ? [] : [<option key={f.key} value={f.lru}>{f.lru}</option>]))}
        </select>
        <UntilChecked><button type="button" className="btn" disabled={!file} onClick={() => void save()}>Save simulation file</button></UntilChecked>
        <span role="status" className={said?.bad ? 'error' : 'secondary'} style={{ fontSize: 13 }}>{said?.text}</span>
      </div>
      {altered && <p className="callout error" style={{ marginTop: 10 }}>{altered}</p>}
    </Panel>
  );
}
