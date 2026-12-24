import { useMemo, useState } from 'react';
import type { PreviewConflict, PreviewNote, PreviewRow, RowState } from '../../lib/guided/importPreview';
import type { Problem } from '../../lib/guided/steps';
import { pagesOf } from '../../lib/pages';
import { list, plural } from '../../lib/routing';
import { Paged } from '../Paged';
import { ChipGroup, Panel } from '../ui';
import { controlId, problemOf } from './fields';

/** What an import would do, before anything is done. The same for every kind of file. */

const WORD: Record<RowState, string> = { new: 'New', changed: 'Changed', conflict: 'In conflict', out: 'Left out', same: 'No change' };
const ORDER: RowState[] = ['conflict', 'new', 'changed', 'out', 'same'];
const TONE: Record<RowState, string> = { new: 'ok', changed: 'warn', conflict: 'error', out: 'muted', same: 'secondary' };
/** Of a list that can be as long as the file. */
const MANY = 200;

/** How many rows of each kind are new, changed and so on. */
export function PreviewCounts({ rows }: { rows: PreviewRow[] }) {
  const kinds = useMemo(() => {
    const by = new Map<string, Partial<Record<RowState, number>>>();
    for (const r of rows) { const n = by.get(r.kind) ?? {}; n[r.state] = (n[r.state] ?? 0) + 1; by.set(r.kind, n); }
    return [...by];
  }, [rows]);
  const total = (s: RowState) => rows.filter((r) => r.state === s).length;
  const quiet = kinds.filter(([, n]) => ORDER.every((s) => s === 'same' || !n[s]));
  const busy = kinds.filter((k) => !quiet.includes(k));
  const shown = ORDER.filter((s) => total(s) > 0);
  return (
    <Panel title="What the import does">
      <p>{list([total('conflict') && `${total('conflict')} in conflict`, total('new') && `${total('new')} new`, total('changed') && `${total('changed')} changed`, total('out') && `${total('out')} left out`, total('same') && `${total('same')} without a change`].filter((x): x is string => !!x)) || 'No rows'}.</p>
      {busy.length > 0 && <div className="scroll-x as-gap">
        <table className="t" aria-label="What the import does">
          <thead><tr><th scope="col">In the file</th>{shown.map((s) => <th key={s} scope="col">{WORD[s]}</th>)}</tr></thead>
          <tbody>{busy.map(([kind, n]) => <tr key={kind}><th scope="row">{kind}</th>{shown.map((s) => <td key={s} className={n[s] ? TONE[s] : 'muted'}>{n[s] ?? 0}</td>)}</tr>)}</tbody>
        </table>
      </div>}
      {quiet.length > 0 && <p className="muted as-gap">No change in {list(quiet.map(([kind]) => kind))}.</p>}
    </Panel>
  );
}

/** One kind at a time, with one answer for all of it where the same choice is open to each. */
export function PreviewConflicts({ conflicts, kinds, problems, onAnswer }: { conflicts: PreviewConflict[]; kinds: Record<string, string>; problems: Problem[]; onAnswer: (keys: string[], value: string) => void }) {
  if (!conflicts.length) return null;
  const open = conflicts.filter((c) => !c.choice).length;
  return (
    <Panel title="Conflicts to decide" note={open ? `${open} open` : 'All decided'}>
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
  const [show, setShow] = useState<RowState | 'all'>('all');
  const [kind, setKind] = useState('');
  const [page, setPage] = useState(0);
  const kinds = useMemo(() => [...new Set(rows.map((r) => r.kind))], [rows]);
  // What stays as it is comes last, so that it does not hide the rest.
  const mine = useMemo(() => { const xs = kinds.includes(kind) ? rows.filter((r) => r.kind === kind) : rows; return [...xs.filter((r) => r.state !== 'same'), ...xs.filter((r) => r.state === 'same')]; }, [rows, kinds, kind]);
  const shown = useMemo(() => mine.filter((r) => show === 'all' || r.state === show), [mine, show]);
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
        <ChipGroup label="Show" options={[{ value: 'all' as const, label: `All ${mine.length}` }, ...ORDER.map((s) => ({ value: s, label: `${WORD[s]} ${mine.filter((r) => r.state === s).length}` }))]} value={show} onChange={(v) => { setShow(v); setPage(0); }} />
      </div>
      <Paged what="rows" pages={pages} page={at} onPage={setPage}>
        <div className="scroll-x as-gap">
          <table className="t as-rows" role="table" aria-label={title}>
            <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Take</th><th scope="col" role="columnheader">Name</th><th scope="col" role="columnheader">ID</th><th scope="col" role="columnheader">Place</th><th scope="col" role="columnheader">State</th><th scope="col" role="columnheader">What happens</th></tr></thead>
            <tbody role="rowgroup">
              {pages[at].flatMap((s) => shown.slice(s.from, s.to)).map((r) => (
                <tr key={r.key} role="row">
                  <td role="cell"><input type="checkbox" aria-label={`Take ${r.name}, ${r.place}`} checked={!out.has(r.key)} onChange={(e) => onTake(r.key, e.target.checked)} /></td>
                  <th scope="row" role="rowheader" style={{ overflowWrap: 'anywhere' }}>{r.name}</th><td role="cell" className="mono">{r.id}</td><td role="cell">{r.place}</td><td role="cell" className={TONE[r.state]} style={{ whiteSpace: 'nowrap' }}>{WORD[r.state]}</td>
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
