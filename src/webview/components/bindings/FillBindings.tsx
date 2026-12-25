import { useEffect, useMemo, useRef, useState, type ClipboardEvent } from 'react';
import { columnsOf, FLIGHT_SOFTWARE, type Column } from '../../lib/bindings/columns';
import { fillable, inDesign, written, type Made } from '../../lib/bindings/fill';
import { DEFAULT_PATTERN, patternNames, patternProblem, PLACEHOLDERS, variableProblem, wordToAdd } from '../../lib/bindings/namePattern';
import { copied, copyPlan, likeLrus, type CopyAsked } from '../../lib/bindings/like';
import { rowText, type ValueRow } from '../../lib/bindings/rows';
import { columnOf } from '../../lib/bindings/quickEntry';
import { refusedNames, suggestions, type Suggestions } from '../../lib/bindings/suggest';
import { plural } from '../../lib/routing';
import { useView } from '../../lib/useView';
import { useProject } from '../../model/store';
import { Editing } from '../readOnly/Editing';

/**
 * Bindings of one target made many at once for one LRU: named by a pattern, copied from a like LRU, or suggested. All list what would be
 * made and what is left out before anything changes, and Apply is one edit, which one Undo takes back.
 */

type Way = 'name' | 'copy' | 'suggest';
const what = (x: Made) => [x.type, x.unit, x.conversion ? `× ${x.conversion.scale} + ${x.conversion.offset}` : ''].filter(Boolean).join(', ');

export function FillBindings({ device, listed, onSaid }: {
  device: string;
  /** The rows that the page lists, by key: those that are named by a pattern. */
  listed: Set<string>;
  onSaid: (said: string) => void;
}) {
  const { project } = useProject();
  const [way, setWay] = useState<Way>();
  const columns = useMemo(() => fillable(project, columnsOf(project)), [project]);
  const [key, setKey] = useState<string>();
  // Names by a pattern are mostly those of the software. The other ways take a target of its own first, where there is one: flight software is often named already.
  const column = columns.find((c) => c.key === key) ?? (way === 'name' ? FLIGHT_SOFTWARE : columns.find((c) => c.apart) ?? FLIGHT_SOFTWARE);
  const buttons = useRef<HTMLDivElement>(null);
  const done = (said?: string) => {
    const open = way;
    setWay(undefined);
    onSaid(said ?? '');
    buttons.current?.querySelector<HTMLElement>(`[data-way="${open}"]`)?.focus();
  };
  const button = (of: Way, label: string) => (
    <button type="button" className="btn" data-way={of} aria-expanded={way === of} onClick={() => { onSaid(''); setWay(way === of ? undefined : of); }}>{label}</button>
  );
  return (
    <Editing>
      <div className="stack bd-fill" role="group" aria-label="Fill in bindings">
        <div ref={buttons} className="row">{button('name', 'Name by a pattern...')}{button('copy', 'Copy from a like LRU')}{button('suggest', 'Suggest bindings')}</div>
        {way && (
          <>
            <label className="field">Target
              <select value={column.key} onChange={(e) => setKey(e.target.value)}>{columns.map((c) => <option key={c.key} value={c.key}>{c.name}</option>)}</select>
            </label>
            {inDesign(column) && <p className="callout warn" style={{ margin: 0 }}>Names of {column.name} are part of the design: making them is a pending change.</p>}
            {way === 'name'
              ? <ByPattern key={column.key} column={column} device={device} listed={listed} onDone={done} />
              : way === 'copy'
              ? <CopyFrom key={column.key} column={column} device={device} onDone={done} />
              : <Suggest key={column.key} column={column} device={device} onDone={done} />}
          </>
        )}
      </div>
    </Editing>
  );
}

type Of = { column: Column; device: string; onDone: (said?: string) => void };
/** What of a name by a pattern can be changed in the preview. */
type Edit = 'path' | 'type' | 'unit';

/** Brings a preview that was asked for into view. */
function useShown<T extends HTMLElement>() {
  const box = useRef<T>(null);
  useEffect(() => {
    box.current?.scrollIntoView?.({ block: 'nearest' });
    box.current?.focus();
  }, []);
  return box;
}

