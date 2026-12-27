import { Fragment, useEffect, useRef } from 'react';
import { encodingField, KEEP_ENCODING, realizationOf, remedyFor, withEncoding, withSetting, type Slot, type StepId } from '../../lib/combine';
import type { Comparison, Difference } from '../../../core/instances/consolidate';
import type { Encoding, InstanceDesign } from '../../../core/instances/types';
import { definitionRevision, deviceName, messageOf } from '../../../core/instances/values';
import { busName } from '../../lib/combine';
import { navigate } from '../../lib/router';
import { list, plural } from '../../../core/routing';
import { controlId } from '../guided/fields';
import { Panel } from '../ui';
import type { StepProps } from './Combine';
import { SETTING, valuesOf, whatOf } from './words';

const TONE: Record<Difference['outcome'], string> = { 'set here': 'ok', renamed: 'warn', 'encoding added': 'ok', 'in the way': 'error' };
const LABEL: Record<Difference['outcome'], string> = { 'set here': 'Set for this LRU', renamed: 'Renamed', 'encoding added': 'Encoding added', 'in the way': 'In the way' };

/** An encoding by where the message is sent with it, as a person knows it. */
function encodingText(d: InstanceDesign, slot: Slot, e: Encoding): string {
  const on = d.realizations.filter((r) => r.messageId === slot.into.id && r.encodingId === e.id).map((r) => busName(d, r.bus));
  const [f] = e.frames;
  return `As on ${on.length ? list(on) : e.id}: ${e.frames.length > 1 ? plural(e.frames.length, 'frame') : [f?.address, f && `${f.rateHz} Hz`].filter(Boolean).join(', ')}`;
}

export function DifferencesStep({ go, ...props }: StepProps & { go: (to: StepId) => void }) {
  const { d, draft, plan } = props;
  // The button that decides goes away with what it decided, so the focus goes to what is still open.
  const status = useRef<HTMLParagraphElement>(null);
  const decided = useRef(false);
  const edit: StepProps['edit'] = (change) => { decided.current = true; props.edit(change); };
  useEffect(() => { if (decided.current) { decided.current = false; status.current?.focus(); } }, [draft]);
  const open = plan.compared.reduce((n, x) => n + x.comparison.differences.filter((y) => y.outcome === 'in the way').length, 0);
  const alike = plan.shared.filter((name) => !plan.compared.some((x) => x.slot.name === name && x.comparison.differences.length));
  return (
    <div className="as-body">
      <p className={open ? 'warn' : 'ok'} role="status" ref={status} tabIndex={-1}>{open ? `${plural(open, 'difference')} in the way. Say for each what becomes of it.` : 'Nothing stands in the way.'}</p>
      {plan.compared.filter((x) => x.comparison.differences.length).map(({ slot, comparison }) => (
        <Panel key={slot.key} title={slot.name} note={plural(comparison.differences.length, 'difference')}>
          <Table {...props} edit={edit} slot={slot} comparison={comparison} go={go} />
          <Chosen d={d} draft={draft} edit={edit} slot={slot} />
        </Panel>
      ))}
      {alike.length > 0 && <Panel title="The same everywhere"><p style={{ fontSize: 13 }}>{list(alike)}</p></Panel>}
      {!plan.shared.length && <p className="muted">No message was matched, so there is nothing to compare.</p>}
    </div>
  );
}

