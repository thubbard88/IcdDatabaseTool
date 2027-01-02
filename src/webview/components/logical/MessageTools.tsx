import { bindingEffect } from '../../../core/bindings/follow';
import { linksLost } from '../../../core/blocks/bindings';
import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  NEW_SUBSYSTEM, addMessage, addSubsystem, addToMessage, addable, deleteMessage, deleteSubsystem, editMessage, messageForm, messageProblems, messageReferences, soleSender,
  renameSubsystem, subsystemProblem, subsystemUses, takeOut, type MessageForm,
} from '../../../core/editMessage';
import { AddButtons } from '../AddButtons';
import { quickTitle } from '../../lib/addWords';
import { FILES } from '../../lib/files';
import { beginMessage } from '../../lib/addMessageSession';
import { Go, navigate } from '../../lib/router';
import { list, plural, signalById } from '../../../core/routing';
import { calledWithSource, publishedBy } from '../../../core/sources';
import { nextId } from '../../../core/usedIds';
import { useProject } from '../../model/store';
import { useEdit } from '../instances/SharedGate';
import type { Message } from '../../../core/model/types';
import { Panel } from '../ui';
import { Ask } from './Ask';
import { useChanged, useUnapplied } from '../Unapplied';
import { applied, leaving } from '../../lib/openEdits';
import { Editing } from '../readOnly/Editing';
import { useDone } from '../useDone';

type Open = 'new' | 'edit' | 'signals' | 'delete' | 'subsystems';

/** The revision that a message is an instance of, and the LRUs that send that revision. */
export interface SharedAs { name: string; lrus: string[]; released: boolean }

/** Creates and edits messages and subsystems. Stands above the message on screen, and works without one. */
export function MessageTools({ message: m, shared }: { message?: Message; shared?: SharedAs }) {
  const { project: p, opening, source } = useProject();
  const edit = useEdit();
  const [shown, setShown] = useState<{ what: Open; for?: string }>();
  const [text, setSaid] = useDone();
  /** The message that is open when something is said. The line goes when another is opened. */
  const [saidAt, setSaidAt] = useState<string>();
  const said = saidAt === m?.id ? text : '';
  const line = useRef<HTMLParagraphElement>(null);
  const asker = useRef<HTMLElement | null>(null);
  // Several LRUs can publish one of this name.
  const called = m && calledWithSource(p, m);
  const sender = m && soleSender(p, m.id);
  // Name and signals belong to the revision, and so to every LRU that sends it. Only deleting is for one LRU.
  const edited = shared ? `${shared.name}${forAll(shared)}` : called;
  // A form about one message does not stay open over another.
  const open = shown && (shown.what === 'new' || shown.what === 'subsystems' || shown.for === m?.id) ? shown.what : undefined;
  const toggle = (what: Open, from: HTMLElement) => {
    leaving(() => {
      asker.current = from;
      setSaid('');
      setShown(open === what ? undefined : { what, for: m?.id });
    }, 'message', 'subsystem');
  };
  const close = () => {
    setShown(undefined);
    asker.current?.focus();
  };
  const done = (text: string, at?: string) => {
    setShown(undefined);
    setSaid(text);
    setSaidAt(at);
    line.current?.focus();
  };
  const button = (what: Open, label: string, whose = '') => <button type="button" className="btn" data-ask={label} aria-expanded={open === what} onClick={(e) => toggle(what, e.currentTarget)}>{label}{whose}</button>;

  return (
    <div className="edit-bar">
      <div className="edit-bar-head">
        <div className="row">
          <Editing><AddButtons
            what="message" full="Its signals, its route and its frames, step by step" quick="Only its name, subsystem and description, without signals or a bus"
            open={open === 'new'} onQuick={(e) => toggle('new', e.currentTarget)}
            onFull={() => beginMessage(p, { opening, folder: source.folder }, { screen: 'messages', ...(m ? { param: m.id } : {}) })}
          /></Editing>
          <Editing>{button('subsystems', 'Subsystems')}</Editing><Go to="baselines" param={FILES} className="btn">Import and export</Go></div>
        {m && <div className="row" role="group" aria-label={`Change ${called}`}><Editing>{button('edit', 'Edit message', shared && forAll(shared))}{button('signals', 'Change signals', shared && forAll(shared))}{button('delete', 'Delete message', shared && ` of ${publishedBy(p, m) || m.id}`)}</Editing></div>}
      </div>
      {shared?.released && <p className="muted">{shared.name} is released. A change to it goes into a new revision.</p>}
      <p ref={line} tabIndex={-1} aria-live="polite" className={said ? 'ok' : 'sr-only'} style={{ fontSize: 13 }}>{said}</p>
      {open === 'new' && (
        <MessageFields
          title={quickTitle('a message')} note={<>Its ID will be <span className="mono">{nextId(p, 'messages')}</span></>} submit="Create message" onCancel={close}
          onSubmit={(f) => {
            const id = nextId(p, 'messages');
            edit((q) => addMessage(q, f), () => {
              applied('message');
              navigate('messages', id);
              done(`Created ${f.name.trim()}. Next, use Change signals to fill it.`, id);
            });
          }}
        />
      )}
      {open === 'edit' && m && (
        <MessageFields
          key={m.id} title={`Edit ${edited}`} note={!shared && <span className="mono">{m.id}</span>} message={m} submit="Apply" onCancel={close}
          onSubmit={(f) => {
            edit((q) => editMessage(q, m.id, f), close);
          }}
        />
      )}
      {open === 'signals' && m && <MessageSignals key={m.id} message={m} called={edited!} onClose={close} />}
      {open === 'subsystems' && <Subsystems onClose={close} />}
      {open === 'delete' && m && (
        <Ask
          title={`Delete ${called}?`} refused={`${called} cannot be deleted`} references={messageReferences(p, m.id)} action="Confirm deletion" onCancel={close}
          onDo={() => {
            edit((q) => deleteMessage(q, m.id), () => {
              // Named, so that a message picked earlier is not looked for again.
              const next = p.messages.find((x) => x.id !== m.id)?.id;
              navigate('messages', next);
              done(`Deleted ${called} (${m.id}). Undo brings it back until you save.`, next);
            });
          }}
        >
          {messageReferences(p, m.id).length > 0 && sender && <p>To take {sender} out of the project as well, <Go to="devices" param={p.devices.find((d) => d.id === sender)?.uid ?? sender} target={{ show: 'delete' }}>delete {sender}</Go>. Its messages, their frames and routes go with it in one step, after a review.</p>}
          {messageReferences(p, m.id).length === 0 && (
            <ul className="edit-list">
              <li>{m.signalIds.length ? `Its ${plural(m.signalIds.length, 'signal')} ${m.signalIds.length === 1 ? 'stays' : 'stay'} in the catalogue.` : 'It holds no signals.'}</li>
              {m.requirements.length > 0 && <li>Its links to {list(m.requirements.map((r) => r.id))} go with it.</li>}
              {linksLost(p, [m.id]) && <li>{linksLost(p, [m.id])}</li>}
              <li>{m.id} is never used again.</li>
            </ul>
          )}
        </Ask>
      )}
    </div>
  );
}

