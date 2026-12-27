import { useMemo, useState } from 'react';
import type { PreviewConflict, PreviewNote, PreviewRow, RowState } from '../../../core/importPreview';
import type { Problem } from '../../lib/guided/steps';
import { pagesOf } from '../../lib/pages';
import { list, plural } from '../../../core/routing';
import { Paged } from '../Paged';
import { ChipGroup, Panel } from '../ui';
import { controlId, problemOf } from './fields';

/** What an import would do, before anything is done. The same for every kind of file. */

/** `part`: a row with a cell that the project does not take. It can be new or changed as well. */
type Shown = RowState | 'part';
const WORD: Record<Shown, string> = { new: 'New', changed: 'Changed', conflict: 'In conflict', part: 'Not taken', out: 'Left out', same: 'No change' };
const ORDER: Shown[] = ['conflict', 'new', 'changed', 'part', 'out', 'same'];
const TONE: Record<Shown, string> = { new: 'ok', changed: 'warn', conflict: 'error', part: 'warn', out: 'muted', same: 'secondary' };
const isShown = (r: PreviewRow, s: Shown) => (s === 'part' ? !!r.refused : r.state === s && !(s === 'same' && r.refused));
/** Of a list that can be as long as the file. */
const MANY = 200;

/** How many rows of each kind are new, changed and so on. */
export function PreviewCounts({ rows }: { rows: PreviewRow[] }) {
  const kinds = useMemo(() => {
    const by = new Map<string, Partial<Record<Shown, number>>>();
    for (const r of rows) { const n = by.get(r.kind) ?? {}; for (const s of ORDER) if (isShown(r, s)) n[s] = (n[s] ?? 0) + 1; by.set(r.kind, n); }
    return [...by];
  }, [rows]);
  const total = (s: Shown) => kinds.reduce((sum, [, n]) => sum + (n[s] ?? 0), 0);
  const busy = kinds.filter(([, n]) => ORDER.some((s) => s !== 'same' && n[s]));
  const quiet = kinds.filter((k) => !busy.includes(k));
  const shown = ORDER.filter((s) => total(s) > 0);
  const said: Record<Shown, string> = { conflict: 'in conflict', new: 'new', changed: 'changed', part: 'with a cell that is not taken', out: 'left out', same: 'without a change' };
  return (
    <Panel title="What the import does">
      <p>{list(shown.map((s) => `${total(s)} ${said[s]}`)) || 'No rows'}.</p>
      {busy.length > 0 && <div className="scroll-x as-gap">
        <table className="t" aria-label="What the import does">
          <thead><tr><th scope="col">In the file</th>{shown.map((s) => <th key={s} scope="col">{WORD[s]}</th>)}</tr></thead>
          <tbody>{busy.map(([kind, n]) => <tr key={kind}><th scope="row">{kind}</th>{shown.map((s) => <td key={s} className={n[s] ? TONE[s] : 'muted'}>{n[s] ?? 0}</td>)}</tr>)}</tbody>
        </table>
      </div>}
      {quiet.length > 0 && <p className="muted as-gap">No change in {quiet.length > 4 ? `${quiet.length}${busy.length ? ' other' : ''} sheets` : list(quiet.map(([kind]) => kind))}.</p>}
    </Panel>
  );
}

/** One kind at a time, with one answer for all of it where the same choice is open to each. */
export function PreviewConflicts({ conflicts, kinds, problems, onAnswer }: { conflicts: PreviewConflict[]; kinds: Record<string, string>; problems: Problem[]; onAnswer: (keys: string[], value: string) => void }) {
  if (!conflicts.length) return null;
  const open = conflicts.filter((c) => !c.choice).length;
  return (
    <Panel title="Conflicts to decide" note={open ? `${plural(open, 'decision')} open` : 'All decided'}>
      {[...new Set(conflicts.map((c) => c.kind))].map((kind) => <ConflictKind key={kind} title={kinds[kind] ?? kind} conflicts={conflicts.filter((c) => c.kind === kind)} problems={problems} onAnswer={onAnswer} />)}
    </Panel>
  );
}

