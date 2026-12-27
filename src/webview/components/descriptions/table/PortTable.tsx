import { useDeferredValue, useMemo, useState } from 'react';
import { unedited } from '../../../lib/savedAs';
import { created, takesWords } from '../../../lib/descriptions/entry';
import type { Place } from '../../../../core/descriptions/waiting';
import { countsFrom, hasBits, kinds, pastedRows, readPaste, type Kind } from '../../../lib/descriptions/table/paste';
import { enterRows, fill, fromOtherPorts, messageWith, rowsEdit, typeOfCell, type Cells, type Col, type TableRow, type TableSettings } from '../../../lib/descriptions/table/rows';
import { NEW_SUBSYSTEM } from '../../../../core/editMessage';
import { trialIds } from '../../../../core/instances/sharedEdit';
import type { Edited, InstanceDesign, NewId } from '../../../../core/instances/types';
import { definitionRevision, interfaceRevision } from '../../../../core/instances/values';
import type { InstanceView } from '../../../lib/instances/view';
import { isNumeric, readNumber } from '../../../../core/newSignal';
import { applied } from '../../../lib/openEdits';
import { plural, signalById } from '../../../../core/routing';
import { Problems } from '../../instances/Revisions';
import { SharedEdit } from '../../instances/SharedEdit';
import { Editing } from '../../readOnly/Editing';
import { useUnapplied } from '../../Unapplied';
import { ENTRY_EDIT, firstMessage } from '../EntryForm';
import { Waiting } from '../MessageFields';
import { Grid, type GridCell, type GridColumn, type GridRow } from './Grid';

const WORD: [Col, string, number?][] = [['label', 'Label', 4], ['sdi', 'SDI', 18], ['ssm', 'SSM', 20], ['first', 'First bit', 3], ['last', 'Last bit', 3], ['scale', 'Scale', 7], ['rate', 'Rate (Hz)', 4]];
const FRAME: [Col, string, number?][] = [['address', 'ID', 6], ['start', 'Start bit', 3], ['width', 'Length', 3], ['scale', 'Scale', 7], ['offset', 'Offset', 4], ['rate', 'Rate (Hz)', 4]];
const NEW: [Col, string, number?][] = [['name', 'Name', 18], ['type', 'Type'], ['unit', 'Unit', 4], ['min', 'Minimum', 6], ['max', 'Maximum', 6], ['values', 'Values', 12]];
const TYPES: [string, string][] = [['float', 'Float'], ['uint', 'Unsigned'], ['bool', 'Bool'], ['enum', 'Enum']];

/** What the table shows: the cells, and beside them the bits that they make. */
type Shown = Col | 'bits';
const NOT_KNOWN = 'Not known yet';

/** A name that code takes, for a new message. It is in its box, to be changed. */
const nameFrom = (text: string) => text.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '');

/**
 * The words or frames of many signals on one port, in one table: those that another port sends already, or rows that are
 * pasted from a supplier's table. Apply makes all of them as one edit.
 */
