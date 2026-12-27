import { draftPublishers } from '../../lib/addSignal';
import type { Draft } from '../../lib/addSignalFrames';
import { loadText, type Review, type StepId } from '../../lib/addSignalReview';
import { signedFigure } from '../../../core/delayView';
import type { ReceiverDelay } from '../../../core/endToEndDelay';
import { frameAddress } from '../../../core/frames';
import { deviceById, list } from '../../../core/routing';
import { outcomeTone, STATUS_LABEL } from '../../../core/timing';
import type { Project } from '../../../core/model/types';
import { EditsPanel, FindingsPanel, OneEdit } from '../guided/ReviewParts';
import { KeyValue, Panel } from '../ui';

const ms = (n: number) => `${n.toFixed(2)} ms`;

/** The slowest delay, or what is known of it. Never a bare figure when a part is missing. */
const delayText = (r: ReceiverDelay) => (r.worstMs !== undefined ? ms(r.worstMs) : r.status === 'overloaded' ? 'No limit' : r.knownMs ? `At least ${ms(r.knownMs.worst)}` : 'Not known');
/** Without a limit the delay is all there is to compare. */
const resultText = (r: ReceiverDelay) => (r.limitMs === undefined ? delayText(r) : `${delayText(r)}, margin ${marginText(r)}`);
const marginText = (r: ReceiverDelay) => (r.limitMs === undefined ? 'No limit set' : r.marginMs !== undefined ? `${signedFigure(r.marginMs)} ms` : r.status === 'overloaded' ? 'No finite margin' : r.late ? `At least ${ms(-r.knownMarginMs!)} over` : 'Not known');
const parts = (r: ReceiverDelay): [string, string][] => [
  ['Specified delay', r.specifiedMs === undefined ? 'Not set' : ms(r.specifiedMs)], ['Wait for the bus', r.accessMs ? ms(r.accessMs.worst) : 'No limit'], ['Transmission Time', ms(r.frameMs)],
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
  const judged = r.delays.flatMap((d) => (d.result ? [d.result] : []));
  return (
    <div className="as-body two">
      <div className="as-main">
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
        <FindingsPanel review={r} accepted={accepted} onAccept={onAccept} onStep={onStep} />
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
        <EditsPanel of={r} />
        <Panel title="Bus load" note="All traffic on the bus">
          <KeyValue rows={r.loads.map((l) => [l.bus, <span className={l.limit !== undefined && l.after > l.limit ? 'error' : undefined}>{loadText(l.before)} to {loadText(l.after)}{l.limit === undefined ? ', no limit set, not judged' : `, limit ${l.limit}%${l.after > l.limit ? ', over' : ''}`}</span>])} />
        </Panel>
        <Panel title="Still to do">
          <p style={{ fontSize: 13 }}>{r.unmapped.length ? `${list(r.unmapped)} ${r.unmapped.length === 1 ? 'has' : 'have'} no software variable for this signal. No name is made up here.` : 'Every LRU has a software variable for this signal.'}</p>
        </Panel>
        <OneEdit />
      </aside>
    </div>
  );
}
