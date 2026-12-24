import { useRef, useState } from 'react';
import { beginBus } from '../../lib/addBusSession';
import { busOf, dbcBuses, readDbc, withFile } from '../../lib/dbc/draft';
import { NO_PLACE } from '../../lib/dbc/export';
import { IMPORT_DBC } from '../../lib/dbc/session';
import { isExtended } from '../../lib/frames';
import { plural } from '../../lib/routing';
import { useProject } from '../../model/store';
import { controlId, Pick, problemOf } from '../guided/fields';
import { Panel } from '../ui';
import type { StepProps } from './ImportDbc';

export function FileStep({ base, draft, edit, problems }: StepProps) {
  const { project, opening, source } = useProject();
  const input = useRef<HTMLInputElement>(null);
  const [failed, setFailed] = useState<string>();
  const { file } = draft;
  const dbc = file && readDbc(file);
  const bus = busOf(base, draft);
  const buses = dbcBuses(base);
  const errors = [...problemOf(problems, 'file'), ...(failed ? [failed] : [])];
  const take = async (f: File) => {
    try {
      const bytes = new Uint8Array(await f.arrayBuffer());
      edit((d) => withFile(d, f.name, bytes));
      setFailed(undefined);
    } catch (e) {
      setFailed(`${f.name} could not be read. ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  return (
    <div className="as-body two">
      <div className="as-main">
        <Panel title="File">
          <div className="row">
            <button id={controlId('file')} type="button" className="btn" aria-describedby={controlId('file') + '-error'} onClick={() => input.current?.click()}>{file ? 'Choose another file' : 'Choose a DBC file'}</button>
            <span>{file ? file.name : 'No file yet'}</span>
            <input ref={input} type="file" accept=".dbc" hidden aria-label="DBC file to import" onChange={(e) => { const f = e.target.files?.[0]; if (f) void take(f); e.target.value = ''; }} />
          </div>
          <div id={controlId('file') + '-error'}>{errors.map((x) => <p key={x} className="as-error as-gap">{x}</p>)}</div>
          {dbc && <p className="as-gap">{plural(dbc.messages.length, 'message')}, {plural(dbc.messages.reduce((n, m) => n + m.signals.length, 0), 'signal')} and {plural(dbc.nodes.length, 'node')}, read as {file.encoding}.</p>}
        </Panel>
        <Panel title="Bus">
          {buses.length ? (
            <div className="as-form">
              <Pick field="bus" label="Bus the file is for" value={draft.bus} problems={problems} hint={bus && `${bus.kind}, ${isExtended(bus) ? 29 : 11}-bit IDs`} onChange={(v) => edit((d) => ({ ...d, bus: v, answers: {}, without: [] }))}>
                <option value="">Choose a bus</option>
                {buses.map((b) => <option key={b.id ?? b.name} value={b.id ?? b.name}>{b.name}</option>)}
              </Pick>
            </div>
          ) : (
            <>
              <p id={controlId('bus')} tabIndex={-1}>The project has no CAN or CAN FD bus. Add one first, with its bit rate and the length of its IDs. This draft is kept.</p>
              {problemOf(problems, 'bus').map((x) => <p key={x} className="as-error">{x}</p>)}
              <button type="button" className="btn as-gap" onClick={() => beginBus(project, { opening, folder: source.folder }, { screen: 'buses', param: IMPORT_DBC })}>Add bus and connect</button>
            </>
          )}
        </Panel>
      </div>
      <aside className="as-side" aria-label="About the import">
        <Panel title="What is read">
          <p style={{ fontSize: 13 }}>Messages, signals, value tables, nodes, senders, receivers, descriptions and cycle times. Every line that is not taken over is listed with its number.</p>
          <p className="as-gap" style={{ fontSize: 13 }}>{NO_PLACE.replace('They are not in it.', 'What of this the project has stays as it is.')}</p>
        </Panel>
      </aside>
    </div>
  );
}
