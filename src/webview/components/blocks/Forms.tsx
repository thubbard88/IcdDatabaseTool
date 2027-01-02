import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Editing } from '../readOnly/Editing';
import { useChanged, useUnapplied } from '../Unapplied';
import { RequirementsLost } from './requirements/RequirementsLost';
import type { Candidate, Removal } from './editing';

/** The small forms of the edits. Each stands where the person is, and says there why something was refused. */

/** The key of the one form that is open above the views. */
export const FORM_KEY = 'block-form';

/** Opens with the keyboard in it, closes with Escape, and gives the keyboard back when it was not moved on. */
function Box({ title, alert, onClose, children }: { title: string; alert?: boolean; onClose: () => void; children: ReactNode }) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => {
    (box.current?.querySelector<HTMLElement>('[name="first"]') ?? box.current?.querySelector<HTMLElement>('button'))?.focus();
    return () => {
      const now = document.activeElement;
      if ((!now || now === document.body) && opener?.isConnected) opener.focus();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div ref={box} className="callout bk-form-box" role={alert ? 'alertdialog' : 'dialog'} aria-labelledby={id} onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}>
      <h3 id={id}>{title}</h3>
      {children}
    </div>
  );
}

const Why = ({ why }: { why?: string }) => (why === undefined ? null : <p className="bk-why" role="alert">{why}</p>);

/** One value, asked for: a name, a rate or an order. `onDo` answers why it was refused, or nothing when it was done. */
export function Ask({ title, label, initial, onDo, onClose }: { title: string; label: string; initial: string; onDo: (text: string) => string | undefined; onClose: () => void }) {
  const [text, setText] = useState(initial);
  useUnapplied(FORM_KEY, title, useChanged(text), onClose);
  const [why, setWhy] = useState<string>();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const refused = onDo(text.trim());
    if (refused === undefined) onClose(); else setWhy(refused);
  };
  return (
    <Box title={title} onClose={onClose}>
      <form className="row" onSubmit={submit}>
        <Editing>
          <label>{label} <input name="first" value={text} onChange={(e) => setText(e.target.value)} onFocus={(e) => e.target.select()} /></label>
          <button type="submit" className="btn primary">OK</button>
        </Editing>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
      </form>
      <Why why={why} />
    </Box>
  );
}

export function AddBlock({ where, onDo, onClose }: { where: string; onDo: (name: string, kind: 'parent' | 'code' | 'chart' | 'logic') => string | undefined; onClose: () => void }) {
  const [name, setName] = useState('');
  const [kind, setKind] = useState<'parent' | 'code' | 'chart' | 'logic'>('code');
  useUnapplied('block-form', 'New block', useChanged([name, kind]), onClose);
  const [why, setWhy] = useState<string>();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const refused = onDo(name.trim(), kind);
    if (refused === undefined) onClose(); else setWhy(refused);
  };
  return (
    <Box title={`Add a block ${where}`} onClose={onClose}>
      <form className="row" onSubmit={submit}>
        <Editing>
          <label>Name <input name="first" value={name} onChange={(e) => setName(e.target.value)} /></label>
          <label>Kind <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
            <option value="code">code block</option><option value="chart">chart block</option><option value="logic">logic block</option><option value="parent">parent block</option>
          </select></label>
          <button type="submit" className="btn primary">Add</button>
        </Editing>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
      </form>
      <Why why={why} />
    </Box>
  );
}

export function ConfirmRemoval({ removal, again, onDo, onClose }: { removal: Removal; again?: boolean; onDo: () => void; onClose: () => void }) {
  return (
    <Box title={removal.title} alert onClose={onClose}>
      {again && <p className="bk-why" role="alert">The project has changed since this was shown. Look at it again.</p>}
      <p>This goes with it:</p>
      <ul>{removal.gone.map((g) => <li key={`${g.what} ${g.id}`}>{g.text}</li>)}</ul>
      {removal.blocks && <RequirementsLost blocks={removal.blocks} />}
      <div className="row">
        <Editing><button type="button" className="btn danger" onClick={onDo}>{removal.button}</button></Editing>
        <button type="button" className="btn" onClick={onClose}>Keep it</button>
      </div>
    </Box>
  );
}

