import type { ReactNode } from 'react';
import type { Step } from '../../../core/delayModel';

/** A calculation line by line, with the numbers it used. */
export function Steps({ title, steps, children }: { title: string; steps: Step[]; /** Said first, in words. */ children?: ReactNode }) {
  return (
    <section className="tl-steps" aria-label={title}>
      <h3>{title}</h3>
      {children}
      <dl>{steps.map(([label, text]) => <div key={label}><dt>{label}</dt><dd className="mono">{text}</dd></div>)}</dl>
    </section>
  );
}
