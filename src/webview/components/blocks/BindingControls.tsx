import { useState } from 'react';
import type { Result } from '../../../core/blocks/edit';
import type { Project } from '../../../core/model/types';

/** An edit of the project, made as one step of Undo. Answers why it is refused. */
export type Act = (said: string, edit: (p: Project) => Result) => string | undefined;

/** The controls of the forms that change a block or a port. Each says why an edit is refused. */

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
