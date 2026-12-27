import { useState } from 'react';
import { unitsOf } from '../../../core/sheets/cells';
import { SHEETS, sheetOf, type SheetKey } from '../../../core/sheets/columns';
import { filesOf, useField, withUses } from '../../lib/sheets/draft';
import { columnName, isBlank, shown, type Grid, type GridCell } from '../../../core/sheets/grid';
import { headingsOf, missingColumns, openColumns, readAs, SKIP, sourcesOf, withColumn, writtenHere, type Use } from '../../../core/sheets/mapping';
import { plural } from '../../../core/routing';
import { controlId, Pick, problemOf, Text } from '../guided/fields';
import { Panel } from '../ui';
import type { StepProps } from './ImportSheets';

const example = (c: GridCell | undefined) => { const t = c?.kind === 'date' ? 'A date' : shown(c); return t.length > 80 ? `${t.slice(0, 79)}…` : t; };
const REQUIRED = 'Choose a column only if the aircraft requires it.';
/** What a figure of a supplier that waits usually is, and what to do with it. */
const OPEN = {
  rate: `A supplier usually means the rate it sends. ${REQUIRED} To keep it as sent, read this sheet as Frames too.`,
  resolution: `A supplier usually means the resolution of its encoding. ${REQUIRED} To keep it as sent, read this sheet as Frame fields too.`,
  accuracy: `A supplier usually means the error of its unit. ${REQUIRED} The project has no place for it as stated by a supplier.`,
};
/** The columns of a sheet that have something in them, or a heading. */
export function columnsIn(grid: Grid, heading: number): { i: string; title: string; example: string }[] {
  const headings = headingsOf(grid, heading);
  const below = grid.rows.filter((r) => r.n > heading).slice(0, 50);
  const wide = Math.max(headings.length, ...below.map((r) => r.cells.length));
  return Array.from({ length: wide }, (_, i) => ({ i: String(i), title: headings[i]?.trim() ?? '', example: example(below.find((r) => !isBlank(r.cells[i]))?.cells[i]) })).filter((c) => c.title || c.example);
}

export function ColumnsStep({ draft, edit, problems }: StepProps) {
  const files = filesOf(draft);
  const [open, setOpen] = useState<boolean>();
  if (!files) return null;
  const native = writtenHere(files);
  const sources = new Map(sourcesOf(files).map((s) => [s.from, s]));
  const ours = [...sources.keys()].every(native);
  const change = (i: number, next: (u: Use) => Use) => edit((d) => withUses(d, (us) => us.map((u, j) => (j === i ? next(u) : u))));
  // A file from here in which every heading is still the one it was written with.
  const settled = ours && !problems.length && draft.uses.every((u) => { const s = sources.get(u.from); return !s || (!!u.to && Object.keys(u.columns).length === columnsIn(s.grid, u.heading).length && !Object.keys(u.same).length); }) && new Set(draft.uses.map((u) => u.from)).size === draft.uses.length;
  const sheets = draft.uses.map((use, i) => {
    const s = sources.get(use.from);
    if (!s) return null;
    const again = draft.uses.findIndex((u) => u.from === use.from) < i;
    return (
      <OneSheet
        key={`${i}/${use.from}`} at={i} use={use} uses={draft.uses} native={native(use.from)} place={s.place} grid={s.grid} again={again} folded={native(use.from) && !problems.some((p) => p.field?.startsWith(useField(i, '')))} problems={problems}
        onChange={(next) => change(i, next)}
        onAgain={() => edit((d) => withUses(d, (us) => [...us.slice(0, i + 1), { ...use, to: '', columns: {}, units: {}, same: {} }, ...us.slice(i + 1)]))}
        onRemove={again ? () => edit((d) => withUses(d, (us) => us.filter((_, j) => j !== i))) : undefined}
      />
    );
  });
  return (
    <div className="as-main">
      {ours && <p className="callout">{settled ? 'ICD Workbench wrote this file, and every sheet and column in it is known. There is nothing to do in this step.' : 'ICD Workbench wrote this file. Not everything in it is as it was written. Look at the sheets below.'}</p>}
      {Object.keys(draft.answers).length + draft.without.length > 0 && <p className="callout">A change here makes other rows. What you decided in the next step is then asked again.</p>}
      {ours ? <details open={open ?? !settled} onToggle={(e) => setOpen(e.currentTarget.open)}><summary>{plural(sources.size, 'sheet')} and their columns</summary><div className="as-main as-gap">{sheets}</div></details> : sheets}
    </div>
  );
}

