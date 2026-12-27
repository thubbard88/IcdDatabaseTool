import { useDeferredValue, useMemo, useState } from 'react';
import { plural } from '../../../core/routing';
import { differenceKey, FIELD, HOW, NEW, OUT, type Comparison, type Decisions, type Difference, type Gone, type RowResult } from '../../../core/supplier/compare';
import { fromWords, rowWords, type From } from '../../../core/supplier/kept';
import { pagesOf } from '../../lib/pages';
import { BY_VALUE, entriesOf, FILTER, FILTERS, find, isIn, isOpen, stateOf, type Entry, type Filter } from '../../lib/supplier/list';
import type { Short, Wrong } from '../../lib/supplier/draft';
import { Paged } from '../Paged';
import { Editing } from '../readOnly/Editing';
import { ChipGroup } from '../ui';
import '../narrowRows.css';

const ROWS = 100;
const TONE: Record<string, string> = { 'To settle': 'warn', 'Not listed': 'warn', Removed: 'error', Changed: 'ok', New: 'ok', Kept: 'secondary' };
export type Decide = (change: (x: Decisions) => Decisions) => void;

/** All that the sheet says otherwise, with the answers of the person. */
export function DifferenceList({ comparison, wrong, short, taken, decide }: { comparison: Comparison; wrong: Wrong[]; short: Short[]; taken: Decisions['short']; decide: Decide }) {
  const [chosen, setChosen] = useState<Filter>();
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState('');
  const text = useDeferredValue(search);
  const said = useMemo(() => { const by = new Map<string, string[]>(); for (const w of wrong) by.set(w.key, [...(by.get(w.key) ?? []), w.text]); return by; }, [wrong]);
  const entries = useMemo(() => entriesOf(comparison), [comparison]);
  const shortOf = useMemo(() => new Map(short.map((x) => [x.key, x])), [short]);
  const lists = useMemo(() => { const bad = new Set([...said.keys(), ...shortOf.keys()]); return Object.fromEntries(FILTERS.map((f) => [f, entries.filter((x) => isIn(x, f, bad))])) as Record<Filter, Entry[]>; }, [entries, said, shortOf]);
  const left = useMemo(() => lists.settle.filter((x) => isOpen(x, new Set(said.keys()))).length, [lists, said]);
  // What waits for an answer comes first, then what differs.
  const filter = chosen && (lists[chosen].length || chosen === 'all') ? chosen : FILTERS.find((f) => lists[f].length) ?? 'all';
  const shown = useMemo(() => find(lists[filter], text), [lists, filter, text]);
  const pages = useMemo(() => pagesOf([shown.length], ROWS), [shown.length]);
  const at = Math.min(page, pages.length - 1);
  return (
    <div className="stack">
      <ChipGroup label="Show" value={filter} onChange={(f) => { setChosen(f); setPage(0); }} options={FILTERS.filter((f) => f === 'all' || lists[f].length).map((f) => ({ value: f, label: f !== 'settle' ? `${FILTER[f]} ${lists[f].length}` : left ? `${FILTER[f]} ${left}${left < lists[f].length ? ` of ${lists[f].length}` : ''}` : `Settled ${lists[f].length}` }))} />
      <label className="field" style={{ maxWidth: 420 }}><span>Search by name, ID or label</span><input type="search" value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }} /></label>
      <Editing><Together key={filter} filter={filter} entries={shown} decide={decide} /></Editing>
      {!shown.length && <p role="status">{text.trim() ? 'No row has this name, ID or label here.' : 'Nothing.'}</p>}
      {shown.length > 0 && (
        <Paged what="rows" pages={pages} page={at} searched onPage={setPage}>
          <div className="nr">
            <table className="t" role="table" aria-label="The sheet and the project">
              <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">State</th><th scope="col" role="columnheader">Signal</th><th scope="col" role="columnheader">Matched</th><th scope="col" role="columnheader">In the project, and in the sheet</th></tr></thead>
              <tbody role="rowgroup">
                {pages[at].flatMap((s) => shown.slice(s.from, s.to)).map((x) => (x.gone ? <GoneRow key={x.key} gone={x.gone} wrong={said.get(x.gone.held.key)} decide={decide} /> : <FileRowOf key={x.key} of={x.row} short={shortOf.get(x.row.row.key)} taken={!!taken[x.row.row.key]} wrong={[...(said.get(x.row.row.key) ?? []), ...(x.row.held ? said.get(x.row.held.key) ?? [] : [])]} decide={decide} />))}
              </tbody>
            </table>
          </div>
        </Paged>
      )}
    </div>
  );
}

