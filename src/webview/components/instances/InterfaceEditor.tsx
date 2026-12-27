import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { encodingLabel } from '../../../core/instances/installed';
import { emptyInterface, interfaceDraftProblems, newInput, newOutput, portsFor, withDefinition } from '../../../core/instances/interfaceEdit';
import { addInterface, editInterface } from '../../../core/instances/revisions';
import type { InstanceDesign, InterfaceContent, InterfaceInput, InterfaceOutput, Setting } from '../../../core/instances/types';
import { definitionRevision, interfaceRevision, SETTINGS } from '../../../core/instances/values';
import type { InstanceView } from '../../lib/instances/view';
import type { PortType } from '../../../core/model/types';
import { Problems } from './Revisions';
import { SharedEdit } from './SharedEdit';
import './installation.css';
import { useChanged, useUnapplied } from '../Unapplied';
import { applied } from '../../lib/openEdits';
import { Go, INTERFACE_EDIT } from '../../lib/router';
import { expectedText } from '../../../core/expected/carriers';
import { InputLimits } from '../descriptions/InputLimits';
import { Editing } from '../readOnly/Editing';

/** The key of the form for a new interface. */
export const NEW_INTERFACE = 'interface/new';

export const SETTING_NAMES: Record<Setting, string> = { address: 'Frame ID and priority', rate: 'Rate and jitter', layout: 'Layout' };

