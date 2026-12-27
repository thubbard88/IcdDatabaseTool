import { useEffect, useRef, useState } from 'react';
import {
  baseText, busTypeInUse, busTypeOf, draftForUnknown, draftOfType, newBusType, openOf, readBusType, removeBusType, saveBusType, settingDraft, startFrom, STEREOTYPES, stereotypeOf, unknownTypes,
  type BusTypeDraft, type SettingDraft,
} from '../../../core/busTypes';
import { builtInProtocols, busProtocols } from '../../../core/protocols';
import { list } from '../../../core/routing';
import { leaving } from '../../lib/openEdits';
import { useProject } from '../../model/store';
import { Panel } from '../ui';
import { useChanged, useUnapplied } from '../Unapplied';
import { Editing } from '../readOnly/Editing';

/** A type being made or changed. Kept on screen only, until it is saved. */
export interface TypeForm {
  draft: BusTypeDraft;
  /** The type it takes the place of. */
  was?: string;
}
export const newType = (): TypeForm => ({ draft: newBusType('shared') });

const keyOf = (f: TypeForm) => f.was ?? `new ${f.draft.settings[0].key}`;

/** The kinds of bus the project defines itself, and the form for one. */
export function BusTypes({ form, onForm: put, onSaved }: { form: TypeForm | undefined; onForm: (f: TypeForm | undefined) => void; onSaved: (name: string, isNew: boolean) => void }) {
  const { project, update } = useProject();
  /** Another form takes the place of the one that is open. */
  const onForm = (next: TypeForm) => { if (!form || keyOf(next) !== keyOf(form)) leaving(() => put(next), 'busType'); };
  const types = project.busTypes ?? [];
  const unknown = unknownTypes(project);
  return (
    <Panel title="Bus types" note="Kinds of bus this project defines itself" actions={<Editing><button type="button" className="btn" onClick={() => onForm(newType())}>Define a bus type</button></Editing>}>
      {!types.length && !form && <p className="muted" style={{ fontSize: 13 }}>None yet. Define one for a bus that is not in the protocol list, such as an in-house or time-triggered bus.</p>}
      {types.length > 0 && (
        <div className="scroll-x">
          <table className="t" aria-label="Bus types" style={{ minWidth: 640 }}>
            <thead><tr><th scope="col">Bus type</th><th scope="col">Starts from</th><th scope="col">Used by</th><th scope="col">Left open</th><th scope="col">Actions</th></tr></thead>
            <tbody>
              {types.map((t) => {
                const used = busTypeInUse(project, t.name);
                return (
                  <tr key={t.name}>
                    <th scope="row">{t.name}{t.description && <div className="muted" style={{ fontWeight: 400 }}>{t.description}</div>}</th>
                    <td>{baseText(t)}</td>
                    <td>{used.length ? `${used.join('. ')}.` : 'Nothing'}</td>
                    <td>{openOf(t).join(' ') || 'Nothing'}</td>
                    <td>
                      <Editing><div className="row">
                        <button type="button" className="btn" aria-label={`Edit ${t.name}`} onClick={() => onForm({ draft: draftOfType(t), was: t.name })}>Edit</button>
                        <button type="button" className="btn" aria-label={`Copy ${t.name}`} onClick={() => onForm({ draft: { ...draftOfType(t), name: '' } })}>Copy</button>
                        <button
                          type="button" className="btn danger" aria-label={`Delete ${t.name}`} disabled={used.length > 0} title={used.length ? `Cannot delete: ${used.join(', ')}.` : undefined}
                          onClick={() => { update((p) => removeBusType(p, t.name)); if (form?.was === t.name) put(undefined); }}
                        >
                          Delete
                        </button>
                      </div></Editing>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {unknown.map((name) => (
        <div key={name} className="callout warn row" style={{ marginTop: 12 }}>
          <span style={{ flex: '1 1 240px' }}>{name} is used here and is an unknown bus type. Nothing about it is worked out.</span>
          <Editing><button type="button" className="btn" onClick={() => onForm({ draft: draftForUnknown(project, name) })}>Define {name}</button></Editing>
        </div>
      ))}
      {form && <Editor key={keyOf(form)} form={form} onClose={() => put(undefined)} onSaved={onSaved} />}
    </Panel>
  );
}

function Editor({ form, onClose, onSaved }: { form: TypeForm; onClose: () => void; onSaved: (name: string, isNew: boolean) => void }) {
  const { project, update } = useProject();
  const [d, setD] = useState(form.draft);
  useUnapplied('busType', form.was ? `Edit ${form.was}` : 'New bus type', useChanged(d));
  const [tried, setTried] = useState(false);
  // The form opens below what was pressed, so take the focus, and with it the view, there.
  const at = useRef<HTMLFormElement>(null);
  useEffect(() => at.current?.querySelector('input')?.focus(), []);
  const was = form.was !== undefined && busTypeOf(project, form.was) ? form.was : undefined;
  const { type, problems, open } = readBusType(project, d, was);
  const like = stereotypeOf(d.base);
  const buses = project.buses.filter((b) => b.protocol === was).map((b) => b.name);
  const protocols = busProtocols().filter((x) => builtInProtocols().includes(x));

  const field = (label: string, key: 'name' | 'description' | 'maxPayload' | 'overhead' | 'bitsPerByte' | 'noun' | 'max', hint?: string, placeholder?: string) => (
    <label className="field" style={{ flex: '1 1 200px' }}>
      <span>{label}</span>
      <input value={d[key]} placeholder={placeholder} aria-label={label} onChange={(e) => setD({ ...d, [key]: e.target.value })} />
      {hint && <span className="muted">{hint}</span>}
    </label>
  );
  const setSetting = (s: SettingDraft, part: Partial<SettingDraft>) => setD({ ...d, settings: d.settings.map((x) => (x.key === s.key ? { ...x, ...part } : x)) });

  return (
    <form
      ref={at} className="callout" aria-label={was ? `Edit ${was}` : 'New bus type'} style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 14 }} noValidate
      onSubmit={(e) => {
        e.preventDefault();
        setTried(true);
        if (problems.length) return;
        update((p) => saveBusType(p, type, was));
        onSaved(type.name, was === undefined);
      }}
    >
      <Editing><div className="row" style={{ alignItems: 'flex-start' }}>
        {field('Bus type name', 'name', undefined, 'For example TTP')}
        {field('Description', 'description')}
        <label className="field" style={{ flex: '1 1 200px' }}>
          <span>Start from</span>
          <select aria-label="Start from" value={d.base} disabled={was !== undefined} onChange={(e) => setD(startFrom(d, e.target.value))}>
            <optgroup label="General">{Object.entries(STEREOTYPES).map(([id, s]) => <option key={id} value={id}>{s.label}</option>)}</optgroup>
            <optgroup label="Same rules as">{[...protocols, ...(like || protocols.includes(d.base) ? [] : [d.base])].map((x) => <option key={x}>{x}</option>)}</optgroup>
          </select>
          <span className="muted">{like ? like.text : `Load, delay, frame sizes and IDs are worked out as for ${d.base}.`}{was !== undefined ? ' This cannot be changed afterwards.' : ''}</span>
        </label>
        <label className="field"><span>Colour</span><input type="color" aria-label="Colour" value={d.color} style={{ width: 64, height: 36, padding: 2 }} onChange={(e) => setD({ ...d, color: e.target.value })} /></label>
      </div>

      <div>
        <h3 style={{ fontSize: 14, marginBottom: 6 }}>Settings of a bus</h3>
        <div className="scroll-x">
          <table className="t" aria-label="Settings of the bus type" style={{ minWidth: 760 }}>
            <thead><tr><th scope="col">Setting</th><th scope="col">Unit</th><th scope="col">Starts with</th><th scope="col" style={{ width: '38%' }}>What it is</th><th scope="col">Remove</th></tr></thead>
            <tbody>
              {d.settings.map((s, i) => {
                const name = s.name || `setting ${i + 1}`;
                return (
                  <tr key={s.key}>
                    <td>{s.fixed ? s.name : <input aria-label={`Name of setting ${i + 1}`} value={s.name} style={{ width: '100%' }} onChange={(e) => setSetting(s, { name: e.target.value })} />}</td>
                    <td>{s.fixed ? <span className="muted">In the text</span> : <input aria-label={`Unit of ${name}`} value={s.unit} placeholder="None" style={{ width: 80 }} onChange={(e) => setSetting(s, { unit: e.target.value })} />}</td>
                    <td><input aria-label={`Start value of ${name}`} value={s.value} placeholder="Not set" style={{ width: '100%' }} onChange={(e) => setSetting(s, { value: e.target.value })} /></td>
                    <td><input aria-label={`Description of ${name}`} value={s.description} placeholder="Optional" style={{ width: '100%' }} onChange={(e) => setSetting(s, { description: e.target.value })} /></td>
                    <td>{s.fixed ? <span className="muted">Always there</span> : <button type="button" className="btn" aria-label={`Remove ${name}`} onClick={() => setD({ ...d, settings: d.settings.filter((x) => x.key !== s.key) })}>Remove</button>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <button type="button" className="btn" style={{ marginTop: 8 }} onClick={() => setD({ ...d, settings: [...d.settings, settingDraft()] })}>Add setting</button>
      </div>

      {like && (
        <div>
          <h3 style={{ fontSize: 14, marginBottom: 6 }}>Frames</h3>
          <p className="muted" style={{ marginBottom: 8 }}>Leave blank what you do not know. Figures that need it are then shown as not assessed.</p>
          <div className="row" style={{ alignItems: 'flex-start' }}>
            {field('Largest payload, bytes', 'maxPayload')}
            {field('Overhead of a frame, bits', 'overhead', 'Everything sent besides the payload, with the gap before the next frame.')}
            {field('Bits for each payload byte', 'bitsPerByte', '8 if nothing is added, 10 with a start and a stop bit.')}
          </div>
          <div className="row" style={{ alignItems: 'flex-start', marginTop: 10 }}>
            <label className="field" style={{ flex: '1 1 200px' }}>
              <span>Frames are addressed by</span>
              <select aria-label="Frames are addressed by" value={d.address} onChange={(e) => setD({ ...d, address: e.target.value as BusTypeDraft['address'] })}>
                <option value="">Not known</option><option value="number">A number</option><option value="text">Text</option><option value="none">Nothing, frames have no ID</option>
              </select>
            </label>
            {(d.address === 'number' || d.address === 'text') && field('What the ID is called', 'noun', undefined, 'frame ID')}
            {d.address === 'number' && field('Largest ID', 'max', 'Blank if any 32-bit number will do.', '0x7FF')}
          </div>
        </div>
      )}</Editing>

      {open.length > 0 && <div><strong style={{ fontWeight: 600 }}>Left open</strong><ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>{open.map((x) => <li key={x}>{x}</li>)}</ul></div>}
      {buses.length > 0 && <p className="secondary">{list(buses)} {buses.length === 1 ? 'has' : 'have'} this type. New rules count there at once. New settings are added there, and values that are filled in stay.</p>}
      {tried && problems.length > 0 && <div className="error" role="alert">{problems.map((x) => <p key={x}>{x}</p>)}</div>}
      <div className="row">
        <Editing><button type="submit" className="btn primary">{was ? 'Apply' : 'Create bus type'}</button></Editing>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}
