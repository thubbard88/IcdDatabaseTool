import { useDeferredValue, useMemo, useRef, useState } from 'react';
import { differenceKey, FIELD, HOW, NEW, OUT, type Comparison, type Decisions, type Difference, type Gone, type RowResult } from '../../../core/supplier/compare';
import { fromWords, rowWords, type From } from '../../../core/supplier/kept';
import { pagesOf } from '../../lib/pages';
import { BY_VALUE, entriesOf, FILTER, FILTERS, find, isIn, isOpen, stateOf, type Entry, type Filter } from '../../lib/supplier/list';
import type { Short, Wrong } from '../../lib/supplier/draft';
import { answeredAs, areNew, freshIn, goneAs, keptAs, leftOut, takenBack, valuesIn } from '../../lib/supplier/settle';
import { Paged } from '../Paged';
import { Editing } from '../readOnly/Editing';
import { ChipGroup } from '../ui';
import '../narrowRows.css';

const ROWS = 100;
const TONE: Record<string, string> = { 'To settle': 'warn', 'Not listed': 'warn', Removed: 'error', Changed: 'ok', New: 'ok', Kept: 'secondary' };
export type Decide = (change: (x: Decisions) => Decisions) => void;

/** All that the sheet says otherwise, with the answers of the person. */
export function DifferenceList({ comparison, wrong, short, decided, decide }: { comparison: Comparison; wrong: Wrong[]; short: Short[]; decided: Decisions; decide: Decide }) {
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
      <Editing><Together filter={filter} entries={shown} decided={decided} decide={decide} /></Editing>
      {!shown.length && <p role="status">{text.trim() ? 'No row has this name, ID or label here.' : 'Nothing.'}</p>}
      {shown.length > 0 && (
        <Paged what="rows" pages={pages} page={at} searched onPage={setPage}>
          <div className="nr">
            <table className="t" role="table" aria-label="The sheet and the project">
              <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">State</th><th scope="col" role="columnheader">Signal</th><th scope="col" role="columnheader">Matched</th><th scope="col" role="columnheader">In the project, and in the sheet</th></tr></thead>
              <tbody role="rowgroup">
                {pages[at].flatMap((s) => shown.slice(s.from, s.to)).map((x) => (x.gone ? <GoneRow key={x.key} gone={x.gone} wrong={said.get(x.gone.held.key)} decide={decide} /> : <FileRowOf key={x.key} of={x.row} short={shortOf.get(x.row.row.key)} taken={!!decided.short[x.row.row.key]} wrong={[...(said.get(x.row.row.key) ?? []), ...(x.row.held ? said.get(x.row.held.key) ?? [] : [])]} decide={decide} />))}
              </tbody>
            </table>
          </div>
        </Paged>
      )}
    </div>
  );
}

const answered = (key: string, value: string) => (x: Decisions): Decisions => { const { [key]: _was, ...rest } = x.answers; return { ...x, answers: value ? { ...rest, [key]: value } : rest }; };
const notSaid = (key: string) => (x: Decisions): Decisions => { const { [key]: _was, ...gone } = x.gone; return { ...x, gone }; };

/** An act for many rows, with the answers before and after it, so that it can be taken back. */
interface Act { said: string; count: number; before: Decisions; after: Decisions }

