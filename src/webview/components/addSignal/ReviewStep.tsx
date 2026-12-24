import { draftPublishers } from '../../lib/addSignal';
import type { Draft } from '../../lib/addSignalFrames';
import { loadText, type Followup, type Review, type StepId } from '../../lib/addSignalReview';
import { kindLabel, shownOf, showValue } from '../../lib/changes';
import { signedFigure } from '../../lib/delayView';
import type { ReceiverDelay } from '../../lib/endToEndDelay';
import { frameAddress } from '../../lib/frames';
import { navigate } from '../../lib/router';
import { deviceById, list } from '../../lib/routing';
import { outcomeTone, STATUS_LABEL } from '../../lib/timing';
import type { Project } from '../../model/types';
import { KeyValue, Level, Panel } from '../ui';
import { Check } from './fields';

const ms = (n: number) => `${n.toFixed(2)} ms`;

/** The slowest delay, or what is known of it. Never a bare figure when a part is missing. */
const delayText = (r: ReceiverDelay) => (r.worstMs !== undefined ? ms(r.worstMs) : r.status === 'overloaded' ? 'No limit' : r.knownMs ? `At least ${ms(r.knownMs.worst)}` : 'Not known');
/** Without a limit the delay is all there is to compare. */
const resultText = (r: ReceiverDelay) => (r.limitMs === undefined ? delayText(r) : `${delayText(r)}, margin ${marginText(r)}`);
const marginText = (r: ReceiverDelay) => (r.limitMs === undefined ? 'No limit set' : r.marginMs !== undefined ? `${signedFigure(r.marginMs)} ms` : r.status === 'overloaded' ? 'No finite margin' : r.late ? `At least ${ms(-r.knownMarginMs!)} over` : 'Not known');
const parts = (r: ReceiverDelay): [string, string][] => [
  ['Specified delay', r.specifiedMs === undefined ? 'Not set' : ms(r.specifiedMs)], ['Wait for the bus', r.accessMs ? ms(r.accessMs.worst) : 'No limit'], ['Time on the bus', ms(r.frameMs)],
  ['Wait for the receiver to read', r.sampling.sampleMs ? ms(r.sampling.sampleMs.worst) : 'Read rate not set'], ['Sampling method', r.sampling.methodMs ? `${r.sampling.methodAtLeast ? 'At least ' : ''}${ms(r.sampling.methodMs.worst)}` : 'Not known'],
];

