import { asSignalDraft, stagedIn, takeBack } from '../../lib/addMessage';
import { messageGuide } from '../../lib/addMessageSession';
import { provisional, provisionalProblem } from '../../lib/addSignal';
import { RESULT_MEANING, type RouteCheck, type RouteResult, type SetupTarget } from '../../lib/addSignalRoutes';
import { deviceById, list } from '../../lib/routing';
import { StepByStep } from '../addLru/StepByStep';
import { Provisional } from '../addSignal/MessageStep';
import { RoutesPanel } from '../addSignal/RoutesPanel';
import { Check, controlId, Pick, problemOf } from '../guided/fields';
import { StagedPanel } from '../guided/StagedPanel';
import { Panel } from '../ui';
import type { StepProps } from './AddMessage';

export function RouteStep({ base, draft, edit, problems, check, onSetup }: StepProps & { check: RouteCheck; onSetup: (t: SetupTarget) => void }) {
  const { key } = messageGuide.rules;
  const hardware = stagedIn(base, draft);
  const logical = asSignalDraft(draft, draft.signals[0] ?? '');
  const missing = provisional(hardware, logical);
  const lrus = [...hardware.devices.map((d) => d.id), ...missing];
  const { publisher, receivers } = draft;
  const note = (id: string) => (missing.includes(id) ? 'not in the project yet' : !deviceById(base, id) ? 'defined in this draft' : '');
  return (
    <div className="as-body two">
      <div className="as-main">
        <Panel title="Publisher and receivers" note="Every receiver gets the whole message">
          <div className="as-form">
            <Pick field="publisher" label="Publisher" value={publisher} problems={problems} onChange={(id) => edit((d) => ({ ...d, publisher: id, receivers: d.receivers.filter((x) => x !== id) }))}>
              <option value="">{lrus.length ? 'Choose an LRU' : 'None yet, name one below'}</option>
              {lrus.map((id) => <option key={id} value={id}>{[id, note(id)].filter(Boolean).join(', ')}</option>)}
            </Pick>
          </div>
          <fieldset className="as-gap" id={controlId('receivers')} tabIndex={-1}>
            <legend>LRUs that receive it</legend>
            <div className="as-picks">
              {lrus.filter((id) => id !== publisher).map((id) => (
                <label key={id} className="as-check">
                  <input type="checkbox" checked={receivers.includes(id)} onChange={(e) => edit((d) => ({ ...d, receivers: e.target.checked ? [...d.receivers, id] : d.receivers.filter((x) => x !== id) }))} />
                  <span>{id}{note(id) && <span className={missing.includes(id) ? 'warn' : 'muted'}> {note(id)}</span>}</span>
                </label>
              ))}
            </div>
            {!lrus.some((id) => id !== publisher) && <p className="muted">None to choose yet. Name one below.</p>}
            {problemOf(problems, 'receivers').map((x) => <p key={x} className="as-error">{x}</p>)}
          </fieldset>
          {missing.length > 0 && (
            <div className="as-gap" style={{ fontSize: 13 }}>
              <p>{list(missing)} {missing.length === 1 ? 'has' : 'have'} no hardware yet.</p>
              <div className="row" style={{ marginTop: 6 }}>{missing.map((id) => <StepByStep key={id} name={id} caller={key} />)}</div>
            </div>
          )}
          <Provisional canPublish none={!lrus.length} later="next, in this step" problem={(id) => provisionalProblem(hardware, logical, id)} onAdd={(id, role) => edit((d) => (role === 'P' ? { ...d, publisher: id } : { ...d, receivers: [...d.receivers, id] }))} />
        </Panel>
        {publisher && check.routes.length > 0 && (
          <RoutesPanel publisher={publisher} check={check} hardware={hardware} problems={problems} caller={key} onChoose={(receiver, buses) => edit((d) => ({ ...d, routes: { ...d.routes, [receiver]: buses } }))} onSetup={onSetup}>
            {(r) => !r.chosen.length && deviceById(hardware, r.receiver) && (
              <Check field={`later-${r.receiver}`} checked={draft.later.includes(r.receiver)} onChange={(on) => edit((d) => ({ ...d, later: on ? [...d.later, r.receiver] : d.later.filter((x) => x !== r.receiver) }))}>
                Leave {r.receiver} without a route for now. It is a receiver of the message, but nothing arrives, and Checks says so.
              </Check>
            )}
          </RoutesPanel>
        )}
      </div>
      <aside className="as-side" aria-label="About the route">
        <StagedPanel hardware={hardware} staged={draft.staged} problems={check.staged} onRemove={(i) => edit((d) => takeBack(base, d, i))} />
        <Panel title="What the results mean">
          <dl className="kv">{(Object.keys(RESULT_MEANING) as RouteResult[]).map((k) => <div key={k} style={{ display: 'block' }}><dt>{k}</dt><dd style={{ textAlign: 'left' }}>{RESULT_MEANING[k]}</dd></div>)}</dl>
          <p className="as-hint as-gap">A compatible route delivers nothing yet. A signal is delivered once it has a place in a frame, in step 3.</p>
        </Panel>
      </aside>
    </div>
  );
}