/** One answer for all rows of the list, where they ask the same. It says for how many, and can be taken back. */
function Together({ filter, entries, decided, decide }: { filter: Filter; entries: Entry[]; decided: Decisions; decide: Decide }) {
  const [reason, setReason] = useState('');
  const [act, setAct] = useState<Act>();
  const [undone, setUndone] = useState('');
  const line = useRef<HTMLParagraphElement>(null);
  const { renames, gone, values, fresh, isNew } = useMemo(() => {
    const settle = filter === 'settle';
    const found = settle || BY_VALUE.includes(filter) ? valuesIn(entries, filter) : [];
    const left = found.filter((v) => v.left);
    return {
      renames: settle ? entries.flatMap((x) => (x.row?.state === 'open' && x.row.question?.rename ? [[x.row.row.key, x.row.question.rename] as const] : [])) : [],
      gone: settle || filter === 'gone' ? entries.flatMap((x) => (x.gone && !x.gone.earlier && (!settle || x.gone.is === 'open') ? [x.gone.held.key] : [])) : [],
      // What is left. In the list of one kind the answer can be given again for all.
      values: settle || left.length ? left : found,
      fresh: settle || filter === 'new' ? freshIn(entries) : [],
      isNew: filter === 'new' ? entries.flatMap((x) => (x.row && !x.row.question && !x.row.instead && !x.row.left?.reason ? [x.row.row.key] : [])) : [],
    };
  }, [filter, entries]);
  const takes = values.filter((v) => !v.cannot).map((v) => v.key);
  const what = filter === 'settle' ? 'changed values' : 'values';
  const why = reason.trim();
  const now = act && takenBack(decided, act.before, act.after) !== decided ? act : undefined;
  const say = (change: (x: Decisions) => Decisions, said: string, count: number) => { setUndone(''); setAct({ said, count, before: decided, after: change(decided) }); decide(change); line.current?.focus(); };
  const undo = () => { decide((x) => takenBack(x, act!.before, act!.after)); setAct(undefined); setUndone(`Undone for ${act!.count}.`); line.current?.focus(); };
  const button = (label: string, change: (x: Decisions) => Decisions, said: string, count: number, needsReason = false) => <button type="button" className="btn" disabled={needsReason && !why} onClick={() => say(change, said, count)}>{label}</button>;
  const maybe = fresh.filter((r) => r.maybe?.length).length;
  const keeps = gone.length > 1 || isNew.length > 1 || (filter !== 'settle' && values.length > 1);
  return (
    <>
      <div className="row">
        <p ref={line} tabIndex={-1} role="status" className={now ? 'ok' : 'sr-only'} style={{ margin: 0 }}>{now ? now.said : undone}</p>
        {now && <button type="button" className="btn" onClick={undo}>Undo this for all {now.count}</button>}
      </div>
      {(renames.length > 1 || takes.length > 1 || fresh.length > 1 || keeps) && (
        <div className="callout stack">
          {renames.length > 1 && <div className="row">{button(`All ${renames.length} are renamed`, answeredAs(Object.fromEntries(renames)), `${renames.length} signals have the name in the sheet.`, renames.length)}<span className="muted">Each has another name at the same place.</span></div>}
          {takes.length > 1 && <div className="row">{button(`Take the supplier’s for all ${takes.length} ${what}`, keptAs(takes, null), `The supplier’s value is taken for ${takes.length} ${what}.`, takes.length)}</div>}
          {fresh.length > 1 && <div className="row">{button(`All ${fresh.length} are new signals`, areNew(fresh.map((r) => r.row.key)), `${fresh.length} rows are new signals.`, fresh.length)}{maybe > 0 && <span className="muted">{maybe === fresh.length ? 'Each' : `${maybe} of them`} may be a signal that the project has under another name.</span>}</div>}
          {keeps && (
            <div className="row">
              <label className="row"><span>Reason for all</span><input type="text" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
              {gone.length > 1 && <>
                {button(`Keep all ${gone.length}`, goneAs(gone, { how: 'keep', reason: why }), `${gone.length} signals stay.`, gone.length, true)}
                {button(`Remove all ${gone.length}`, goneAs(gone, { how: 'remove', reason: '' }), `${gone.length} signals are removed from the new revision.`, gone.length)}
              </>}
              {isNew.length > 1 && button(`Leave out all ${isNew.length}`, leftOut(isNew, why), `${isNew.length} rows are left out.`, isNew.length, true)}
              {filter !== 'settle' && values.length > 1 && button(`Keep the project’s for all ${values.length} values`, keptAs(values.map((v) => v.key), why), `The project keeps ${values.length} values.`, values.length, true)}
            </div>
          )}
        </div>
      )}
    </>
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
  const { row, held, uses, how, question, fresh, maybe, instead, differences, read, left, was } = r;
  const x: Entry = { key: '', row: r };
  const state = stateOf(x);
  const other = held && held.signal.name.replace(/^\[|\]$/g, '') !== row.name ? held.signal.name : uses ? `uses ${uses.name} of the project` : '';
  const at = [read.cells.label ? `label ${read.cells.label}` : read.cells.address ? `ID ${read.cells.address}` : '', row.id && `supplier ID ${row.id}`].filter(Boolean).join(', ');
  const options = question?.options ?? instead ?? (maybe || (left && !question) ? [{ value: NEW, label: 'It is a new signal' }, ...(maybe ?? []), { value: OUT, label: 'Leave this row out' }] : undefined);
  const now = left ? OUT : how === 'person' ? held!.key : r.state === 'new' ? NEW : instead && held ? held.key : '';
  const asks = question || fresh;
  return (
    <tr role="row">
      <td role="cell" className={`nr-state ${TONE[state] ?? 'muted'}`}>{state}</td>
      <th scope="row" role="rowheader" className="nr-name">{row.name}{other && <div className="muted">{other}</div>}<div className="muted" style={{ fontWeight: 400 }}>{rowWords({ ...row, row: row.n }).replace('row', 'Row')}{at && `, ${at}`}</div></th>
      <td role="cell">{how ? HOW[how] : ''}</td>
      <td role="cell">
        {options && (
          <Editing><label className="field">
            {question && <span className={r.state === 'open' ? 'warn' : undefined}>{question.text}</span>}
            {fresh && <span className="warn">The description has no such signal on this port. What is it?</span>}
            <select aria-label={`What row ${row.n}, ${row.name}, is`} value={options.some((o) => o.value === now) ? now : ''} onChange={(e) => decide(answered(row.key, e.target.value))}>
              {asks && <option value="">Choose</option>}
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
            <select aria-label={`What becomes of ${held.signal.name}`} value={is === 'remove' ? 'remove' : keeps ? 'keep' : ''} onChange={(e) => decide(e.target.value ? goneAs([held.key], { how: e.target.value as 'remove' | 'keep', reason: '' }) : notSaid(held.key))}>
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
