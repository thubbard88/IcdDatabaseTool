import type { Progress } from '../storage/repository';

/** What people see of a save that writes so many files that it could be taken for one that hangs. */
export interface SavingNotice {
  report: Progress;
  /** However the save ended. */
  end(): void;
}
/** Shows a notification until the promise is settled. `say` replaces its text and moves its bar on by some percent. */
export type ShowNotice = (title: string, work: (say: (message: string, percent: number) => void) => Promise<void>) => void;

/** Fewer than this are written before anyone wonders. */
export const MANY_FILES = 500;
const count = (n: number) => n.toLocaleString('en-US');

/** Short: the editor cuts off what does not fit in one line, and the count comes after it. */
const TITLES = { converting: 'Converting, do not close', saving: 'Saving, do not close', finishing: 'Finishing an interrupted save' };

export function savingNotice(show: ShowNotice, what: keyof typeof TITLES): SavingNotice {
  let say: ((message: string, percent: number) => void) | undefined;
  let end: (() => void) | undefined;
  let shown = -1;
  return {
    report(done, of) {
      if (of <= MANY_FILES) return;
      if (!end) {
        const over = new Promise<void>((resolve) => { end = resolve; });
        show(TITLES[what], (tell) => { say = tell; return over; });
      }
      const percent = Math.floor((done / of) * 100);
      if (!say || percent === shown) return;
      say(`${count(done)} of ${count(of)} files`, percent - Math.max(shown, 0));
      shown = percent;
    },
    end: () => end?.(),
  };
}
