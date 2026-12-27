import { periodText, placesOf, proposedHz } from '../../lib/changeRate';
import { releasedNote } from '../../../core/frameReach';
import { wayText } from '../logical/SignalChange';
import { methodChoice, methodLabel } from '../../../core/sampling';
import { deviceById, signalById } from '../../../core/routing';
import { Check, Pick, Text } from '../guided/fields';
import { KeyValue, Panel } from '../ui';
import type { StepProps } from './ChangeRate';

export function RateStep({ base, draft: d, edit, problems }: StepProps) {
  const s = signalById(base, d.signalId);
  const { places, unclear } = placesOf(base, d.signalId);
  const hz = proposedHz(d);
  const receivers = [...new Set(places.flatMap((x) => x.receivers))];
  const released = [...new Set(places.flatMap((x) => releasedNote(base, x.frame.id) ?? []))];
  return (
    <div className="as-body two">
      <div className="as-main">
        {released.length > 0 && <div className="callout" role="note">{released.map((x) => <p key={x}>{x}</p>)}</div>}
        <Panel title="Proposed rate">
          <div className="as-form">
            <Pick field="signal" label="Signal" value={d.signalId} problems={problems} onChange={(signalId) => edit(({ ref: _was, ...x }) => ({ ...x, signalId, frames: {} }))}>
              <option value="">Choose a signal</option>
              {base.signals.filter((x) => !x.retiredBy || x.id === d.signalId).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </Pick>
            <Text numeric field="rate" label="Rate, Hz" value={d.rate} onChange={(rate) => edit((x) => ({ ...x, rate }))} problems={problems} hint={hz === undefined ? 'For example 100, which is every 10 ms' : `That is ${periodText(hz)}`} />
          </div>
          <div className="as-gap">
            <Check field="requirement" checked={d.requirement} onChange={(requirement) => edit((x) => ({ ...x, requirement }))} problems={problems}>
              Change the rate that the signal needs to this. No frame is changed by it: you choose those in the next step.
            </Check>
          </div>
          {d.requirement && s && <p className="as-hint as-gap">{wayText(base, s)}</p>}
        </Panel>
        {s && (
          <Panel title="How it is sent now" note={`${places.length} ${places.length === 1 ? 'frame' : 'frames'}`}>
            {places.length ? (
              <div className="scroll-x">
                <table className="t" aria-label="Frames that carry it">
                  <thead><tr><th scope="col">Message and bus</th><th scope="col">Frame rate</th><th scope="col">Receivers</th></tr></thead>
                  <tbody>{places.map((x) => <tr key={x.frame.id}><th scope="row">{x.at}</th><td>{x.frame.rateHz} Hz, {periodText(x.frame.rateHz)}</td><td>{x.receivers.join(', ') || <span className="warn">None</span>}</td></tr>)}</tbody>
                </table>
              </div>
            ) : <p style={{ fontSize: 13 }}>No frame carries it yet, so only the rate it needs can be changed.</p>}
            {unclear.length > 0 && <p className="warn as-gap" style={{ fontSize: 13 }}>It is not known whether these frames carry it, so they are left out: {unclear.join('; ')}.</p>}
          </Panel>
        )}
      </div>
      <aside className="as-side" aria-label="About this signal">
        {s && (
          <Panel title={s.name}>
            <KeyValue rows={[
              ['Required rate', s.onChange ? 'Sent on change' : s.rateHz === undefined ? undefined : `${s.rateHz} Hz, ${periodText(s.rateHz)}`],
              ['Specified delay', s.latencyMs === undefined ? undefined : `${s.latencyMs} ms`], ['End-to-end limit', s.endToEndMs === undefined ? 'None' : `${s.endToEndMs} ms`],
            ]} />
          </Panel>
        )}
        {receivers.length > 0 && (
          <Panel title="How receivers read it">
            <KeyValue rows={receivers.map((id) => {
              const device = deviceById(base, id);
              const choice = methodChoice(base, device);
              const rate = device?.sampling?.rateHz;
              return [id, <>{rate ? `${rate} Hz` : <span className="warn">Rate not set</span>}, {methodLabel(choice)}</>];
            })} />
            <p className="as-hint as-gap">These are not changed here.</p>
          </Panel>
        )}
      </aside>
    </div>
  );
}
