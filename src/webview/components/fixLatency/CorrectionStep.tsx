import { useMemo } from 'react';
import { beginRate } from '../../lib/changeRateSession';
import { diagnose, hasPriority, optionsFor, reachIn, standing, type Correction } from '../../lib/fixLatency';
import { FIX_LATENCY } from '../../lib/fixLatencySession';
import { reachText, usersOf } from '../../../core/frameReach';
import { frameAddress } from '../../../core/frames';
import { addressWords } from '../../../core/protocols';
import { list } from '../../../core/routing';
import { methodLabel, samplingMethods } from '../../../core/sampling';
import { signalText } from '../../../core/timing';
import { useProject } from '../../model/store';
import { Pick, Text } from '../guided/fields';
import { Panel } from '../ui';
import type { StepProps } from './FixLatency';

export function CorrectionStep({ base, draft: d, edit, problems }: StepProps) {
  const { project, opening, source } = useProject();
  const ref = d.ref;
  const r = useMemo(() => ref && diagnose(base, ref).result, [base, ref]);
  const found = useMemo(() => (r && ref ? optionsFor(base, r, ref) : undefined), [base, r, ref]);
  if (!ref || !r || !found) return <div className="as-body"><Panel title="Nothing to try yet"><p>No delay can be worked out for this path. Go back to see what is missing.</p></Panel></div>;
  const { bus, frame } = r.path;
  const same = (set: Correction) => set.receiverHz === d.receiverHz && set.method === d.method && set.address === d.address && !!set.only === !!d.only;
  const reach = reachIn(base, ref, 'address');
  const all = reach ? usersOf(base, reach.uses) : [];
  // The steps made for rates also cover the other signals in the frame, and lead back here.
  const changeRate = (rateHz?: number) => { edit((x) => ({ ...x, away: true })); beginRate(project, { opening, folder: source.folder }, { screen: 'timing', param: FIX_LATENCY }, { signal: ref.signal, ref, rateHz }); };
  return (
    <div className="as-body">
      <Panel title="What could mend it" note={`${signalText(r.path)} to ${r.receiver}`}>
        <p>{standing(r)}</p>
        {found.constraint && <div className="callout error as-gap" role="status"><strong>No change that can be tried here is enough</strong><p>{found.constraint}</p></div>}
        {found.options.length > 0 && (
          <div className="scroll-x as-gap">
            <table className="t" aria-label="What could mend it" style={{ minWidth: 640 }}>
              <thead><tr><th scope="col">Change</th><th scope="col">This delivery would be</th><th scope="col">Elsewhere</th></tr></thead>
              <tbody>
                {found.options.map((o) => (
                  <tr key={o.id}>
                    <th scope="row">
                      {o.label}
                      <div style={{ marginTop: 6 }}>
                        {o.set ? <button type="button" className="btn" disabled={o.blocking.length > 0 || same(o.set)} aria-label={`Use: ${o.label}`} onClick={() => edit(({ only: _was, ...x }) => ({ ...x, ...o.set! }))}>{same(o.set) ? 'In use' : 'Use this'}</button>
                          : <button type="button" className="btn" disabled={o.blocking.length > 0} aria-label={`Change the rate: ${o.label}`} onClick={() => changeRate(o.frameHz)}>Change the rate</button>}
                      </div>
                    </th>
                    <td>{standing(o.after)}</td>
                    <td>
                      {o.blocking.length > 0 && <div className="error">Cannot be used: {o.blocking.join(' ')}</div>}
                      {o.regressions.length > 0 && <div className="error">Would make late: {list(o.regressions)}</div>}
                      {!o.blocking.length && !o.regressions.length && 'No other delivery becomes late'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {found.notes.length > 0 && <div className="as-gap"><h3>What does not help by itself</h3><ul className="as-list">{found.notes.map((n) => <li key={n}>{n}</li>)}</ul></div>}
      </Panel>
      <Panel title="Correction" note="What is left as it is does not change">
        <div className="as-form">
          <Text numeric field="receiverHz" label={`${r.receiver} reads at, Hz`} value={d.receiverHz} placeholder={r.sampling.rateHz === undefined ? 'Not set' : `${r.sampling.rateHz} now`} onChange={(receiverHz) => edit((x) => ({ ...x, receiverHz }))} problems={problems} hint={`Applies to everything ${r.receiver} receives`} />
          <Pick field="method" label="Sampling method" value={d.method} onChange={(method) => edit((x) => ({ ...x, method }))} problems={problems}>
            <option value="">As it is: {methodLabel(r.sampling.choice)}</option>
            {samplingMethods(base).filter((m) => m.id !== r.sampling.choice.id || m.id === d.method).map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          </Pick>
          {hasPriority(base, bus) && <Text field="address" label={addressWords(bus).title} value={d.address} placeholder={frameAddress(bus, frame) ? `${frameAddress(bus, frame)} now` : 'Not set'} onChange={(address) => edit((x) => ({ ...x, address }))} problems={problems} hint={`The lowest goes first on ${bus.name}`} />}
          {hasPriority(base, bus) && reach?.permitted && !reach.set && (
            <Pick field="address-for" label="Change the ID for" value={d.only ? 'installation' : 'definition'} onChange={(v) => edit(({ only: _was, ...x }) => ({ ...x, ...(v === 'installation' ? { only: true as const } : {}) }))} problems={problems}>
              <option value="definition">{all.length > 1 ? `All ${all.length} that send ${reach.definition}` : `The definition, ${reach.definition}`}</option>
              <option value="installation">{reach.lru} only</option>
            </Pick>
          )}
        </div>
        {d.address.trim() && reach && !reach.set && !d.only && all.length > 1 && <p className="as-gap" style={{ fontSize: 13 }}>Another ID changes {reach.definition} for {list(all)}: {reachText(reach.uses)}.</p>}
        <p className="as-hint as-gap">A frame rate is changed in steps of its own, which lead back here. <button type="button" className="sig-link" onClick={() => changeRate()}>Change the frame rate step by step</button></p>
      </Panel>
    </div>
  );
}