/** Makes an interface, or edits a working revision of one. With LRUs on it, what the edit does to them is shown before it is applied. */
export function InterfaceEditor({ view, revisionId, initial, onDone, onCancel }: {
  view: InstanceView;
  /** Without one, a new interface is made. */
  revisionId?: string;
  /** What a new one starts with. */
  initial?: Partial<InterfaceContent>;
  /** Given the ID of the interface that was made or edited. */
  onDone: (id: string, said: string) => void;
  onCancel: () => void;
}) {
  const { design } = view;
  const [{ content: first, title }] = useState(() => {
    const old = interfaceRevision(design, revisionId);
    if (!old) return { content: { ...emptyInterface(), ...initial }, title: 'New description' };
    const { id: _id, label: _label, state: _state, released: _released, basedOn: _basedOn, origin: _origin, supplierSheets: _sheets, ...content } = structuredClone(old);
    return { content: content as InterfaceContent, title: `Edit ${old.name} ${old.label}` };
  });
  const [x, setX] = useState(first);
  // A key for each part: a new one has no ID until it is stored.
  const [keys, setKeys] = useState(() => ({ outputs: first.outputs.map((_, i) => i), inputs: first.inputs.map((_, i) => i), next: 1000 }));
  const [label, setLabel] = useState('1.0');
  const [tried, setTried] = useState(false);
  /** The edit that is previewed. Kept, so that the preview is worked out once. */
  const [review, setReview] = useState<{ edit: Parameters<InstanceView['run']>[0] }>();
  const [failed, setFailed] = useState<string[]>([]);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => form.current?.querySelector('input')?.focus(), []);
  const key = revisionId === undefined ? NEW_INTERFACE : INTERFACE_EDIT;
  useUnapplied(key, title, useChanged([x, label]));

  const change = (next: InterfaceContent) => { setReview(undefined); setFailed([]); setX(next); };
  const add = (kind: 'outputs' | 'inputs') => {
    change(kind === 'outputs' ? { ...x, outputs: [...x.outputs, newOutput()] } : { ...x, inputs: [...x.inputs, newInput()] });
    setKeys({ ...keys, [kind]: [...keys[kind], keys.next], next: keys.next + 1 });
  };
  const remove = (kind: 'outputs' | 'inputs', at: number) => {
    change({ ...x, [kind]: x[kind].filter((_, i) => i !== at) });
    setKeys({ ...keys, [kind]: keys[kind].filter((_, i) => i !== at) });
  };
  const set = <K extends 'outputs' | 'inputs'>(kind: K, at: number, to: InterfaceContent[K][number]) => change({ ...x, [kind]: x[kind].map((y, i) => (i === at ? to : y)) });

  const problems = [...interfaceDraftProblems(design, x), ...(revisionId === undefined && !label.trim() ? ['Give the first revision a label.'] : [])];
  const description = x.description?.trim();
  const { description: _old, ...rest } = x;
  const clean: InterfaceContent = { ...rest, name: x.name.trim(), ...(description ? { description } : {}), inputs: x.inputs.map((i) => ({ ...i, name: i.name.trim() })) };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (problems.length) return;
    if (revisionId !== undefined) return setReview({ edit: (d, newId) => editInterface(d, revisionId, () => structuredClone(clean), newId) });
    const done = view.run((d, newId) => addInterface(d, structuredClone(clean), label.trim(), newId));
    setFailed(done.problems);
    const made = done.design.interfaces.find((y) => !design.interfaces.some((z) => z.id === y.id));
    if (done.problems.length || !made) return;
    applied(key);
    onDone(made.id, `Made ${clean.name} ${label.trim()}. No LRU has it yet.`);
  };

  const types = design.deviceTypes ?? [];
  const send = portsFor(types, x.typeIds, 'send');
  const receive = portsFor(types, x.typeIds, 'receive');
  return (
    <div className="stack">
      <form ref={form} className="callout stack" aria-label={title} noValidate onSubmit={submit}>
        <h3>{title}</h3>
        <Editing><div className="row" style={{ alignItems: 'flex-end' }}>
          <label className="field" style={{ flex: '1 1 220px' }}><span>Name</span><input type="text" autoComplete="off" placeholder="ADC-500 air data" value={x.name} onChange={(e) => change({ ...x, name: e.target.value })} /></label>
          {revisionId === undefined && <label className="field"><span>First revision</span><input type="text" autoComplete="off" value={label} onChange={(e) => setLabel(e.target.value)} /></label>}
        </div>
        <label className="field"><span>Description</span><textarea rows={2} value={x.description ?? ''} onChange={(e) => change({ ...x, description: e.target.value })} /></label>
        <Ticks
          legend="LRU types it runs on" none="No LRU types yet. Describe a part with its ports first." chosen={x.typeIds} onChange={(typeIds) => change({ ...x, typeIds })}
          options={types.map((t) => ({ value: t.id, label: `${t.name}${t.revision ? `, revision ${t.revision}` : ''}` }))}
        />

        <h4>Sends</h4>
        {x.outputs.length === 0 && <p className="muted">It sends nothing yet.</p>}
        {x.outputs.map((o, i) => <OutputForm key={keys.outputs[i]} design={design} at={i + 1} value={o} ports={send} onChange={(to) => set('outputs', i, to)} onRemove={() => remove('outputs', i)} />)}
        <div><button type="button" className="btn" onClick={() => add('outputs')}>Add a message to send</button></div>

        <h4>Needs</h4>
        {x.inputs.length === 0 && <p className="muted">It needs nothing yet.</p>}
        {x.inputs.map((y, i) => <InputForm key={keys.inputs[i]} design={design} at={i + 1} value={y} ports={receive} typeIds={x.typeIds} onChange={(to) => set('inputs', i, to)} onRemove={() => remove('inputs', i)} />)}
        <div><button type="button" className="btn" onClick={() => add('inputs')}>Add a need</button></div></Editing>

        <Problems title="Nothing was changed" problems={tried && problems.length ? problems : failed} />
        <div className="row">
          <Editing><button type="submit" className="btn primary">{revisionId === undefined ? 'Make description' : 'Preview changes'}</button></Editing>
          <button type="button" className="btn" onClick={onCancel}>Cancel</button>
        </div>
      </form>
      {review && revisionId !== undefined && (
        <SharedEdit
          view={view} revisionId={revisionId} edit={review.edit}
          onApplied={() => onDone(design.interfaces.find((y) => y.revisions.some((r) => r.id === revisionId))!.id, `Changed ${clean.name}. Undo takes it back.`)} onCancel={() => setReview(undefined)}
        />
      )}
    </div>
  );
}

