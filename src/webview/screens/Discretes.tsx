import { useNamesAfterEdit } from '../components/bindings/BindingEffect';
import { useRef, useState, type MouseEvent } from 'react';
import type { ScreenProps } from '../App';
import { DeleteDiscrete, DiscreteEditor } from '../components/DiscreteEditor';
import { DiscreteEnd } from '../components/hardware/DiscreteEnd';
import { Rename } from '../components/Rename';
import { Columns, Id, KeyValue, Panel } from '../components/ui';
import { HINTS } from '../lib/hints';
import { readDiscrete } from '../../core/discretes';
import { nextDiscreteId, notSet, removeDiscrete, saveDiscrete, without, type DiscreteForm } from '../../core/discreteEdit';
import { rename } from '../../core/rename';
import { Go } from '../lib/router';
import { list } from '../../core/routing';
import { leaving } from '../lib/openEdits';
import { attempt } from '../lib/hardware/here';
import { useProject } from '../model/store';
import type { Project } from '../../core/model/types';
import { Editing } from '../components/readOnly/Editing';

export function Discretes({ param }: ScreenProps) {
  const { project, update } = useProject();
  const links = project.discreteLinks;
  const [selId, setSelId] = useState<string | undefined>(param);
  const [lastParam, setLastParam] = useState(param);
  if (param !== lastParam) {
    setLastParam(param);
    if (param) setSelId(param);
  }
  // A link to this screen names a discrete, or the bus it is on.
  const named = links.find((l) => l.discretes.some((d) => d.id === selId)) ?? links.find((l) => l.bus === selId);
  // What a link names and is not there is said, never replaced by the first one.
  const lost = param !== undefined && selId === param && !named;
  const link = named ?? (lost ? undefined : links[0]);
  const sel = link?.discretes.find((d) => d.id === selId) ?? link?.discretes[0];
  /** The form or question that is open, and the button to give the focus back to. */
  const [open, setOpen] = useState<{ kind: 'add' | 'edit' | 'delete' | 'rename'; bus: string; id?: string }>();
  const opener = useRef<HTMLElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const [done, setDone] = useState<{ text: string; missing: string[]; project: Project }>();
  const show = (e: MouseEvent<HTMLElement>, next: NonNullable<typeof open>) => {
    const from = e.currentTarget;
    leaving(() => { opener.current = from; setOpen(open?.kind === next.kind && open.id === next.id && open.bus === next.bus ? undefined : next); }, 'discrete', 'rename');
  };
  const close = () => { setOpen(undefined); (opener.current?.isConnected ? opener.current : addButton.current)?.focus(); };
  const [names, watchNames] = useNamesAfterEdit(project);
  /** Why the last edit was not made, such as a value that the description of an LRU says. */
  const [refused, setRefused] = useState<{ text: string; project: Project }>();
  /** One edit, and what is said about it for as long as it is the last one. */
  const apply = (change: (p: Project) => Project, text: string, missing: string[] = []): boolean => {
    const tried = attempt(project, change);
    setRefused('why' in tried ? { text: tried.why, project } : undefined);
    if ('why' in tried) return false;
    const { next } = tried;
    if (next === project) return true;
    watchNames();
    update((p) => (p === project ? next : change(p)));
    setDone({ text, missing, project: next });
    return true;
  };
  const save = (form: DiscreteForm) => {
    const id = form.own?.id ?? nextDiscreteId(project);
    const made = apply((p) => saveDiscrete(p, form), `${form.own ? 'Changed' : 'Added'} ${id}.`, notSet(without(project, form.own?.id), form));
    // What was typed stays in the form.
    if (!made) return;
    setSelId(id);
    close();
  };
  // Undo can take away what a form is about.
  const about = open && open.kind !== 'add' && !links.some((l) => l.bus === open.bus && (!open.id || l.discretes.some((d) => d.id === open.id))) ? undefined : open;
  const said = !about && done?.project === project ? done : undefined;

  return (
    <>
      <div className="io-bar">
        <Editing><button ref={addButton} type="button" className="btn primary" aria-expanded={about?.kind === 'add'} onClick={(e) => show(e, { kind: 'add', bus: '' })}>Add discrete</button></Editing>
      </div>
      {lost && <p role="alert" className="callout warn">{param} is not a discrete or a discrete link in this project. {links.length ? 'Choose one below.' : ''}</p>}
      {about && about.kind !== 'delete' && about.kind !== 'rename' && <DiscreteEditor key={about.id ?? 'new'} project={project} id={about.id} onCancel={close} onSave={save} />}
      {about?.kind === 'rename' && (
        <Rename
          key={about.bus} kind="buses" name={about.bus} onCancel={close}
          onRename={(name) => {
            apply((p) => rename(p, 'buses', about.bus, name), `Renamed ${about.bus} to ${name}.`);
            setOpen(undefined);
            if (selId === about.bus) setSelId(name);
            addButton.current?.focus();
          }}
        />
      )}
      {about?.kind === 'delete' && (
        <DeleteDiscrete
          key={`${about.bus}/${about.id}`} project={project} bus={about.bus} id={about.id} onCancel={close}
          onDelete={() => {
            apply((p) => removeDiscrete(p, about.bus, about.id), `Deleted ${about.id ?? about.bus}. Undo brings it back.`);
            setOpen(undefined);
            setSelId(about.id ? about.bus : undefined);
            addButton.current?.focus();
          }}
        />
      )}
      <p role="status" className={said ? `callout ${said.missing.length ? 'warn' : ''}` : 'sr-only'}>
        {said && `${said.text}${said.missing.length ? ` Not set: ${list(said.missing)}.` : ''}`}
      </p>
      {refused?.project === project && <p role="alert" className="callout warn">Not changed. {refused.text}</p>}
      {names}
      <Columns
        main={
          <>
            {links.map((l) => (
              <Panel key={l.bus} title={`${l.bus} · ${l.from} to ${l.to}`} note={<span className="mono muted">{project.buses.find((b) => b.name === l.bus)?.id}</span>}
                actions={<span className="row"><Go to="topology" param={l.bus} aria-label={`Show ${l.bus} on Topology`} style={{ fontSize: 13 }}>Show on Topology</Go><Editing><button type="button" className="btn" aria-expanded={about?.kind === 'rename' && about.bus === l.bus} aria-label={`Rename link ${l.bus}`} onClick={(e) => show(e, { kind: 'rename', bus: l.bus })}>Rename link</button><button type="button" className="btn danger" aria-expanded={about?.kind === 'delete' && about.bus === l.bus && !about.id} aria-label={`Delete link ${l.bus}`} onClick={(e) => show(e, { kind: 'delete', bus: l.bus })}>Delete link</button></Editing></span>}
              >
                <div className="scroll-x">
                  <table className="t" style={{ minWidth: 640 }}>
                    <thead>
                      <tr>
                        <th scope="col" style={{ width: '30%' }}>Discrete</th>
                        <th scope="col" style={{ width: '18%' }}>Type</th>
                        <th scope="col" style={{ width: '17%' }}>Active state</th>
                        <th scope="col" style={{ width: '18%' }}>Unpowered source</th>
                        <th scope="col" style={{ width: '17%' }}>Pins</th>
                      </tr>
                    </thead>
                    <tbody>
                      {l.discretes.map((d) => {
                        const on = d.id === sel?.id;
                        return (
                          <tr key={d.id} className={on ? 'selected' : undefined}>
                            <th scope="row">
                              <button
                                type="button"
                                aria-pressed={on}
                                onClick={() => (link?.bus === l.bus ? setSelId(d.id) : leaving(() => setSelId(d.id), 'field', 'hardwareUse'))}
                                style={{ background: 'none', border: 0, padding: 0, color: 'inherit', font: 'inherit', fontWeight: 500, textAlign: 'left' }}
                              >
                                {d.name}
                              </button>
                              <div><Id>{d.id}</Id></div>
                              {on && <span className="mono" style={{ color: 'var(--accent)' }}>Selected</span>}
                            </th>
                            <td>{d.type}</td>
                            <td>{d.activeState}</td>
                            <td>{d.unpoweredSource}</td>
                            <td>{d.pins || <span className="warn">Not set</span>}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </Panel>
            ))}
            {link && sel && (
              <Panel
                title={`${sel.name} · what the receiver reads`} hint={HINTS.discreteReads}
                actions={
                  <span className="row">
                    <Editing><button type="button" className="btn" aria-expanded={about?.kind === 'edit' && about.id === sel.id} onClick={(e) => show(e, { kind: 'edit', bus: link.bus, id: sel.id })}>Edit discrete</button>
                    <button type="button" className="btn danger" aria-expanded={about?.kind === 'delete' && about.id === sel.id} onClick={(e) => show(e, { kind: 'delete', bus: link.bus, id: sel.id })}>Delete discrete</button></Editing>
                  </span>
                }
              >
                <div className="scroll-x">
                  <table className="t" style={{ minWidth: 640 }}>
                    <thead>
                      <tr>
                        <th scope="col" style={{ width: '34%' }}>Condition</th>
                        <th scope="col" style={{ width: '18%' }}>Wire</th>
                        <th scope="col" style={{ width: '20%' }}>{link.to} reads</th>
                        <th scope="col" style={{ width: '28%' }}>Can the receiver tell the fault?</th>
                      </tr>
                    </thead>
                    <tbody>
                      {readDiscrete(sel, link.from).map((r) => (
                        <tr key={r.condition}>
                          <th scope="row">{r.condition}</th>
                          <td>{r.wire}</td>
                          <td><span className={r.safe ? (r.reads ? 'ok' : 'warn') : 'error'}>{r.label}</span></td>
                          <td>{r.safe ? r.verdict : <span className="error">{r.verdict}</span>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Panel>
            )}
          </>
        }
        aside={
          link && (
            <>
              <Panel title={<>Source · <Go to="devices" param={link.from}>{link.from}</Go></>}>{link.sourceUse ? <DiscreteEnd key={`${link.bus}/source`} link={link} shown={sel?.id} side="source" /> : <KeyValue rows={link.source} />}</Panel>
              <Panel title={<>Receiver · <Go to="devices" param={link.to}>{link.to}</Go></>}>{link.receiverUse ? <DiscreteEnd key={`${link.bus}/receiver`} link={link} shown={sel?.id} side="receiver" /> : <KeyValue rows={link.receiver} />}</Panel>
              <Panel title="Used by">
                <KeyValue rows={[[`${link.from} software`, undefined], [`${link.to} software`, undefined]]} />
              </Panel>
            </>
          )
        }
      />
    </>
  );
}
