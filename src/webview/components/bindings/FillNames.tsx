import { Fragment, memo, useCallback, useDeferredValue, useMemo, useRef, useState, type ClipboardEvent } from 'react';
import { columnsOf } from '../../../core/bindings/columns';
import { conversionText, inDesign, spotsOf } from '../../../core/bindings/fill';
import { byText, filled, fillResult, wordToAdd, type Choices, type Edits, type NameSource, type Planned } from '../../../core/bindings/fillMany';
import { DEFAULT_PATTERN, patternProblem, PLACEHOLDERS } from '../../../core/bindings/namePattern';
import { discreteRows } from '../../../core/bindings/discretes';
import { isObserver } from '../../../core/bindings/edit';
import { columnOf } from '../../../core/bindings/quickEntry';
import { rowKeyOf, rowText } from '../../../core/bindings/rows';
import { plural } from '../../../core/routing';
import { useView } from '../../lib/useView';
import { useProject } from '../../model/store';
import { useUnapplied } from '../Unapplied';
import { FILLING, useShown, type FillOf } from './fillParts';
import { Name } from '../Name';

/**
 * Fill many, with names from a pattern, a pasted column or another endpoint: one table of what would be written, a tick
 * for each, and one Apply, which one Undo takes back.
 */

/** Rows that are drawn at first: with hundreds, each key would be slow. After them come as many that are refused or take the place of a name. */
const SHOWN = 100;
type Field = 'path' | 'type' | 'unit';
export type NamesFrom = NameSource['from'];