const answered = (key: string, value: string) => (x: Decisions): Decisions => { const { [key]: _was, ...rest } = x.answers; return { ...x, answers: value ? { ...rest, [key]: value } : rest }; };
const leftOut = (keys: string[], reason: string) => (x: Decisions): Decisions => ({ ...x, answers: { ...x.answers, ...Object.fromEntries(keys.map((k) => [k, OUT])) }, out: { ...x.out, ...Object.fromEntries(keys.map((k) => [k, reason])) } });
const goneAs = (keys: string[], to: Decisions['gone'][string] | undefined) => (x: Decisions): Decisions => { const gone = { ...x.gone }; for (const k of keys) { if (to) gone[k] = to; else delete gone[k]; } return { ...x, gone }; };
const keptAs = (keys: string[], reason: string | null) => (x: Decisions): Decisions => ({ ...x, keep: { ...x.keep, ...Object.fromEntries(keys.map((k) => [k, reason])) } });

/** One answer for all rows of the list, where they ask the same. */
function Together({ filter, entries, decide }: { filter: Filter; entries: Entry[]; decide: Decide }) {
  const [reason, setReason] = useState('');
  const renames = filter === 'settle' ? entries.flatMap((x) => (x.row?.state === 'open' && x.row.question?.rename ? [[x.row.row.key, x.row.question.rename] as const] : [])) : [];
  const gone = filter === 'gone' || filter === 'settle' ? entries.flatMap((x) => (x.gone && !x.gone.earlier && (filter === 'gone' || x.gone.is === 'open') ? [x.gone.held.key] : [])) : [];
  const values = BY_VALUE.includes(filter) ? entries.flatMap((x) => x.row?.differences.filter((d) => !d.earlier && d.field !== 'deviation' && isIn({ key: '', row: { ...x.row!, differences: [d] } }, filter, new Set())).map((d) => differenceKey(x.row!.held!.key, d.field)) ?? []) : [];
  const fresh = filter === 'new' ? entries.flatMap((x) => (x.row && !x.row.question && !x.row.instead && !x.row.left?.reason ? [x.row.row.key] : [])) : [];
  if (renames.length < 2 && gone.length < 2 && values.length < 2 && fresh.length < 2) return null;
  const why = reason.trim();
  return (
    <div className="callout stack">
      {renames.length > 1 && <div className="row"><button type="button" className="btn" onClick={() => decide((x) => ({ ...x, answers: { ...x.answers, ...Object.fromEntries(renames) } }))}>All {renames.length} are renamed</button><span className="muted">Each has another name at the same place.</span></div>}
      {(gone.length > 1 || values.length > 1 || fresh.length > 1) && (
        <div className="row">
          <label className="row"><span>Reason for all</span><input type="text" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
          {gone.length > 1 && <>
            <button type="button" className="btn" disabled={!why} onClick={() => decide(goneAs(gone, { how: 'keep', reason: why }))}>Keep all {gone.length}</button>
            <button type="button" className="btn" onClick={() => decide(goneAs(gone, { how: 'remove', reason: '' }))}>Remove all {gone.length}</button>
          </>}
          {fresh.length > 1 && <button type="button" className="btn" disabled={!why} onClick={() => decide(leftOut(fresh, why))}>Leave out all {fresh.length}</button>}
          {values.length > 1 && <>
            <button type="button" className="btn" disabled={!why} onClick={() => decide(keptAs(values, why))}>Keep all {plural(values.length, 'value')} of the project</button>
            <button type="button" className="btn" onClick={() => decide(keptAs(values, null))}>Take all {plural(values.length, 'value')} of the supplier</button>
          </>}
        </div>
      )}
    </div>
  );
}