const forAll = ({ lrus }: SharedAs) => (lrus.length > 1 ? ` for all ${lrus.length} LRUs` : ` for ${lrus[0]}`);

function MessageFields({ title, note, message, submit, onSubmit, onCancel }: { title: string; note: ReactNode; message?: Message; submit: string; onSubmit: (f: MessageForm) => void; onCancel: () => void }) {
  const { project: p } = useProject();
  const [form, setForm] = useState(() => messageForm(p, message));
  useUnapplied('message', title, useChanged(form));
  const [tried, setTried] = useState(false);
  const box = useRef<HTMLFormElement>(null);
  const uid = useId();
  const problems = tried ? messageProblems(p, form, message?.id) : {};
  const set = (patch: Partial<MessageForm>) => setForm({ ...form, ...patch });
  const go = (e: FormEvent) => {
    e.preventDefault();
    const now = messageProblems(p, form, message?.id);
    if (!Object.keys(now).length) return onSubmit(form);
    setTried(true);
    [...box.current!.querySelectorAll<HTMLElement>('[data-field]')].find((x) => x.dataset.field! in now)?.focus();
  };
  const control = (field: string) => ({ 'data-field': field, 'aria-invalid': !!problems[field], 'aria-describedby': problems[field] ? uid + field : undefined });
  const problem = (field: string) => problems[field] && <span id={uid + field} className="error">{problems[field]}</span>;
  return (
    <Panel title={title} note={note}>
      <form ref={box} className="edit-fields" aria-label={title} noValidate onSubmit={go} onKeyDown={(e) => { if (e.key === 'Escape' && !e.nativeEvent.isComposing) onCancel(); }}>
        <Editing><div className="field">
          <label className="field"><span>Name</span><input type="text" autoFocus autoComplete="off" value={form.name} onChange={(e) => set({ name: e.target.value })} {...control('name')} /></label>
          {problem('name')}
        </div>
        <div className="field">
          <label className="field">
            <span>Subsystem</span>
            <select value={form.subsystem} onChange={(e) => set({ subsystem: e.target.value })} {...control('subsystem')}>
              {!p.subsystems.some((s) => s.id === form.subsystem) && form.subsystem !== NEW_SUBSYSTEM && <option value={form.subsystem}>Choose a subsystem</option>}
              {p.subsystems.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              <option value={NEW_SUBSYSTEM}>New subsystem</option>
            </select>
          </label>
          {problem('subsystem')}
        </div>
        {form.subsystem === NEW_SUBSYSTEM && (
          <div className="field">
            <label className="field"><span>Name of the new subsystem</span><input type="text" autoComplete="off" value={form.newSubsystem} onChange={(e) => set({ newSubsystem: e.target.value })} {...control('newSubsystem')} /></label>
            {problem('newSubsystem')}
          </div>
        )}
        <label className="field"><span>Description</span><textarea rows={3} value={form.description} onChange={(e) => set({ description: e.target.value })} /></label></Editing>
        <div className="row">
          <Editing><button type="submit" className="btn primary">{submit}</button></Editing>
          <button type="button" className="btn" onClick={onCancel}>Cancel</button>
        </div>
      </form>
    </Panel>
  );
}

/** Which signals the message holds. Taking one out also takes it out of the message's frames, so it is asked first. */
function MessageSignals({ message: m, called, onClose }: { message: Message; called: string; onClose: () => void }) {
  const { project: p } = useProject();
  const edit = useEdit();
  const [find, setFind] = useState('');
  const [removing, setRemoving] = useState<string>();
  const [said, setSaid] = useDone();
  const line = useRef<HTMLParagraphElement>(null);
  const asker = useRef<HTMLElement | null>(null);
  const words = find.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const found = addable(p, m).filter((s) => words.every((w) => `${s.name} ${s.id} ${s.unit ?? ''}`.toLowerCase().includes(w)));
  const some = found.slice(0, 20);
  const out = removing ? takeOut(p, m.id, removing) : undefined;
  const name = (id: string) => signalById(p, id)?.name ?? id;
  const tell = (text: string) => {
    setSaid(text);
    line.current?.focus();
  };
  return (
    <Panel title={`Signals in ${called}`} note={plural(m.signalIds.length, 'signal')} actions={<button type="button" className="btn" onClick={onClose}>Close</button>}>
      <div className="edit-fields">
        <p ref={line} tabIndex={-1} aria-live="polite" className={said ? 'ok' : 'sr-only'}>{said}</p>
        {m.signalIds.length === 0 ? <p className="muted">No signals in this message yet.</p> : (
          <div className="scroll-x">
            <table className="t edit-table" aria-label={`Signals in ${called}`}>
              <tbody>
                {m.signalIds.map((id) => (
                  <tr key={id}>
                    <th scope="row"><Go to="signals" param={id}>{name(id)}</Go> <span className="mono muted">{id}</span></th>
                    <td style={{ textAlign: 'right' }}>
                      <Editing><button type="button" className="btn" aria-label={`Take ${name(id)} out`} onClick={(e) => { asker.current = e.currentTarget; setSaid(''); setRemoving(id); }}>Take out</button></Editing>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {removing && out && (
          <Ask
            title={`Take ${name(removing)} out of ${called}?`} action="Confirm" onCancel={() => { setRemoving(undefined); asker.current?.focus(); }}
            onDo={() => {
              edit((q) => takeOut(q, m.id, removing)?.project ?? q, () => {
                setRemoving(undefined);
                tell(`Took ${name(removing)} out of ${called}. It stays in the catalogue.`);
              });
            }}
          >
            <ul className="edit-list">
              {out.lose.length > 0 && <li><strong>{list(out.lose)} will no longer receive it.</strong></li>}
              {out.frames.map((f) => (
                <li key={f.at}>
                  Leaves the frame on {f.at}
                  {f.fields.length > 0 && `. The bits of ${list(f.fields)} become spare, and nothing else moves`}
                  {f.shared.length > 0 && `. ${list(f.shared)} also holds other signals, so it stays without this one. Check its description`}
                  {f.empty && '. That leaves the frame with no signals. Remove the frame if it is not needed'}.
                </li>
              ))}
              {out.channels.map((at) => <li key={at}>Removes the analog channel on {at}, with every figure stated for it.</li>)}
              {bindingEffect(p, out.project).map((t) => <li key={t}>{t}</li>)}
              {!out.lose.length && !out.frames.length && !out.channels.length && !out.mappings.length && <li>No frame, channel, LRU or software mapping is affected.</li>}
            </ul>
          </Ask>
        )}
        <label className="field">
          <span>Add a signal from the catalogue</span>
          <input type="search" placeholder="Name, ID or unit" value={find} onChange={(e) => setFind(e.target.value)} />
        </label>
        {some.length === 0 ? <p className="muted">{words.length ? 'No signal matches.' : 'Every signal in the catalogue is in this message already.'} <Go to="signals">Signal catalogue</Go></p> : (
          <Editing><div className="chips" role="group" aria-label="Signals to add">
            {some.map((s) => (
              <button key={s.id} type="button" className="chip" title={s.id} aria-label={`Add ${s.name}`} onClick={() => edit((q) => addToMessage(q, m.id, s.id), () => { setRemoving(undefined); tell(`Added ${s.name}. Frames and analog links that already exist do not carry it yet.`); })}>
                {s.name}{s.unit ? <span className="muted"> · {s.unit}</span> : null}
              </button>
            ))}
          </div></Editing>
        )}
        {found.length > some.length && <p className="muted">{found.length - some.length} more. Type to narrow the list.</p>}
      </div>
    </Panel>
  );
}

function Subsystems({ onClose }: { onClose: () => void }) {
  const { project: p, update } = useProject();
  const [editing, setEditing] = useState<{ id: string; name: string }>();
  const [name, setName] = useState('');
  useUnapplied('subsystem', 'Subsystems', name.trim() !== '' || (!!editing && editing.name !== p.subsystems.find((s) => s.id === editing.id)?.name));
  const [problem, setProblem] = useState<{ at: string; text: string }>();
  const uid = useId();
  const box = useRef<HTMLDivElement>(null);
  const attempt = (at: string, text: string | undefined, act: () => void) => {
    setProblem(text ? { at, text } : undefined);
    if (!text) act();
  };
  const back = (id: string) => {
    setEditing(undefined);
    setTimeout(() => [...box.current?.querySelectorAll<HTMLElement>('[data-rename]') ?? []].find((x) => x.dataset.rename === id)?.focus());
  };
  const describe = (at: string) => ({ 'aria-invalid': problem?.at === at, 'aria-describedby': problem?.at === at ? uid : undefined });
  const wrong = (at: string) => problem?.at === at && <span id={uid} role="alert" className="error">{problem.text}</span>;
  return (
    <Panel title="Subsystems" note="They group messages in the project tree" actions={<button type="button" className="btn" onClick={onClose}>Close</button>}>
      <div ref={box} className="edit-fields">
        {p.subsystems.length === 0 ? <p className="muted">No subsystems yet.</p> : (
          <div className="scroll-x">
            <table className="t edit-table" aria-label="Subsystems" style={{ minWidth: 440 }}>
              <thead><tr><th scope="col">Name</th><th scope="col" style={{ width: '22%' }}>Used by</th><th scope="col" style={{ width: '38%' }}><span className="sr-only">Change</span></th></tr></thead>
              <tbody>
                {p.subsystems.map((s) => {
                  const { messages, devices } = subsystemUses(p, s.id);
                  const mine = editing?.id === s.id ? editing : undefined;
                  const rename = () => attempt(s.id, subsystemProblem(p, mine!.name, s.id), () => { update((q) => renameSubsystem(q, s.id, mine!.name)); back(s.id); });
                  return (
                    <tr key={s.id}>
                      <th scope="row">
                        {mine ? (
                          <>
                            <Editing><input
                              type="text" autoFocus aria-label={`New name of ${s.name}`} value={mine.name} onChange={(e) => setEditing({ id: s.id, name: e.target.value })} {...describe(s.id)}
                              onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) rename(); if (e.key === 'Escape') back(s.id); }}
                            />
</Editing>                            {wrong(s.id)}
                          </>
                        ) : s.name}
                      </th>
                      <td>{plural(messages, 'message')}{devices > 0 && `, ${plural(devices, 'LRU')}`}</td>
                      <td>
                        <div className="row">
                          {mine ? <><Editing><button type="button" className="btn" onClick={rename}>Apply name</button></Editing><button type="button" className="btn" onClick={() => back(s.id)}>Cancel</button></> : (
                            <Editing>
                              <button type="button" className="btn" data-rename={s.id} aria-label={`Rename ${s.name}`} onClick={() => { setProblem(undefined); setEditing({ id: s.id, name: s.name }); }}>Rename</button>
                              <button
                                type="button" className="btn" aria-label={`Delete ${s.name}`} disabled={messages + devices > 0} title={messages ? 'Move its messages to another subsystem first' : devices ? 'Give its LRUs another subsystem on Installed LRUs first' : undefined}
                                onClick={() => { update((q) => deleteSubsystem(q, s.id)); box.current?.querySelector<HTMLElement>('form input')?.focus(); }}
                              >
                                Delete
                              </button>
                            </Editing>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {p.subsystems.some((s) => p.messages.some((m) => m.subsystemId === s.id)) && <p className="muted">A subsystem that holds messages cannot be deleted. Move them with Edit message first.</p>}
        <form className="field" onSubmit={(e) => { e.preventDefault(); attempt('', subsystemProblem(p, name), () => { update((q) => addSubsystem(q, name)); setName(''); }); }}>
          <Editing><label className="field"><span>New subsystem</span><input type="text" autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} {...describe('')} /></label>
          {wrong('')}
          <div className="row"><button type="submit" className="btn">Add subsystem</button></div></Editing>
        </form>
      </div>
    </Panel>
  );
}
