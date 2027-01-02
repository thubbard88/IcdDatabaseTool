import { useState, type KeyboardEvent } from 'react';
import type { Result } from '../../../core/blocks/edit';
import { useUnapplied } from '../Unapplied';
import { BASIC_TYPES, type DataType, type Project } from '../../../core/model/types';

/** The fields of the inspector and of the types. Each takes effect by itself, and says under it why it was refused. */

/** Does an edit and answers why it was refused, or nothing when it was done. */
export type Act = (said: string, edit: (p: Project) => Result) => string | undefined;

/**
 * A value that is typed. It is taken over on Enter or when the field is left. What was typed stays while the project
 * changes under it, and after a refusal.
 */
export function Field({ label, value, onDo }: { label: string; value: string; onDo: (text: string) => string | undefined }) {
  const [draft, setDraft] = useState<string>();
  const [why, setWhy] = useState<string>();
  const drop = () => { setDraft(undefined); setWhy(undefined); };
  // Leaving the field takes it over. What was refused, and what is typed while the page goes, is only here.
  useUnapplied(`value:${label}`, label, draft !== undefined && draft !== value, drop);
  const commit = () => {
    if (draft === undefined) return;
    const refused = draft === value ? undefined : onDo(draft);
    setWhy(refused);
    if (refused === undefined) setDraft(undefined);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter') commit();
    else if (e.key === 'Escape') drop();
  };
  return (
    <div className="bk-field">
      <label><span>{label}</span><input value={draft ?? value} aria-invalid={why !== undefined || undefined} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={onKeyDown} /></label>
      {why !== undefined && <p className="bk-why" role="alert">{why}</p>}
    </div>
  );
}

/** A choice that takes effect at once. */
export function Choice({ label, value, options, onDo }: { label: string; value: string; options: [value: string, text: string][]; onDo: (value: string) => string | undefined }) {
  const [why, setWhy] = useState<string>();
  return (
    <div className="bk-field">
      <label><span>{label}</span><select value={value} onChange={(e) => setWhy(onDo(e.target.value))}>{options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}</select></label>
      {why !== undefined && <p className="bk-why" role="alert">{why}</p>}
    </div>
  );
}

export function Check({ label, checked, onDo }: { label: string; checked: boolean; onDo: (on: boolean) => string | undefined }) {
  const [why, setWhy] = useState<string>();
  return (
    <div className="bk-field">
      <label className="bk-check"><input type="checkbox" checked={checked} onChange={(e) => setWhy(onDo(e.target.checked))} /> {label}</label>
      {why !== undefined && <p className="bk-why" role="alert">{why}</p>}
    </div>
  );
}

/** A number, or nothing. What is no number is refused by the edit, with its sentence. */
export const numberOf = (text: string) => (text.trim() === '' ? undefined : Number(text));

export function typeOptions(p: Project, now: string | undefined): [string, string][] {
  const all: [string, string][] = [...BASIC_TYPES.map((x): [string, string] => [x, x]), ...(p.blockTypes ?? []).map((t): [string, string] => [t.id, t.name])];
  return [['', 'not set'], ...all, ...(now && !all.some(([v]) => v === now) ? [[now, 'a type that is gone'] as [string, string]] : [])];
}

/** A data type in three fields: the base, the length of an array and the unit. `of` names what has it, in the labels. */
export function TypeFields({ project, type, of = '', without, required, onDo }: {
  project: Project;
  type: DataType | undefined;
  of?: string;
  /** A type that cannot be chosen here: a struct as a member of itself. */
  without?: string;
  /** There is no "not set". */
  required?: boolean;
  onDo: (type: DataType | undefined) => string | undefined;
}) {
  const suffix = of && ` of ${of}`;
  return (
    <>
      <Choice label={`Data type${suffix}`} value={type?.base ?? ''} options={typeOptions(project, type?.base).filter(([v]) => v !== without && !(required && v === ''))} onDo={(base) => onDo(base ? { ...type, base } : undefined)} />
      {type && <Field label={`Length of the array${suffix}`} value={String(type.length ?? '')} onDo={(text) => { const { length: _was, ...rest } = type; const length = numberOf(text); return onDo(length === undefined ? rest : { ...rest, length }); }} />}
      {type && <Field label={`Unit${suffix}`} value={type.unit ?? ''} onDo={(unit) => { const { unit: _was, ...rest } = type; return onDo(unit.trim() ? { ...rest, unit: unit.trim() } : rest); }} />}
    </>
  );
}
