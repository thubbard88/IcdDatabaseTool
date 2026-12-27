import { useMemo, useRef, useState } from 'react';
import { columnOfTarget } from '../../../core/bindings/columns';
import { removeSymbolList, setSymbolList } from '../../../core/bindings/edit';
import { listStanding } from '../../lib/bindings/endpointPage';
import { fileName, MAX_LIST_BYTES, readSymbols, symbolListOf } from '../../../core/bindings/symbols';
import { localDay } from '../../../core/day';
import { plural } from '../../../core/routing';
import { useProject } from '../../model/store';
import type { Target } from '../../../core/model/types';
import { Editing } from '../readOnly/Editing';
import { Panel } from '../ui';

const SHOWN = 100;

/** The list of the names that the software of one endpoint really has: read from a CSV file, looked at, and then taken. */
export function NameList({ target: t }: { target: Target }) {
  const { project: p, update, source } = useProject();
  const list = symbolListOf(p, t.id);
  const box = useRef<HTMLInputElement>(null);
  /** The file that was chosen, until it is taken or given up. */
  const [chosen, setChosen] = useState<{ name: string; text: string }>();
  const [status, setStatus] = useState('');
  if (p.integrationNewer !== undefined) return null;
  /** Of a retired endpoint, and where the rules of a governed project are from before lists, a list can only be removed. */
  const may = !source.governed?.oldRules && !t.retired;
  const load = async (file: File) => {
    setStatus('');
    setChosen(undefined);
    if (file.size > MAX_LIST_BYTES) { setStatus(`${file.name} is larger than ${MAX_LIST_BYTES / 1024 / 1024} MB, so it is not read. A list has one line for each name.`); return; }
    try {
      setChosen({ name: fileName(file.name), text: await file.text() });
    } catch (e) {
      setStatus(`${file.name} could not be read. ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  const remove = () => {
    update((x) => removeSymbolList(x, t.id).project ?? x);
    setStatus(`The list is removed. Names of ${t.name} are not checked. Undo brings it back.`);
  };
  return (
    <Panel title="List of names">
      <div className="stack ep-side ep-names">
        {list
          ? <p>{plural(list.symbols.length, 'name')} from <span className="mono">{list.file}</span>, read on {localDay(list.read)}.</p>
          : <p className="muted">No list, so names of {t.name} are not checked. A list is a CSV file with the columns name, type and access.</p>}
        {source.governed?.oldRules && <p className="muted">This project is governed, and its server does not take lists of names yet. The administrator of the database brings it up to date with the script of <span className="mono">icd-workbench govern update</span>.{list && ' Remove the list, or nothing can be saved.'}</p>}
        {(may || list) && (
          <Editing>
            <div className="row">
              {may && <button type="button" className="btn" onClick={() => box.current?.click()}>{list ? 'Replace…' : 'Read a list…'}</button>}
              {list && <button type="button" className="btn" onClick={remove}>Remove<span className="sr-only"> the list of names</span></button>}
            </div>
            {may && <input ref={box} type="file" hidden accept=".csv,.tsv,.txt,text/csv" aria-label={`File with the list of names of ${t.name}`} onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void load(file); }} />}
          </Editing>
        )}
        {chosen && may && <Preview key={`${chosen.name} ${chosen.text.length}`} target={t} file={chosen} onDone={(said) => { setChosen(undefined); setStatus(said ?? ''); }} />}
        <p role="status" className="muted">{status}</p>
      </div>
    </Panel>
  );
}

/** What a file would be as the list, before it is taken. */
function Preview({ target: t, file, onDone }: { target: Target; file: { name: string; text: string }; onDone: (said?: string) => void }) {
  const { project: p, update } = useProject();
  const read = useMemo(() => readSymbols(file.text), [file.text]);
  const list = useMemo(() => ({ id: t.id, file: file.name, read: new Date().toISOString(), symbols: read.symbols }), [t.id, file.name, read]);
  const counts = useMemo(() => listStanding(p, columnOfTarget(p, t.id)!, list), [p, t.id, list]);
  const take = () => {
    const { refused } = setSymbolList(p, list);
    if (refused !== undefined) { onDone(refused); return; }
    update((x) => setSymbolList(x, list).project ?? x);
    onDone(`The list of ${file.name} is used. Save to keep it.`);
  };
  return (
    <section className="stack ep-preview" aria-label="Preview of the list of names" tabIndex={-1} ref={(x) => x?.scrollIntoView?.({ block: 'nearest' })}>
      {read.refused
        ? <p className="callout warn" role="alert"><b>{file.name}</b> cannot be taken. {read.refused}</p>
        : (
          <>
            <p role="status"><b>{file.name}</b>: {plural(read.symbols.length, 'name')}. Nothing is changed yet.</p>
            <p>Of the {plural(counts.variables, 'variable')} of {t.name}:</p>
            <ul>
              <li>{counts.found} in the list</li>
              <li>{counts.missing} not in the list</li>
              {t.kind !== 'observer' && <li>{counts.readOnly} read-only at a receiver</li>}
              <li>{counts.type} with another type than the list says</li>
            </ul>
          </>
        )}
      {read.problems.length > 0 && (
        <div className="scroll-x bd-csv-list">
          <table className="t" aria-label="Rows of the file that are not taken as they stand">
            <thead><tr><th scope="col">Row</th><th scope="col">What is wrong</th></tr></thead>
            <tbody>{read.problems.slice(0, SHOWN).map((x) => <tr key={x.row}><th scope="row">{x.row}</th><td>{x.why}</td></tr>)}</tbody>
          </table>
        </div>
      )}
      {read.problems.length > SHOWN && <p className="muted">{read.problems.length} rows. The first {SHOWN} are listed.</p>}
      <div className="row">
        {!read.refused && <Editing><button type="button" className="btn primary" onClick={take}>Use this list</button></Editing>}
        <button type="button" className="btn" onClick={() => onDone()}>Cancel</button>
      </div>
    </section>
  );
}
