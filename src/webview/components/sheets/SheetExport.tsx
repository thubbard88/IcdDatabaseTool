import { useState } from 'react';
import { exportProblem } from '../../../core/baselines';
import { plural } from '../../../core/routing';
import { chooseExportFolder, saveBytes } from '../../lib/saveFile';
import type { SaveResult } from '../../../core/releaseFiles';
import { csvFiles, fileStem, sheetsOf, template, tooLong, xlsxFile, type OutFile } from '../../../core/sheets/workbook';
import { host } from '../../model/host';
import { useProject } from '../../model/store';
import { Way } from '../files/Way';
import { UntilChecked } from '../UntilChecked';

interface Said { text: string; bad?: boolean }
const outcome = (name: string, got: SaveResult): Said | undefined => (got.outcome === 'failed' ? { text: `${name} was not saved. ${got.message}`, bad: true } : got.outcome === 'cancelled' ? undefined : { text: got.outcome === 'saved' ? `${name} was saved.` : `${name} was handed to the browser.` });
const bytesOf = (f: OutFile) => (typeof f.bytes === 'string' ? new TextEncoder().encode(f.bytes) : f.bytes);
const failure = (e: unknown): Said => ({ text: `Nothing was saved. ${e instanceof Error ? e.message : String(e)}`, bad: true });

export function SaveTemplate() {
  const [said, setSaid] = useState<Said>();
  const save = async () => {
    try {
      const f = await xlsxFile('icd-template', template());
      setSaid(outcome(f.name, await saveBytes(f.name, bytesOf(f), f.type)));
    } catch (e) { setSaid(failure(e)); }
  };
  return <><UntilChecked><button type="button" className="btn" onClick={() => void save()}>Save an empty template</button></UntilChecked><p role="status" className={said?.bad ? 'error' : 'ok'}>{said?.text}</p></>;
}

/** The whole ICD as a workbook or as CSV files, from the working copy or a baseline. */
export function SheetExport() {
  const { project, dirty } = useProject();
  const [label, setLabel] = useState('');
  const [said, setSaid] = useState<Said>();
  const [busy, setBusy] = useState(false);
  const baseline = project.baselines.find((b) => b.label === label);
  const wrong = baseline && exportProblem(baseline);

  const workbook = async () => {
    const sheets = sheetsOf(project, baseline);
    const long = tooLong(sheets);
    if (long) return setSaid({ text: long, bad: true });
    const f = await xlsxFile(fileStem(project, baseline), sheets);
    setSaid(outcome(f.name, await saveBytes(f.name, bytesOf(f), f.type)));
  };
  const csv = async () => {
    const files = csvFiles(sheetsOf(project, baseline));
    const folder = host() ? await chooseExportFolder() : undefined;
    if (host() && !folder) return;
    const stem = fileStem(project, baseline);
    for (const f of files) {
      const got = await saveBytes(folder ? `${stem}/${f.name}` : `${stem}-${f.name}`, bytesOf(f), f.type, folder);
      if (got.outcome === 'failed') return setSaid({ text: `${f.name} was not saved. ${got.message}`, bad: true });
    }
    setSaid({ text: folder ? `${plural(files.length, 'file')} saved in ${stem}, in ${folder.path}.` : `${plural(files.length, 'file')} handed to the browser.` });
  };
  const run = (work: () => Promise<void>) => { setBusy(true); setSaid(undefined); work().catch((e) => setSaid(failure(e))).finally(() => setBusy(false)); };

  return (
    <Way title="Spreadsheet" detail="The whole ICD as an Excel workbook or as CSV files, one sheet for each kind of record. Both can be changed and imported again." said={<p role="status" className={said?.bad ? 'error' : 'ok'}>{said?.text}</p>}>
      <label className="field">
        <span>Version to export</span>
        <select value={baseline ? label : ''} onChange={(e) => { setLabel(e.target.value); setSaid(undefined); }}>
          <option value="">Working copy{dirty ? ', not saved' : ''}</option>
          {project.baselines.map((b) => { const bad = exportProblem(b); return <option key={b.label} value={b.label} disabled={!!bad}>Baseline {b.label}{bad ? ' (no usable copy)' : ''}</option>; })}
        </select>
      </label>
      <UntilChecked><button type="button" className="btn" disabled={busy || !!wrong} onClick={() => run(workbook)}>Export workbook</button></UntilChecked>
      <UntilChecked><button type="button" className="btn" disabled={busy || !!wrong} onClick={() => run(csv)}>Export CSV files</button></UntilChecked>
    </Way>
  );
}