function ConflictKind({ title, conflicts: cs, problems, onAnswer }: { title: string; conflicts: PreviewConflict[]; problems: Problem[]; onAnswer: (keys: string[], value: string) => void }) {
  const [page, setPage] = useState(0);
  const pages = useMemo(() => pagesOf([cs.length]), [cs.length]);
  const at = Math.min(page, pages.length - 1);
  const shared = cs.length > 1 ? cs[0].options.filter((o) => cs.every((c) => c.options.some((x) => x.value === o.value && x.label === o.label))) : [];
  return (
    <div className="as-route" role="group" aria-label={title}>
      <div className="as-route-head">
        <strong>{title}</strong>
        {shared.map((o) => <button key={o.value} type="button" className="btn" onClick={() => onAnswer(cs.map((c) => c.key), o.value)}>For all {cs.length}: {o.label}</button>)}
      </div>
      <Paged what="conflicts" pages={pages} page={at} onPage={setPage}>
        {pages[at].flatMap((s) => cs.slice(s.from, s.to)).map((c) => {
          const errors = problemOf(problems, c.key);
          return (
            <div key={c.key} className="field as-gap">
              <label htmlFor={controlId(c.key)}>{c.text}. <span className="muted">{c.place}</span></label>
              <select id={controlId(c.key)} value={c.choice ?? ''} aria-invalid={errors.length > 0 || undefined} onChange={(e) => onAnswer([c.key], e.target.value)}>
                <option value="">Decide</option>
                {c.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
              {errors.length > 0 && <span className="as-error">{errors.join(' ')}</span>}
            </div>
          );
        })}
      </Paged>
    </div>
  );
}

/** Every row of the file, with what becomes of it. */
export function PreviewRows({ title, rows, without, onTake }: { title: string; rows: PreviewRow[]; without: string[]; onTake: (key: string, on: boolean) => void }) {
  const [chosen, setShow] = useState<Shown | 'all' | 'differ'>();
  const [kind, setKind] = useState('');
  const [page, setPage] = useState(0);
  const kinds = useMemo(() => [...new Set(rows.map((r) => r.kind))], [rows]);
  const mine = useMemo(() => (kinds.includes(kind) ? rows.filter((r) => r.kind === kind) : rows), [rows, kinds, kind]);
  // What stays as it is would hide the rest, so it is not shown until it is asked for.
  const differ = useMemo(() => mine.filter((r) => !isShown(r, 'same')), [mine]);
  const some = differ.length > 0 && differ.length < mine.length;
  const show = chosen === undefined || (chosen === 'differ' && !some) ? (some ? 'differ' : 'all') : chosen;
  const shown = useMemo(() => (show === 'all' ? mine : show === 'differ' ? differ : mine.filter((r) => isShown(r, show))), [mine, differ, show]);
  const pages = useMemo(() => pagesOf([shown.length]), [shown.length]);
  const out = useMemo(() => new Set(without), [without]);
  const at = Math.min(page, pages.length - 1);
  return (
    <Panel title={title}>
      <div className="row" style={{ gap: '8px 16px' }}>
        {kinds.length > 1 && (
          <label className="row"><span className="muted">Sheet</span>
            <select value={kinds.includes(kind) ? kind : ''} onChange={(e) => { setKind(e.target.value); setPage(0); }}><option value="">All</option>{kinds.map((k) => <option key={k}>{k}</option>)}</select>
          </label>
        )}
        <ChipGroup label="Show" options={[...(some ? [{ value: 'differ' as const, label: `All but No change ${differ.length}` }] : []), { value: 'all' as const, label: `All ${mine.length}` }, ...ORDER.map((s) => ({ value: s, label: `${WORD[s]} ${mine.filter((r) => isShown(r, s)).length}` }))]} value={show} onChange={(v) => { setShow(v); setPage(0); }} />
      </div>
      <Paged what="rows" pages={pages} page={at} onPage={setPage}>
        <div className="scroll-x as-gap">
          <table className="t as-rows" role="table" aria-label={title}>
            <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Take</th><th scope="col" role="columnheader">Name</th><th scope="col" role="columnheader">ID</th><th scope="col" role="columnheader">Place</th><th scope="col" role="columnheader">State</th><th scope="col" role="columnheader">What happens</th></tr></thead>
            <tbody role="rowgroup">
              {pages[at].flatMap((s) => shown.slice(s.from, s.to)).map((r) => (
                <tr key={r.key} role="row">
                  <td role="cell"><input type="checkbox" aria-label={`Take ${r.name}, ${r.place}`} checked={!out.has(r.key)} onChange={(e) => onTake(r.key, e.target.checked)} /></td>
                  <th scope="row" role="rowheader" style={{ overflowWrap: 'anywhere' }}>{r.name}</th><td role="cell" className="mono">{r.id}</td><td role="cell">{r.place}</td><td role="cell" className={TONE[r.refused && r.state === 'same' ? 'part' : r.state]} style={{ whiteSpace: 'nowrap' }}>{r.refused && r.state === 'same' ? '' : WORD[r.state]}{!!r.refused && <div className="warn">Not taken: {plural(r.refused, 'cell')}</div>}</td>
                  <td role="cell"><Details row={r} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Paged>
    </Panel>
  );
}

function Details({ row: { details, name } }: { row: PreviewRow }) {
  if (!details.length) return null;
  const items = <ul className="as-list" style={{ marginTop: 0 }}>{details.map((d, i) => <li key={i} style={{ overflowWrap: 'anywhere' }}>{d.text}{d.place && <span className="muted"> {d.place}</span>}</li>)}</ul>;
  return details.length < 4 ? items : <details><summary aria-label={`${details.length} points about ${name}`}>{details.length} points</summary>{items}</details>;
}

/** What the file holds and the project will not, by kind. */
export function PreviewNotes({ notes, none }: { notes: PreviewNote[]; none: string }) {
  const kinds = useMemo(() => { const by = new Map<string, PreviewNote[]>(); for (const n of notes) { const so = by.get(n.what); if (so) so.push(n); else by.set(n.what, [n]); } return [...by]; }, [notes]);
  return (
    <Panel title="Not taken over from the file" note={plural(notes.length, 'point')}>
      {!kinds.length && <p>{none}</p>}
      {kinds.map(([what, xs]) => (
        <details key={what} open={kinds.length === 1 && xs.length < 6}>
          <summary>{what}: {xs.length}</summary>
          <ul className="as-list">{xs.slice(0, MANY).map((n, i) => <li key={i} style={{ overflowWrap: 'anywhere' }}><strong>{n.place}</strong>: {n.text}</li>)}{xs.length > MANY && <li>And {xs.length - MANY} more.</li>}</ul>
        </details>
      ))}
    </Panel>
  );
}

/** What the project has and the file does not. */
export function PreviewKept({ kept }: { kept: string[] }) {
  if (!kept.length) return null;
  return (
    <Panel title="In the project and not in the file">
      <p>All of this stays as it is. An import deletes nothing.</p>
      <details className="as-gap"><summary>Show it</summary><ul className="as-list">{kept.slice(0, MANY).map((x, i) => <li key={i} style={{ overflowWrap: 'anywhere' }}>{x}</li>)}{kept.length > MANY && <li>And {kept.length - MANY} more.</li>}</ul></details>
    </Panel>
  );
}
