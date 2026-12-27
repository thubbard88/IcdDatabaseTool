import { useEffect, useMemo, useState } from 'react';
import { CHANGE_KINDS, CHANGE_WORDS, changeText, compareHealth, percentText, WORKING, type ChangeKind, type ComparedRecord, type Comparison, type Count, type Figure, type FigureId } from '../../../core/healthCompare';
import type { Project } from '../../../core/model/types';
import { plural } from '../../../core/routing';
import { isLarge, QUIET_MS } from '../../lib/analyst';
import { Go } from '../../lib/router';
import { useView } from '../../lib/useView';
import { Panel } from '../ui';

/** Records of a list shown at once. */
const STEP = 100;

/** What is compared, and which list is open. No part of the project, and Back brings it back. */
interface Chosen { from: string; to: string; figure?: FigureId; show?: ChangeKind | 'all' }
const NOTHING: Chosen = { from: '', to: '' };

/** The comparison, or nothing while it is being worked out: in a large project once nothing has changed for a moment, as for lost coverage. */
function useComparison(p: Project, from: string, to: string): Comparison | { problem: string } | undefined {
  const [waited, setWaited] = useState<string>();
  const [seen, setSeen] = useState<Project>(p);
  const asked = `${from}\n${to}`;
  const ready = !!from && (!isLarge(p) || (waited === asked && seen === p));
  useEffect(() => {
    if (!from || ready) return undefined;
    const t = setTimeout(() => { setWaited(asked); setSeen(p); }, QUIET_MS);
    return () => clearTimeout(t);
  }, [from, asked, ready, p]);
  return useMemo(() => (ready ? compareHealth(p, from, to) : undefined), [ready, p, from, to]);
}

