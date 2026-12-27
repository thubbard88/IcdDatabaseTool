import type { ReactNode } from 'react';
import type { Problem } from '../../lib/addSignal';
import { defineBusFor } from '../../lib/addBusSession';
import { busWanted, type ReceiverRoute, type RouteCheck, type RouteResult, type SetupTarget } from '../../lib/addSignalRoutes';
import { portLabel } from '../../../core/ports';
import { deviceById, list } from '../../../core/routing';
import { useProject } from '../../model/store';
import type { Project } from '../../../core/model/types';
import { StepByStep } from '../addLru/StepByStep';
import { controlId, problemOf } from '../guided/fields';
import { Panel } from '../ui';

const TONE: Record<RouteResult, string> = { Compatible: 'ok', 'Definition missing': 'warn', 'Wiring missing': 'warn', Incompatible: 'error' };
/** The same pair as on the catalogues: only what is needed here, or a complete record. */
const QUICK_BUS = 'Quick add a bus: only what this route needs';
const actionText = (t: SetupTarget, known: boolean) => (t.screen === 'lru' ? (known ? `Open the ports of ${t.device}` : `Quick add ${t.device}: only what this route needs`) : t.screen === 'connect' ? 'Choose a connection' : t.bus ? `Complete ${t.bus}` : QUICK_BUS);

interface Props {
  publisher: string;
  check: RouteCheck;
  hardware: Project;
  problems: Problem[];
  /** Key of the workflow whose draft this is, for what it asks other workflows to make. */
  caller: string;
  onChoose: (receiver: string, buses: string[]) => void;
  onSetup: (t: SetupTarget) => void;
  /** Something more to do about a receiver that cannot be reached. */
  children?: (r: ReceiverRoute) => ReactNode;
}

/** Each receiver with the buses and ports that reach it, or why none does and what would mend that. */
export function RoutesPanel({ publisher, check, hardware, problems, caller, onChoose, onSetup, children }: Props) {
  const { project, opening, source } = useProject();
  const choose = (r: ReceiverRoute, bus: string, on: boolean) => onChoose(r.receiver, on ? [...new Set([...r.chosen, bus])] : r.chosen.filter((b) => b !== bus));
  const open = check.routes.filter((r) => r.result !== 'Compatible').length;
  const barred = check.routes.filter((r) => r.barred !== undefined).length;
  const note = [open ? `${check.routes.length - open} of ${check.routes.length} compatible` : barred ? 'Every route is compatible' : 'All compatible, nothing to set up', ...(barred ? [`${barred} cannot be ${barred === 1 ? 'a receiver' : 'receivers'}`] : [])].join(', ');
  return (
    <Panel title={`From ${publisher} to each receiver`} note={note}>
      {check.routes.map((r) => {
        const errors = r.result === 'Compatible' ? problemOf(problems, `route-${r.receiver}`) : [];
        return (
          <section key={r.receiver} className="as-route" aria-label={`Route to ${r.receiver}`} id={controlId(`route-${r.receiver}`)} tabIndex={-1}>
            <div className="as-route-head"><h3>{publisher} to {r.receiver}</h3><span className={`badge ${TONE[r.result]}`}>{r.result}</span>{r.barred !== undefined && <span className="badge error">Cannot be a receiver</span>}</div>
            {r.barred !== undefined && <p className="as-error">{r.barred} The rest can go on. {r.receiver} is then left out.</p>}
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
                {r.setup && <button type="button" className="btn" onClick={() => onSetup(r.setup!)}>{actionText(r.setup, r.setup.screen !== 'lru' || !!deviceById(hardware, r.setup.device))}</button>}
                {r.setup?.screen === 'lru' && !deviceById(hardware, r.setup.device) && <StepByStep name={r.setup.device} caller={caller} />}
                {(r.result === 'Incompatible' || (r.setup?.screen === 'bus' && !r.setup.bus)) && <button type="button" className="btn" onClick={() => defineBusFor(caller, r.receiver, project, { opening, folder: source.folder }, busWanted(check, r.receiver))}>Add a bus</button>}
                {r.result === 'Incompatible' && <>
                  <button type="button" className="btn" onClick={() => onSetup({ screen: 'lru', device: publisher })}>Review ports of {publisher}</button>
                  <button type="button" className="btn" onClick={() => onSetup({ screen: 'lru', device: r.receiver })}>Review ports of {r.receiver}</button>
                  <button type="button" className="btn" onClick={() => onSetup({ screen: 'bus', receiver: r.receiver })}>{QUICK_BUS}</button>
                </>}
              </div>
            )}
            {deviceById(hardware, r.receiver) && !deviceById(hardware, r.receiver)!.sampling?.rateHz && r.setup?.screen !== 'lru' && (
              <div className="row">
                <span className="secondary">How often {r.receiver} reads its inputs is not set, so the delay to it stays open.</span>
                <button type="button" className="btn" onClick={() => onSetup({ screen: 'lru', device: r.receiver })}>Set the read rate of {r.receiver}</button>
              </div>
            )}
            {children?.(r)}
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
  );
}
