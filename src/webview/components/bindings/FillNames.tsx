import { memo, useCallback, useDeferredValue, useMemo, useRef, useState, type ClipboardEvent } from 'react';
import { columnsOf } from '../../lib/bindings/columns';
import { inDesign, spotsOf } from '../../lib/bindings/fill';
import { byText, filled, fillResult, wordToAdd, type Choices, type Edits, type NameSource, type Planned } from '../../lib/bindings/fillMany';
import { DEFAULT_PATTERN, patternProblem, PLACEHOLDERS } from '../../lib/bindings/namePattern';
import { columnOf } from '../../lib/bindings/quickEntry';
import { rowText } from '../../lib/bindings/rows';
import { plural } from '../../lib/routing';
import { useView } from '../../lib/useView';
import { useProject } from '../../model/store';
import { useShown, type FillOf } from './fillParts';

/**
 * Fill many, with names from a pattern, a pasted column or another endpoint: one table of what would be written, a tick
 * for each, and one Apply, which one Undo takes back.
 */

/** Rows that are drawn at first: with hundreds, each key would be slow. */
const SHOWN = 100;
type Field = 'path' | 'type' | 'unit';
export type NamesFrom = NameSource['from'];

export function FillNames({ column, device, from, onDone }: FillOf & { from: NamesFrom }) {
  const { project, update } = useProject();
  const [pattern, setPattern] = useView<string>('software/pattern', DEFAULT_PATTERN);
  const [pasted, setPasted] = useState('');
  const others = useMemo(() => columnsOf(project).filter((c) => c.target !== column.target && c.shown(project)), [project, column]);
  const [other, setOther] = useState<string>();
  const source = others.find((c) => c.target === other) ?? others[0];
  const [onlyOpen, setOnlyOpen] = useState(true);
  const [asOne, setAsOne] = useState(false);
  /** What was typed over in the preview, by row. */
  const [edits, setEdits] = useState<Edits>({});
  const [off, setOff] = useState<Record<string, boolean>>({});
  const [all, setAll] = useState(false);
  const [over, setOver] = useState(0);

  const receivesOnly = useMemo(() => !spotsOf(project, device).some((x) => x.on.subscriptionId === undefined), [project, device]);
  const oneName = from === 'pattern' && asOne && !receivesOnly;

  // Typing stays quick where there are hundreds of paths: the preview follows.
  const typed = useDeferredValue(pattern);
  const text = useDeferredValue(pasted);
  const asked = useMemo((): NameSource | undefined => (from === 'pattern' ? { from, pattern: typed } : from === 'paste' ? { from, lines: text ? columnOf(text) : [] } : source && { from, column: source }), [from, typed, text, source]);
  const choices = useMemo((): Choices => ({ onlyOpen, oneName }), [onlyOpen, oneName]);
  const result = useMemo(() => asked && fillResult(project, column, device, asked, choices, edits, off), [project, column, device, asked, choices, edits, off]);
  const word = useMemo(() => (from === 'pattern' && result?.refused.size ? wordToAdd(project, column, device, typed, choices) : undefined), [from, result?.refused.size, project, column, device, typed, choices]);

  const rows = result?.rows ?? [];
  const refused = result?.refused ?? new Map<string, string>();
  const ready = result?.ready ?? [];
  const locked = !inDesign(column) && project.integrationNewer !== undefined;
  const problem = from === 'pattern' ? patternProblem(pattern) : undefined;
  const box = useShown<HTMLInputElement & HTMLElement>();

  /** Another pattern, column or endpoint names all anew, so names that were typed by hand go. */
  const anew = () => {
    setOver(0);
    setEdits((had) => Object.fromEntries(Object.entries(had).map(([k, { path: _, ...kept }]) => [k, kept])));
  };
  const change = (next: string) => { anew(); setPattern(next); };
  const set = useCallback((row: string, field: Field, value: string) => setEdits((had) => ({ ...had, [row]: { ...had[row], [field]: value } })), []);
  const tick = useCallback((row: string, on: boolean) => setOff((had) => ({ ...had, [row]: !on })), []);
  const order = useRef(rows);
  order.current = rows;
  /** A column copied from a spreadsheet goes down the names from the box that it is pasted into. */
  const paste = useCallback((row: string, e: ClipboardEvent) => {
    const lines = columnOf(e.clipboardData.getData('text'));
    if (lines.length < 2) return;
    e.preventDefault();
    const at = order.current.findIndex((x) => x.key === row);
    setOver(Math.max(0, lines.length - (order.current.length - at)));
    setEdits((had) => Object.fromEntries([...Object.entries(had), ...order.current.slice(at, at + lines.length).map((x, i) => [x.key, { ...had[x.key], path: lines[i] }])]));
  }, []);

  const apply = () => {
    update((p) => filled(p, column, fillResult(p, column, device, asked!, choices, edits, off).ready));
    onDone(`Made ${plural(ready.length, 'variable')} of ${column.name} at ${device}. Undo takes ${ready.length === 1 ? 'it' : 'them all'} back.${inDesign(column) ? ' They are part of the ICD and wait for a commit.' : ''}`);
  };

  const already = result?.plan.already ?? 0;
  const none = result?.plan.none ?? 0;
  const without = over + (result?.plan.over ?? 0);
  const replaced = ready.filter((x) => x.was).length;
  const visible = all ? rows : rows.filter((x, i) => i < SHOWN);
  const hasType = column.fields.some((f) => f.key === 'type');
  const hasUnit = column.fields.some((f) => f.key === 'unit');

  return (
    <section ref={from === 'pattern' ? undefined : box} tabIndex={-1} className="stack bd-csv" aria-label="Names to fill in">
      {from === 'pattern' && (
        <>
          <label className="field">Pattern<input ref={box} type="text" className="bd-in mono" value={pattern} onChange={(e) => change(e.target.value)} aria-describedby="bd-pattern-words" /></label>
          <p id="bd-pattern-words" className="muted mono" style={{ margin: 0 }}>{PLACEHOLDERS.map((x) => `{${x}}`).join(' ')}</p>
        </>
      )}
      {from === 'paste' && (
        <label className="field">Names, one on each line, in the order of the rows below
          <textarea className="bd-in mono" rows={5} value={pasted} onChange={(e) => { anew(); setPasted(e.target.value); }} />
        </label>
      )}
      {from === 'endpoint' && (source
        ? (
          <label className="field">Names of
            <select value={source.target} onChange={(e) => { anew(); setOther(e.target.value); }}>{others.map((c) => <option key={c.target} value={c.target}>{c.name}</option>)}</select>
          </label>
        )
        : <p style={{ margin: 0 }}>There is no other software endpoint.</p>)}
      <div className="row">
        <label className="row"><input type="checkbox" checked={onlyOpen} onChange={(e) => setOnlyOpen(e.target.checked)} /> Only paths without a variable in {column.name}</label>
        {from === 'pattern' && (
          <label className={'row' + (receivesOnly ? ' muted' : '')}>
            <input type="checkbox" checked={oneName} disabled={receivesOnly} onChange={(e) => { anew(); setAsOne(e.target.checked); }} />
            One name for both buses of a signal that is sent{receivesOnly && ` (not for ${device}: it receives)`}
          </label>
        )}
      </div>
      {problem && <p role="alert" className="error" style={{ margin: 0 }}>{problem}</p>}
      <p role="status" style={{ margin: 0 }}>
        <strong>{plural(ready.length, 'variable')} to make.</strong>
        {already > 0 && ` ${plural(already, 'path')} ${already === 1 ? 'has' : 'have'} one already.`}
        {replaced > 0 && ` ${replaced} of them ${replaced === 1 ? 'takes' : 'take'} the place of a name.`}
        {refused.size > 0 && ` ${plural(refused.size, 'name')} refused.`}
        {none > 0 && ` ${source?.name} has no name for ${plural(none, 'path')}.`}
        {without > 0 && ` ${plural(without, 'pasted line')} without a row.`} Nothing is changed yet.
      </p>
      {rows.length > 0 && (
        <div className="scroll-x bd-csv-list">
          <table className="t bd-names" aria-label="Names to make">
            <thead><tr><th scope="col">Make</th><th scope="col">Signal</th><th scope="col">By</th><th scope="col">Variable in {column.name}</th>{hasType && <th scope="col">Type</th>}{hasUnit && <th scope="col">Unit</th>}</tr></thead>
            <tbody>
              {visible.map((x) => (
                <Line key={x.key} x={x} why={refused.get(x.key)} on={!off[x.key]} design={inDesign(column)} hasType={hasType} hasUnit={hasUnit} set={set} tick={tick} paste={paste} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {visible.length < rows.length && <div><button type="button" className="btn" onClick={() => setAll(true)}>Show all {rows.length} ({rows.length - visible.length} more)</button></div>}
      <div className="row">
        <button type="button" className={'btn' + (ready.length && !locked ? ' primary' : '')} disabled={!ready.length || locked || typed !== pattern || text !== pasted} onClick={apply}>Apply {ready.length ? plural(ready.length, 'variable') : ''}</button>
        <button type="button" className="btn" onClick={() => onDone()}>Cancel</button>
        <span className="muted">One step of Undo takes them all back.</span>
        {refused.size > 0 && <span className="error">{refused.size} of {rows.length} not made{!word && ', see under each name'}</span>}
        {word && <button type="button" className="btn" onClick={() => change(`${pattern.trim()}_${word}`)}>Add {word} to tell them apart</button>}
      </div>
    </section>
  );
}

interface LineOf {
  x: Planned;
  why?: string;
  on: boolean;
  design: boolean;
  hasType: boolean;
  hasUnit: boolean;
  set: (row: string, field: Field, value: string) => void;
  tick: (row: string, on: boolean) => void;
  paste: (row: string, e: ClipboardEvent) => void;
}

const same = (a: LineOf, b: LineOf) => a.why === b.why && a.on === b.on && a.hasType === b.hasType && a.hasUnit === b.hasUnit && a.design === b.design
  && a.x.path === b.x.path && a.x.type === b.x.type && a.x.unit === b.x.unit && a.x.was === b.x.was && a.x.asOn === b.x.asOn && a.x.spots.length === b.x.spots.length;

/** Drawn anew only where it changes, so that typing in one of hundreds stays quick. */
const Line = memo(function Line({ x, why, on, design, hasType, hasUnit, set, tick, paste }: LineOf) {
  const [spot] = x.spots;
  const by = x.spots.map(byText).join(', ');
  const called = rowText(spot.row) + (spot.where || x.spots.length > 1 ? ` by ${by}` : '');
  const input = (field: Field, label: string) => <input type="text" className="bd-in mono" style={{ minWidth: `calc(${(x[field] ?? '').length}ch + 24px)` }} aria-label={`${label} for ${called}`} value={x[field] ?? ''} onChange={(e) => set(x.key, field, e.target.value)} onPaste={field === 'path' ? (e) => paste(x.key, e) : undefined} />;
  /** What the flight software variable states already stays, so it is not offered for a change. */
  const cell = (field: 'type' | 'unit', label: string) => (design && spot.row.mapping?.[field] ? <span className="mono">{spot.row.mapping[field]}</span> : input(field, label));
  return (
    <tr>
      <td><input type="checkbox" aria-label={`Make ${called}`} checked={on} onChange={(e) => tick(x.key, e.target.checked)} /></td>
      <th scope="row">{rowText(spot.row)}</th>
      <td className="mono">{by}</td>
      <td>
        {input('path', 'Name')}
        {x.was && <div className="muted">Now {x.was}</div>}
        {x.asOn && <div className="muted">As it is called on {x.asOn}</div>}
        {why && <div className="error">Refused: {why}</div>}
      </td>
      {hasType && <td>{cell('type', 'Type')}</td>}
      {hasUnit && <td>{cell('unit', 'Unit')}</td>}
    </tr>
  );
}, same);
