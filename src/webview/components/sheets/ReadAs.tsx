import type { PreviewRow } from '../../../core/importPreview';
import { plural } from '../../../core/routing';
import { sheetOf } from '../../../core/sheets/columns';
import { filesOf, type SheetDraft } from '../../lib/sheets/draft';
import { columnName } from '../../../core/sheets/grid';
import { headingsOf, sourcesOf } from '../../../core/sheets/mapping';
import { Panel } from '../ui';
import { columnsIn } from './ColumnsStep';

/** Of a list that can be as long as the file. */
const MANY = 200;

/** Which sheet and column of the file is read as what, said again where the import is applied. */
export function ReadAs({ draft }: { draft: SheetDraft }) {
  const files = filesOf(draft);
  if (!files) return null;
  const sources = new Map(sourcesOf(files).map((s) => [s.from, s]));
  return (
    <Panel title="Sheets and columns" note={plural(draft.uses.filter((u) => u.to).length, 'sheet read', 'sheets read')}>
      {draft.uses.map((use, i) => {
        const s = sources.get(use.from);
        if (!s) return null;
        if (!use.to) return <p key={i}>{s.place}: not read.</p>;
        const to = sheetOf(use.to);
        const headings = headingsOf(s.grid, use.heading);
        const column = (key: string) => to.columns.find((c) => c.key === key)!;
        const source = (at: string) => `Column ${columnName(Number(at))}${headings[Number(at)]?.trim() ? `, ${headings[Number(at)].trim()}` : ''}`;
        const examples = new Map(columnsIn(s.grid, use.heading).map((c) => [c.i, c.example]));
        const read = Object.entries(use.columns).sort(([a], [b]) => Number(a) - Number(b));
        return (
          <details key={i}>
            <summary>{s.place}, read as {to.name}: {plural(read.length, 'column')}</summary>
            <ul className="as-list" aria-label={`Where the columns of ${s.place} go`} style={{ overflowWrap: 'anywhere' }}>
              {read.map(([at, key]) => <li key={at}><span>{source(at)}: {column(key).heading}</span><div className="as-hint">{examples.get(at) && `Example: ${examples.get(at)}. `}{column(key).about}</div></li>)}
              {Object.entries(use.same).filter(([, v]) => v.trim()).map(([key, v]) => <li key={key}><span>Every row: {column(key).heading} is {v}</span><div className="as-hint">{column(key).about}</div></li>)}
              {(use.skip ?? []).map((at) => <li key={`skip ${at}`}><span>{source(at)}: skipped</span><div className="as-hint">{examples.get(at) && `Example: ${examples.get(at)}. `}Nothing is taken from it.</div></li>)}
            </ul>
          </details>
        );
      })}
    </Panel>
  );
}

/** Every row that nothing is taken from, with why. */
export function LeftOutRows({ rows }: { rows: PreviewRow[] }) {
  const out = rows.filter((r) => r.state === 'out');
  return (
    <Panel title="Rows left out" note={String(out.length)}>
      {out.length === 0 ? <p>No row is left out.</p> : (
        <ul className="as-list" aria-label="Rows left out" style={{ marginTop: 0, overflowWrap: 'anywhere' }}>
          {out.slice(0, MANY).map((r) => <li key={r.key}><strong>{r.place}</strong>: {r.name}. {r.details[0]?.text}</li>)}
          {out.length > MANY && <li>And {out.length - MANY} more.</li>}
        </ul>
      )}
    </Panel>
  );
}