export function ReviewStep({ base, draft, review: r, accepted, onAccept, onStep }: { base: Project; draft: Draft; review: Review; accepted?: string; onAccept: (evidence: string | undefined) => void; onStep: (s: StepId) => void }) {
  const p = r.candidate;
  const frames = r.check.buses.flatMap((bus) => {
    const a = draft.assignments[bus];
    const b = p.buses.find((x) => x.name === bus);
    const f = p.realizations.find((x) => x.id === a?.realizationId)?.frames.find((x) => x.id === a?.frameId);
    return b && f ? [`${bus}, ${frameAddress(b, f) ?? 'no ID'} at ${f.rateHz} Hz`] : [];
  });
  const publishers = draftPublishers(base, draft);
  const errors = r.added.filter((x) => x.finding.level === 'Error' && !x.was);
  const judged = r.delays.flatMap((d) => (d.result ? [d.result] : []));
  return (
    <div className="as-body two">
      <div className="as-main">
        {r.blocking.length > 0 && (
          <div className="callout error" role="alert">
            <strong>This has to be mended before it can be applied</strong>
            <ul className="as-list">{r.blocking.map((x, i) => <li key={i}>{x.problem.text} <button type="button" className="sig-link" onClick={() => onStep(x.step)}>Go to step {x.step}</button></li>)}</ul>
          </div>
        )}
        <Panel title="Delay at each receiver" note={`${list(publishers)} ${publishers.length > 1 ? 'publish' : 'publishes'}. ${frames.join('; ')}`}>
          <div className="scroll-x">
            <table className="t" aria-label="Delay at each receiver" style={{ minWidth: 640 }}>
              <thead><tr><th scope="col">Receiver</th><th scope="col">Bus</th><th scope="col">Read rate</th><th scope="col">Slowest delay</th><th scope="col">Limit</th><th scope="col">Margin</th><th scope="col">Basis</th></tr></thead>
              <tbody>
                {r.delays.map(({ receiver, bus, result: x, why }) => {
                  const hz = deviceById(p, receiver)?.sampling?.rateHz;
                  return (
                    <tr key={receiver + bus}>
                      <th scope="row">{receiver}</th><td>{bus}</td><td>{hz === undefined ? <span className="warn">Not set</span> : `${hz} Hz`}</td>
                      {x ? <><td>{delayText(x)}</td><td>{x.limitMs === undefined ? 'Not set' : `${x.limitMs} ms`}</td><td><span className={outcomeTone(x)}>{marginText(x)}</span></td><td>{STATUS_LABEL[x.status]}{x.missing.length > 0 && <div className="muted">{x.missing.join(' ')}</div>}</td></>
                        : <td colSpan={4} className="warn">Not judged. {why}</td>}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {judged.length > 0 && (
            <details className="as-gap">
              <summary>How the delay adds up</summary>
              {judged.map((x) => <div key={x.receiver + x.path.bus.name} className="as-gap"><h3>{x.receiver} on {x.path.bus.name}</h3><KeyValue rows={parts(x)} /></div>)}
            </details>
          )}
          <p className="as-hint as-gap">Processing time and jitter are left out unless the data states them. An estimate is not a proof.</p>
        </Panel>
        <Panel title="Findings" note="The project as it would be, against the working copy now">
          <Findings title="New" none="No new findings." items={r.added.filter((x) => !x.was)} onStep={onStep} />
          {r.added.some((x) => x.was) && <Findings title="Already there, now for another reason" items={r.added.filter((x) => x.was)} onStep={onStep} />}
          {r.unassessed.length > 0 && <><h3 className="as-gap">Newly not judged</h3><ul className="as-list">{r.unassessed.map((u) => <li key={u.item + u.text}>{u.item}: {u.text}</li>)}</ul></>}
          {r.resolved.length > 0 && <><h3 className="as-gap">Resolved</h3><ul className="as-list">{r.resolved.map((f) => <li key={f.id}>{f.item}: {f.text}</li>)}</ul></>}
          <p className="as-hint as-gap">{r.existing} {r.existing === 1 ? 'finding was' : 'findings were'} there before and {r.existing === 1 ? 'is' : 'are'} not changed by this.</p>
          {errors.length > 0 && r.evidence && (
            <div className="callout error as-gap"><Check field="errors" checked={accepted === r.evidence} onChange={(on) => onAccept(on ? r.evidence : undefined)}>Apply with {errors.length === 1 ? 'this error' : `these ${errors.length} errors`} open. {errors.length === 1 ? 'It stays' : 'They stay'} in Checks and still {errors.length === 1 ? 'counts' : 'count'} against a release.</Check></div>
          )}
        </Panel>
        {r.affected.length > 0 && (
          <Panel title="Other signals affected" note="Slowest delay and margin, before and after">
            <div className="scroll-x">
              <table className="t" aria-label="Other signals affected" style={{ minWidth: 560 }}>
                <thead><tr><th scope="col">Path</th><th scope="col">Before</th><th scope="col">After</th><th scope="col">Basis after</th></tr></thead>
                <tbody>{r.affected.map((x) => <tr key={x.key}><th scope="row">{x.label}</th><td>{x.before ? resultText(x.before) : 'Not delivered'}</td><td>{x.after ? <span className={outcomeTone(x.after)}>{resultText(x.after)}</span> : <span className="error">No longer delivered</span>}</td><td>{x.after ? STATUS_LABEL[x.after.status] : ''}</td></tr>)}</tbody>
              </table>
            </div>
          </Panel>
        )}
      </div>
      <aside className="as-side" aria-label="About the change">
        <Panel title="Proposed edits" note={`${r.items.length}`}>
          <ul className="as-list" style={{ paddingLeft: 0, listStyle: 'none' }}>
            {r.items.map((i) => (
              <li key={i.key} style={{ marginBottom: 6 }}>
                <details>
                  <summary>{kindLabel(i.collection)} {i.kind}: {i.name}</summary>
                  {i.kind === 'modified' ? <ul className="as-list">{i.changes.map((c) => [c.path.join('/'), shownOf(c)] as const).map(([key, c]) => <li key={key} style={{ overflowWrap: 'anywhere' }}><span className="mono">{c.path.slice(2).join(' › ')}</span>: {c.before === undefined ? 'not set' : showValue(c.before)} becomes {c.after === undefined ? 'not set' : showValue(c.after)}</li>)}</ul> : <p className="mono muted" style={{ marginTop: 4 }}>{i.label}</p>}
                </details>
              </li>
            ))}
          </ul>
        </Panel>
        <Panel title="Bus load" note="All traffic on the bus">
          <KeyValue rows={r.loads.map((l) => [l.bus, <span className={l.limit !== undefined && l.after > l.limit ? 'error' : undefined}>{loadText(l.before)} to {loadText(l.after)}{l.limit === undefined ? ', no limit set, not judged' : `, limit ${l.limit}%${l.after > l.limit ? ', over' : ''}`}</span>])} />
        </Panel>
        <Panel title="Still to do">
          <p style={{ fontSize: 13 }}>{r.unmapped.length ? `${list(r.unmapped)} ${r.unmapped.length === 1 ? 'has' : 'have'} no software variable for this signal. No name is made up here.` : 'Every LRU has a software variable for this signal.'}</p>
        </Panel>
        <Panel title="One edit">
          <p style={{ fontSize: 13 }}>Applying changes the working copy in a single step, and Undo takes all of it back. It does not save, commit or release anything.</p>
        </Panel>
      </aside>
    </div>
  );
}

function Findings({ title, none, items, onStep }: { title: string; none?: string; items: Followup[]; onStep: (s: StepId) => void }) {
  if (!items.length) return none ? <p style={{ fontSize: 13 }}>{none}</p> : null;
  return (
    <>
      <h3 className="as-gap">{title}</h3>
      <ul className="as-list" style={{ paddingLeft: 0, listStyle: 'none' }}>
        {items.map(({ finding: f, step, target }) => (
          <li key={f.id} style={{ marginBottom: 8 }}>
            <Level level={f.level} /> <strong>{f.item}</strong>: {f.text}{' '}
            {step && <button type="button" className="sig-link" aria-label={`Mend in step ${step}: ${f.item}`} onClick={() => onStep(step)}>Mend in step {step}</button>}
            {target && <>{step ? ' or ' : ''}<button type="button" className="sig-link" onClick={() => navigate(target.screen, target.param, target.target)}>{step ? 'open' : 'Open'} {target.label} in the project</button></>}
          </li>
        ))}
      </ul>
    </>
  );
}
