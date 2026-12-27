import { isCarried, mappingText, type MessageDraft, type MessageReview, type StepId } from '../../lib/addMessage';
import { frameAddress } from '../../../core/frames';
import { usage } from '../../../core/layout';
import { busByName, list, signalById } from '../../../core/routing';
import { DELIVERY_VERDICT, worstVerdict } from '../../../core/verdict';
import { LoadsPanel, PathsPanel } from '../changeRate/DesignComparison';
import { EditsPanel, FindingsPanel, OneEdit } from '../guided/ReviewParts';
import { Panel } from '../ui';
import { VerdictWord } from '../VerdictWord';

const HEADER = { included: 'Included', draft: 'Included as a draft', omitted: 'Left out', blocked: 'Blocked' };

export function ReviewStep({ draft, review: r, accepted, onAccept, onStep }: { draft: MessageDraft; review: MessageReview; accepted?: string; onAccept: (evidence: string | undefined) => void; onStep: (s: StepId) => void }) {
  const { mapping, impact } = r;
  const receivers = [...new Set(mapping.deliveries.map((x) => x.receiver))].map((receiver) => {
    const all = mapping.deliveries.filter((x) => x.receiver === receiver);
    const lost = all.filter((x) => !isCarried(x));
    const buses = [...new Set(all.flatMap((x) => x.routes.map((y) => y.bus.name)))];
    return { receiver, all, lost, buses, verdict: worstVerdict(all.map((x) => DELIVERY_VERDICT[x.state])), reasons: [...new Set(all.flatMap((x) => x.reasons))] };
  });
  return (
    <div className="as-body two">
      <div className="as-main">
        <Panel title="What arrives" note={`${mapping.carried} of ${mapping.deliveries.length} deliveries carried`}>
          <p className={`callout ${mapping.state === 'complete' ? '' : 'warn'}`} role="status">
            <strong>{mappingText(mapping)}.</strong> {mapping.state === 'complete' ? 'A frame brings every signal to every receiver. Whether it arrives in time is judged on its own.'
              : mapping.state === 'partial' ? 'Some signals do not reach every receiver. It can be applied like this, and Checks keeps saying what is missing.'
              : 'No frame brings a signal to a receiver yet. Applied like this, the message has signals and roles only.'}
          </p>
          <div className="scroll-x as-gap">
            <table className="t" aria-label="What arrives" style={{ minWidth: 560 }}>
              <thead><tr><th scope="col">Receiver</th><th scope="col">Bus</th><th scope="col">Signals carried</th><th scope="col">End-to-end limits</th></tr></thead>
              <tbody>
                {receivers.map((x) => (
                  <tr key={x.receiver}>
                    <th scope="row">{x.receiver}</th><td>{list(x.buses) || <span className="error">No route</span>}</td>
                    <td>{x.all.length - x.lost.length} of {x.all.length}{x.lost.length > 0 && <div className="error">Not carried: {list(x.lost.map((y) => y.signal.name))}. <button type="button" className="sig-link" aria-label={`Go to step ${x.buses.length ? 3 : 2} for ${x.receiver}`} onClick={() => onStep(x.buses.length ? 3 : 2)}>Go to step {x.buses.length ? 3 : 2}</button></div>}</td>
                    <td><VerdictWord verdict={x.verdict} />{x.verdict === 'N/A' && <div className="muted">No limit is set</div>}{x.reasons.length > 0 && <div className="muted">{x.reasons.join('. ')}</div>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
        {r.frames.length > 0 && (
          <Panel title="Frames" note="Payload left, and whether the header has them">
            <div className="scroll-x">
              <table className="t" aria-label="Frames" style={{ minWidth: 640 }}>
                <thead><tr><th scope="col">Frame</th><th scope="col">Frame ID</th><th scope="col">Rate</th><th scope="col">Signals</th><th scope="col">Payload left</th><th scope="col">Header</th></tr></thead>
                <tbody>
                  {r.frames.map((f) => {
                    const l = f.frame?.layout;
                    const { header: h } = f;
                    return (
                      <tr key={f.plan.id}>
                        <th scope="row">{f.bus}<div className="mono muted">{f.plan.id}</div></th><td>{(f.frame && frameAddress(busByName(r.candidate, f.bus), f.frame)) ?? <span className="warn">Not set</span>}</td><td>{f.plan.rateHz} Hz</td>
                        <td>{list([...f.fields.keys()].map((id) => signalById(r.candidate, id)?.name ?? id))}</td><td>{l && `${usage(l).spare} of ${l.total} ${l.unit}s`}</td>
                        <td>{h ? <span className={h.state === 'included' ? 'ok' : h.state === 'blocked' ? 'error' : 'warn'}>{HEADER[h.state]}</span> : ''}{h?.notes.map((n) => <div key={n} className="muted">{n}</div>)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Panel>
        )}
        {(impact.blocking.length > 0 || impact.cautions.length > 0) && <div className="callout warn"><strong>Worth knowing about load and delay</strong><ul className="as-list">{[...impact.blocking, ...impact.cautions].map((x) => <li key={x}>{x}</li>)}</ul></div>}
        {r.frames.length > 0 && <><LoadsPanel impact={impact} /><PathsPanel impact={impact} /></>}
        <FindingsPanel review={r} accepted={accepted} onAccept={onAccept} onStep={onStep} />
      </div>
      <aside className="as-side" aria-label="About the change">
        <EditsPanel of={r} />
        {draft.later.length > 0 && mapping.state !== 'complete' && <Panel title="Still to do"><p style={{ fontSize: 13 }}>{list(receivers.filter((x) => x.lost.length).map((x) => x.receiver))} still {receivers.filter((x) => x.lost.length).length === 1 ? 'needs' : 'need'} a route or a frame. Messages and Checks show what is missing.</p></Panel>}
        <OneEdit />
      </aside>
    </div>
  );
}