export function PortTable({ view, place, paste: pasting, start = '', onClose, onDone }: {
  view: InstanceView; place: Place;
  /** Opened to paste into: only what is pasted makes rows. */
  paste: boolean;
  /** What is in the box when it opens: the rows of a file. */
  start?: string;
  onClose: () => void; onDone: (said: string) => void;
}) {
  const { design: d, project } = view;
  const words = takesWords(place.port);
  const revision = place.revisionId ? interfaceRevision(d, place.revisionId) : undefined;
  const [typed, setTyped] = useState<Record<string, Cells>>({});
  const [off, setOff] = useState<string[]>([]);
  const [text, setText] = useState(start);
  const [mapped, setMapped] = useState<Record<number, Kind>>({});
  /** Whether the bits of the pasted table count from 0 or 1, where a person said so. */
  const [counted, setCounted] = useState<0 | 1>();
  const [box, setBox] = useState(pasting);
  const [tried, setTried] = useState(false);
  const [preview, setPreview] = useState<{ of: string; at: typeof project; edit: (d: InstanceDesign, newId: NewId) => Edited }>();
  const [failed, setFailed] = useState<string[]>([]);
  const outputs = revision?.outputs ?? [];
  /** The message for new signals, where a person chose it. */
  const [chosen, setChosen] = useState<string>();
  const [set, setSettings] = useState<TableSettings>(() => {
    const first = firstMessage({ view, place });
    const output = first.output || outputs.find((o) => o.ports.includes(place.port.id))?.id || outputs[0]?.id || '';
    // A new message belongs where the others of this description do, when they are all in one place.
    const theirs = [...new Set(outputs.map((o) => definitionRevision(d, o.definition)?.subsystemId).filter(Boolean))];
    return { bytes: '8', message: { ...first, output, name: nameFrom(place.type.name), subsystem: first.subsystem || (theirs.length === 1 ? theirs[0]! : '') } };
  });
  const elsewhere = useMemo(() => (revision ? fromOtherPorts(project, d, revision, place.port) : []), [project, d, revision, place.port]);
  const read = useMemo(() => readPaste(text, words, mapped), [text, words, mapped]);
  const from = counted ?? countsFrom(read);
  const pasted = useMemo(() => (text ? pastedRows(project, read, elsewhere, '', from) : elsewhere), [project, read, from, text, elsewhere]);
  // A pasted ID that no message of the port has begins a new message, so that nothing is added to another one unseen.
  const ids = words ? [] : pasted.flatMap((x) => (x.key.startsWith('paste') ? typed[x.key]?.address ?? x.given?.address ?? [] : []));
  const into = chosen ?? (ids.length ? messageWith(project, d, place, outputs, ids) : set.message.output);
  const settings: TableSettings = useMemo(() => ({ ...set, message: { ...set.message, output: into } }), [set, into]);
  const rows = useMemo<TableRow[]>(() => {
    const all = pasted;
    // A new signal goes into the chosen message, and so does one that the description does not send yet.
    const sentBy = (id: string) => outputs.find((o) => definitionRevision(d, o.definition)?.signalIds.includes(id))?.id;
    return (pasting ? all.filter((x) => x.given) : all).map((x) => (x.key.startsWith('paste') ? { ...x, output: (x.signalId && sentBy(x.signalId)) || settings.message.output } : x));
  }, [project, d, pasted, pasting, outputs, settings.message.output]);
  const on = (key: string) => !off.includes(key);
  const filled = useMemo(() => fill(project, d, place, rows, typed, on), [project, d, place, rows, typed, off]);
  // Judged behind the typing, which a long table would otherwise hold up.
  const input = useMemo(() => ({ rows, filled, settings, off }), [rows, filled, settings, off]);
  const judged = useDeferredValue(input);
  const trial = useMemo(() => enterRows(project, d, place, judged.rows, judged.filled, judged.settings, (key) => !judged.off.includes(key), trialIds()), [project, d, place, judged]);
  const changed = !!Object.keys(typed).length || !!text;
  useUnapplied(ENTRY_EDIT, `${words ? 'Words' : 'Frames'} on ${place.port.id}`, changed, onClose);

  const ticked = rows.filter((x) => on(x.key));
  const fresh = rows.some((x) => !x.signalId);
  const newMessage = ticked.some((x) => !x.output);
  const installed = d.devices.filter((y) => y.interfaceRevision !== undefined && y.interfaceRevision === place.revisionId).length;
  const at = new Map(rows.map((x, i) => [x.key, i]));
  /** The bits of a pasted row in words, so that a column that was read as the wrong thing shows. */
  const bitsText = (i: number): string => {
    const row = rows[i], { cells } = filled[i];
    if (row.kind === 'send') return '';
    if (unsure(row)) return NOT_KNOWN;
    const number = isNumeric((row.signalId ? signalById(project, row.signalId)?.type : undefined) ?? typeOfCell(cells.type));
    const first = readNumber(cells[words ? 'first' : 'start'] ?? '');
    const last = words ? (number ? 28 : readNumber(cells.last ?? '')) : (first ?? 0) + (readNumber(cells.width ?? '') ?? NaN) - 1;
    if (first === undefined || last === undefined || !(last >= first)) return NOT_KNOWN;
    return `${first === last ? first : `${first} to ${last}`}${words && number ? ', sign 29' : ''}`;
  };
  const unsure = (row: TableRow) => !!row.given && !!row.doubts?.row && read.columns.includes('ask');
  const columns: GridColumn<Shown>[] = [...(fresh ? NEW : []), ...(words ? WORD : FRAME)].map(([key, label, width]): GridColumn<Shown> => ({ key, label, width, ...(key === 'type' ? { options: TYPES } : {}) }));
  if (text) columns.splice(columns.findIndex((c) => c.key === (words ? 'last' : 'width')) + 1, 0, { key: 'bits', oneLine: true, label: words ? 'Bits in the word' : 'Bits in the frame' });
  const shownProblem = (row: TableRow, col: Col, value: string) => (tried || value !== '' || row.empty?.includes(col) ? trial.problems[row.key]?.[col] : undefined);
  const cell = (g: { key: string }, col: Shown): GridCell => {
    const i = at.get(g.key)!;
    if (col === 'bits') return { value: '', text: bitsText(i) };
    const row = rows[i];
    const { cells, joins } = filled[i];
    const s = row.signalId ? signalById(project, row.signalId) : undefined;
    const type = s?.type ?? typeOfCell(cells.type);
    const value = cells[col] ?? (col === 'type' ? type : '');
    const none = (why: string) => ({ value: '', text: why });
    if (row.kind === 'send') return none(col === (words ? 'label' : 'address') ? `Sent in a ${words ? 'word' : 'frame'} already` : '');
    if (s && NEW.some(([k]) => k === col)) return none('');
    if (!isNumeric(type) && ['unit', 'min', 'max', 'scale', 'offset'].includes(col)) return none('');
    if (type !== 'enum' && col === 'values') return none('');
    if (joins && !value && ['sdi', 'ssm', 'rate'].includes(col)) return none('As the word');
    if (unsure(row) && ['first', 'last', 'start', 'width'].includes(col)) return none('');
    if (words && col === 'last' && isNumeric(type)) return none('28');
    return { value, problem: on(row.key) ? shownProblem(row, col, value) : undefined };
  };

  // A column with nothing to enter in any row, such as the values where no row is a list of values, only takes room.
  const entered = columns.filter((c) => !rows.length || rows.some((row) => cell(row, c.key).text !== ''));
  const gridRows: GridRow[] = rows.map((row, i) => {
    const signal = row.signalId ? signalById(project, row.signalId) : undefined;
    // What has no box of its own is said at the head of the row.
    const unplaced = Object.entries(trial.problems[row.key] ?? {}).filter(([k]) => !entered.some((c) => c.key === k) || cell(row, k as Shown).text !== undefined).map(([, v]) => v).join(' ');
    return {
      key: row.key, name: signal?.name ?? (filled[i].cells.name || `new signal ${i + 1}`), on: on(row.key),
      // The name of a new signal is in its own box beside this.
      head: signal ? signal.name : <span className="muted">New signal</span>,
      ...(row.note ? { note: row.note } : {}),
      // What was pasted wrong is told at once. What is only empty waits for Apply.
      ...(on(row.key) && unplaced && (tried || filled[i].doubts.row) ? { problem: unplaced } : {}),
    };
  });

  const save = () => {
    setTried(true);
    if (enterRows(project, d, place, rows, filled, settings, on, trialIds()).result.problems.length) return;
    const edit = rowsEdit(project, place, rows, typed, settings, on);
    if (installed) return setPreview({ of: now, at: project, edit });
    const result = view.run(edit);
    setFailed(result.problems);
    if (!result.problems.length) done();
  };
  const done = () => { applied(ENTRY_EDIT); onDone(`Added ${plural(ticked.length, 'signal')} on ${place.port.id}. Undo takes it back.`); };
  const now = JSON.stringify([typed, off, text, mapped, counted, settings]);
  /** The preview of a change that reaches installed LRUs has its own Apply and Cancel. */
  const previewed = preview?.of === now && unedited(preview.at, project) && !!place.revisionId;
  const will = trial.result.problems.length ? [] : created(d, trial.result.design);
  const bad = Object.keys(trial.problems);
  const message = (change: Partial<TableSettings['message']>) => setSettings({ ...set, message: { ...set.message, ...change } });
  const title = `${words ? 'Words' : 'Frames'} on ${place.port.id}`;
  return (
    <section className="panel stack" aria-label={title} onKeyDown={(e) => { if (e.key === 'Escape' && !e.nativeEvent.isComposing) onClose(); }}>
      <div className="panel-head"><h2>{title}</h2><span className="note">{pasting ? 'From a pasted table' : 'For the signals that another port sends'}</span></div>
      <Editing><div className="stack">
        {box ? (
          <label className="field tbl-paste"><span>Paste rows from a spreadsheet or a PDF</span>
            <textarea rows={text ? 2 : 6} autoFocus value={text} placeholder={(words ? ['Label', 'Name', 'SDI', 'Bits', 'Scale', 'Rate', 'Unit'] : ['ID', 'Name', 'Start bit', 'Length', 'Scale', 'Offset', 'Rate', 'Unit']).join('\t')} onChange={(e) => {
              // A line that is mended keeps the columns as they were set.
              if (e.target.value.split('\n')[0] !== text.split('\n')[0]) { setMapped({}); setCounted(undefined); }
              setText(e.target.value);
            }} />
          </label>
        ) : <div className="row"><button type="button" className="btn" onClick={() => setBox(true)}>Paste rows</button></div>}
        {read.rows.length > 0 && (
          <div className="scroll-x">
            <table className="t tbl tbl-mapping" aria-label="Pasted columns">
              <tbody><tr>
                {read.columns.map((k, i) => (
                  <td key={i}>
                    <select aria-label={`Column ${i + 1}${read.heading?.[i] ? `, ${read.heading[i]}` : ''}`} aria-invalid={k === 'ask' || undefined} value={k} onChange={(e) => setMapped({ ...mapped, [i]: e.target.value as Kind })}>
                      {k === 'ask' && <option value="ask">Choose: a number of bits, or a position</option>}
                      {kinds(words).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
                    </select>
                    <div className="muted">{read.rows[0][i]}</div>
                  </td>
                ))}
              </tr></tbody>
            </table>
          </div>
        )}
        <div className="row tbl-settings">
          {hasBits(read) && (
            <label className="field"><span>First bit in the pasted table is</span>
              <select value={from} onChange={(e) => setCounted(e.target.value === '0' ? 0 : 1)}><option value={0}>Bit 0</option><option value={1}>Bit 1</option></select>
            </label>
          )}
          {!words && rows.length > 0 && (
            <label className="field"><span>Frame length (bytes)</span><input style={{ width: '6ch' }} value={settings.bytes} onChange={(e) => setSettings({ ...set, bytes: e.target.value })} /></label>
          )}
          {(fresh || newMessage) && <>
            <label className="field"><span>New signals go into</span>
              <select value={settings.message.output} onChange={(e) => setChosen(e.target.value)}>
                <option value="">New message</option>
                {outputs.map((o) => <option key={o.id} value={o.id}>{definitionRevision(d, o.definition)?.name ?? o.definition}</option>)}
                <Waiting design={d} />
              </select>
            </label>
            {newMessage && <>
              <label className="field"><span>Name of the new message</span><input aria-invalid={!!trial.message.messageName} value={settings.message.name} onChange={(e) => message({ name: e.target.value })} />{trial.message.messageName && <span className="error" role="alert">{trial.message.messageName}</span>}</label>
              {project.subsystems.length > 0 && <label className="field"><span>Subsystem</span>
                <select aria-invalid={tried && !!trial.message.subsystem} value={settings.message.subsystem} onChange={(e) => message({ subsystem: e.target.value })}>
                  <option value="">Choose a subsystem</option>
                  {project.subsystems.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  <option value={NEW_SUBSYSTEM}>New subsystem</option>
                </select>
              </label>}
              {settings.message.subsystem === NEW_SUBSYSTEM && <label className="field"><span>Name of the new subsystem</span><input aria-invalid={tried && !!trial.message.newSubsystem} value={settings.message.newSubsystem} onChange={(e) => message({ newSubsystem: e.target.value })} />{tried && trial.message.newSubsystem && <span className="error" role="alert">{trial.message.newSubsystem}</span>}</label>}
            </>}
          </>}
        </div>
        {rows.length > 0 && (
          <Grid
            label={title} first="Signal" begin={!pasting} columns={entered} rows={gridRows} cell={cell}
            onChange={(edits) => setTyped((was) => edits.reduce((next, e) => ({ ...next, [e.row]: { ...next[e.row], [e.col]: e.value } }), was))}
            onTick={(key, keep) => setOff((was) => {
              // What a message sends in words or frames already goes through the port as a whole.
              const row = rows[at.get(key)!];
              const keys = row.kind === 'send' ? rows.filter((x) => x.kind === 'send' && x.output === row.output).map((x) => x.key) : [key];
              return keep ? was.filter((x) => !keys.includes(x)) : [...new Set([...was, ...keys])];
            })}
            // A label of three digits is complete, so the next row follows.
            done={(col, value, was) => col === 'label' && value.length === 3 && was.length === 2}
          />
        )}
        {will.length > 0 && <details><summary>Will be created: {plural(will.length, 'item')}</summary><ul className="edit-list">{will.map((y) => <li key={y}>{y}</li>)}</ul></details>}
      </div></Editing>
      {previewed && <SharedEdit view={view} revisionId={place.revisionId!} edit={preview!.edit} onCancel={() => setPreview(undefined)} onApplied={done} />}
      <Problems title="Nothing was changed" problems={failed} />
      {tried && bad.length > 0 && (
        <div className="row">
          <p className="error" role="status">Not applied. {plural(bad.length, 'row has', 'rows have')} a problem.</p>
          <button type="button" className="btn" onClick={() => setOff((was) => [...was, ...bad])}>Leave these rows out</button>
        </div>
      )}
      {!previewed && <div className="row">
        <Editing><button type="button" className="btn primary" disabled={!ticked.length} onClick={save}>Apply {plural(ticked.length, 'signal')}</button></Editing>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
      </div>}
    </section>
  );
}
