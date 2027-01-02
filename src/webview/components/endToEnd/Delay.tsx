import { columnOf } from '../../../core/analogDelay';
import { delaySteps, partOf, plain, type DelayPart, type PartValue } from '../../../core/delayModel';
import { isAnalog, onBus, onSampling, onSignal, type Choice, type Link } from '../../../core/endToEndPath';
import { softwareNote } from '../../../core/endToEndBlocks';
import { delayText, marginText } from '../../../core/timing';
import type { Project } from '../../../core/model/types';
import { DelayOutcome, Status } from '../timing/Status';
import { Mend } from './Mend';

interface Row { label: string; slowest: string; nominal: string; how: string; link?: Link }

const ms = (n: number | undefined) => (n === undefined ? 'Not known' : `${plain(n)} ms`);
const figures = (v: PartValue) => ('none' in v ? { slowest: v.none, nominal: v.none } : { slowest: `${v.atLeast ? 'At least ' : ''}${ms(v.worst)}`, nominal: ms(v.nominal) });

/** The terms of the delay with the figures and the worked text of Timing. */
function rowsOf(p: Project, c: Choice): Row[] {
  const r = c.route!.result!;
  const receiver = c.receiver!;
  if (isAnalog(r)) {
    return r.terms.map((t) => ({
      label: `${t.label}, ${t.device}`, slowest: ms(t.ms?.worst), nominal: ms(t.ms?.nominal), how: t.missing ?? t.note ?? 'Stated for the hardware',
      link: columnOf(t.key) === 'specified' ? onSignal(c, 'latencyMs') : t.key === 'read' || t.key === 'method' ? onSampling(p, receiver) : onBus(c),
    }));
  }
  const steps = delaySteps(r);
  const parts: [DelayPart, Link][] = [['specified', onSignal(c, 'latencyMs')], ['access', onBus(c)], ['frame', onBus(c)], ['receive', onSampling(p, receiver)], ['method', onSampling(p, receiver)]];
  // delaySteps gives these five first, in this order.
  return parts.map(([part, link], i) => ({ label: steps[i][0], ...figures(partOf(r, part)), how: steps[i][1], link }));
}

export function Delay({ project, choice }: { project: Project; choice: Choice }) {
  const r = choice.route?.result;
  if (!r) return <p className="warn">No delay is worked out for this path{choice.signal.latencyMs === undefined ? ', and the signal has no specified delay' : ''}. It is unassessed. What is missing is listed under Result.</p>;
  const total = isAnalog(r) ? undefined : delaySteps(r).filter(([label]) => label === 'End-to-end delay' || label === 'Margin').map(([, text]) => text);
  const outside = softwareNote(project, choice);
  return (
    <>
      <p><Status outcome={r} /> <DelayOutcome outcome={r} /></p>
      <div className="scroll-x" tabIndex={0} role="region" aria-label="Parts of the delay">
        <table className="t">
          <thead>
            <tr><th scope="col">Term</th><th scope="col">Slowest</th><th scope="col">Nominal</th><th scope="col">How it is calculated</th><th scope="col">Where to change it</th></tr>
          </thead>
          <tbody>
            {rowsOf(project, choice).map((x) => (
              <tr key={x.label}>
                <th scope="row">{x.label}</th>
                <td className="mono">{x.slowest}</td>
                <td className="mono">{x.nominal}</td>
                <td>{x.how}</td>
                <td>{x.link && <Mend link={x.link} about={x.label} />}</td>
              </tr>
            ))}
            <tr className="selected">
              <th scope="row">End to end</th>
              <td className="mono">{delayText(r)}</td>
              <td className="mono">{ms(r.nominalMs)}</td>
              <td>{total?.map((t) => <div key={t}>{t}</div>)}<div>Margin: {marginText(r)}</div>{outside && <div>Not in this figure: {outside}</div>}</td>
              <td><Mend link={onSignal(choice, 'endToEndMs')} about="End-to-end limit" /></td>
            </tr>
          </tbody>
        </table>
      </div>
    </>
  );
}
