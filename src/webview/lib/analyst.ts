import type { Project } from '../../core/model/types';
import { historySum, historyWaits, stepHistory, type CheckReport } from '../../core/checks';
import type { Deliveries } from '../../core/deliveries';
import { withBusTypes } from '../../core/protocols';
import { analogOf, checksOf, deliveriesOf, pathsOf, untimedOf } from '../../core/shared';

/**
 * The one place that says whether the results on screen belong to the project on screen.
 *
 * In a large project working them out takes too long to do between two key presses. It is then done once typing has
 * stopped for a moment, in steps so that a key pressed meanwhile is not held up, and until then a view has the results of an earlier version and says so.
 * Right after opening there is no typing to wait for, and it starts at once. In any other project,
 * and when the first view that shows results opens, they are worked out on the spot. Only a long history is not waited for
 * even then: until it has been held against the design there are no results, and the view says that it is checking. A view that has more to show than
 * the results, such as the properties panel, asks with `canWait`: in a large project it is then never held up by them.
 *
 * Only for showing. What a save, commit, release or export relies on asks `checksOf` and the like for the project it is
 * about, which always answers for exactly that one.
 */

export interface Results {
  /** The version these were worked out from. What a view adds to them has to come from this one, inside `withBusTypes`. */
  project: Project;
  report: CheckReport;
  deliveries: Deliveries;
}
export interface Analysis {
  /** Current: of the project on screen. Pending: being worked out. Failed: that did not work. */
  state: 'current' | 'pending' | 'failed';
  /** Of the project on screen when current, else the last that could be worked out. Absent when there never were any. */
  results?: Results;
  /** Why it failed, to show. */
  error?: string;
  /** Works them out again. */
  retry: () => void;
}

/** Records from which a project counts as large: an aircraft of 60 LRUs has some 700, and the checks of it take longer than an edit may. By size and not by time, so that a project always behaves the same. */
const LARGE = 500;
export const isLarge = (p: Project) => p.signals.length + p.messages.length + p.realizations.length >= LARGE;
/** How long nothing may change before the work starts, in milliseconds. */
export const QUIET_MS = 300;

/** The parts of the work, in the order they build on each other. Each result is kept, so together they are all of it. */
const STEPS: ((p: Project) => unknown)[] = [(p) => pathsOf(p), (p) => untimedOf(p), (p) => analogOf(p), (p) => deliveriesOf(p)];

/** Holds the results for one ProjectProvider. Views use `useAnalysis`. */
export class Analyst {
  private results?: Results;
  private tried?: { project: Project; error?: string };
  private opening?: object;
  private wanted?: Project;
  private timer?: ReturnType<typeof setTimeout>;
  /** The work that is under way. A new object each time, so that an answer that comes after it was stopped is not taken for one to the next. */
  private run?: { project: Project; /** How many of STEPS are done. */ at: number; history: 'open' | 'summing' | 'done' };
  /** The opening whose first results were asked for. */
  private begun?: object;
  private watchers = new Set<() => void>();
  private count = 0;
  /** A view was told to wait, and is to hear when another one could not and had it done. */
  private waiting = false;

  readonly version = () => this.count;
  readonly watch = (tell: () => void) => {
    this.watchers.add(tell);
    return () => {
      this.watchers.delete(tell);
      if (!this.watchers.size) this.stop();
    };
  };

  private stop() {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.run = undefined;
    this.wanted = undefined;
  }

  private work(project: Project) {
    this.stop();
    try {
      this.results = withBusTypes(project.busTypes, () => ({ project, report: checksOf(project), deliveries: deliveriesOf(project) }));
      this.tried = { project };
    } catch (e) {
      this.tried = { project, error: e instanceof Error ? e.message : String(e) };
    }
  }

  /** Asked while drawing. Two views in one drawing get the same answer. */
  of(project: Project, opening: object, canWait = false): Omit<Analysis, 'retry'> {
    // Results of the folder that was open before are nobody's earlier results.
    if (this.opening !== opening) { this.opening = opening; this.results = undefined; this.tried = undefined; }
    if (this.tried?.project !== project && !historyWaits(project) && (!isLarge(project) || (!canWait && (!this.tried || !this.watchers.size)))) this.work(project);
    const { results, tried } = this;
    if (tried?.project !== project) { this.waiting = true; return { state: 'pending', results }; }
    return tried.error === undefined ? { state: 'current', results } : { state: 'failed', results, error: tried.error };
  }

  /** Has it done for the project now on screen, once that has stood for a moment. What was only just opened has nothing on it yet, and nobody typing. */
  want(project: Project) {
    if (this.wanted === project) return;
    this.stop();
    const first = this.begun !== this.opening;
    this.begun = this.opening;
    if (this.tried?.project === project) { if (this.waiting) this.tell(); return; }
    this.wanted = project;
    this.run = { project, at: 0, history: 'open' };
    this.next(first ? 0 : QUIET_MS);
  }

  /** The next part after a pause in which a key can be taken. An edit stops the rest. */
  private next(ms = 0) {
    this.timer = setTimeout(() => { this.timer = undefined; this.step(this.run!); }, ms);
  }

  /** One part. While a checksum for the history is worked out beside, the others go on. */
  private step(run: NonNullable<Analyst['run']>) {
    const { project } = run;
    try {
      if (run.history === 'open') {
        if (stepHistory(project)) run.history = 'done';
        else {
          const sum = historySum(project);
          if (sum) {
            run.history = 'summing';
            void sum.then(() => {
              if (this.run !== run) return;
              run.history = 'open';
              // With a part to come it is that one's turn, and this one's after it.
              if (this.timer === undefined) this.step(run);
            });
          }
          return this.next();
        }
      }
      if (run.at < STEPS.length) {
        const part = STEPS[run.at++];
        withBusTypes(project.busTypes, () => part(project));
        return this.next();
      }
      if (run.history === 'summing') return;
    } catch { /* `work` meets the same error and keeps it. */ }
    this.work(project);
    this.tell();
  }

  retry(project: Project) {
    this.tried = undefined;
    this.work(project);
    this.tell();
  }

  private tell() {
    this.waiting = false;
    this.count++;
    for (const tell of [...this.watchers]) tell();
  }
}
