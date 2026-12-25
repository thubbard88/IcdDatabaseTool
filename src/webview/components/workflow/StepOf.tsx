import './workflow.css';

/** The four steps of issue 307, in the order an interface is built. */
const STEPS = { 1: 'Describe the LRU', 2: 'Install and connect', 3: 'Subscribe', 4: 'Analyse' } as const;
export type Step = keyof typeof STEPS;

/** Which of the four steps a screen is, above its title. */
export const StepOf = ({ step }: { step: Step }) => (
  <p className="step-of"><span className="step-of-number">{`Step ${step} of 4`}</span> <span className="secondary">{STEPS[step]}</span></p>
);
