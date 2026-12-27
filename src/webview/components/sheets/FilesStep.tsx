import { useRef, useState } from 'react';
import { INFO, NONE, NOT_IN_IT } from '../../../core/sheets/columns';
import { filesOf, withFiles } from '../../lib/sheets/draft';
import { readFile, type ReadFile } from '../../../core/sheets/files';
import { infoOf } from '../../../core/sheets/mapping';
import { plural } from '../../../core/routing';
import { controlId, problemOf } from '../guided/fields';
import { Panel } from '../ui';
import { LabelSheets } from './LabelSheets';
import { SaveTemplate } from './SheetExport';
import type { StepProps } from './ImportSheets';

export function FilesStep({ draft, edit, problems }: StepProps) {
  const input = useRef<HTMLInputElement>(null);
  const [failed, setFailed] = useState<string>();
  const [busy, setBusy] = useState(false);
  const files = filesOf(draft);
  const info = files && infoOf(files);
  // Of a file from here: the rows below the headings, without the sheet that says what it is.
  const holds = info ? files!.flatMap((f) => f.grids.map((g) => [f.as ?? g.name, g.rows.length - 1] as const)).filter(([name, n]) => n > 0 && name !== INFO) : [];
  const errors = [...problemOf(problems, 'file'), ...(failed ? [failed] : [])];
  const take = async (chosen: File[]) => {
    setBusy(true);
    setFailed(undefined);
    try {
      const books = chosen.filter((f) => /\.xls[xmb]?$/i.test(f.name));
      if (books.length && chosen.length > 1) throw new Error('Choose one workbook, or one or more CSV files.');
      const got: ReadFile[] = [];
      for (const f of chosen) got.push(await readFile(f.name, new Uint8Array(await f.arrayBuffer())));
      edit((d) => withFiles(d, got));
    } catch (e) {
      setFailed(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="as-body two">
      <div className="as-main">
        <Panel title="File">
          <div className="row">
            <button id={controlId('file')} type="button" className="btn" disabled={busy} aria-describedby={controlId('file') + '-error'} onClick={() => input.current?.click()}>{draft.files.length ? 'Choose another file' : 'Choose a file'}</button>
            <span role="status">{busy ? 'Reading…' : draft.files.length ? draft.files.map((f) => f.name).join(', ') : 'No file yet'}</span>
            <input ref={input} type="file" multiple accept=".xlsx,.xlsm,.csv,.txt,.tsv" hidden aria-label="Spreadsheet to import" onChange={(e) => { const fs = [...(e.target.files ?? [])]; if (fs.length) void take(fs); e.target.value = ''; }} />
          </div>
          <div id={controlId('file') + '-error'}>{errors.map((x) => <p key={x} className="as-error as-gap">{x}</p>)}</div>
          {files && (
            <>
              <p className="as-gap">{info ? `Written by ${info.made ?? 'ICD Workbench'}: ${info.baseline ? `baseline ${info.baseline}` : 'a working copy'}${info.revision ? `, revision ${info.revision}` : ''}.` : 'Not written by ICD Workbench. The next step proposes what its columns are.'}</p>
              {info ? (
                <details><summary>{plural(holds.length, 'sheet')} with something in {holds.length === 1 ? 'it' : 'them'}</summary><ul className="as-list">{holds.map(([name, n]) => <li key={name}>{name}: {plural(n, 'row')}</li>)}</ul></details>
              ) : <ul className="as-list">{files.flatMap((f) => f.grids.map((g, i) => <li key={f.sum + i}>{g.name}: {plural(g.rows.length, 'row')} with something in {g.rows.length === 1 ? 'it' : 'them'}{g.hidden ? ', hidden in the workbook' : ''}{f.as ? `, read as ${f.as}` : ''}</li>))}</ul>}
            </>
          )}
        </Panel>
        <LabelSheets key={draft.files.map((f) => f.sum).join()} draft={draft} />
        <Panel title="To start from an empty workbook">
          <p>The template explains every sheet and column in it. It has none for descriptions and for messages that several LRUs share. For those, export a project that has them, such as the example with redundant LRUs, and change the file.</p>
          <div className="as-gap"><SaveTemplate /></div>
        </Panel>
      </div>
      <aside className="as-side" aria-label="About the import">
        <Panel title="How a file is read">
          <ul className="as-list" style={{ marginTop: 0 }}>
            <li>A row is matched by its permanent ID, and without one by its name.</li>
            <li>An empty cell says nothing: the project keeps what it has. Write <span className="mono">{NONE}</span> to take a value away.</li>
            <li>Nothing is guessed. A cell that cannot be read is listed with its place.</li>
            <li>Nothing is deleted. Formulas and macros are not run.</li>
          </ul>
        </Panel>
        <Panel title="Not in a spreadsheet"><ul className="as-list" style={{ marginTop: 0 }}>{NOT_IN_IT.map((x) => <li key={x}>{x}</li>)}</ul></Panel>
      </aside>
    </div>
  );
}
