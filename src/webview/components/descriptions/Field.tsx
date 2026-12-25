import { useId, type ReactNode } from 'react';

/** One labelled box with what is wrong with it. `about` goes on the control. */
export function Field({ label, problem, children }: { label: string; problem?: string; children: (about: { 'aria-invalid': boolean; 'aria-describedby': string | undefined }) => ReactNode }) {
  const id = useId();
  return (
    <div className="entry-field">
      <label className="field">
        <span>{label}</span>
        {children({ 'aria-invalid': !!problem, 'aria-describedby': problem ? id : undefined })}
      </label>
      {problem && <span id={id} className="error" role="alert">{problem}</span>}
    </div>
  );
}
