import { useEffect, useMemo, useRef, useState } from 'react';
import type { ScreenProps } from '../App';
import { Compare } from '../components/health/Compare';
import { VerdictWord } from '../components/VerdictWord';
import { Page, PageHead, Panel } from '../components/ui';
import { blockedText, blockersOf } from '../../core/baselines';
import { checkAside } from '../../core/governed';
import { labelOf } from '../../core/commits';
import { type Health as Counted, type HealthItem, type HealthRow } from '../../core/health';
import { beginFix } from '../lib/fixLatencySession';
import { Go, navigate } from '../lib/router';
import { plural } from '../../core/routing';
import { healthNow } from '../../core/shared';
import { isVerdict, VERDICT, VERDICTS, type Verdict } from '../../core/verdict';
import { AnalysisNote, useAnalysis } from '../model/analysis';
import { useProject } from '../model/store';
import './health.css';
import { Editing } from '../components/readOnly/Editing';

/** Items of a list shown at once. */
const STEP = 100;

/** The item last followed to its editor, so that coming back finds it again. */
let left: { opening: object; row: string; verdict?: string; key: string; name: string } | undefined;

const cellName = (row: string, verdict?: string) => `${row}/${verdict ?? 'all'}`;
const element = (name: string) => [...document.querySelectorAll<HTMLElement>('[data-health]')].find((x) => x.dataset.health === name);

/** What has been checked in the whole project, and what stands behind each count. */
export function Health({ param, target }: ScreenProps) {
  const { project, saved, dirty, source, opening } = useProject();
  const { state, results } = useAnalysis();
  const health = useMemo(() => results && healthNow(results.project), [results]);
  const { governed } = source;
  const blockers = useMemo(() => results && blockersOf(results.project, saved, { recheck: checkAside(governed) }), [results, saved, !!governed?.check]);
  // What the server has against a release besides, in its own words.
  const unchecked = governed?.check?.says;

  const row = health?.rows.find((r) => r.id === param);
  const verdict = isVerdict(target?.verdict) ? target.verdict : undefined;

  // The list takes the focus when it opens, and its count gets it back when it closes.
  const shown = useRef<string | undefined>(undefined);
  const at = row && cellName(row.id, verdict);
  useEffect(() => {
    const before = shown.current;
    shown.current = at;
    if (at === before) return;
    const back = left && row && left.opening === opening && left.row === row.id && left.verdict === verdict ? left : undefined;
    // Come back to by the navigation, the row has the keyboard already.
    if (at && !document.activeElement?.closest('.health-list tr')) (back && element(`item:${back.key}`) || element('list'))?.focus();
    else if (before) (element(before) ?? element('counts'))?.focus();
  });

  const latest = project.history[0];
  return (
    <Page>
      <PageHead title="Health" lede="How much of the design has been verified. Each item is counted once, under the worst that is known of it.">
        <Go to="checks">Open Checks</Go>
      </PageHead>
      <AnalysisNote />
      <Panel title="This project">
        <div className="health-now">
          <div className="stat"><span className="label">Project</span><span className="value">{source.folder || 'Not saved in a folder'}</span></div>
          <div className="stat"><span className="label">Revision</span><span className="value">{latest ? labelOf(project.history, latest) : 'Nothing committed yet'}{dirty ? ', with unsaved edits' : ''}</span></div>
          <div className="stat"><span className="label">Results</span><span className="value">{state === 'current' ? 'Of the project as it is on screen' : state === 'pending' ? 'Being worked out' : 'Could not be worked out'}</span></div>
          {blockers && (
            <div className="stat">
              <span className="label">Release</span>
              <span className={`value ${blockers.length || unchecked ? 'error' : 'ok'}`}>{blockers.length ? blockedText(blockers) : unchecked || 'Nothing blocks it'}</span>
              <Go to="baselines">Open Baselines</Go>
            </div>
          )}
        </div>
      </Panel>
      {health && (
        <Panel title={<span data-health="counts" tabIndex={-1}>Counts</span>} note="Select a count to see what is in it">
          <HealthCounts health={health} old={state !== 'current'} open={at} />
          {health.unlimited > 0 && (
            <p className="callout" style={{ marginTop: 12 }}>
              {plural(health.unlimited, 'required delivery', 'required deliveries')} of signals {health.unlimited === 1 ? 'has' : 'have'} no end-to-end limit, so whether {health.unlimited === 1 ? 'it arrives' : 'they arrive'} in time is not judged.{' '}
              <Go to="health" param="latency" target={{ verdict: 'N/A' }}>Show them and set limits</Go>
            </p>
          )}
        </Panel>
      )}
      {results && <Compare project={results.project} />}
      {health && param && !row && <p role="status" className="callout warn">There is nothing on Health called {param}.</p>}
      {row && <ItemList key={at} row={row} verdict={verdict} opening={opening} />}
      <Panel title="What the words mean">
        <dl className="health-words">
          {VERDICTS.map((v) => <div key={v} style={{ display: 'contents' }}><dt><VerdictWord verdict={v} /></dt><dd className="secondary">{VERDICT[v].means}</dd></div>)}
        </dl>
        <p className="secondary" style={{ fontSize: 13, marginTop: 10 }}>Accepting a warning in Checks changes none of these. It says who decided to live with it.</p>
      </Panel>
    </Page>
  );
}

