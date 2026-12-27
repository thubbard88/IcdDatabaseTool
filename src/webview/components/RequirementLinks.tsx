import { useEffect, useId, useRef, useState } from 'react';
import { addLink, linkProblems, oneLine, removeLink, webAddress, type LinkForm } from '../../core/requirementLinks';
import { calledWithSource } from '../../core/sources';
import { useProject } from '../model/store';
import { leaving } from '../lib/openEdits';
import { useEdit } from './instances/SharedGate';
import type { Message } from '../../core/model/types';
import { useChanged, useUnapplied } from './Unapplied';
import { Editing } from './readOnly/Editing';

const BLANK: LinkForm = { id: '', title: '', url: '' };
const FIELDS: [key: keyof LinkForm, label: string, example: string][] = [
  ['id', 'Requirement ID', 'SYS-REQ-2210'], ['title', 'Title', ''], ['url', 'Web address (optional)', 'https://'],
];

/** The system requirements a message is linked to, with adding and removing. Give it the message's ID as key: what is typed belongs to one message. */
export function RequirementLinks({ message }: { message: Message }) {
  const { project: p } = useProject();
  const edit = useEdit();
  const [form, setForm] = useState<LinkForm>();
  useUnapplied('requirement', 'Link a requirement', useChanged(form));
  const [tried, setTried] = useState(false);
  const [done, setDone] = useState<{ id: string; linked: boolean }>();
  const uid = useId();
  const box = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const open = !!form;
  useEffect(() => { if (open) box.current?.querySelector('input')?.focus(); }, [open]);

  const problems = form && tried ? linkProblems(message, form) : {};
  // Said only while it is true: Undo may have taken it back.
  const said = !done || message.requirements.some((r) => r.id === done.id) !== done.linked ? '' : done.linked ? `Linked ${done.id}.` : `Removed the link to ${done.id}. Undo brings it back.`;
  const close = () => {
    setForm(undefined);
    setTried(false);
    // What had the focus goes away.
    opener.current?.focus();
  };
  const add = () => {
    if (!form) return;
    const wrong = FIELDS.find(([k]) => linkProblems(message, form)[k]);
    if (wrong) {
      setTried(true);
      document.getElementById(`${uid}-${wrong[0]}`)?.focus();
      return;
    }
    edit((p) => addLink(p, message.id, form), () => {
      setDone({ id: oneLine(form.id), linked: true });
      close();
    });
  };
  const remove = (id: string) => {
    edit((p) => removeLink(p, message.id, id), () => {
      setDone({ id, linked: false });
      opener.current?.focus();
    });
  };

  return (
    <div ref={box} style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13, marginBottom: 16 }}>
      {message.requirements.length === 0 && <div className="warn">No system requirement linked</div>}
      {message.requirements.length > 0 && (
        <ul className="msg-links" aria-label="Linked system requirements">
          {message.requirements.map((r, i) => {
            const url = webAddress(r.url);
            return (
              <li key={`${i} ${r.id}`}>
                <span>
                  {/* VS Code opens the link in the browser itself; elsewhere it gets a tab of its own, which learns nothing about this page. */}
                  {url ? <a className="mono" href={url} target="_blank" rel="noopener noreferrer" title={url}>{r.id}</a> : <span className="mono">{r.id}</span>} {r.title}
                  {r.url && !url && <span className="warn"> Its address is not a web address, so it cannot be opened.</span>}
                </span>
                <Editing><button type="button" className="msg-btn" aria-label={`Remove the link to ${r.id}`} onClick={() => remove(r.id)}>Remove</button></Editing>
              </li>
            );
          })}
        </ul>
      )}
      <p aria-live="polite" className={said ? 'secondary' : 'sr-only'} style={{ margin: 0 }}>{said}</p>
      {form && (
        <form
          aria-label={`Link a requirement to ${calledWithSource(p, message)}`} noValidate style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
          onSubmit={(e) => { e.preventDefault(); add(); }}
          onKeyDown={(e) => { if (e.key === 'Escape') close(); }}
        >
          <Editing>{FIELDS.map(([k, label, example]) => (
            <div key={k} className="field">
              <span><label htmlFor={`${uid}-${k}`}>{label}</label></span>
              <input
                id={`${uid}-${k}`} type="text" value={form[k]} placeholder={example} autoComplete="off" spellCheck={k === 'title'}
                aria-invalid={!!problems[k]} aria-describedby={problems[k] ? `${uid}-${k}-problem` : undefined}
                onChange={(e) => setForm({ ...form, [k]: e.target.value })}
              />
              {problems[k] && <em id={`${uid}-${k}-problem`} className="error" style={{ fontStyle: 'normal' }}>{problems[k]}</em>}
            </div>
          ))}</Editing>
          <div className="row">
            <Editing><button type="submit" className="btn primary">Add link</button></Editing>
            <button type="button" className="btn" onClick={close}>Cancel</button>
          </div>
        </form>
      )}
      <div>
        {/* Stays while the form is open, so that the focus has somewhere to return to. */}
        <Editing><button ref={opener} type="button" className="msg-btn dashed" aria-expanded={open} onClick={() => { if (open) leaving(close, 'requirement'); else { setDone(undefined); setForm(BLANK); } }}>
          Link a requirement
        </button></Editing>
      </div>
    </div>
  );
}
