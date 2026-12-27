import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { GovernedAct } from '../../../core/model/governed';
import { reasonProblem } from '../../../core/governed';
import { noRelease } from '../../lib/noRelease';
import { WAITS } from '../../lib/saveFile';
import { useProject } from '../../model/store';
import { useUnapplied } from '../Unapplied';
import './governed.css';

/**
 * The controls that have the server of a governed project do something at once. They are no edits, so they are never
 * inside `<Editing>` or `<Releasing>`: a reviewer usually cannot edit.
 */

/** Why nothing can be asked of the server now, whatever it is. `done` says what cannot be done while it is away. */
export function useActOff(done?: string): string | undefined {
  const { saving, blocked, source } = useProject();
  if (saving) return 'The save is under way.';
  if (source.unchecked) return WAITS;
  if (blocked) return 'Settle the conflicts first.';
  return source.trouble?.offline ? noRelease(source.trouble.message, done) : undefined;
}

/** Grows each time the server can be reached again. */
export function useTimesBack(): number {
  const away = !!useProject().source.trouble?.offline;
  const was = useRef(away);
  const [times, setTimes] = useState(0);
  useEffect(() => {
    if (was.current && !away) setTimes((n) => n + 1);
    was.current = away;
  }, [away]);
  return times;
}

/** A button that can be reached while it does nothing, with the reason beside it, so that it is read out and keeps the focus. */
export function ActButton({ why, onClick, submit, primary, danger, label, expanded, children }: {
  why?: string; onClick?: () => void; submit?: boolean; primary?: boolean; danger?: boolean; label?: string; expanded?: boolean; children: ReactNode;
}) {
  const id = useId();
  return (
    <span className="governed-act">
      <button
        type={submit ? 'submit' : 'button'} className={'btn' + (primary ? ' primary' : danger ? ' danger' : '')} aria-label={label} aria-expanded={expanded}
        aria-disabled={why ? true : undefined} title={why} aria-describedby={why ? id : undefined}
        onClick={(e) => { if (why) e.preventDefault(); else onClick?.(); }}
      >{children}</button>
      {why && <span id={id} className="muted">{why}</span>}
    </span>
  );
}

interface FormProps {
  /** Names the form, and what would be lost by leaving it. */
  label: string;
  confirm: string;
  /** What the server is asked for, or why it cannot be. */
  act: (reason: string) => { act: GovernedAct } | { error: string };
  /** Asks for a reason, which is recorded. */
  reason?: boolean;
  /** Why this cannot be done, beside what holds for every act. */
  why?: string;
  /** What it does, for when the server is away: "changed". */
  done?: string;
  /** Something else than the reason was typed. */
  changed?: boolean;
  /** Said right above the button. */
  before?: ReactNode;
  onDone: () => void;
  onCancel: () => void;
  children?: ReactNode;
}

/** The question before something is done at once. A refusal is shown here, and what was typed stays. */
export function ActForm({ label, confirm, act, reason, why, done, changed, before, onDone, onCancel, children }: FormProps) {
  const { govern } = useProject();
  const off = useActOff(done);
  const [text, setText] = useState('');
  const [refused, setRefused] = useState('');
  const id = useId();
  const form = useRef<HTMLFormElement>(null);
  // What had the focus when this was opened gets it back, where closing left it nowhere.
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => {
    // The first box, or else the way out: Enter pressed once too often does nothing that stays.
    const find = (what: string) => form.current?.querySelector<HTMLElement>(what);
    // Of radio buttons the one that is chosen: an arrow key on another one would choose that.
    (find('input[type=radio]:checked') ?? find('input, select, textarea') ?? find('[data-cancel]'))?.focus();
    return () => { if (document.activeElement === document.body && opener?.isConnected) opener.focus(); };
  }, [opener]);
  // Something that came in can take the form away while the server works.
  const here = useRef(false);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  const key = `govern/${label}`;
  useUnapplied(key, label, text !== '' || !!changed, onCancel);
  const stop = off ?? why ?? (reason ? reasonProblem(text) : undefined);
  const send = () => {
    if (stop) return;
    const got = act(text.trim());
    if ('error' in got) return setRefused(got.error);
    setRefused('');
    govern(got.act, (how) => {
      if (how.ok) onDone();
      else setRefused(how.why);
      return here.current;
    });
  };
  return (
    <form
      ref={form} className="callout stack governed-form" aria-label={label}
      onSubmit={(e) => { e.preventDefault(); send(); }}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onCancel(); } }}
    >
      {children}
      {reason && (
        <div className="field">
          <label className="field"><span>Reason</span><textarea rows={2} value={text} aria-describedby={id} onChange={(e) => { setText(e.target.value); setRefused(''); }} /></label>
          <span id={id} className="muted">It is recorded with your account and stays for good.</span>
        </div>
      )}
      {before}
      <div className="row">
        <ActButton submit primary why={stop}>{confirm}</ActButton>
        <button type="button" data-cancel className="btn" onClick={onCancel}>Cancel</button>
      </div>
      {refused && <p className="error" role="alert">{refused}</p>}
    </form>
  );
}

/** What was done, said where it was done. It takes the focus, as the button that did it is often gone. */
export function useSaid(): [say: (text: string) => void, line: ReactNode] {
  // A new object each time, so that saying the same again takes the focus again.
  const [said, setSaid] = useState<{ text: string }>();
  const at = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (said?.text) at.current?.focus(); }, [said]);
  return [
    (text) => setSaid({ text }),
    <p key="said" ref={at} tabIndex={-1} role="status" className={said?.text ? 'ok' : 'sr-only'}>{said?.text}</p>,
  ];
}