/** Health of a baseline held against another one, or against the working copy (issue 410). Nothing here changes the project. */
export function Compare({ project }: { project: Project }) {
  const [chosen, choose] = useView<Chosen>('health/compare', NOTHING);
  const labels = project.baselines.map((b) => b.label);
  const from = labels.includes(chosen.from) ? chosen.from : '';
  const to = from && labels.includes(chosen.to) ? chosen.to : '';
  const made = useComparison(project, from, to);
  if (!labels.length) return null;
  const figure = made && 'figures' in made ? made.figures.find((f) => f.id === chosen.figure) : undefined;
  const earlier = from || 'the baseline';
  const later = to || WORKING;
  return (
    <>
      <Panel title="Compare" note={from ? 'Read only' : undefined}>
        <div className="row">
          <label className="field"><span>Compare baseline</span>
            <select value={from} onChange={(e) => choose({ ...chosen, from: e.target.value, to: e.target.value === chosen.to ? '' : chosen.to })}>
              <option value="">No comparison</option>
              {labels.map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
          </label>
          {from && (
            <label className="field"><span>With</span>
              <select value={to} onChange={(e) => choose({ ...chosen, to: e.target.value })}>
                <option value="">{WORKING}</option>
                {labels.filter((x) => x !== from).map((x) => <option key={x} value={x}>{x}</option>)}
              </select>
            </label>
          )}
        </div>
        {from && !made && <p role="status" className="muted" style={{ marginTop: 10 }}>Comparing {from} with {later}…</p>}
        {made && 'problem' in made && <p role="status" className="callout warn" style={{ marginTop: 10 }}>{made.problem}</p>}
        {made && 'figures' in made && <Figures made={made} open={figure?.id} onOpen={(id) => choose({ ...chosen, figure: id, show: undefined })} />}
      </Panel>
      {figure && <Records key={figure.id} figure={figure} from={earlier} to={later} show={chosen.show} onShow={(show) => choose({ ...chosen, show })} onClose={() => choose({ ...chosen, figure: undefined, show: undefined })} />}
    </>
  );
}

function Figured({ count, share }: { count: Count | undefined; share: boolean }) {
  if (!count) return <span className="muted">No number</span>;
  if (!share) return <strong>{count.count}</strong>;
  if (!count.total) return <span className="muted">Nothing to count</span>;
  return <><strong>{percentText((100 * count.count) / count.total)}</strong><div className="muted health-of">{count.count} of {count.total}</div></>;
}

function Figures({ made, open, onOpen }: { made: Comparison; open?: FigureId; onOpen: (id: FigureId) => void }) {
  return (
    <>
      <div className="scroll-x" style={{ marginTop: 10 }}>
        <table className="t health-compare" aria-label={`Comparison of ${made.from} with ${made.to}`}>
          <thead><tr><th scope="col">Figure</th><th scope="col">{made.from}</th><th scope="col">{made.to}</th><th scope="col">Change</th><th scope="col">Records</th></tr></thead>
          <tbody>
            {made.figures.map((f) => {
              const share = [f.before, f.after].some((c) => c?.total !== undefined);
              const changed = f.records.filter((r) => r.kind).length;
              return (
                <tr key={f.id} data-place={`compare ${f.id}`}>
                  <th scope="row">{f.label}<div className="muted health-unit">Counts {f.unit}</div></th>
                  <td><Figured count={f.before} share={share} /></td>
                  <td><Figured count={f.after} share={share} /></td>
                  <td>
                    {changeText(f)}
                    {f.why && <div className="muted">{f.why}</div>}
                    {f.removed && <div className="warn"><span aria-hidden="true">⚠ </span>{f.removed}</div>}
                  </td>
                  <td>
                    {f.records.length ? (
                      <button type="button" className="btn" aria-pressed={open === f.id} aria-label={`${f.label}: ${plural(changed, 'changed record')}`} onClick={() => onOpen(f.id)}>{changed} changed</button>
                    ) : <span className="muted">None</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="secondary" style={{ fontSize: 13, marginTop: 8 }}>Both sides are worked out by the checks of this version of the program. Records are matched by permanent ID, so a new name is no change. Of the software bindings, only the flight software variables are part of a baseline.</p>
    </>
  );
}

function Records({ figure, from, to, show, onShow, onClose }: { figure: Figure; from: string; to: string; show?: ChangeKind | 'all'; onShow: (x: ChangeKind | undefined | 'all') => void; onClose: () => void }) {
  const changed = figure.records.filter((r) => r.kind);
  const items = show === 'all' ? figure.records : show ? changed.filter((r) => r.kind === show) : changed;
  const [limit, setLimit] = useState(STEP);
  const side = (value: string | undefined, label: string) => value ?? <span className="muted">Not in {label}</span>;
  const open = (r: ComparedRecord) => {
    const word = to === WORKING ? 'Open' : `Open in the ${WORKING.toLowerCase()}`;
    if (r.link) return <Go to={r.link.screen} param={r.link.param} target={r.link.target} aria-label={`${word}: ${r.name}${r.detail ? `, ${r.detail}` : ''}`}>{word}</Go>;
    return <span className="muted">{r.after === undefined ? `Only in ${from}` : `Not in the ${WORKING.toLowerCase()}`}</span>;
  };
  return (
    <Panel
      className="health-list"
      title={`${figure.label}: ${from} and ${to}`}
      note={`${changed.length} changed of ${figure.records.length}`}
      actions={<button type="button" className="btn" onClick={onClose}>Close comparison list</button>}
    >
      <label className="field" style={{ maxWidth: 240, marginBottom: 10 }}><span>Show</span>
        <select value={show ?? ''} onChange={(e) => { setLimit(STEP); onShow((e.target.value || undefined) as ChangeKind | 'all' | undefined); }}>
          <option value="">Changed records ({changed.length})</option>
          {CHANGE_KINDS.map((k) => { const n = changed.filter((r) => r.kind === k).length; return n || show === k ? <option key={k} value={k}>{CHANGE_WORDS[k]} ({n})</option> : null; })}
          <option value="all">All records ({figure.records.length})</option>
        </select>
      </label>
      {!items.length ? <p className="muted">Nothing changed.</p> : (
        <div className="scroll-x">
          <table className="t" aria-label={`${figure.label}, records`} style={{ minWidth: 760 }}>
            <thead><tr><th scope="col" style={{ width: '22%' }}>Item</th><th scope="col">Change</th><th scope="col" style={{ width: '25%' }}>{from}</th><th scope="col" style={{ width: '25%' }}>{to}</th><th scope="col">Open</th></tr></thead>
            <tbody>
              {items.slice(0, limit).map((r) => (
                <tr key={r.key} data-place={`compare ${figure.id} ${r.key}`}>
                  <th scope="row">{r.name}{r.detail && <div className="muted" style={{ fontWeight: 400 }}>{r.detail}</div>}</th>
                  <td>{r.kind ? CHANGE_WORDS[r.kind] : <span className="muted">No change</span>}{r.why && <div className="muted">{r.why}</div>}</td>
                  <td>{side(r.before, from)}</td>
                  <td>{side(r.after, to)}</td>
                  <td>{open(r)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {items.length > limit && <button type="button" className="btn" style={{ marginTop: 10 }} onClick={() => setLimit(limit + STEP)}>Show {Math.min(STEP, items.length - limit)} more of {items.length - limit}</button>}
    </Panel>
  );
}