/** Taken over when the box is left, as each reason is compared with the whole sheet. */
function Reason({ label, value, optional, onChange }: { label: string; value: string; optional?: boolean; onChange: (x: string) => void }) {
  const [typed, setTyped] = useState<string>();
  const take = () => { if (typed !== undefined && typed !== value) onChange(typed); setTyped(undefined); };
  return <label className="row"><span className="muted">Reason{optional && ', if you like'}</span><input type="text" aria-label={label} aria-invalid={(!optional && !(typed ?? value).trim()) || undefined} value={typed ?? value} onChange={(e) => setTyped(e.target.value)} onBlur={take} onKeyDown={(e) => { if (e.key === 'Enter') take(); }} /></label>;
}

const Cell = ({ text }: { text: string }) => <span style={{ overflowWrap: 'anywhere' }}>{text || 'nothing'}</span>;
/** Which row of an earlier workbook the project has it from. */
const WasFrom = ({ of }: { of: From }) => <p className="muted" style={{ margin: 0, overflowWrap: 'anywhere' }}>In the project from: {fromWords(of)}</p>;
const Wrongs = ({ of }: { of?: string[] }) => <>{of?.map((x) => <p key={x} className="error" style={{ margin: 0 }}>{x}</p>)}</>;

function FileRowOf({ of: r, wrong, short, taken, decide }: { of: RowResult; wrong: string[]; short?: Short; taken: boolean; decide: Decide }) {
  const { row, held, uses, how, question, maybe, instead, differences, read, left, was } = r;
  const x: Entry = { key: '', row: r };
  const state = stateOf(x);
  const other = held && held.signal.name.replace(/^\[|\]$/g, '') !== row.name ? held.signal.name : uses ? `uses ${uses.name} of the project` : '';
  const at = [read.cells.label ? `label ${read.cells.label}` : read.cells.address ? `ID ${read.cells.address}` : '', row.id && `supplier ID ${row.id}`].filter(Boolean).join(', ');
  const options = question?.options ?? instead ?? (maybe || (left && !question) ? [{ value: NEW, label: 'It is a new signal' }, ...(maybe ?? []), { value: OUT, label: 'Leave this row out' }] : undefined);
  const now = left ? OUT : how === 'person' ? held!.key : r.state === 'new' ? NEW : instead && held ? held.key : '';
  return (
    <tr role="row">
      <td role="cell" className={`nr-state ${TONE[state] ?? 'muted'}`}>{state}</td>
      <th scope="row" role="rowheader" className="nr-name">{row.name}{other && <div className="muted">{other}</div>}<div className="muted" style={{ fontWeight: 400 }}>{rowWords({ ...row, row: row.n }).replace('row', 'Row')}{at && `, ${at}`}</div></th>
      <td role="cell">{how ? HOW[how] : ''}</td>
      <td role="cell">
        {options && (
          <Editing><label className="field">
            {question && <span className={r.state === 'open' ? 'warn' : undefined}>{question.text}</span>}
            <select aria-label={`What row ${row.n}, ${row.name}, is`} value={options.some((o) => o.value === now) ? now : ''} onChange={(e) => decide(answered(row.key, e.target.value))}>
              {question && <option value="">Choose</option>}
              {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </label></Editing>
        )}
        {left && (
          <div className="row" style={{ gap: '4px 12px' }}>
            <Editing><Reason label={`Reason to leave out row ${row.n}, ${row.name}`} value={left.reason} optional={!left.needed} onChange={(x) => decide(leftOut([row.key], x))} /></Editing>
            {left.earlier !== undefined && <span className="muted">Left out in revision {left.earlier}, and the row says the same.</span>}
          </div>
        )}
        {was && differences.length > 0 && <WasFrom of={was} />}
        {differences.map((d) => <OneDifference key={d.field + d.before} of={d} row={r} decide={decide} />)}
        {short && <ShortScale of={short} row={row} taken={taken} decide={decide} />}
        {read.notes.map((n) => <p key={n} className="muted" style={{ margin: 0 }}>{n}</p>)}
        <Wrongs of={wrong} />
      </td>
    </tr>
  );
}

/** A scale that does not hold the required range. It is taken by a tick at this row, and never with others. */
function ShortScale({ of: x, row: { key, n, name }, taken, decide }: { of: Short; row: RowResult['row']; taken: boolean; decide: Decide }) {
  const take = (on: boolean) => decide((d) => { const { [key]: _was, ...rest } = d.short; return { ...d, short: on ? { ...rest, [key]: true } : rest }; });
  return (
    <div className="stack">
      <p className="warn" style={{ margin: 0 }}>The supplier’s scale reaches {x.reaches}. Required: {x.required}. If you take it, Checks shows an error, and the project cannot be released until this is settled.</p>
      <Editing><label className="as-check"><input type="checkbox" aria-label={`Take the scale of row ${n}, ${name}, into the draft although it falls short`} checked={taken} onChange={(e) => take(e.target.checked)} /><span>Take it into the draft all the same</span></label></Editing>
    </div>
  );
}

function OneDifference({ of: d, row: { held, row }, decide }: { of: Difference; row: RowResult; decide: Decide }) {
  if (d.field === 'deviation') return <p style={{ margin: 0 }}>No longer true, and taken out: <Cell text={d.before} /></p>;
  const key = differenceKey(held!.key, d.field);
  const about = `${FIELD[d.field]} of ${row.name}`;
  const keeps = d.is === 'keep' || (d.is === 'open' && d.reason !== undefined);
  return (
    <div className="row" style={{ gap: '4px 12px' }}>
      <span><strong>{FIELD[d.field]}</strong>: <Cell text={d.before} /> → <Cell text={d.after} /></span>
      <Editing>
        <select aria-label={`Which ${about}`} value={keeps ? 'keep' : d.is === 'take' ? 'take' : ''} onChange={(e) => decide(e.target.value === 'keep' ? keptAs([key], '') : keptAs([key], null))}>
          {d.is === 'open' && !keeps && <option value="">Choose</option>}
          {!d.cannot && <option value="take">Take the supplier’s</option>}
          <option value="keep">Keep the project’s</option>
        </select>
        {keeps && <Reason label={`Reason to keep the ${about}`} value={d.reason ?? ''} onChange={(x) => decide(keptAs([key], x))} />}
      </Editing>
      {d.earlier && <span className="muted">Kept by an earlier import.</span>}
      {d.cannot && <span className="warn">{d.cannot}</span>}
    </div>
  );
}

function GoneRow({ gone: { held, is, reason, earlier, was }, wrong, decide }: { gone: Gone; wrong?: string[]; decide: Decide }) {
  const state = stateOf({ key: '', gone: { held, is } });
  const keeps = is === 'keep' || (is === 'open' && reason !== undefined);
  return (
    <tr role="row">
      <td role="cell" className={`nr-state ${TONE[state] ?? 'muted'}`}>{state}</td>
      <th scope="row" role="rowheader" className="nr-name">{held.signal.name}<div className="muted" style={{ fontWeight: 400 }}>{held.cells.label ? `label ${held.cells.label}` : `ID ${held.cells.address ?? ''}`}</div></th>
      <td role="cell" />
      <td role="cell">
        <div className="row" style={{ gap: '4px 12px' }}>
          <span>The sheet does not list it.</span>
          <Editing>
            <select aria-label={`What becomes of ${held.signal.name}`} value={is === 'remove' ? 'remove' : keeps ? 'keep' : ''} onChange={(e) => decide(goneAs([held.key], e.target.value ? { how: e.target.value as 'remove' | 'keep', reason: '' } : undefined))}>
              <option value="">Choose</option><option value="remove">Remove it from the new revision</option><option value="keep">Keep it</option>
            </select>
            {keeps && <Reason label={`Reason to keep ${held.signal.name}`} value={reason ?? ''} onChange={(x) => decide(goneAs([held.key], { how: 'keep', reason: x }))} />}
          </Editing>
          {earlier && <span className="muted">Kept by an earlier import.</span>}
        </div>
        {was && <WasFrom of={was} />}
        <Wrongs of={wrong} />
      </td>
    </tr>
  );
}
