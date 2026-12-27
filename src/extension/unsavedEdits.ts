import { toKeep, type Held } from './heldEdits';
import type { Found, Unsaved } from './keptEdits';
import type { Location } from '../storage/location';

/** Keeps unsaved edits for longer than the window, and gives back what a window that ended left. See keptEdits.ts. */
export interface EditKeeper {
  /** The unsaved edits are others now, or there are none any more. */
  hold(current: () => Unsaved | undefined): void;
  any(at: Location | undefined): Promise<boolean>;
  find(at: Location | undefined): Promise<Found[]>;
  /** False when another window took them first, or they are not wanted any more once it comes to that: `still`. */
  adopt(f: Found, still?: () => boolean): Promise<boolean>;
  drop(f: Found): Promise<void>;
  /** Keeps edits that this window has not on screen, to be found when their project is opened. In the place of `before`, what this gave for earlier ones of them. */
  leave?(u: Unsaved, before?: Promise<string>): Promise<string>;
}

/** The one place that holds the unsaved edits of the host. What can become of them is in heldEdits.ts. Whatever changes them goes to disk as well. */
export class UnsavedEdits {
  private held: Held = {};

  constructor(private readonly keeper?: EditKeeper) {}

  get now(): Held {
    return this.held;
  }

  become(change: (h: Held) => Held): void {
    const [was, next] = [this.held, change(this.held)];
    this.held = next;
    if (was.draft === next.draft && was.restoring === next.restoring && was.leaving === next.leaving) return;
    this.keeper?.hold(() => {
      const u = toKeep(this.held);
      return u && { at: u.session.at, base: u.base, stored: u.session.known.versions.get(u.base), project: u.project, asks: u.asks };
    });
  }
}
