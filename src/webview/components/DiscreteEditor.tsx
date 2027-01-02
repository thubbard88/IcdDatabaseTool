import { useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { totalContacts } from '../../core/connectorFace';
import { connectorLibrary } from '../../core/connectorTypes';
import {
  AS_WRITTEN, chosenLink, connectorsOf, emptied, emptyForm, EXAMPLES, formOf, formProblems, freePins, freePorts, limits, linksBetween, needsPort, NEW, nextDiscreteId, notSet, removal,
  withDevice, without,
  type DiscreteForm, type EndForm, type Side,
} from '../../core/discreteEdit';
import { list, plural } from '../../core/routing';
import type { Project } from '../../core/model/types';
import { wireField } from '../../core/instances/hardware';
import { hereOf } from '../lib/hardware/here';
import { DescriptionLink } from './hardware/Whom';
import { Panel } from './ui';
import './discreteEditor.css';
import { useChanged, useUnapplied } from './Unapplied';
import { Editing } from './readOnly/Editing';

const ENDS = { from: 'Source', to: 'Receiver' } as const;

/** Asks for one discrete and what it is wired to, new or, with an ID, one that exists. What is typed stays here until it is saved without a problem. */
export function DiscreteEditor({ project: stored, id: editing, onSave, onCancel }: { project: Project; id?: string; onSave: (form: DiscreteForm) => void; onCancel: () => void }) {
  // Its own name and pins must not count as taken.
  const project = useMemo(() => without(stored, editing), [stored, editing]);
  const [form, setForm] = useState(() => (editing && formOf(stored, editing)) || emptyForm(stored));
  // Problems are shown from the first attempt on, so that an empty form does not open full of errors.
  const [tried, setTried] = useState(false);
  useUnapplied('discrete', editing ? `Edit ${editing}` : 'New discrete', useChanged(form));
  const ref = useRef<HTMLFormElement>(null);
  const uid = useId();
  const id = useMemo(() => editing ?? nextDiscreteId(stored), [stored, editing]);
  const problems = tried ? formProblems(project, form) : {};
  const set = (patch: Partial<DiscreteForm>) => setForm({ ...form, ...patch });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const now = formProblems(project, form);
    if (!Object.keys(now).length) { onSave(form); return; }
    setTried(true);
    const first = [...ref.current!.querySelectorAll<HTMLElement>('[data-field]')].find((x) => x.dataset.field! in now);
    first?.focus();
  };

  /** A labelled control with its problem, or its help while there is none, beneath it. */
  const field = (name: string, label: string, control: (props: object) => ReactNode, help?: string) => {
    const note = problems[name] ?? help;
    const noteId = `${uid}${name.replace(/\s/g, '-')}`;
    return (
      <div className="field" key={name}>
        <label className="field">
          <span>{label}</span>
          {control({ 'data-field': name, 'aria-invalid': !!problems[name], 'aria-describedby': note ? noteId : undefined })}
        </label>
        {note && <span id={noteId} className={`discrete-form-note ${problems[name] ? 'error' : 'muted'}`}>{note}</span>}
      </div>
    );
  };
  const text = (name: string, label: string, value: string, onChange: (v: string) => void, more: { help?: string; placeholder?: string; list?: string } = {}) =>
    field(name, label, (props) => <input type="text" autoComplete="off" autoFocus={name === 'name'} value={value} placeholder={more.placeholder} list={more.list} onChange={(e) => onChange(e.target.value)} {...props} />, more.help);
  const select = (name: string, label: string, value: string, onChange: (v: string) => void, options: ReactNode, help?: string) =>
    field(name, label, (props) => <select value={value} onChange={(e) => onChange(e.target.value)} {...props}>{options}</select>, help);

  if (project.devices.length < 2) {
    return (
      <Panel title="Add a discrete">
        <p className="callout warn">A discrete joins two LRUs, and this project has {project.devices.length || 'none'}. Add the LRUs first.</p>
        <div className="row" style={{ marginTop: 12 }}><button type="button" className="btn" onClick={onCancel} autoFocus>Close</button></div>
      </Panel>
    );
  }

  const link = chosenLink(project, form);
  const links = linksBetween(project, form.from.device, form.to.device);
  const bothEnds = form.from.device !== '' && form.to.device !== '';
  const missing = notSet(project, form);
  const title = editing ? 'Edit discrete' : 'Add a discrete';
  const own = link !== '' && link === form.own?.bus;
  const sharing = links.find((l) => l.bus === link)?.discretes.length ?? 0;
  const left = emptied(project, form);
  // What the description of an LRU says is not typed here, but changed on its own, where it is asked for whom.
  const on = links.find((l) => l.bus === link);
  const said = {
    source: on?.sourceUse && hereOf(stored, { kind: 'discrete', bus: link, side: 'source', device: on.from }),
    receiver: on?.receiverUse && hereOf(stored, { kind: 'discrete', bus: link, side: 'receiver', device: on.to }),
  };
  const wire = own ? stored.discreteLinks.find((l) => l.bus === link)?.discretes.find((d) => d.id === editing)?.fromWire : undefined;
  const ofWire = (f: 'activeState' | 'unpowered') => wire !== undefined && (said.source?.fields.get(wireField(wire, f))?.value ?? undefined) !== undefined;
  const fixed = (label: string, value: string) => <div className="field" key={label}><span>{label}</span><div className="readonly">{value || 'Not set'}</div><span className="hw-from">In the description</span></div>;

  const end = (side: Side) => {
    const e = form[side];
    const setEnd = (patch: Partial<EndForm>) => set({ [side]: { ...e, ...patch } });
    const ports = freePorts(project, e.device, side);
    const free = freePins(project, e);
    // The pin it already has stays on offer, even when the connector's type does not have it.
    const was = form.own?.[side];
    const pins = was?.pin && was.device === e.device && was.connector === e.connector && !free.includes(was.pin) ? [was.pin, ...free] : free;
    return (
      <fieldset key={side}>
        <legend>{ENDS[side]}</legend>
        <div className="discrete-form-grid">
          {select(`${side}.device`, 'LRU', e.device, (v) => setForm(withDevice(project, form, side, v)), <>
            <option value="">Choose</option>
            {project.devices.map((d) => <option key={d.id} value={d.id}>{d.id} · {d.title}</option>)}
          </>)}
          {needsPort(project, form, side) && <>
            {text(`${side}.port`, 'Port on the LRU', e.port, (port) => setEnd({ port }), { list: ports.length ? `${uid}${side}ports` : undefined, help: ports.length ? `Free discrete ports: ${ports.join(', ')}` : undefined })}
            {ports.length > 0 && <datalist id={`${uid}${side}ports`}>{ports.map((x) => <option key={x} value={x} />)}</datalist>}
          </>}
          {e.device && select(`${side}.connector`, 'Connector', e.connector, (connector) => setEnd({ connector, pin: '' }), <>
            <option value="">Not assigned yet</option>
            {connectorsOf(project, e.device).map((c) => <option key={c.ref} value={c.ref}>{c.ref} · {c.type}</option>)}
            {e.written && <option value={AS_WRITTEN}>{e.written}, on no connector yet</option>}
            <option value={NEW}>New connector</option>
          </>)}
          {e.connector === NEW && <>
            {text(`${side}.newRef`, 'New connector name', e.newRef, (newRef) => setEnd({ newRef, pin: '' }))}
            {select(`${side}.newType`, 'Connector type', e.newType, (newType) => setEnd({ newType, pin: '' }), connectorLibrary(project).map((t) => <option key={t.id} value={t.id}>{t.label}, {totalContacts(t)} contacts</option>))}
          </>}
          {e.connector && e.connector !== AS_WRITTEN && select(`${side}.pin`, 'Pin', e.pin, (pin) => setEnd({ pin }), <>
            <option value="">{pins.length ? 'Choose' : 'No free pins'}</option>
            {pins.map((x) => <option key={x} value={x}>{x}</option>)}
          </>, pins.length ? `${plural(pins.length, 'pin')} free. Used pins are left out.` : 'Every pin is used, or the connector type is not in the library. Choose another connector.')}
        </div>
      </fieldset>
    );
  };

  const electrical = (side: 'source' | 'receiver') => (
    <fieldset key={side}>
      <legend>{side === 'source' ? 'Source output' : 'Receiver input'}</legend>
      <div className="discrete-form-grid">
        {limits(project, form, side).map((x) => (said[side] ? fixed(x.label, x.value) : x.fixed
          ? <div className="field" key={x.label}><span>{x.label}</span><div className="readonly">{x.value}</div></div>
          : text(`${side}.${x.label}`, x.label, x.value, (v) => set({ [side]: { ...form[side], [x.label]: v } }), { placeholder: EXAMPLES[x.label] && `e.g. ${EXAMPLES[x.label]}` })))}
      </div>
      {said[side] && <p className="muted discrete-form-note">They are from <DescriptionLink here={said[side]} />. To change one, close this form and choose it under {side === 'source' ? 'Source' : 'Receiver'} · {said[side].device}.</p>}
    </fieldset>
  );

  const state = <><option value="">Choose</option><option value="Ground">Ground</option><option value="Open">Open</option></>;
  return (
    <Panel title={title} note={editing ? <span className="mono">{id}</span> : <>Its ID will be <span className="mono">{id}</span></>}>
      <form
        ref={ref} className="discrete-form" aria-label={title} noValidate onSubmit={submit}
        onKeyDown={(e) => { if (e.key === 'Escape' && !e.nativeEvent.isComposing) onCancel(); }}
      >
        <Editing><div className="discrete-form-grid">
          {text('name', 'Name', form.name, (name) => set({ name }), { help: 'For example [Channel B Healthy]. Brackets are added for you.' })}
        </div>
        <fieldset>
          <legend>Logic</legend>
          <div className="discrete-form-grid">
            {ofWire('activeState') ? fixed('Active when the wire is', form.activeState) : select('activeState', 'Active when the wire is', form.activeState, (v) => set({ activeState: v as DiscreteForm['activeState'] }), state)}
            {text('trueLabel', 'Active means', form.trueLabel, (trueLabel) => set({ trueLabel }), { placeholder: 'e.g. Healthy' })}
            {text('falseLabel', 'Otherwise it means', form.falseLabel, (falseLabel) => set({ falseLabel }), { placeholder: 'e.g. Not healthy' })}
            {ofWire('unpowered') ? fixed('With the source unpowered it is', form.unpoweredSource) : select('unpoweredSource', 'With the source unpowered it is', form.unpoweredSource, (v) => set({ unpoweredSource: v as DiscreteForm['unpoweredSource'] }), state)}
          </div>
        </fieldset>
        <div className="discrete-form-ends">{end('from')}{end('to')}</div>
        {bothEnds && form.from.device !== form.to.device && (
          <fieldset>
            <legend>Link</legend>
            <div className="discrete-form-grid">
              {links.length > 0 && select('link', `Link from ${form.from.device} to ${form.to.device}`, link, (v) => set({ link: v }), <>
                <option value="">Choose</option>
                {links.map((l) => <option key={l.bus} value={l.bus}>{l.bus} · {plural(l.discretes.length, l.bus === form.own?.bus ? 'other discrete' : 'discrete')}</option>)}
                <option value={NEW}>New link</option>
              </>)}
              {left && <p className="warn discrete-form-note">{left} has no other discrete, so it is deleted.</p>}
              {link === NEW && text('busName', 'Name of the new link', form.busName, (busName) => set({ busName }))}
            </div>
          </fieldset>
        )}
        <div>
          <div className="discrete-form-ends">{electrical('source')}{electrical('receiver')}</div>
          <p className="muted discrete-form-note" style={{ marginTop: 10 }}>These belong to the link and apply to every discrete on it.{own ? (sharing ? ` A change here also applies to ${plural(sharing, 'other discrete')} on ${link}.` : '') : link && link !== NEW ? ` What ${link} already has is not changed here.` : ''}</p>
        </div></Editing>
        {missing.length > 0 && <p className="callout discrete-form-note">{editing ? 'Not set yet' : 'You can create it without these, and they will show as not set'}: {list(missing)}.</p>}
        <div className="row">
          <Editing><button type="submit" className="btn primary">{editing ? 'Apply' : 'Create'}</button></Editing>
          <button type="button" className="btn" onClick={onCancel}>Cancel</button>
          <span role="status" className="error discrete-form-note">{Object.keys(problems).length > 0 ? `Not ${editing ? 'changed' : 'created'} yet. Fix the marked fields first.` : ''}</span>
        </div>
      </form>
    </Panel>
  );
}