function CopyFrom({ column, device, onDone }: Of) {
  const { project, update } = useProject();
  const { lrus, why } = useMemo(() => likeLrus(project, device), [project, device]);
  const [from, setFrom] = useState('');
  const [find, setFind] = useState('');
  const [replace, setReplace] = useState('');
  const [otherSource, setOtherSource] = useState(false);
  const like = lrus.includes(from) ? from : lrus[0] ?? '';
  const asked: CopyAsked = { device, like, find, replace, otherSource };
  const plan = useMemo(() => (like ? copyPlan(project, column, { device, like, find, replace, otherSource }) : undefined), [project, column, device, like, find, replace, otherSource]);
  const box = useShown<HTMLElement>();
  const refused = !!plan?.twice.length;
  const n = plan && !refused ? plan.made.length : 0;
  const apply = () => {
    const { done } = copied(project, column, asked);
    update((p) => copied(p, column, asked).project);
    onDone(`Copied ${plural(done, 'signal binding')} of ${column.name} from ${like} to ${device}. Undo takes ${done === 1 ? 'it' : 'them all'} back.`);
  };
  return (
    <section ref={box} tabIndex={-1} className="stack bd-csv" aria-label="Copy from a like LRU">
      {why && <p role="status" style={{ margin: 0 }}>{why}</p>}
      {plan && (
        <>
          <div className="bd-add">
            <label className="field">Copy from<select value={like} onChange={(e) => setFrom(e.target.value)}>{lrus.map((x) => <option key={x} value={x}>{x}</option>)}</select></label>
            <label className="field">In the names, replace<input type="text" className="bd-in" value={find} placeholder="_L_" onChange={(e) => setFind(e.target.value)} /></label>
            <label className="field">with<input type="text" className="bd-in" value={replace} placeholder="_R_" onChange={(e) => setReplace(e.target.value)} /></label>
          </div>
          <label className="row"><input type="checkbox" checked={otherSource} onChange={(e) => setOtherSource(e.target.checked)} /> Also copy where the same input has another source</label>
          <p role="status" style={{ margin: 0 }}>
            {plan.made.length ? `${plural(plan.made.length, 'binding')} to make` : 'Nothing to copy'}{plan.left.length > 0 && `, ${plan.left.length} left out`}.
            {plan.without > 0 && ` ${plural(plan.without, 'other value')} of ${device} without a name: ${like} has nothing to give there.`} Nothing is changed yet.
          </p>
          {refused && (
            <div className="callout warn" role="alert">
              <p style={{ margin: 0 }}>Refused: two received values would be written into one name. Nothing is copied while one would be.</p>
              <ul aria-label="Names that would be there twice">{plan.twice.map((t) => <li key={t.path}><span className="mono">{t.path}</span>: {t.who.join('; ')}</li>)}</ul>
            </div>
          )}
          {!refused && plan.shared.length > 0 && (
            <div className={plan.shared.some((x) => x.both) ? 'callout warn' : 'muted'}>
              <p style={{ margin: 0 }}>One name for several values, which is allowed:</p>
              <ul aria-label="Names for several values">
                {plan.shared.map((x) => <li key={x.path}><span className="mono">{x.path}</span>: {x.who.join('; ')}{x.both && '. It would be both read and written, which Check connections warns of.'}</li>)}
              </ul>
            </div>
          )}
          {plan.made.length > 0 && (
            <div className="scroll-x bd-csv-list">
              <table className="t" aria-label="Bindings to make">
                <thead><tr><th scope="col">Signal</th><th scope="col">Name at {device}</th><th scope="col">Type, unit</th></tr></thead>
                <tbody>
                  {plan.made.map((x) => (
                    <tr key={x.row.key}>
                      <th scope="row">{rowText(x.row)}{x.where && <div className="muted">{x.where}</div>}</th>
                      <td><span className="mono">{x.path}</span>{x.path !== x.was && <div className="muted">from {x.was}</div>}</td>
                      <td>{what(x)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {plan.left.length > 0 && (
            <div className="scroll-x bd-csv-list">
              <table className="t" aria-label="Left out">
                <thead><tr><th scope="col">Signal at {like}</th><th scope="col">Name</th><th scope="col">Why it is left out</th></tr></thead>
                <tbody>{plan.left.map((x, i) => <tr key={i}><th scope="row">{x.what}</th><td className="mono">{x.path}</td><td>{x.why}</td></tr>)}</tbody>
              </table>
            </div>
          )}
          <p className="muted" style={{ margin: 0 }}>Name, type, unit and a stated conversion are copied. Requirement and note are not.</p>
        </>
      )}
      <div className="row">
        {plan && <button type="button" className={'btn' + (n ? ' primary' : '')} disabled={!n} onClick={apply}>Apply {n ? plural(n, 'binding') : ''}</button>}
        <button type="button" className="btn" onClick={() => onDone()}>Cancel</button>
      </div>
    </section>
  );
}

/** What of the suggestions is made: the chosen name of each row that is ticked and not refused. */
function picked(s: Suggestions, choice: Record<string, number>, off: Record<string, boolean>) {
  const rows = s.rows.map((x) => ({ ...x, at: x.candidates[choice[x.row.key]] ? choice[x.row.key] : 0 }));
  const chosen = rows.filter((x) => !off[x.row.key]).map((x) => x.candidates[x.at]);
  const refused = refusedNames(s, chosen);
  return { rows, refused, made: chosen.filter((x) => !refused.has(x.row.key)) };
}

function Suggest({ column, device, onDone }: Of) {
  const { project, update } = useProject();
  const s = useMemo(() => suggestions(project, column, device), [project, column, device]);
  const [choice, setChoice] = useState<Record<string, number>>({});
  const [off, setOff] = useState<Record<string, boolean>>({});
  const { rows, refused, made } = picked(s, choice, off);
  const box = useShown<HTMLElement>();
  const apply = () => {
    const { done } = written(project, column, made);
    update((p) => written(p, column, picked(suggestions(p, column, device), choice, off).made).project);
    onDone(`Made ${plural(done, 'signal binding')} of ${column.name} at ${device}. Undo takes ${done === 1 ? 'it' : 'them all'} back.`);
  };
  return (
    <section ref={box} tabIndex={-1} className="stack bd-csv" aria-label="Suggested bindings">
      <p role="status" style={{ margin: 0 }}>
        {rows.length ? `${plural(made.length, 'binding')} to make` : `No value of ${device} is without a name in ${column.name} that one can be proposed for`}
        {refused.size > 0 && `, ${plural(refused.size, 'name')} refused`}{s.none.length > 0 && `, ${s.none.length} without a suggestion`}. Nothing is changed yet.
      </p>
      {rows.length > 0 && (
        <div className="scroll-x bd-csv-list">
          <table className="t" aria-label="Suggested names">
            <thead><tr><th scope="col">Make</th><th scope="col">Signal</th><th scope="col">Name and why</th></tr></thead>
            <tbody>
              {rows.map(({ row, where, example, candidates, at }) => {
                const x = candidates[at];
                const called = rowText(row) + (where ? ` by ${where}` : '');
                const why = refused.get(row.key);
                return (
                  <tr key={row.key}>
                    <td><input type="checkbox" aria-label={`Make ${called}`} checked={!off[row.key]} onChange={(e) => setOff({ ...off, [row.key]: !e.target.checked })} /></td>
                    <th scope="row">{rowText(row)}{where && <div className="muted">{where}</div>}</th>
                    <td>
                      {candidates.length > 1
                        ? <select className="mono" aria-label={`Name for ${called}`} value={at} onChange={(e) => setChoice({ ...choice, [row.key]: Number(e.target.value) })}>{candidates.map((c, i) => <option key={c.path} value={i}>{c.path}</option>)}</select>
                        : <span className="mono">{x.path}</span>}
                      <div className="muted">{x.why}{what(x) && ` ${what(x)}.`}</div>
                      {example && <div className="muted">For example, {example}</div>}
                      {why && <div className="error">Refused: {why}</div>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {s.none.length > 0 && <ul aria-label="Without a suggestion">{s.none.map((x, i) => <li key={i}>{x.what}: {x.why}</li>)}</ul>}
      <div className="row">
        <button type="button" className={'btn' + (made.length ? ' primary' : '')} disabled={!made.length} onClick={apply}>Apply {made.length ? plural(made.length, 'binding') : ''}</button>
        <button type="button" className="btn" onClick={() => onDone()}>Cancel</button>
      </div>
    </section>
  );
}

function ByPattern({ column, device, listed, onDone }: Of & { listed: Set<string> }) {
  const { project, update } = useProject();
  const [pattern, setPattern] = useView<string>('software/pattern', DEFAULT_PATTERN);
  /** What was changed by hand, by row. */
  const [edits, setEdits] = useState<Record<string, Partial<Record<Edit, string>>>>({});
  const [off, setOff] = useState<Record<string, boolean>>({});
  const made = (p: typeof project) => {
    const s = patternNames(p, column, device, pattern, listed);
    s.rows = s.rows.map((x) => ({ ...x, candidates: [{ ...x.candidates[0], ...edits[x.row.key] }] }));
    const { rows, refused, made: all } = picked(s, {}, off);
    if (column.fields[0].key === 'variable') for (const x of all) { const why = x.path.trim() && variableProblem(x.path); if (why) refused.set(x.row.key, why); }
    return { rows, refused, made: all.filter((x) => x.path.trim() && !refused.has(x.row.key)) };
  };
  const { rows, refused, made: ready } = made(project);
  const problem = patternProblem(pattern);
  const typed = column.fields.some((f) => f.key === 'type');
  const unit = column.fields.some((f) => f.key === 'unit');
  /** What the variable has already stays, so it is not offered for a change. */
  const stated = (row: ValueRow, field: 'type' | 'unit') => (inDesign(column) && row.mapping?.[field] ? <span className="mono">{row.mapping[field]}</span> : undefined);
  const box = useShown<HTMLInputElement>();
  const apply = () => {
    const { done } = written(project, column, ready);
    update((p) => written(p, column, made(p).made).project);
    onDone(`Made ${plural(done, 'signal binding')} of ${column.name} at ${device}. Undo takes ${done === 1 ? 'it' : 'them all'} back.`);
  };
  const set = (row: string, field: Edit, value: string) => setEdits({ ...edits, [row]: { ...edits[row], [field]: value } });
  const [over, setOver] = useState(0);
  /** A column copied from a spreadsheet goes down the names from the box that it is pasted into. */
  const paste = (from: number) => (e: ClipboardEvent) => {
    const lines = columnOf(e.clipboardData.getData('text'));
    if (lines.length < 2) return;
    e.preventDefault();
    setOver(Math.max(0, lines.length - (rows.length - from)));
    setEdits(Object.fromEntries([...Object.entries(edits), ...rows.slice(from, from + lines.length).map((x, i) => [x.row.key, { ...edits[x.row.key], path: lines[i] }])]));
  };
  /** Another pattern names all anew, so names that were typed by hand go. */
  const change = (next: string) => {
    setOver(0);
    setEdits(Object.fromEntries(Object.entries(edits).map(([k, { path: _, ...kept }]) => [k, kept])));
    setPattern(next);
  };
  const word = useMemo(() => wordToAdd(project, column, device, pattern, listed), [project, column, device, pattern, listed]);
  return (
    <section className="stack bd-csv" aria-label="Name by a pattern">
      <label className="field">Pattern<input ref={box} type="text" className="bd-in mono" value={pattern} onChange={(e) => change(e.target.value)} aria-describedby="bd-pattern-words" /></label>
      <p id="bd-pattern-words" className="muted" style={{ margin: 0 }}>{PLACEHOLDERS.map((x) => `{${x}}`).join(' ')}</p>
      {problem && <p role="alert" className="error" style={{ margin: 0 }}>{problem}</p>}
      <p role="status" style={{ margin: 0 }}>{rows.length ? `${plural(ready.length, 'binding')} to make` : 'Every listed path has a name already'}{refused.size > 0 && `, ${plural(refused.size, 'name')} refused`}{over > 0 && `, ${plural(over, 'pasted line')} without a row`}. Nothing is changed yet.</p>
      {rows.length > 0 && (
        <div className="scroll-x bd-csv-list">
          <table className="t bd-names" aria-label="Names to make">
            <thead><tr><th scope="col">Make</th><th scope="col">Signal</th><th scope="col">Name</th>{typed && <th scope="col">Type</th>}{unit && <th scope="col">Unit</th>}</tr></thead>
            <tbody>
              {rows.map(({ row, where, candidates: [x] }, i) => {
                const called = rowText(row) + (where ? ` by ${where}` : '');
                const why = refused.get(row.key);
                const input = (field: Edit, label: string) => <input type="text" className="bd-in mono" style={{ minWidth: `calc(${(x[field] ?? '').length}ch + 24px)` }} aria-label={`${label} for ${called}`} value={x[field] ?? ''} onChange={(e) => set(row.key, field, e.target.value)} onPaste={field === 'path' ? paste(i) : undefined} />;
                return (
                  <tr key={row.key}>
                    <td><input type="checkbox" aria-label={`Make ${called}`} checked={!off[row.key]} onChange={(e) => setOff({ ...off, [row.key]: !e.target.checked })} /></td>
                    <th scope="row">{rowText(row)}{where && <div className="muted">{where}</div>}</th>
                    <td>{input('path', 'Name')}{why && <div className="error">Refused: {why}</div>}</td>
                    {typed && <td>{stated(row, 'type') ?? input('type', 'Type')}</td>}
                    {unit && <td>{stated(row, 'unit') ?? input('unit', 'Unit')}</td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="row">
        <button type="button" className={'btn' + (ready.length ? ' primary' : '')} disabled={!ready.length} onClick={apply}>Apply {ready.length ? plural(ready.length, 'binding') : ''}</button>
        <button type="button" className="btn" onClick={() => onDone()}>Cancel</button>
        {refused.size > 0 && <span className="error">{refused.size} of {rows.length} not made{!word && ', see under each name'}</span>}
        {refused.size > 0 && word && <button type="button" className="btn" onClick={() => change(`${pattern.trim()}_${word}`)}>Add {word} to tell them apart</button>}
      </div>
    </section>
  );
}
