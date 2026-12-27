import { useEffect, useState } from 'react';
import type { Mapped } from '../../lib/addMessage';
import { addFrame, frameField, moveSignal, newRealizationId, proposePlan, removeFrame, signalPrefix, staysPut, type Made, type Plan, type PlanField, type PlanFrame } from '../../lib/addMessagePlan';
import { asksOrder, fixedBytes, isBnr, newLayout, sendsWords, spareCodes } from '../../lib/addSignalFrames';
import type { RouteCheck } from '../../lib/addSignalRoutes';
import { conventionText, rangeText } from '../../../core/fieldDetails';
import { frameItems, isPlaced } from '../../lib/frameSelection';
import type { Problem } from '../../lib/guided/steps';
import { position, usage } from '../../../core/layout';
import { addressWords } from '../../../core/protocols';
import { busByName, list, signalById } from '../../../core/routing';
import type { Bus, Project } from '../../../core/model/types';
import { EncodingFields, SpareCodes } from '../addSignal/EncodingFields';
import { PayloadMap } from '../frame/PayloadMap';
import { controlId, Pick, problemOf, Text } from '../guided/fields';
import { Panel } from '../ui';
import type { StepProps } from './AddMessage';
import '../frame/frame.css';

const NEW = 'new';
/** The value of a signal whose frame is gone. */
const NONE = 'none';

export function FramesStep({ draft, edit, problems, check, mapped, live, tries }: StepProps & { check: RouteCheck; mapped: Mapped; live: Problem[]; tries: number }) {
  const open = check.routes.filter((r) => !r.chosen.length).map((r) => r.receiver);
  return (
    <div className="as-main">
      {!check.buses.length && <Panel title="No bus is chosen"><p style={{ fontSize: 13 }}>No receiver has a route, so there is nothing to lay out. The message can be applied without a frame yet: its signals and roles.</p></Panel>}
      {check.buses.length > 0 && open.length > 0 && <p className="callout warn">{list(open)} {open.length === 1 ? 'has' : 'have'} no route. What is laid out here does not reach {open.length === 1 ? 'it' : 'them'}.</p>}
      {check.buses.map((bus) => draft.plans[bus] && (
        <BusPlan key={bus} bus={busByName(check.project, bus)!} project={check.project} messageId={draft.id} plan={draft.plans[bus]} made={mapped.frames.filter((f) => f.bus === bus)} problems={live} shown={problems} tries={tries}
          realizationId={() => newRealizationId(check.project, draft.plans)} onChange={(change) => edit((d) => ({ ...d, plans: { ...d.plans, [bus]: change(d.plans[bus]) } }))} />
      ))}
    </div>
  );
}

interface BusProps {
  bus: Bus;
  /** With the message in it, but none of its frames. */
  project: Project;
  messageId: string;
  plan: Plan;
  made: Made[];
  problems: Problem[];
  shown: Problem[];
  tries: number;
  realizationId: () => string;
  onChange: (change: (p: Plan) => Plan) => void;
}

