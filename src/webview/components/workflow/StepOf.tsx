import { STEPS, type Step } from '../../lib/steps';
import './workflow.css';

export type { Step };

/** Which of the four steps a screen is, above its title. */
export const StepOf = ({ step }: { step: Step }) => (
  <p className="step-of"><span className="step-of-number">{`Step ${step} of 4`}</span> <span className="secondary">{STEPS[step]}</span></p>
);
