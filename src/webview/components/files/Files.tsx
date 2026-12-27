import { useMemo, useState } from 'react';
import { exportProblem, pinCsv, pinFileName } from '../../../core/baselines';
import { isDbcBus } from '../../../core/dbc/export';
import { beginImport } from '../../lib/dbc/session';
import { PROTECTION } from '../../../core/governed';
import { FILES } from '../../lib/files';
import { beginRelease } from '../../lib/prepareReleaseSession';
import { Go } from '../../lib/router';
import { saveFile } from '../../lib/saveFile';
import { beginSheets } from '../../lib/sheets/session';
import { useProject } from '../../model/store';
import { ExportDbc } from '../dbc/ExportDbc';
import { SheetExport } from '../sheets/SheetExport';
import { Page, PageHead, Panel } from '../ui';
import './files.css';
import { Way } from './Way';
import { UntilChecked } from '../UntilChecked';
import { Editing } from '../readOnly/Editing';

/** Every way into the project and out of it, at baselines/import:export. What needs a choice first is a link to where that is made. */
export function Files() {
  const { project, opening, source } = useProject();
  const at = { opening, folder: source.folder };
  const here = { screen: 'baselines', param: FILES } as const;
  return (
    <Page>
      <PageHead title="Import and export" lede="Every way to bring data into the project, and every file you can hand to somebody else." />
      <Panel title="Import">
        <ul className="ways">
          <Way title="Spreadsheet" detail="Excel workbook or CSV files, for the whole ICD or a part of it. It can be a workbook of your own. You see every change before it is applied.">
            <Editing><button type="button" className="btn primary" onClick={() => beginSheets(project, at, here)}>Import spreadsheet</button></Editing>
          </Way>
          <Way title="CAN database" detail="DBC file. Messages and signals of one CAN bus. You see every change before it is applied.">
            <Editing><button type="button" className="btn primary" onClick={() => beginImport(project, at, here)}>Import DBC</button></Editing>
          </Way>
          <Way title="Description package" detail="JSON file with one description and all it needs, from another project or a supplier. You see every change before it is applied.">
            <Go to="descriptions" target={{ show: 'new' }} className="btn">Import it under Descriptions</Go>
          </Way>
          <Way title="Software variables of one LRU" detail="CSV file. You choose it on Signal bindings, and see every change before it is applied.">
            <Go to="software" target={{ show: 'files' }} className="btn">Choose the LRU on Signal bindings</Go>
          </Way>
        </ul>
      </Panel>
      <Panel title="Export">
        <ul className="ways">
          <SheetExport />
          <DbcExport />
          <PinLists />
          <Way title="Generated requirements" detail="CSV file, all of them or those that a filter leaves.">
            <Go to="requirements" className="btn">Open Requirements</Go>
          </Way>
          <Way title="Latency report" detail="PDF or CSV, from the working copy or a baseline.">
            <Go to="timing" target={{ show: 'report' }} className="btn">Make the report on Timing</Go>
          </Way>
          <Way title="Checks report" detail="CSV file with every finding of the working copy.">
            <Go to="checks" className="btn">Open Checks</Go>
          </Way>
          <Way title="C and C++ headers" detail="Structs of one bus at a time, with your own template if you have one, and the code between values and bytes.">
            <Go to="code" className="btn">Choose the bus on Code</Go>
          </Way>
          <Way title="MATLAB files" detail="Simulink bus objects, for one bus or LRU at a time.">
            <Go to="code" target={{ show: 'files' }} className="btn">Choose the bus or LRU on Code</Go>
          </Way>
          <Way title="Simulation file" detail="JSON file for simulation, SIL and HIL, for the whole system or one LRU, from the working copy or a baseline.">
            <Go to="code" target={{ show: 'simulation' }} className="btn">Choose what it holds on Code</Go>
          </Way>
          <Way title="Description package" detail="JSON file with one description and all it needs, for another project.">
            <Go to="descriptions" target={{ tab: 'revisions' }} className="btn">Choose the description under Descriptions</Go>
          </Way>
          <Way title="Software variables of one LRU" detail="CSV file, which can be filled in and imported again.">
            <Go to="software" target={{ show: 'files' }} className="btn">Choose the LRU on Signal bindings</Go>
          </Way>
          <Way title="Variables of one endpoint" detail="CSV file with the names of one software endpoint at every LRU.">
            <Go to="endpoints" className="btn">Choose the endpoint on Endpoints</Go>
          </Way>
          <Way title="Connection plan" detail="JSON file for one configuration: which variable fills which field of which frame, how it is converted, and what is wrong.">
            <Go to="software" className="btn">Choose the configuration on Signal bindings</Go>
          </Way>
          <Way title="Catalogue of names" detail="JSON file for one recorder: the primary and alternate names of each value in flight-test files. Open the recorder, then Names of channels.">
            <Go to="endpoints" className="btn">Open Endpoints</Go>
          </Way>
          {source.governed && (
            <Way title="Audit history" detail="JSON file with every event and refusal of this governed project. Keep it outside the database.">
              <Go to="baselines" param={PROTECTION} className="btn">Open Protection</Go>
            </Way>
          )}
          <Way title="All files of a release" detail="A new baseline, with pin lists, requirements, the latency report, and the C and C++ headers that are ready, in one folder. It adds the baseline to the project.">
            <button type="button" className="btn" disabled={!!source.readOnly && !source.governed} title={source.governed ? undefined : source.readOnly} onClick={() => beginRelease(project, at, here)}>Prepare a baseline release</button>
          </Way>
        </ul>
      </Panel>
    </Page>
  );
}

function DbcExport() {
  const { project } = useProject();
  const buses = project.buses.filter(isDbcBus);
  const [picked, setPicked] = useState<string>();
  const [open, setOpen] = useState(false);
  const bus = buses.find((b) => b.name === picked) ?? buses[0];
  return (
    <>
      <Way title="CAN database" detail={bus ? 'DBC file, for one CAN bus at a time.' : 'DBC file. This project has no CAN bus yet.'}>
        {bus && <label className="field"><span>CAN bus</span><select value={bus.name} onChange={(e) => setPicked(e.target.value)}>{buses.map((b) => <option key={b.name}>{b.name}</option>)}</select></label>}
        <button type="button" className="btn" disabled={!bus} aria-expanded={open && !!bus} onClick={() => setOpen(!open)}>Export DBC</button>
      </Way>
      {open && bus && <li className="way-open"><ExportDbc key={bus.name} bus={bus} onClose={() => setOpen(false)} /></li>}
    </>
  );
}

function PinLists() {
  const { project: { baselines } } = useProject();
  const [label, setLabel] = useState<string>();
  const chosen = baselines.find((b) => b.label === label) ?? baselines[0];
  const cannot = useMemo(() => exportProblem(chosen), [chosen]);
  return (
    <Way title="Pin lists" detail="CSV file with every connector, for the harness team. From a baseline, so that everybody builds from the same revision." said={cannot && <div className="warn" id="export-reason">{cannot}</div>}>
      {chosen && <label className="field"><span>Baseline</span><select value={chosen.label} onChange={(e) => setLabel(e.target.value)}>{baselines.map((b) => <option key={b.label}>{b.label}</option>)}</select></label>}
      <UntilChecked><button type="button" className="btn" disabled={!!cannot} aria-describedby={cannot ? 'export-reason' : undefined} onClick={() => saveFile(pinFileName(chosen.label), pinCsv(chosen))}>Export pin lists</button></UntilChecked>
    </Way>
  );
}
