import type { ReactNode } from 'react';
import type { Problem } from '../../lib/addSignal';

/** Form controls whose ID follows from the name of what they set, so that a problem can take the focus to its control. */

export const controlId = (field: string) => 'as-' + field.replace(/[^A-Za-z0-9_-]/g, '_');

export const problemOf = (problems: Problem[], field: string) => problems.filter((p) => p.field === field).map((p) => p.text);

/** Puts the focus on the first control with a problem. False when none of them is on the page. */
export function focusFirst(problems: Problem[]): boolean {
  for (const p of problems) {
    const el = p.field && document.getElementById(controlId(p.field));
    if (el) { el.focus(); return true; }
  }
  return false;
}

interface Common {
  field: string;
  label: string;
  hint?: ReactNode;
  problems: Problem[];
  wide?: boolean;
}

function Shell({ field, label, hint, problems, wide, children }: Common & { children: ReactNode }) {
  const id = controlId(field);
  const errors = problemOf(problems, field);
  return (
    <div className={'field' + (wide ? ' wide' : '')}>
      <label htmlFor={id} className="as-hint">{label}</label>
      {children}
      {hint && <span id={id + '-hint'} className="as-hint">{hint}</span>}
      {errors.length > 0 && <span id={id + '-error'} className="as-error">{errors.join(' ')}</span>}
    </div>
  );
}

const described = ({ field, hint, problems }: Common) => {
  const id = controlId(field);
  const bad = problemOf(problems, field).length > 0;
  return { id, 'aria-invalid': bad || undefined, 'aria-describedby': [bad && id + '-error', hint && id + '-hint'].filter(Boolean).join(' ') || undefined };
};

export function Text({ value, onChange, rows, numeric, placeholder, disabled, ...rest }: Common & { value: string; onChange: (v: string) => void; rows?: number; numeric?: boolean; placeholder?: string; disabled?: boolean }) {
  return (
    <Shell {...rest}>
      {rows ? <textarea {...described(rest)} rows={rows} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
        : <input type="text" {...described(rest)} inputMode={numeric ? 'decimal' : undefined} autoComplete="off" spellCheck={!numeric} disabled={disabled} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />}
    </Shell>
  );
}

export function Pick({ value, onChange, children, disabled, ...rest }: Common & { value: string; onChange: (v: string) => void; children: ReactNode; disabled?: boolean }) {
  return <Shell {...rest}><select {...described(rest)} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>{children}</select></Shell>;
}

export function Check({ field, checked, onChange, children, problems = [] }: { field: string; checked: boolean; onChange: (on: boolean) => void; children: ReactNode; problems?: Problem[] }) {
  const errors = problemOf(problems, field);
  return (
    <div>
      <label className="as-check"><input type="checkbox" {...described({ field, label: '', problems })} checked={checked} onChange={(e) => onChange(e.target.checked)} /><span>{children}</span></label>
      {errors.length > 0 && <span id={controlId(field) + '-error'} className="as-error">{errors.join(' ')}</span>}
    </div>
  );
}
