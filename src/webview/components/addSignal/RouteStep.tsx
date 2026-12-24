import { draftPublishers } from '../../lib/addSignal';
import { RESULT_MEANING, type ReceiverRoute, type RouteCheck, type RouteResult, type SetupTarget } from '../../lib/addSignalRoutes';
import { editText, unstage, withStaged } from '../../lib/guided/hardware';
import { portLabel } from '../../lib/ports';
import { deviceById, list } from '../../lib/routing';
import { StepByStep } from '../addLru/StepByStep';
import { Panel } from '../ui';
import { controlId, problemOf } from '../guided/fields';
import type { StepProps } from './SignalStep';

const TONE: Record<RouteResult, string> = { Compatible: 'ok', 'Definition missing': 'warn', 'Wiring missing': 'warn', Incompatible: 'error' };
const actionText = (t: SetupTarget) => (t.screen === 'lru' ? `Define ${t.device}` : t.screen === 'connect' ? 'Choose a connection' : t.bus ? `Complete ${t.bus}` : 'Define a bus');

export function RouteStep({ base, draft, edit, problems, check, onSetup }: StepProps & { check: RouteCheck; onSetup: (t: SetupTarget) => void }) {
  const publisher = list(draftPublishers(base, draft));
  const choose = (r: ReceiverRoute, bus: string, on: boolean) =>
    edit((d) => ({ ...d, routes: { ...d.routes, [r.receiver]: on ? [...new Set([...r.chosen, bus])] : r.chosen.filter((b) => b !== bus) } }));
  const hardware = withStaged(base, draft.staged).project;
  const open = check.routes.filter((r) => r.result !== 'Compatible').length;
  return (
    <div className="as-body two">
      <div className="as-main">
        <Panel title={`From ${publisher} to each receiver`} note={open ? `${check.routes.length - open} of ${check.routes.length} compatible` : 'All compatible, nothing to set up'}>
          {check.routes.map((r) => {
            const errors = r.result === 'Compatible' ? problemOf(problems, `route-${r.receiver}`) : [];
            return (
              <section key={r.receiver} className="as-route" aria-label={`Route to ${r.receiver}`} id={controlId(`route-${r.receiver}`)} tabIndex={-1}>
                <div className="as-route-head"><h3>{publisher} to {r.receiver}</h3><span className={`badge ${TONE[r.result]}`}>{r.result}</span></div>
                {r.options.length > 0 && (
                  <fieldset>
                    <legend>Send it on</legend>
                    {r.options.map((o) => (
                      <label key={o.bus} className="as-check">
                        <input type="checkbox" checked={r.chosen.includes(o.bus)} onChange={(e) => choose(r, o.bus, e.target.checked)} />
                        <span><strong>{o.bus}</strong>: {portLabel(o.from)} to {portLabel(o.to)}{o.carries && <span className="muted">, carries this message already</span>}</span>
                      </label>
                    ))}
                  </fieldset>
                )}
                {r.reasons.length > 0 && <ul className="as-list">{r.reasons.map((x) => <li key={x}>{x}</li>)}</ul>}
                {errors.length > 0 && <p className="as-error">{errors.join(' ')}</p>}
                {r.chosen.length > 1 && <p className="muted">It is sent on {list(r.chosen)}. Whether those paths are independent of each other is not checked.</p>}
                {r.result !== 'Compatible' && (
                  <div className="row">
                    {r.setup && <button type="button" className="btn primary" onClick={() => onSetup(r.setup!)}>{actionText(r.setup)}</button>}
                    {r.setup?.screen === 'lru' && !deviceById(hardware, r.setup.device) && <StepByStep name={r.setup.device} />}
                    {r.result === 'Incompatible' && <>
                      <button type="button" className="btn" onClick={() => onSetup({ screen: 'lru', device: publisher })}>Review ports of {publisher}</button>
                      <button type="button" className="btn" onClick={() => onSetup({ screen: 'lru', device: r.receiver })}>Review ports of {r.receiver}</button>
                      <button type="button" className="btn" onClick={() => onSetup({ screen: 'bus', receiver: r.receiver })}>Define another bus</button>
                    </>}
                  </div>
                )}
                {r.rejected.length > 0 && (
                  <details>
                    <summary>Options that were ruled out</summary>
                    <ul className="as-list">{r.rejected.map((x) => <li key={x.option + x.reason}><strong>{x.option}</strong>: {x.reason}</li>)}</ul>
                  </details>
                )}
              </section>
            );
          })}
        </Panel>
      </div>
      <aside className="as-side" aria-label="About the physical check">
        <Panel title="Staged definitions" note="Part of this draft only">
          {draft.staged.length === 0 ? <p className="muted" style={{ fontSize: 13 }}>None. The hardware in the project is used as it is.</p> : (
            <ul className="as-list">
              {draft.staged.map((e, i) => {
                const why = check.staged.find((x) => x.index === i)?.text;
                return (
                  <li key={i} id={controlId(`staged-${i}`)} tabIndex={-1} style={{ marginBottom: 8 }}>
                    {editText(hardware, e)}. <button type="button" className="sig-link" aria-label={`Take back: ${editText(hardware, e)}`} onClick={() => edit((d) => ({ ...d, staged: unstage(base, d.staged, i) }))}>Take back</button>
                    {why && <p className="as-error">{why}</p>}
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
        <Panel title="What the results mean">
          <dl className="kv">{(Object.keys(RESULT_MEANING) as RouteResult[]).map((k) => <div key={k} style={{ display: 'block' }}><dt>{k}</dt><dd style={{ textAlign: 'left' }}>{RESULT_MEANING[k]}</dd></div>)}</dl>
          <p className="as-hint as-gap">A compatible route delivers nothing yet. The signal is delivered once it has a field in step 4.</p>
        </Panel>
      </aside>
    </div>
  );
}