function BusPlan({ bus, project: p, messageId, plan, made, problems, shown, tries, realizationId, onChange }: BusProps) {
  const [selected, setSelected] = useState(plan.fields[0]?.signalId);
  const faulty = (id: string) => (x: Problem) => !!x.field?.startsWith(`${signalPrefix(bus.name, id)}-`);
  // The control that a problem is about has to be on the page before it can take the focus.
  useEffect(() => {
    const wrong = shown.find((x) => plan.fields.some((f) => faulty(f.signalId)(x)));
    const first = wrong && plan.fields.find((f) => faulty(f.signalId)(wrong));
    if (first) setSelected(first.signalId);
  }, [tries]);
  const field = plan.fields.find((f) => f.signalId === selected) ?? plan.fields[0];
  const layoutOf = (id: string) => made.find((f) => f.plan.id === id)?.frame?.layout;
  const move = (signalId: string, to: string) => onChange((x) => {
    const next = to === NEW ? addFrame(p, bus.name, x, signalId) : x;
    const id = to === NEW ? next.frames[next.frames.length - 1].id : to;
    return moveSignal(next, signalId, id, id ? layoutOf(id) : undefined, staysPut(p, bus.name, signalId));
  });
  const again = () => onChange((x) => {
    const next = proposePlan(p, messageId, bus.name, x.realizationId || realizationId());
    // What was typed to tell the frames apart is kept, in order.
    return { ...next, frames: next.frames.map((f, i) => ({ ...f, address: x.frames[i]?.address ?? '' })) };
  });
  const nameOf = (id: string) => `Frame ${plan.frames.findIndex((f) => f.id === id) + 1}`;
  const out = plan.fields.filter((f) => f.frameId === '');
  const s = field && signalById(p, field.signalId);
  const unit = newLayout(bus, 1, '', false).unit;

  return (
    <section aria-label={`Frames on ${bus.name}`} className="as-main">
      <Panel title={`${bus.name}, ${bus.protocol}`} note={plan.frames.length === 1 ? 'One frame' : `${plan.frames.length} frames`}>
        {plan.frames.map((f, i) => (
          <FrameForm key={f.id} title={`Frame ${i + 1}`} bus={bus} frame={f} made={made.find((x) => x.plan.id === f.id)} problems={problems} selected={selected} onSelect={setSelected}
            onChange={(part) => onChange((x) => ({ ...x, frames: x.frames.map((y) => (y.id === f.id ? { ...y, ...part } : y)) }))} onRemove={plan.frames.length > 1 ? () => onChange((x) => removeFrame(x, f.id)) : undefined} />
        ))}
        <div className="row as-gap">
          <button type="button" className="btn" onClick={() => onChange((x) => addFrame(p, bus.name, x))}>Add a frame</button>
          <button type="button" className="btn" onClick={again}>Propose the layout again</button>
        </div>
        <p className="as-hint as-gap">This is a proposal. Every value can be changed. No other message is repacked.</p>
      </Panel>
      <Panel title={`Signals on ${bus.name}`} note={out.length ? `${plan.fields.length - out.length} of ${plan.fields.length} are sent here` : 'All are sent here'}>
        <div className="scroll-x">
          <table className="t" aria-label={`Signals on ${bus.name}`} style={{ minWidth: 560 }}>
            <thead><tr><th scope="col">Signal</th><th scope="col">Frame</th><th scope="col">Position</th><th scope="col">Check</th></tr></thead>
            <tbody>
              {plan.fields.map((f) => {
                const name = signalById(p, f.signalId)?.name ?? f.signalId;
                const at = made.find((x) => x.plan.id === f.frameId);
                const own = at?.fields.get(f.signalId);
                const gone = !!f.frameId && !plan.frames.some((x) => x.id === f.frameId);
                const id = controlId(`${signalPrefix(bus.name, f.signalId)}-frameId`);
                const bad = problems.some(faulty(f.signalId));
                return (
                  <tr key={f.signalId} className={f === field ? 'selected' : undefined}>
                    <th scope="row"><button type="button" className="sig-link" aria-pressed={f === field} onClick={() => setSelected(f.signalId)}>{name}</button></th>
                    <td>
                      <select id={id} aria-label={`Frame of ${name} on ${bus.name}`} aria-invalid={gone || undefined} value={gone ? NONE : f.frameId} onChange={(e) => { setSelected(f.signalId); move(f.signalId, e.target.value); }}>
                        {gone && <option value={NONE}>Choose a frame</option>}
                        {plan.frames.map((x) => <option key={x.id} value={x.id}>{nameOf(x.id)}</option>)}
                        <option value={NEW}>A new frame</option>
                        <option value="">Not sent on this bus</option>
                      </select>
                    </td>
                    <td>{own && at?.frame?.layout ? position(at.frame.layout, own) : ''}</td>
                    <td>{bad ? <span className="error">Needs attention</span> : f.frameId ? <span className="ok">Fits</span> : <span className="warn">Not carried here</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {field && s && field.frameId && !!plan.frames.some((x) => x.id === field.frameId) && <FieldForm key={field.signalId} {...{ bus, field, unit, problems }} signal={s} built={made.find((x) => x.plan.id === field.frameId)?.fields.get(field.signalId)?.len} onChange={(part) => onChange((x) => ({ ...x, fields: x.fields.map((y) => (y.signalId === field.signalId ? { ...y, ...part } : y)) }))} />}
      </Panel>
    </section>
  );
}

function FieldForm({ bus, field: f, signal: s, unit, problems, built, onChange }: { bus: Bus; field: PlanField; signal: NonNullable<ReturnType<typeof signalById>>; unit: string; problems: Problem[]; built?: number; onChange: (part: Partial<PlanField>) => void }) {
  const prefix = signalPrefix(bus.name, f.signalId);
  const spare = built === undefined || isBnr(bus, s) ? undefined : spareCodes(s, { ...f, bus: bus.name, realizationId: '', newFrame: true, label: '', address: '', rateHz: '', payloadBytes: '', byteOrder: '' }, built * (unit === 'byte' ? 8 : 1));
  const needs = [rangeText(s), (s.type === 'float' || s.type === 'uint') && s.resolution && `steps of ${s.resolution}${s.unit ? ' ' + s.unit : ''}`].filter(Boolean).join(', ');
  return (
    <div role="group" aria-label={`Field of ${s.name}`} className="as-gap">
      <h3 style={{ margin: '18px 0 4px' }}>{s.name}</h3>
      {needs && <p className="as-hint" style={{ marginBottom: 10 }}>Needs {needs}</p>}
      <div className="as-form"><EncodingFields prefix={prefix} signal={s} value={f} unit={unit} words={sendsWords(bus)} bnr={isBnr(bus, s)} problems={problems} onChange={onChange} /></div>
      {spare && <div className="row as-gap"><SpareCodes value={f} spare={spare} onChange={onChange} /></div>}
    </div>
  );
}

interface FrameFormProps {
  title: string;
  bus: Bus;
  frame: PlanFrame;
  made?: Made;
  problems: Problem[];
  selected?: string;
  onSelect: (signalId: string) => void;
  onChange: (part: Partial<PlanFrame>) => void;
  onRemove?: () => void;
}

function FrameForm({ title, bus, frame: f, made, problems, selected, onSelect, onChange, onRemove }: FrameFormProps) {
  const id = addressWords(bus);
  const words = sendsWords(bus);
  const empty = newLayout(bus, 1, '', false);
  const layout = made?.frame?.layout;
  const items = layout ? frameItems(layout) : [];
  const used = layout && usage(layout);
  const mine = selected && made?.fields.get(selected);
  const convention = conventionText(bus, layout);
  const ident = bus.settings.find(([l]) => l === 'Identifier length')?.[1];
  const text = (field: 'label' | 'address' | 'rateHz' | 'payloadBytes', label: string, more: { numeric?: boolean; placeholder?: string } = {}) =>
    <Text field={frameField(bus.name, f.id, field)} label={label} value={f[field]} onChange={(v) => onChange({ [field]: v })} problems={problems} {...more} />;
  return (
    <section className="as-route" aria-label={`${title} on ${bus.name}`} id={controlId(frameField(bus.name, f.id, 'frame'))} tabIndex={-1}>
      <div className="as-route-head">
        <h3>{title}</h3><span className="mono muted">{f.id}</span>
        {used && <span>{used.assigned} of {layout.total} {layout.unit}s used, {used.spare} spare</span>}
        {onRemove && <button type="button" className="sig-link" aria-label={`Remove ${title} on ${bus.name}`} onClick={onRemove}>Remove</button>}
      </div>
      {problemOf(problems, frameField(bus.name, f.id, 'frame')).map((x) => <p key={x} className="as-error">{x}</p>)}
      <div className="as-form">
        {id.isName ? text('label', words ? 'Label, octal' : id.title) : text('address', `${id.title}${ident ? `, ${ident}` : ''}`, { placeholder: id.placeholder && `For example ${id.placeholder}` })}
        {text('rateHz', 'Transmit rate, Hz', { numeric: true })}
        {fixedBytes(bus) === undefined && text('payloadBytes', 'Payload, bytes', { numeric: true })}
        {asksOrder(bus, empty) && (
          <Pick field={frameField(bus.name, f.id, 'byteOrder')} label="Byte order" value={f.byteOrder} problems={problems} onChange={(v) => onChange({ byteOrder: v as PlanFrame['byteOrder'] })}>
            <option value="">Not chosen</option>
            <option value="big">Big-endian{empty.unit === 'bit' ? ', bit 0 highest in its byte' : ''}</option>
            <option value="little">Little-endian{empty.unit === 'bit' ? ', bit 0 lowest in its byte' : ''}</option>
          </Pick>
        )}
      </div>
      {layout && layout.total > 0 && layout.total <= 4096 ? (
        <div className="frame"><PayloadMap layout={layout} items={items} selected={items.find((x) => isPlaced(x) && x.kind !== 'spare' && x.field === mine)?.key} reversed={layout.reversed} label={`Payload of ${title} on ${bus.name}`}
          onSelect={(x) => { if (x.kind === 'signal' && x.field.signalId) onSelect(x.field.signalId); }} /></div>
      ) : made?.frame && <p className="muted">Complete the numbers to see the payload.</p>}
      {convention && <p className="as-hint">{convention}.</p>}
    </section>
  );
}
