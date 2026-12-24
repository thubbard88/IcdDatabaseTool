import type { Step } from '../../lib/delayModel';

/** A calculation line by line, with the numbers it used. */
export function Steps({ title, steps }: { title: string; steps: Step[] }) {
  return (
    <section className="tl-steps" aria-label={title}>
      <h3>{title}</h3>
      <dl>{steps.map(([label, text]) => <div key={label}><dt>{label}</dt><dd className="mono">{text}</dd></div>)}</dl>
    </section>
  );
}
