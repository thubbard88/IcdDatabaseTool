import { useEffect, useRef, useState } from 'react';
import { choiceName, choices, lruEntries, observerEntries, targetGone, withSetting, type Choice } from '../../lib/bindings/configurations';
import { addConfiguration, changeConfiguration, removeConfiguration, type Edited } from '../../lib/bindings/edit';
import { applied, leaving } from '../../lib/openEdits';
import { plural } from '../../lib/routing';
import { useProject } from '../../model/store';
import type { Configuration, Project } from '../../model/types';
import { useUnapplied } from '../Unapplied';
import { DraftInput } from './DraftInput';
import { useConfiguration } from './useConfiguration';

/** The value of a box for "takes the default": no target or setting is empty. */
const DEFAULT = '';

/** One setting. What it is now stays listed where it cannot be chosen any more. */
function Setting({ project, label, value, unset, onChange }: { project: Project; label: string; value: string; unset?: string; onChange: (v: string) => void }) {
  const offered: Choice[] = choices(project);
  const lost = value !== DEFAULT && !offered.some((x) => x.id === value);
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
      {unset !== undefined && <option value={DEFAULT}>{unset}</option>}
      {lost && <option value={value} disabled>{choiceName(project, value)}</option>}
      {offered.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
    </select>
  );
}

/** Makes, changes and removes configurations. Every edit counts at once, and Undo takes it back. */
export function ConfigurationEditor({ onClose }: { onClose: () => void }) {
  const { project, update, undo } = useProject();
  const [chosen, choose] = useConfiguration();
  const box = useRef<HTMLDialogElement>(null);
  const head = useRef<HTMLHeadingElement>(null);
  const [failed, setFailed] = useState('');
  const [removed, setRemoved] = useState('');
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    box.current?.showModal?.();
    head.current?.focus();
    return () => { if (back?.isConnected) back.focus(); };
  }, []);

  const edit = (change: (p: Project) => Edited): string | undefined => {
    let done: Edited | undefined;
    update((p) => { done = change(p); return done.project ?? p; });
    setFailed(done?.refused ?? '');
    setRemoved('');
    return done?.id;
  };
  const newer = project.integrationNewer !== undefined;
  const close = () => leaving(onClose, 'configuration');
  const all = project.configurations ?? [];

  return (
    <dialog
      ref={box} open={'showModal' in HTMLDialogElement.prototype ? undefined : true}
      className="bd-configs" aria-labelledby="bd-configs" onCancel={(e) => { e.preventDefault(); close(); }}
    >
      <div className="stack">
        <div className="bd-configs-head">
          <h3 id="bd-configs" ref={head} tabIndex={-1}>Configurations</h3>
          <button type="button" className="btn" onClick={close}>Close</button>
        </div>
        <p className="secondary">A configuration says what each LRU runs as. It is saved beside the design and changes nothing in it.</p>
        {newer && <p className="callout warn">Made by a newer version of ICD Workbench, so it can be looked at here and not changed. Update the extension.</p>}
        {failed && <p className="callout warn" role="alert">{failed}</p>}
        {removed && (
          <div className="callout row" role="status">
            <span>{removed} is removed.</span>
            <button type="button" className="btn" onClick={() => { undo(); setRemoved(''); }}>Undo</button>
          </div>
        )}
        {all.length > 0 && (
          <label className="field">
            <span>Configuration to edit</span>
            <select value={chosen?.id ?? ''} onChange={(e) => { setFailed(''); choose(e.target.value); }}>
              <option value="">None chosen</option>
              {all.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
        )}
        {!newer && <NewConfiguration project={project} onMake={(fields) => {
          const id = edit((p) => addConfiguration(p, { ...fields, lrus: {} }));
          if (id) choose(id);
          return !!id;
        }} />}
        {chosen && (
          <fieldset className="bd-configs-of stack" disabled={newer} aria-label={chosen.name}>
            <One
              key={chosen.id} project={project} configuration={chosen}
              onChange={(patch) => { edit((p) => changeConfiguration(p, chosen.id, patch)); }}
              onRemove={() => {
                const name = chosen.name;
                if (edit((p) => removeConfiguration(p, chosen.id))) setRemoved(name);
              }}
            />
          </fieldset>
        )}
      </div>
    </dialog>
  );
}

function NewConfiguration({ project, onMake }: { project: Project; onMake: (fields: { name: string; default: string }) => boolean }) {
  const [name, setName] = useState('');
  const [other, setOther] = useState('hardware');
  useUnapplied('configuration', 'New configuration', name !== '');
  return (
    <form className="row bd-configs-new" aria-label="New configuration" onSubmit={(e) => { e.preventDefault(); if (onMake({ name: name.trim(), default: other })) { applied('configuration'); setName(''); } }}>
      <label className="field"><span>Name of a new configuration</span><input type="text" value={name} onChange={(e) => setName(e.target.value)} /></label>
      <label className="field"><span>Its LRUs run as</span><Setting project={project} label="Its LRUs run as" value={other} onChange={setOther} /></label>
      <button type="submit" className="btn">Make configuration</button>
    </form>
  );
}

