import { changedWith, frameField, frameRateField, isOnly, nextHz, periodText, placesOf, proposedHz, requiredHz } from '../../lib/changeRate';
import { reachText, usersOf } from '../../../core/frameReach';
import { slowText, tooSlow } from '../../../core/endToEndDelay';
import { list, signalById } from '../../../core/routing';
import { Check, Pick, Text } from '../guided/fields';
import { Panel } from '../ui';
import type { StepProps } from './ChangeRate';

export function FramesStep({ base, draft: d, edit, problems }: StepProps) {
  const { places, unclear } = placesOf(base, d.signalId);
  const s = signalById(base, d.signalId);
  const need = requiredHz(base, d);
  const hz = proposedHz(d);
  const set = (id: string, to: string | null | undefined) => edit((x) => { const { [id]: _was, ...rest } = x.frames; return { ...x, frames: to === undefined ? rest : { ...rest, [id]: to }, ...(x.only && to === undefined ? { only: x.only.filter((y) => y !== id) } : {}) }; });
  const setOnly = (id: string, on: boolean) => edit((x) => ({ ...x, only: [...(x.only ?? []).filter((y) => y !== id), ...(on ? [id] : [])] }));
  return (
    <div className="as-body">
      <Panel title="Frames that carry it" note={need === undefined ? 'The signal states no rate that it needs' : `The signal ${d.requirement ? 'would need' : 'needs'} ${need} Hz`}>
        {!places.length && <p style={{ fontSize: 13 }}>No frame carries it, so there is nothing to choose.</p>}
        {places.map((x) => {
          const { id, rateHz } = x.frame;
          const chosen = d.frames[id] !== undefined;
          const then = nextHz(d, places, x) ?? rateHz;
          const withOther = changedWith(d, places, x);
          const { reach } = x;
          const all = reach ? usersOf(base, reach.uses) : [];
          return (
            <section key={id} className="as-route as-gap" aria-label={x.at}>
              <div className="as-route-head"><h3>{x.at}</h3>{d.ref?.frame === id && <span className="badge">The path you came from</span>}<span className="muted">{rateHz} Hz now, {periodText(rateHz)}</span></div>
              {withOther ? <p>Changes to {then} Hz with {withOther.at}, as both are sent as {reach?.definition} says.</p>
                : <Check field={frameField(id)} checked={chosen} onChange={(on) => set(id, on ? null : undefined)} problems={problems}>Send this frame at {chosen ? 'another rate' : hz === undefined ? 'the proposed rate' : `${hz} Hz`}</Check>}
              {chosen && (
                <div className="as-form">
                  <Text numeric field={frameRateField(id)} label="Frame rate, Hz" value={d.frames[id] ?? d.rate} onChange={(v) => set(id, v)} problems={problems} hint={`That is ${periodText(then)}`} />
                  {reach?.permitted && !reach.set && (
                    <Pick field={`${frameField(id)}-for`} label="Change it for" value={isOnly(d, id) ? 'installation' : 'definition'} onChange={(v) => setOnly(id, v === 'installation')} problems={problems}>
                      <option value="definition">{all.length > 1 ? `All ${all.length} that send ${reach.definition}` : `The definition, ${reach.definition}`}</option>
                      <option value="installation">{reach.lru} only</option>
                    </Pick>
                  )}
                </div>
              )}
              {chosen && reach?.set && <p className="muted">{reach.lru} has a rate of its own, so only that is changed.</p>}
              {chosen && reach && !reach.set && !isOnly(d, id) && all.length > 1 && <p>This changes {reach.definition} for {list(all)}: {reachText(reach.uses)}. An LRU with a rate of its own keeps it.</p>}
              {need !== undefined && then < need && <p className="warn">Too slow: it {chosen || withOther ? 'would be' : 'is'} sent at {then} Hz, and the signal {d.requirement ? 'would need' : 'needs'} {need} Hz.</p>}
              {s && tooSlow(s.latencyMs, then) && <p className="warn">{slowText(s.latencyMs!, then)}</p>}
              <p>{x.others.length ? `Also in this frame: ${x.others.map((o) => `${o.name}${o.onChange ? ' (on change)' : o.rateHz === undefined ? '' : ` (${o.rateHz} Hz)`}`).join(', ')}.` : 'No other signal is in this frame.'}</p>
              <p className="muted">Received by {x.receivers.join(', ') || 'no LRU'}.</p>
            </section>
          );
        })}
        {unclear.length > 0 && <p className="warn as-gap" style={{ fontSize: 13 }}>It is not known whether these frames carry it, so they cannot be chosen: {unclear.join('; ')}.</p>}
      </Panel>
    </div>
  );
}