/** How many of each kind have which result. Each count leads to its list. */
export function HealthCounts({ health, old, open }: { health: Pick<Counted, 'rows'>; old?: boolean; open?: string }) {
  return (
    <div className="scroll-x">
      <table className={`t health-counts${old ? ' old' : ''}`} aria-label="Health">
        <thead><tr><th scope="col">What is counted</th>{VERDICTS.map((v) => <th key={v} scope="col"><VerdictWord verdict={v} /></th>)}<th scope="col">Total</th></tr></thead>
        <tbody>{health.rows.map((r) => <CountRow key={r.id} row={r} open={open} />)}</tbody>
      </table>
    </div>
  );
}

function CountRow({ row, open }: { row: HealthRow; open?: string }) {
  const total = row.items.length;
  const cell = (n: number, verdict?: Verdict) => {
    const name = cellName(row.id, verdict);
    if (!n) return <span className="muted">0</span>;
    return (
      <button
        type="button" className="btn count" data-health={name} aria-pressed={open === name} aria-label={`${row.label}: ${n} of ${total} ${row.unit}${verdict ? ` ${verdict}` : ''}`}
        onClick={() => navigate('health', row.id, verdict && { verdict })}
      >{n}</button>
    );
  };
  return (
    <tr>
      <th scope="row">{row.label}<div className="muted" style={{ fontSize: 12, fontWeight: 400 }}>{total ? `Counts ${row.unit}` : row.none}</div></th>
      {total ? VERDICTS.map((v) => <td key={v}><div className="health-label" aria-hidden="true"><VerdictWord verdict={v} /></div>{cell(row.counts[v], v)}</td>) : <td colSpan={VERDICTS.length} className="muted">Nothing to count, so nothing is verified</td>}
      {total > 0 ? <td><div className="health-label muted" aria-hidden="true">Total</div>{cell(total)}</td> : <td>{cell(0)}</td>}
    </tr>
  );
}

function ItemList({ row, verdict, opening }: { row: HealthRow; verdict?: Verdict; opening: object }) {
  const { project, source } = useProject();
  const resolve = (x: HealthItem) => beginFix(project, { opening, folder: source.folder }, { screen: 'health', param: row.id, ...(verdict ? { target: { verdict } } : {}) }, { ref: x.unresolved });
  const items = verdict ? row.items.filter((x) => x.verdict === verdict) : row.items;
  // As it was on arrival: following a link from here must not say anything about the item it leaves.
  const [from] = useState(() => (left?.opening === opening && left.row === row.id && left.verdict === verdict ? left : undefined));
  const [limit, setLimit] = useState(() => STEP * Math.max(1, Math.ceil((items.findIndex((x) => x.key === from?.key) + 1) / STEP)));
  const now = from && row.items.find((x) => x.key === from.key);
  const moved = from && (!now ? `${from.name} is no longer counted here.` : verdict && now.verdict !== verdict ? `${from.name} is now ${now.verdict}.` : undefined);
  const leave = (x: HealthItem) => { left = { opening, row: row.id, verdict, key: x.key, name: x.name }; };
  return (
    <Panel
      className="health-list"
      title={<span data-health="list" tabIndex={-1}>{row.label}{verdict && <>: <VerdictWord verdict={verdict} /></>}</span>}
      note={`${items.length} of ${row.items.length} ${row.unit}`}
      actions={<button type="button" className="btn" onClick={() => navigate('health')}>Close list</button>}
    >
      {moved && <p role="status" data-gone={now ? undefined : true} className="callout" style={{ marginBottom: 10 }}>{moved}</p>}
      {items.length === 0 ? <p className="muted">{row.items.length ? `None of them is ${verdict} now.` : row.none}</p> : (
        <div className="scroll-x">
          <table className="t" aria-label={`${row.label}${verdict ? `, ${verdict}` : ''}`} style={{ minWidth: 720 }}>
            <thead><tr><th scope="col" style={{ width: '22%' }}>Item</th>{!verdict && <th scope="col">Result</th>}<th scope="col" style={{ width: '40%' }}>Why</th><th scope="col">Evidence</th><th scope="col">Edit in</th></tr></thead>
            <tbody>
              {items.slice(0, limit).map((x) => (
                <tr key={x.key} data-place={`health ${x.key}`}>
                  <th scope="row">{x.name}{x.detail && <div className="muted" style={{ fontWeight: 400 }}>{x.detail}</div>}</th>
                  {!verdict && <td><VerdictWord verdict={x.verdict} /></td>}
                  <td>
                    <ul>
                      {x.reasons.map((r) => (
                        <li key={r.text}>
                          {r.verdict !== x.verdict && <><VerdictWord verdict={r.verdict} />: </>}{r.text}
                          {r.accepted && <div className="muted">Accepted with a reason. {r.accepted}</div>}
                        </li>
                      ))}
                    </ul>
                  </td>
                  <td>{x.evidence}</td>
                  <td onClickCapture={() => leave(x)}><Go to={x.link.screen} param={x.link.param} target={x.link.target} data-health={`item:${x.key}`} aria-label={`${x.link.label}: ${x.name}${x.detail ? `, ${x.detail}` : ''}`}>{x.link.label}</Go>{x.unresolved && <div style={{ marginTop: 6 }}><Editing><button type="button" className="btn" aria-label={`Resolve step by step: ${x.name}, ${x.detail}`} onClick={() => resolve(x)}>Resolve step by step</button></Editing></div>}</td>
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
