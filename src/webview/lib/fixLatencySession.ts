import type { Project } from '../../core/model/types';
import { confirmFix, fixIsIn, fixStates, newFix, rebaseFix, reviewFix, STEPS, type FixDraft, type FixStart, type StepId } from './fixLatency';
import { createGuide, type Origin, type Place } from './guided/session';
import { signalById } from '../../core/routing';
import { fromSource } from '../../core/sources';

/** The draft of the delivery being corrected. */

/** Address of the workflow, below Timing. No signal ID has a colon in it. */
export const FIX_LATENCY = 'fix:latency';

export const fixGuide = createGuide<FixDraft, StepId, FixStart>({
  key: 'fix-latency', at: { screen: 'timing', param: FIX_LATENCY }, noun: 'correction', doing: 'Resolving a delivery', steps: STEPS,
  start: newFix, idOf: (d) => d.ref?.signal ?? '', nameOf: (base, d) => d.ref && `${signalById(base, d.ref.signal)?.name ?? d.ref.signal}${fromSource(base, base.realizations.find((r) => r.id === d.ref!.realization)?.messageId ?? '')} to ${d.ref.receiver}`,
  isIn: fixIsIn, confirm: confirmFix, rebase: rebaseFix,
  probe: (base, d, so) => { reviewFix(base, d); fixStates(base, d, so); },
});

/** From a button that starts the workflow. `origin` is where it goes back to. */
export const beginFix = (p: Project, at: Place, origin: Origin, how: FixStart): void => fixGuide.start(p, at, { origin, how });