/** Says what deleting a discrete, or with no ID its link, takes with it, and what stands in the way. */
export function DeleteDiscrete({ project, bus, id, onDelete, onCancel }: { project: Project; bus: string; id?: string; onDelete: () => void; onCancel: () => void }) {
  const out = removal(project, bus, id);
  if (!out) return null;
  const what = id === undefined ? bus : out.discretes[0].name;
  const blocked = out.inUse.length > 0;
  return (
    <Panel title={`Delete ${what}`}>
      <div className="discrete-form-note" role="group" aria-label={`Delete ${what}`} onKeyDown={(e) => { if (e.key === 'Escape') onCancel(); }}>
        {blocked ? (
          <p className="callout warn">{bus} cannot be deleted while something else refers to it: {list(out.inUse)}.</p>
        ) : (
          <>
            {out.whole && id !== undefined && <p>It is the only discrete on {bus}, so the link is deleted with it.</p>}
            <ul className="discrete-form-list">
              {out.whole && <li>Deletes the link {bus}{out.discretes.length ? ` with ${list(out.discretes.map((d) => d.name))}` : ''}.</li>}
              <li>{out.pins.length ? `Frees ${plural(out.pins.length, 'pin')}: ${out.pins.join(', ')}. The connectors stay.` : 'No connector pin is assigned to it.'}</li>
              {out.software && <li>{out.software}</li>}
              {out.ports.length > 0 && <li>Removes {plural(out.ports.length, 'port')}: {out.ports.join(', ')}.</li>}
            </ul>
          </>
        )}
        <div className="row" style={{ marginTop: 12 }}>
          {!blocked && <Editing><button type="button" className="btn danger" onClick={onDelete}>Delete</button></Editing>}
          <button type="button" className="btn" onClick={onCancel} autoFocus>{blocked ? 'Close' : 'Cancel'}</button>
        </div>
      </div>
    </Panel>
  );
}