export function FillNames({ column, device, from, listed, onDone }: FillOf & { from: NamesFrom; listed?: string[] }) {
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
  // What was typed or pasted here is nowhere else until it is applied.
  useUnapplied(FILLING, 'Fill many', pasted.trim() !== '' || Object.values(edits).some((x) => Object.keys(x).length > 0));

  const paths = useMemo(() => spotsOf(project, device).map((x) => x.on), [project, device]);
  const discretes = useMemo(() => discreteRows(project, device), [project, device]);
  const receivesOnly = !paths.some((x) => x.subscriptionId === undefined);
  const recorder = isObserver(project, column.target);
  const total = paths.length + discretes.length;
  // What the page lists, where that is less than all. As text, since the page makes the list anew each time it is drawn.
  const [onlyListed, setOnlyListed] = useState(true);
  const there = new Set([...paths.map(rowKeyOf), ...discretes.map((x) => x.key)]);
  const shownHere = listed?.filter((x) => there.has(x));
  const some = shownHere && shownHere.length < total ? shownHere.join('\n') : undefined;
  const noOneName = recorder ? 'a recorder uses a name once' : !paths.length ? `not for ${device}: it has no signal to send` : receivesOnly ? `not for ${device}: it receives` : undefined;
  const oneName = from === 'pattern' && asOne && !noOneName;

  // Typing stays quick where there are hundreds of paths: the preview follows.
  const typed = useDeferredValue(pattern);
  const text = useDeferredValue(pasted);
  const asked = useMemo((): NameSource | undefined => (from === 'pattern' ? { from, pattern: typed } : from === 'paste' ? { from, lines: text ? columnOf(text) : [] } : source && { from, column: source }), [from, typed, text, source]);
  const choices = useMemo((): Choices => ({ onlyOpen, oneName, ...(onlyListed && some !== undefined ? { listed: new Set(some.split('\n')) } : {}) }), [onlyOpen, oneName, onlyListed, some]);
  const result = useMemo(() => asked && fillResult(project, column, device, asked, choices, edits, off), [project, column, device, asked, choices, edits, off]);
  const word = useMemo(() => (from === 'pattern' && result?.refused.size ? wordToAdd(project, column, device, typed, choices) : undefined), [from, result?.refused.size, project, column, device, typed, choices]);

  const rows = result?.rows ?? [];
  const refused = result?.refused ?? new Map<string, string>();
  const ready = result?.ready ?? [];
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
  const alreadyDiscretes = result?.plan.alreadyDiscretes ?? 0;
  const noneDiscretes = result?.plan.noneDiscretes ?? 0;
  const counted = (n: number, more: number) => [n && plural(n, 'path'), more && plural(more, 'discrete')].filter(Boolean).join(' and ');
  // Checks counts signals alone, so a discrete among them is said.
  const madeDiscretes = ready.reduce((n, x) => n + x.spots.filter((y) => !y.on).length, 0);
  const without = over + (result?.plan.over ?? 0);
  const replaced = ready.filter((x) => x.was).length;
  const visible = all ? rows : [...rows.slice(0, SHOWN), ...rows.slice(SHOWN).filter((x) => refused.has(x.key) || x.was).slice(0, SHOWN)];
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
        {some !== undefined && <label className="row"><input type="checkbox" checked={onlyListed} onChange={(e) => { anew(); setOnlyListed(e.target.checked); }} /> Only the {shownHere!.length} of {total} {discretes.length ? 'paths and discretes' : 'paths'} that the page lists</label>}
        {from === 'pattern' && (
          <label className={'row' + (noOneName ? ' muted' : '')}>
            <input type="checkbox" checked={oneName} disabled={!!noOneName} onChange={(e) => { anew(); setAsOne(e.target.checked); }} />
            One name for both buses of a signal that is sent{noOneName && ` (${noOneName})`}
          </label>
        )}
      </div>
      {problem && <p role="alert" className="error" style={{ margin: 0 }}>{problem}</p>}
      <p role="status" style={{ margin: 0 }}>
        <strong>{plural(ready.length, 'variable')} to make{madeDiscretes > 0 && `: ${counted(ready.reduce((n, x) => n + x.spots.length, 0) - madeDiscretes, madeDiscretes)}`}.</strong>
        {already + alreadyDiscretes > 0 && ` ${counted(already, alreadyDiscretes)} ${already + alreadyDiscretes === 1 ? 'has' : 'have'} one already.`}
        {replaced > 0 && ` ${replaced} of them ${replaced === 1 ? 'takes' : 'take'} the place of a name.`}
        {refused.size > 0 && ` ${plural(refused.size, 'name')} refused.`}
        {none + noneDiscretes > 0 && ` ${source?.name} has no name for ${counted(none, noneDiscretes)}.`}
        {without > 0 && ` ${plural(without, 'pasted line')} without a row.`} Nothing is changed yet.
      </p>
      {rows.length > 0 && (
        <div className="scroll-x bd-csv-list bd-names-list">
          <table className="t bd-names" aria-label="Names to make">
            <thead><tr><th scope="col">Make</th><th scope="col">Signal</th><th scope="col">By</th><th scope="col">Variable in {column.name}</th>{hasType && <th scope="col">Type</th>}{hasUnit && <th scope="col">Unit</th>}</tr></thead>
            <tbody>
              {visible.map((x) => (
                <Line key={x.key} x={x} why={refused.get(x.key)} on={!off[x.key]} hasType={hasType} hasUnit={hasUnit} set={set} tick={tick} paste={paste} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {visible.length < rows.length && <div><button type="button" className="btn" onClick={() => setAll(true)}>Show all {rows.length} ({rows.length - visible.length} more)</button></div>}
      <div className="row">
        <button type="button" className={'btn' + (ready.length ? ' primary' : '')} disabled={!ready.length || typed !== pattern || text !== pasted} onClick={apply}>Apply {ready.length ? plural(ready.length, 'variable') : ''}</button>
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
  hasType: boolean;
  hasUnit: boolean;
  set: (row: string, field: Field, value: string) => void;
  tick: (row: string, on: boolean) => void;
  paste: (row: string, e: ClipboardEvent) => void;
}

const same = (a: LineOf, b: LineOf) => a.why === b.why && a.on === b.on && a.hasType === b.hasType && a.hasUnit === b.hasUnit
  && a.x.path === b.x.path && a.x.type === b.x.type && a.x.unit === b.x.unit && a.x.was === b.x.was && a.x.asOn === b.x.asOn && a.x.stays === b.x.stays && a.x.lost === b.x.lost && a.x.conversion === b.x.conversion && a.x.keeps?.type === b.x.keeps?.type && a.x.keeps?.unit === b.x.keeps?.unit && a.x.spots.length === b.x.spots.length;

/** Drawn anew only where it changes, so that typing in one of hundreds stays quick. */
const Line = memo(function Line({ x, why, on, hasType, hasUnit, set, tick, paste }: LineOf) {
  const [spot] = x.spots;
  const by = x.spots.map(byText).join(', ');
  const called = rowText(spot.row) + (spot.where || x.spots.length > 1 ? ` by ${by}` : '');
  const input = (field: Field, label: string) => <input type="text" className="bd-in mono" style={{ minWidth: `calc(${(x[field] ?? '').length}ch + 24px)` }} aria-label={`${label} for ${called}`} value={x[field] ?? ''} onChange={(e) => set(x.key, field, e.target.value)} onPaste={field === 'path' ? (e) => paste(x.key, e) : undefined} />;
  /** What is stated already stays, and so does all of a row that nothing is written for. */
  const cell = (field: 'type' | 'unit', label: string) => (x.keeps?.[field] || x.stays ? <span className="mono">{x[field]}</span> : input(field, label));
  return (
    <tr>
      <td className="bd-tick"><input type="checkbox" aria-label={`Make ${called}`} checked={on} onChange={(e) => tick(x.key, e.target.checked)} /></td>
      <th scope="row">{rowText(spot.row)}</th>
      <td className="mono" data-label="By">{x.spots.map((s, i) => <Fragment key={i}>{i > 0 && ', '}<Name of={byText(s)} /></Fragment>)}</td>
      <td data-label="Variable">
        {input('path', 'Name')}
        {x.was && <div className="muted">Now {x.was}</div>}
        {x.stays && <div className="muted">Stays as it is</div>}
        {x.lost && <div className="muted">{x.lost}</div>}
        {x.asOn && <div className="muted">As it is called on {x.asOn}</div>}
        {why && <div className="error">Refused: {why}</div>}
      </td>
      {hasType && <td data-label="Type">{cell('type', 'Type')}</td>}
      {hasUnit && <td data-label="Unit">{cell('unit', 'Unit')}{x.conversion && <div className="muted mono">{conversionText(x.conversion)}</div>}</td>}
    </tr>
  );
}, same);
