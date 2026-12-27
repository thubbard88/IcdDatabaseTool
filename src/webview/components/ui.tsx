import { useEffect, useId, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import type { Hint as HintText } from '../lib/hints';
import { keepIntro, startsOpen } from '../lib/intros';
import { host } from '../model/host';
import { Hint } from './Hint';
import { HowTo } from './HowTo';

/** Shared building blocks. Classes come from theme.css. */

export function Page({ children }: { children: ReactNode }) {
  return <main className="page">{children}</main>;
}

/** The first sentence of an introduction, and the rest of it. A full stop ends one only when a capital follows. */
const sentences = (text: string) => /^([\s\S]*?[.?!])\s+(?=[A-Z])([\s\S]+)$/.exec(text)?.slice(1) ?? [text];

/** The introduction of a screen: its first sentence, and the rest behind a button once it has been seen. The rest ends with the link to the how-to page. `screen` names it in what is remembered. */
export function Lede({ screen, text }: { screen: string; text: string }) {
  const [first, rest] = sentences(text);
  const [open, setOpen] = useState(() => startsOpen(screen));
  const id = useId();
  const more = !!rest || !!host();
  useEffect(() => { if (more) keepIntro(screen, open); }, [screen, more, open]);
  if (!more) return <p className="lede">{first}</p>;
  return (
    <p className="lede">
      {first}
      <span id={id} hidden={!open}>{rest && ` ${rest}`}{host() && <> <HowTo /><br /></>}</span>{' '}
      <button type="button" className="lede-more" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>More about this screen</button>
    </p>
  );
}

/** Page title row: heading and lede on the left, actions on the right. A `whole` lede is never folded. */
export function PageHead({ title, lede, whole, children }: { title: string; lede?: string; whole?: boolean; children?: ReactNode }) {
  return (
    <div className="page-head">
      <div>
        <h1>{title}</h1>
        {lede && (whole ? <p className="lede">{lede} <HowTo /></p> : <Lede key={title} screen={title} text={lede} />)}
      </div>
      {children && <div className="row">{children}</div>}
    </div>
  );
}

/** Two columns that wrap on narrow panels: wide main, narrow aside. */
export function Columns({ main, aside }: { main: ReactNode; aside: ReactNode }) {
  return (
    <div className="cols">
      <div className="main">{main}</div>
      <aside className="aside">{aside}</aside>
    </div>
  );
}

export function Panel({ title, hint, note, actions, children, className }: { title?: ReactNode; hint?: HintText; note?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={'panel' + (className ? ' ' + className : '')}>
      {(title || note || actions) && (
        <div className="panel-head">
          {title && (hint ? <div className="with-hint"><h2>{title}</h2><Hint of={hint} /></div> : <h2>{title}</h2>)}
          {note && <span className="note">{note}</span>}
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

/** Label / value rows. A missing value reads "Not set" in the warning colour. */
export function KeyValue({ rows }: { rows: [label: string, value: ReactNode | undefined][] }) {
  return (
    <dl className="kv">
      {/* Two rows can have one label, such as two messages of one subsystem. */}
      {rows.map(([label, value], i) => (
        <div key={`${label} ${i}`}>
          <dt>{label}</dt>
          {value === undefined || value === '' ? <dd className="unset">Not set</dd> : <dd>{value}</dd>}
        </div>
      ))}
    </dl>
  );
}

/** A toggle button. Use inside <div className="chips">. */
export function Chip({ pressed, children, ...rest }: { pressed: boolean; children: ReactNode } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" className="chip" aria-pressed={pressed} {...rest}>
      {children}
    </button>
  );
}

/** One-of-many picker made of chips. */
export function ChipGroup<T extends string>({ label, options, value, onChange }: { label: string; options: readonly (T | { value: T; label: ReactNode })[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="chips" role="group" aria-label={label}>
      {options.map((o) => {
        const v = typeof o === 'string' ? o : o.value;
        return (
          <Chip key={v} pressed={v === value} onClick={() => onChange(v)}>
            {typeof o === 'string' ? o : o.label}
          </Chip>
        );
      })}
    </div>
  );
}

/** More chips than this fill the screen before the page begins. */
const MOST_CHIPS = 20;

/** One of the project's devices or buses: chips while they are few, and a list to choose from when they are many. */
export function PickOne({ label, options, value, onChange }: { label: string; options: readonly string[]; value: string; onChange: (v: string) => void }) {
  if (options.length <= MOST_CHIPS) return <ChipGroup label={label} options={options} value={value} onChange={onChange} />;
  return (
    <label className="field" style={{ maxWidth: 320 }}>
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {!options.includes(value) && <option value={value}>Choose one of {options.length}</option>}
        {options.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    </label>
  );
}

export function Stat({ label, value, tone }: { label: string; value: ReactNode; tone?: 'warn' | 'ok' | 'error' }) {
  return (
    <div className="stat">
      <span className="label">{label}</span>
      <span className={'value' + (tone ? ' ' + tone : '')}>{value}</span>
    </div>
  );
}

/** Mono-spaced ID such as ICD-SIG-0611. */
export function Id({ children }: { children: ReactNode }) {
  return <span className="mono muted">{children}</span>;
}

export function Level({ level }: { level: 'Error' | 'Warning' | 'Info' }) {
  return <span className={'badge ' + { Error: 'error', Warning: 'warn', Info: '' }[level]}>{level}</span>;
}