function OneSheet({ at, use, uses, native, place, grid, again, folded, problems, onChange, onAgain, onRemove }: {
  at: number; use: Use; uses: Use[]; native: boolean; place: string; grid: Grid; again: boolean; folded: boolean; problems: StepProps['problems']; onChange: (next: (u: Use) => Use) => void; onAgain: () => void; onRemove?: () => void;
}) {
  const [open, setOpen] = useState(!folded);
  const field = (what: string) => useField(at, what);
  const to = use.to ? sheetOf(use.to) : undefined;
  const columns = columnsIn(grid, use.heading);
  const read = Object.keys(use.columns).length;
  const missing = missingColumns(use);
  const waiting = openColumns(uses, use, grid, native);
  /** Where another reading of the sheet takes a column that this one does not. */
  const elsewhere = (i: string) => uses.filter((u) => u !== use && u.from === use.from && u.to && u.columns[i]).map((u) => { const s = sheetOf(u.to as SheetKey); const c = s.columns.find((x) => x.key === u.columns[i])!; return { to: `${s.name}: ${c.heading}`, about: c.about }; })[0];
  const texts = to ? to.columns.filter((c) => missing.includes(c) || c.key in use.same) : [];
  const [more, setMore] = useState('');
  const wrong = problems.some((p) => p.field?.startsWith(field('')));
  return (
    <Panel title={again ? `${place}, read once more` : place} note={to ? `Read as ${to.name}, ${plural(read, 'column')} of ${columns.length}` : 'Not read'}>
      <div className="as-form">
        <Pick field={field('to')} label="Read as" value={use.to} problems={problems} hint={to ? `One row is one ${to.row}. ${to.about}` : 'Nothing of this sheet is imported.'} onChange={(v) => onChange((u) => (v ? readAs(grid, u.from, v as SheetKey, undefined, native) : { ...u, to: '', columns: {}, units: {}, same: {} }))}>
          <option value="">Do not read it</option>
          {SHEETS.map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}
        </Pick>
        {to && (
          <Pick field={field('heading')} label="Headings are in" value={String(use.heading)} problems={problems} onChange={(v) => onChange((u) => ({ ...readAs(grid, u.from, u.to as SheetKey, Number(v), native), same: u.same }))}>
            {[...new Set([...grid.rows.slice(0, 20).map((r) => r.n), use.heading])].map((n) => <option key={n} value={n}>Row {n}: {headingsOf(grid, n).filter(Boolean).slice(0, 4).join(', ').slice(0, 60)}</option>)}
          </Pick>
        )}
      </div>
      {to && (
        <details open={open || wrong} onToggle={(e) => setOpen(e.currentTarget.open)} className="as-gap">
          <summary>Columns</summary>
          <div className="scroll-x as-gap">
            <table className="t as-columns" role="table" aria-label={`Columns of ${place}, read as ${to.name}`}>
              <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Column</th><th scope="col" role="columnheader">Heading</th><th scope="col" role="columnheader">Example value</th><th scope="col" role="columnheader">Read as</th><th scope="col" role="columnheader">Meaning</th><th scope="col" role="columnheader">Numbers are</th></tr></thead>
              <tbody role="rowgroup">
                {columns.map(({ i, title, example }) => {
                  const c = to.columns.find((x) => x.key === use.columns[i]);
                  const units = c ? unitsOf(c) : [];
                  const bad = c ? problemOf(problems, field(`unit.${c.key}`)) : [];
                  const name = `${columnName(Number(i))}${title ? `, ${title}` : ''}`;
                  const ask = waiting.find((x) => x.at === i);
                  const skipped = !c && use.skip?.includes(i);
                  const other = c ? undefined : elsewhere(i);
                  const unsaid = ask ? problemOf(problems, field(`col.${i}`)) : [];
                  return (
                    <tr key={i} role="row">
                      <td role="cell" className="mono">{columnName(Number(i))}</td><th scope="row" role="rowheader">{title || <span className="muted">None</span>}</th><td role="cell" style={{ overflowWrap: 'anywhere', maxWidth: 220 }}>{example}</td>
                      <td role="cell">
                        <select id={controlId(field(`col.${i}`))} aria-label={`Column ${name} is`} aria-invalid={unsaid.length > 0 || undefined} value={c?.key ?? (skipped ? SKIP : '')} onChange={(e) => onChange((u) => withColumn(u, grid, i, e.target.value))}>
                          <option value="">{ask ? 'Choose' : other ? 'Not read here' : 'Not read'}</option>
                          <option value={SKIP}>Skip this column</option>
                          {to.columns.map((x) => <option key={x.key} value={x.key}>{x.heading}{x.needed ? ' *' : ''}{Object.entries(use.columns).some(([j, k]) => k === x.key && j !== i) ? ' (from another column now)' : ''}</option>)}
                        </select>
                        {unsaid.map((x) => <div key={x} className="as-error">{x}</div>)}
                        {other && <div className="as-hint">Read as {other.to}</div>}
                      </td>
                      <td role="cell" className="as-hint" style={{ maxWidth: 300 }}>
                        {c ? c.about : other ? other.about : skipped ? 'Nothing is taken from it.' : ask ? <><strong>Not classified.</strong> {OPEN[ask.means]}</> : null}
                      </td>
                      <td role="cell">
                        {units.length > 0 && (
                          <>
                            <select id={controlId(field(`unit.${c!.key}`))} aria-label={`Numbers of column ${name} are`} aria-invalid={bad.length > 0 || undefined} value={use.units[c!.key] ?? ''} onChange={(e) => onChange((u) => { const { [c!.key]: _was, ...rest } = u.units; return { ...u, units: e.target.value ? { ...rest, [c!.key]: e.target.value } : rest }; })}>
                              <option value="">As written in each cell</option>
                              {units.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}
                            </select>
                            {bad.map((x) => <div key={x} className="as-error">{x}</div>)}
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="as-hint">* A new {to.row} needs it.</p>
          <h3 className="as-gap">The same for every row</h3>
          <p className="as-hint">For what the file does not say, or says only outside the table.</p>
          <div className="as-form as-gap">
            {texts.map((c) => <Text key={c.key} field={field(`same.${c.key}`)} label={c.heading} hint={c.about} value={use.same[c.key] ?? ''} problems={problems} onChange={(v) => onChange((u) => { const { [c.key]: _was, ...rest } = u.same; return { ...u, same: v || !missing.includes(c) ? { ...rest, [c.key]: v } : rest }; })} />)}
            <Pick field={field('more')} label="Give one for" value={more} problems={[]} onChange={(v) => { if (v) onChange((u) => ({ ...u, same: { ...u.same, [v]: '' } })); setMore(''); }}>
              <option value="">Another column</option>
              {to.columns.filter((c) => !texts.includes(c) && !Object.values(use.columns).includes(c.key)).map((c) => <option key={c.key} value={c.key}>{c.heading}</option>)}
            </Pick>
          </div>
        </details>
      )}
      <div className="row as-gap">
        <button type="button" className="btn" onClick={onAgain}>Read this sheet as something else too</button>
        {onRemove && <button type="button" className="btn" onClick={onRemove}>Remove this reading</button>}
      </div>
    </Panel>
  );
}
