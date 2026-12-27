import { useMemo, useRef, useState } from 'react';
import { columnsOf, FLIGHT_SOFTWARE, type Column } from '../../../core/bindings/columns';
import { inDesign } from '../../../core/bindings/fill';
import { discretesLeft } from '../../../core/bindings/fillMany';
import { useProject } from '../../model/store';
import { Editing } from '../readOnly/Editing';
import { CsvPreview } from './CsvPreview';
import { CopyFrom } from './FillLike';
import { FillNames } from './FillNames';
import { Suggest } from './FillSuggest';
import { leaving } from '../../lib/openEdits';
import { FILLING, type FillOf } from './fillParts';
import './bindings.css';

/**
 * Fill many (issue 373, A6): the variables of one software endpoint for one LRU, many at once. It opens in place on any
 * page. Every way lists what it would do before anything changes, and Apply is one edit, which one Undo takes back.
 */

const WAYS = [['pattern', 'A pattern'], ['paste', 'A pasted column'], ['like', 'A like LRU'], ['csv', 'A CSV file'], ['endpoint', 'Another endpoint'], ['suggest', 'Suggestions']] as const;
type Way = (typeof WAYS)[number][0];

export function FillMany({ device, endpoint, listed, onClose }: {
  device: string;
  /** The ID of the endpoint that is chosen first. */
  endpoint: string;
  /** The rows that the page lists now, by key, where it can list fewer than there are. */
  listed?: string[];
  /** With the line that says what was done, where something was. */
  onClose: (said?: string) => void;
}) {
  const { project } = useProject();
  const columns = useMemo(() => columnsOf(project), [project]);
  const [chosen, setChosen] = useState(endpoint);
  const column = columns.find((c) => c.target === chosen) ?? FLIGHT_SOFTWARE;
  const [way, setWay] = useState<Way>('pattern');
  // A CSV file says of each of its rows why it cannot be taken.
  const left = way === 'csv' ? undefined : discretesLeft(project, column, device, way);
  const close = () => leaving(() => onClose(), FILLING);
  return (
    <section className="stack bd-fill" aria-label={`Fill many variables of ${device}`} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } }}>
      <div className="bd-fill-head"><strong>Fill many variables of {device}</strong><button type="button" className="btn" onClick={close}>Close</button></div>
      <Editing>
        <label className="field bd-fill-for">For the software endpoint
          <select value={column.target} onChange={(e) => { const next = e.target.value; leaving(() => setChosen(next), FILLING); }}>{columns.map((c) => <option key={c.target} value={c.target}>{c.name}</option>)}</select>
        </label>
        <div className="row" role="group" aria-label="Take the names from">
          <span aria-hidden="true">Take the names from</span>
          {WAYS.map(([of, label]) => <button key={of} type="button" className={'btn' + (way === of ? ' bd-way' : '')} aria-pressed={way === of} onClick={() => { if (of !== way) leaving(() => setWay(of), FILLING); }}>{label}</button>)}
        </div>
        {inDesign(column) && <p className="callout warn" style={{ margin: 0 }}>Names of {column.name} are in the ICD. What is made here waits for a commit.</p>}
        {left && <p className="muted" style={{ margin: 0 }}>Left out: {left.names.join(', ')}. {left.why}</p>}
        {project.integrationNewer !== undefined && !inDesign(column)
          ? <p className="callout warn" style={{ margin: 0 }}>The variables of {column.name} were made by a newer version of ICD Workbench, so nothing can be filled here. Update the extension.</p>
          : <Way key={`${column.target} ${way}`} way={way} column={column} device={device} listed={listed} onDone={onClose} />}
      </Editing>
    </section>
  );
}

function Way({ way, listed, ...of }: FillOf & { way: Way; listed?: string[] }) {
  if (way === 'like') return <CopyFrom {...of} />;
  if (way === 'suggest') return <Suggest {...of} />;
  if (way === 'csv') return <FromCsv {...of} />;
  return <FillNames {...of} listed={listed} from={way} />;
}

function FromCsv({ column, device, onDone }: { column: Column; device: string; onDone: (said?: string) => void }) {
  const [file, setFile] = useState<{ name: string; text: string }>();
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="stack">
      <div className="row">
        <button type="button" className="btn" onClick={() => input.current?.click()}>Choose a CSV file...</button>
        <span className="muted">Only rows for {column.name} at {device} are read.</span>
        <input
          ref={input}
          type="file"
          accept=".csv,text/csv"
          hidden
          aria-label="CSV file of names"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void f.text().then((text) => setFile({ name: f.name, text }));
            e.target.value = '';
          }}
        />
      </div>
      {file && <CsvPreview device={device} only={column.target} name={file.name} text={file.text} onDone={onDone} />}
    </div>
  );
}