/** Several of a few. What is chosen and no longer on offer stays in the list, so that it can be taken out. */
function Ticks({ legend, options, chosen, onChange, none }: { legend: string; options: { value: string; label: ReactNode }[]; chosen: string[]; onChange: (x: string[]) => void; none: string }) {
  const all = [...options, ...chosen.filter((x) => !options.some((o) => o.value === x)).map((x) => ({ value: x, label: <>{x} <span className="error">(not on the hardware)</span></> }))];
  return (
    <fieldset className="inst-set">
      <legend>{legend}</legend>
      {all.length === 0 && <span className="muted">{none}</span>}
      {all.map((o) => (
        <label key={o.value} className="inst-tick">
          <input type="checkbox" checked={chosen.includes(o.value)} onChange={(e) => onChange(e.target.checked ? [...chosen, o.value] : chosen.filter((x) => x !== o.value))} />
          <span>{o.label}</span>
        </label>
      ))}
    </fieldset>
  );
}

const portOptions = (ports: PortType[]) => ports.map((p) => ({ value: p.id, label: <>{p.id} <span className="muted">{p.protocol}</span></> }));

/** Every revision of every message definition, newest first within one. */
function RevisionOptions({ design, without = [] }: { design: InstanceDesign; without?: string[] }) {
  return design.definitions.map((x) => ({ x, expected: x.revisions.length ? expectedText(design, x.revisions[0].id) : undefined })).map(({ x, expected }) => (
    <optgroup key={x.id} label={`${x.revisions.at(-1)?.name ?? x.id}, ${x.id}`}>
      {[...x.revisions].reverse().filter((r) => !without.includes(r.id)).map((r) => <option key={r.id} value={r.id}>{r.name} {r.label}{r.state === 'working' ? ', working' : ''}{expected ? `, ${expected}` : ''}</option>)}
    </optgroup>
  ));
}

const Required = ({ value, onChange }: { value: boolean; onChange: (on: boolean) => void }) => (
  <>
    <label className="inst-tick"><input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} /><span>Required</span></label>
    <span className="muted">Ticked is the usual choice.</span>
  </>
);

function OutputForm({ design, at, value: o, ports, onChange, onRemove }: { design: InstanceDesign; at: number; value: InterfaceOutput; ports: PortType[]; onChange: (o: InterfaceOutput) => void; onRemove: () => void }) {
  const r = definitionRevision(design, o.definition);
  return (
    <div className="inst-part" role="group" aria-label={`Sent message ${at}`}>
      <div className="row" style={{ alignItems: 'flex-end' }}>
        <label className="field" style={{ flex: '1 1 220px', minWidth: 0 }}>
          <span>Message {at} that it sends</span>
          <select value={o.definition} onChange={(e) => onChange(withDefinition(design, o, e.target.value))}>
            {!o.definition && <option value="">Choose…</option>}
            {o.definition && !r && <option value={o.definition}>{o.definition} (does not exist)</option>}
            <RevisionOptions design={design} />
          </select>
        </label>
        <Required value={o.required} onChange={(required) => onChange({ ...o, required })} />
        <button type="button" className="btn" aria-label={`Remove sent message ${at}`} onClick={onRemove}>Remove</button>
      </div>
      <Ticks legend="Ports it may be sent through" none="Choose the hardware first." options={portOptions(ports)} chosen={o.ports} onChange={(x) => onChange({ ...o, ports: x })} />
      {r && r.encodings.length > 1 && (
        <>
          <Ticks
            legend="Encodings it may use" none="" options={r.encodings.map((e) => ({ value: e.id, label: encodingLabel(design, r.id, e.id) }))} chosen={o.encodings}
            onChange={(x) => onChange({ ...o, encodings: x })}
          />
          {o.encodings.length > 1 && (
            <label className="field" style={{ maxWidth: 420 }}>
              <span>Used unless another is chosen</span>
              <select value={o.encodings[0]} onChange={(e) => onChange({ ...o, encodings: [e.target.value, ...o.encodings.filter((y) => y !== e.target.value)] })}>
                {r.encodings.filter((e) => o.encodings.includes(e.id)).map((e) => <option key={e.id} value={e.id}>{encodingLabel(design, r.id, e.id)}</option>)}
              </select>
            </label>
          )}
        </>
      )}
      <Ticks
        legend="Each LRU may set its own" none="" options={SETTINGS.map((s) => ({ value: s, label: SETTING_NAMES[s] }))} chosen={o.configurable}
        onChange={(x) => onChange({ ...o, configurable: SETTINGS.filter((s) => x.includes(s)) })}
      />
    </div>
  );
}