function Table({ d, draft, edit, problems, slot, comparison, go }: StepProps & { slot: Slot; comparison: Comparison; go: (to: StepId) => void }) {
  const encodings = definitionRevision(d, slot.into.definition)?.encodings ?? [];
  const seen = new Set<string>();
  return (
    <div className="scroll-x">
      <table className="t" aria-label={`Differences of ${slot.name}`}>
        <thead><tr><th scope="col">LRU</th><th scope="col">What</th><th scope="col">Its own</th><th scope="col">Shared</th><th scope="col">What becomes of it</th></tr></thead>
        <tbody>
          {comparison.differences.map((y, i) => {
            const m = messageOf(d, y.message);
            const lru = deviceName(d, m?.publisher ?? '');
            const r = realizationOf(d, y);
            const [own, shared] = valuesOf(d, y);
            const can = remedyFor(d, draft, slot, y);
            // The first control of a transmission is the one that a problem leads to.
            const field = r && !seen.has(r.id) && (can.choose || can.permit || can.keep) ? controlId(encodingField(r.id)) : undefined;
            if (field) seen.add(r!.id);
            const about = `${lru}${r ? ` on ${busName(d, r.bus)}` : ''}`;
            const bad = problems.some((p) => r && p.field === encodingField(r.id)) || undefined;
            return (
              <Fragment key={i}>
              <tr>
                <th scope="row" style={{ whiteSpace: 'nowrap' }}>{lru}{r && <div className="muted">{busName(d, r.bus)}</div>}</th>
                <td>{whatOf(y.what)}</td><td className="long">{own}</td><td className="long">{shared}</td>
                <td><span className={`badge ${TONE[y.outcome]}`}>{LABEL[y.outcome]}</span></td>
              </tr>
              {y.outcome === 'in the way' && (
                <tr>
                  <td colSpan={5} className="long">
                      <p>{y.text}</p>
                      <div className="row" style={{ marginTop: 8 }}>
                        {can.choose && (
                          <select id={field} aria-label={`Encoding for ${about}`} aria-invalid={bad} value="" onChange={(e) => edit((x) => withEncoding(x, r!.id, e.target.value))}>
                            <option value="">Choose an encoding</option>
                            {encodings.map((e) => <option key={e.id} value={e.id}>{encodingText(d, slot, e)}</option>)}
                            {can.keep && <option value={KEEP_ENCODING}>Keep its own, and add it</option>}
                          </select>
                        )}
                        {can.permit && <button type="button" id={field} className="btn" onClick={() => edit((x) => withSetting(x, slot.key, can.permit!, true))}>Let each LRU set its {SETTING[can.permit]}</button>}
                        {can.keep && !can.choose && <button type="button" id={can.permit ? undefined : field} className="btn" aria-label={`Keep the encoding of ${about}`} onClick={() => edit((x) => withEncoding(x, r!.id, KEEP_ENCODING))}>Keep its own encoding</button>}
                        {can.edit && <><button type="button" className="btn" onClick={() => navigate('messages', y.message)}>Open the message of {lru}</button><button type="button" className="btn" onClick={() => go(3)}>Do not share it</button></>}
                      </div>
                  </td>
                </tr>
              )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** What was decided for one message, with the way to take each back: what is settled is no difference any more, or another one. */
function Chosen({ d, draft, edit, slot }: Pick<StepProps, 'd' | 'draft' | 'edit'> & { slot: Slot }) {
  const mine = new Set(Object.entries(draft.messages).filter(([k]) => k.endsWith(` ${slot.key}`)).map(([, m]) => m));
  const kept = d.realizations.filter((r) => mine.has(r.messageId) && draft.encodings[r.id]);
  const permitted = draft.settings[slot.key] ?? [];
  if (!kept.length && !permitted.length) return null;
  const encodings = definitionRevision(d, slot.into.definition)?.encodings ?? [];
  return (
    <>
      <h3 className="as-gap">Decided</h3>
      <ul className="as-list">
        {permitted.map((s) => <li key={s}>Each LRU may set its {SETTING[s]}. <button type="button" className="sig-link" aria-label={`Take back: ${SETTING[s]} of ${slot.name}`} onClick={() => edit((x) => withSetting(x, slot.key, s, false))}>Take back</button></li>)}
        {kept.map((r) => {
          const e = encodings.find((y) => y.id === draft.encodings[r.id]);
          const about = `${deviceName(d, messageOf(d, r.messageId)?.publisher ?? '')} on ${busName(d, r.bus)}`;
          return <li key={r.id}>{about}: {e ? encodingText(d, slot, e) : 'keeps its own encoding'}. <button type="button" className="sig-link" aria-label={`Take back: encoding of ${about}`} onClick={() => edit((x) => withEncoding(x, r.id, ''))}>Take back</button></li>;
        })}
      </ul>
    </>
  );
}