/** The settings of one configuration. */
function One({ project, configuration: c, onChange, onRemove }: { project: Project; configuration: Configuration; onChange: (patch: Partial<Configuration>) => void; onRemove: () => void }) {
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [bulk, setBulk] = useState(DEFAULT);
  const entries = lruEntries(project, c);
  const fallback = useRef<HTMLLabelElement>(null);
  const words = search.trim().toLowerCase();
  const shown = entries.filter((x) => `${x.name} ${x.title}`.toLowerCase().includes(words));
  // Only what is in view is set, so nothing changes out of sight.
  const selected = shown.filter((x) => !x.gone && picked.has(x.id)).map((x) => x.id);
  const able = shown.filter((x) => !x.gone);
  const unset = `Default (${choiceName(project, c.default)})`;
  const observers = observerEntries(project, c);
  const pick = (ids: string[], on: boolean) => setPicked((had) => {
    const next = new Set(had);
    for (const id of ids) {
      if (on) next.add(id);
      else next.delete(id);
    }
    return next;
  });
  const record = (id: string, on: boolean) => onChange({ observers: on ? [...(c.observers ?? []), id] : c.observers?.filter((x) => x !== id) });

  return (
    <>
      <div className="row">
        <label className="field"><span>Name</span><DraftInput type="text" value={c.name} onCommit={(name) => onChange({ name: name.trim() })} onLeave={() => fallback.current?.querySelector('select')?.focus()} /></label>
        <label className="field" ref={fallback}><span>Default, for an LRU not set below</span><Setting project={project} label="Default" value={c.default} onChange={(v) => onChange({ default: v })} /></label>
        <button type="button" className="btn danger" onClick={onRemove}>Remove configuration</button>
      </div>

      {observers.length > 0 && (
        <section className="stack" aria-label="Recorders">
          <h3>Recorders</h3>
          {observers.map((o) => (o.gone ? (
            <div key={o.id} className="row">
              <span>{o.name}</span>
              <button type="button" className="btn" aria-label={`Remove ${o.id}`} onClick={() => record(o.id, false)}>Remove</button>
            </div>
          ) : (
            <label key={o.id} className="row"><input type="checkbox" checked={o.on} onChange={(e) => record(o.id, e.target.checked)} /> {o.name} records</label>
          )))}
        </section>
      )}

      <section className="stack" aria-label="LRUs">
        <h3>LRUs</h3>
        <div className="row">
          <label className="field"><span>Find an LRU</span><input type="search" value={search} placeholder="Name or title" onChange={(e) => setSearch(e.target.value)} /></label>
          <label className="field"><span>Set the selected to</span><Setting project={project} label="Set the selected to" value={bulk} unset={unset} onChange={setBulk} /></label>
          <button
            type="button" className="btn" disabled={selected.length === 0}
            onClick={() => { onChange({ lrus: withSetting(c, selected, bulk || undefined) }); setPicked(new Set()); }}
          >
            {selected.length === 0 ? 'Set selected LRUs' : `Set ${plural(selected.length, 'LRU')}`}
          </button>
        </div>
        {entries.length === 0 ? <p className="muted">The project has no LRU yet.</p> : shown.length === 0 ? <p className="muted">No LRU matches {search.trim()}.</p> : (
          <table className="t">
            <thead>
              <tr>
                <th scope="col" className="bd-pick">
                  <input
                    type="checkbox" aria-label="Select all LRUs shown" disabled={able.length === 0}
                    checked={able.length > 0 && selected.length === able.length} onChange={(e) => pick(able.map((x) => x.id), e.target.checked)}
                  />
                </th>
                <th scope="col">LRU</th>
                <th scope="col">Runs as</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((x) => (
                <tr key={x.id} data-lru={x.id}>
                  <td className="bd-pick">{!x.gone && <input type="checkbox" aria-label={`Select ${x.name}`} checked={picked.has(x.id)} onChange={(e) => pick([x.id], e.target.checked)} />}</td>
                  <th scope="row">
                    <div>{x.name}</div>
                    <div className={x.gone ? 'bd-note problem' : 'bd-detail'}>{x.title}</div>
                  </th>
                  <td>
                    <div className="row">
                      {x.gone
                        ? <span>{choiceName(project, x.own!)}</span>
                        : <Setting project={project} label={`${x.name} runs as`} value={x.own ?? DEFAULT} unset={unset} onChange={(v) => onChange({ lrus: withSetting(c, [x.id], v || undefined) })} />}
                      {(x.gone || (x.own !== undefined && targetGone(project, x.own))) && (
                        <button type="button" className="btn" aria-label={`Remove the entry of ${x.name}`} onClick={() => onChange({ lrus: withSetting(c, [x.id], undefined) })}>Remove</button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}