/** The hardware has no port at which anything can arrive, and where one is made. */
export function NoPort({ design, typeIds }: { design: InstanceDesign; typeIds: string[] }) {
  const types = typeIds.map((id) => design.deviceTypes?.find((t) => t.id === id)?.name ?? id);
  return <p className="warn">No port of {types.join(' or ')} can receive. Make one bidirectional under <Go to="descriptions" target={{ type: typeIds[0], tab: 'ports' }}>Physical ports</Go>.</p>;
}

export function InputForm({ design, at, value: x, ports, typeIds, onChange, onRemove }: { design: InstanceDesign; at: number; value: InterfaceInput; ports: PortType[]; /** The hardware whose ports they are. */ typeIds: string[]; onChange: (x: InterfaceInput) => void; /** Absent where the form is of one need by itself. */ onRemove?: () => void }) {
  return (
    <div className="inst-part" role="group" aria-label={`Need ${at}`}>
      <div className="row" style={{ alignItems: 'flex-end' }}>
        <label className="field" style={{ flex: '1 1 220px', minWidth: 0 }}><span>Name of need {at}</span><input type="text" autoComplete="off" placeholder="Air data 1" value={x.name} onChange={(e) => onChange({ ...x, name: e.target.value })} /></label>
        <Required value={x.required} onChange={(required) => onChange({ ...x, required })} />
        {onRemove && <button type="button" className="btn" aria-label={`Remove need ${at}`} onClick={onRemove}>Remove</button>}
      </div>
      <div className="row">
        {x.accepts.map((id) => {
          const r = definitionRevision(design, id);
          const name = r ? `${r.name} ${r.label}` : id;
          return <span key={id} className="row inst-accepts">{r ? name : <span className="error">{id} (does not exist)</span>}<button type="button" className="btn inst-small" aria-label={`Do not accept ${name} at need ${at}`} onClick={() => onChange({ ...x, accepts: x.accepts.filter((y) => y !== id) })}>Remove</button></span>;
        })}
        <label className="field">
          <span>Accepts at need {at}</span>
          <select value="" onChange={(e) => e.target.value && onChange({ ...x, accepts: [...x.accepts, e.target.value] })}>
            <option value="">{x.accepts.length ? 'Add another revision…' : 'Choose…'}</option>
            <RevisionOptions design={design} without={x.accepts} />
          </select>
        </label>
      </div>
      {!ports.length && typeIds.length > 0 && <NoPort design={design} typeIds={typeIds} />}
      {(ports.length > 0 || !typeIds.length || x.ports.length > 0) && <Ticks legend="Ports it may arrive at" none="Choose the hardware first." options={portOptions(ports)} chosen={x.ports} onChange={(to) => onChange({ ...x, ports: to })} />}
      <InputLimits design={design} value={x} ports={ports} onChange={onChange} />
    </div>
  );
}
