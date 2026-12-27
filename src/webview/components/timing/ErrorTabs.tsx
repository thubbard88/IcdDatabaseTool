import { frameRows } from '../../../core/delivered';
import { errorBasis, errorSteps, errorText } from '../../../core/delayModel';
import type { ReceiverDelay } from '../../../core/endToEndDelay';
import { offsetText, scaleText } from '../../../core/fieldDetails';
import { placeOf } from '../../../core/frames';
import { isNumeric } from '../../../core/newSignal';
import { Go } from '../../lib/router';
import type { Target } from '../../../core/places';
import { NoError } from '../DelayTable';
import { Panel } from '../ui';
import { SamplingMethods } from './SamplingMethods';
import { Steps } from './Steps';

/** Both errors are in the value. A delay is in ms and has a tab of its own. */
const unitNote = (unit: string | undefined) => `An error in the value${unit ? `, in ${unit}` : ''}. It is not a delay and is not part of the latency budget.`;

/** How far the value is off because the receiver sees it only at certain moments. */
export function SamplingTab({ result: r }: { result: ReceiverDelay }) {
  const { signal } = r.path;
  const basis = errorBasis(r);
  return (
    <>
      <Panel title="Sampling error">
        <p className="secondary tl-note" style={{ marginBottom: 10 }}>{unitNote(signal.unit)}</p>
        <Steps title="Value error from sampling" steps={basis ? errorSteps(r) : []}>
          <p className="tl-note secondary" data-place="error">{basis ? errorText(basis) : <NoError gap={r.errorGap} signal={signal.id} />}</p>
        </Steps>
      </Panel>
      <SamplingMethods />
    </>
  );
}

const TONE = { meets: 'ok', fails: 'error', unknown: 'secondary' } as const;

/** How far the value is off because it is sent as a whole number of steps. */
export function QuantizationTab({ result: r, target }: { result: ReceiverDelay; target: Target }) {
  const { signal, message, frame } = r.path;
  const code = placeOf(frame.layout, signal.id)?.code;
  const rows = frameRows(signal, frame).filter((x) => x.key !== 'rate');
  const of = (key: string) => rows.find((x) => x.key === key);
  const [step, error] = [of('resolution')?.sent, of('error')?.sent];
  return (
    <Panel title="Quantization error">
      <div className="tl-lab">
        {!isNumeric(signal.type) ? <p className="tl-note">{signal.name} is not a number, so it has no rounding error.</p> : (
          <>
            <p className="secondary tl-note">{unitNote(signal.unit)}</p>
            {error ? <p><strong className="mono">{error}</strong> at most, half of one step of {step}</p>
              : <p className="callout warn tl-note" data-place="layout">Not known. {rows.find((x) => x.sent === undefined)?.text} <Go to="messages" param={message.id} target={target}>Open the frame</Go></p>}
          </>
        )}
        <table className="t">
          <caption className="sr-only">What the encoding of {signal.name} delivers</caption>
          <thead><tr><th scope="col">Encoding</th><th scope="col">Delivered</th><th scope="col">Against the need</th></tr></thead>
          <tbody>
            {code && <tr><th scope="row">Scale</th><td className="mono">{scaleText(code, signal)}</td><td /></tr>}
            {code && <tr><th scope="row">Offset</th><td className="mono">{offsetText(code, signal)}</td><td /></tr>}
            {rows.map((x) => <tr key={x.key}><th scope="row">{x.label}</th><td className="mono">{x.sent ?? <span className="warn">Not known</span>}</td><td className={TONE[x.verdict]}>{x.text}</td></tr>)}
          </tbody>
        </table>
        {error && <p className="tl-note" data-place="layout"><Go to="messages" param={message.id} target={target}>Edit the encoding in the frame</Go></p>}
      </div>
    </Panel>
  );
}