/** "Join to": the ports at which a line from `from` can end. `backwards`: from which it can start. Without `from`, the start is chosen first. */
export function Join({ starts, from, backwards, targets, onFrom, onDo, onClose }: {
  starts: { id: string; text: string }[];
  from?: { id: string; text: string };
  backwards?: boolean;
  targets: Candidate[];
  onFrom: (id: string) => void;
  onDo: (to: string, delayed?: boolean) => string | undefined;
  onClose: () => void;
}) {
  const [why, setWhy] = useState<string>();
  const join = (to: string, delayed?: boolean) => {
    const refused = onDo(to, delayed);
    if (refused === undefined) onClose(); else setWhy(refused);
  };
  const fit = targets.filter((x) => x.why === undefined);
  const rest = targets.filter((x) => x.why !== undefined);
  return (
    <Box title={!from ? 'Join a line from…' : backwards ? `Join ${from.text} from…` : `Join ${from.text} to…`} onClose={onClose}>
      <Editing>
      {!from && (starts.length === 0 ? <p>No port here can start a line. Add an out port first.</p> : (
        <ul className="bk-choices">{starts.map((x) => <li key={x.id}><button type="button" className="btn" onClick={() => onFrom(x.id)}>{x.text}</button></li>)}</ul>
      ))}
      {from && (
        <>
          {fit.length === 0 ? <p>No port here fits.</p> : (
            <ul className="bk-choices" aria-label="Ports that fit">
              {fit.map((x) => <li key={x.id}><button type="button" className="btn" onClick={() => join(x.id)}>{x.text}</button> <span className="secondary">{x.type}</span></li>)}
            </ul>
          )}
          {rest.length > 0 && (
            <>
              <h4>These do not fit</h4>
              <ul className="bk-choices" aria-label="Ports that do not fit">
                {rest.map((x) => (
                  <li key={x.id}>
                    {x.text} <span className="secondary">{x.type}. {x.why}</span>
                    {x.anyway && <> <button type="button" className="btn" aria-label={`${x.anyway.label}: ${x.text}`} onClick={() => join(x.id, x.anyway!.delayed)}>{x.anyway.label}</button></>}
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
      </Editing>
      <Why why={why} />
      <div className="row"><button type="button" className="btn" onClick={onClose}>Cancel</button></div>
    </Box>
  );
}

/** "Move to": where a block goes, and what it loses on the way. */
export function MoveTo({ name, places, preview, onDo, onClose }: {
  name: string;
  places: { id: string; text: string }[];
  /** What the move would take away, or why it is refused. */
  preview: (to: string) => { gone: { id: string; what: string; text: string }[]; why?: string };
  onDo: (to: string) => string | undefined;
  onClose: () => void;
}) {
  const [to, setTo] = useState(places[0]?.id);
  useUnapplied(FORM_KEY, `Move block ${name}`, useChanged(to), onClose);
  const [refused, setRefused] = useState<string>();
  const now = to === undefined ? undefined : preview(to);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const why = onDo(to!);
    if (why === undefined) onClose(); else setRefused(why);
  };
  return (
    <Box title={`Move block ${name}`} onClose={onClose}>
      {to === undefined ? <p>There is no other place for it. Add a parent block first.</p> : (
        <>
          <form onSubmit={submit}>
            <Editing><label>To <select name="first" value={to} onChange={(e) => { setTo(e.target.value); setRefused(undefined); }}>{places.map((x) => <option key={x.id} value={x.id}>{x.text}</option>)}</select></label></Editing>
            {!!now?.gone.length && <><p>This goes with the move:</p><ul>{now.gone.map((g) => <li key={`${g.what} ${g.id}`}>{g.text}</li>)}</ul></>}
            <div className="row"><Editing><button type="submit" className="btn primary">Move</button></Editing></div>
          </form>
        </>
      )}
      <Why why={refused ?? now?.why} />
      <div className="row"><button type="button" className="btn" onClick={onClose}>Cancel</button></div>
    </Box>
  );
}
