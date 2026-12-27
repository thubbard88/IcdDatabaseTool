import type { Project } from '../../src/core/model/types';
import { SessionHost } from '../../src/extension/session';
import type { ToHost } from '../../src/storage/messages';
import type { ProjectRepository } from '../../src/storage/repository';
import { asText, Page } from './page';
import { describe } from './project';

/** Several people who each edit other records, and save. */

/** The signal that writer `who` edits the `i`th time, and what they write there. No two edits are on one signal. */
const signalOf = (who: number, i: number, rounds: number) => 100 + who * rounds + i;
const textOf = (who: number, i: number) => `Writer ${who}, ${i}`;

export interface Saved {
  /** How often Save was pressed. More than once is a second Save, which nobody who edits something of their own should need. */
  tries: number;
  /** Of those that were refused: as another one was saving just then. */
  busy: number;
  ms: number;
}

/**
 * One writer: a page and its host. It opens the project once, and then gives a function that makes the `i`th edit and presses
 * Save until it is stored. What others stored meanwhile is put under the edit on the way, as for people.
 */
export async function writer(repository: ProjectRepository, who: number, rounds: number): Promise<(i: number) => Promise<Saved>> {
  let heard: ((how: 'opened' | 'saved' | 'refused' | Error) => void) | undefined;
  const next = () => new Promise<'opened' | 'saved' | 'refused'>((done, failed) => { heard = (how) => { heard = undefined; if (how instanceof Error) failed(how); else done(how); }; });
  const wrong = (e: unknown) => { if (!heard) throw e; heard(e as Error); };
  let busy = 0;
  const host: SessionHost = new SessionHost(() => ({ ...repository, watch: undefined }), {
    post: (m) => {
      if (m.type === 'saveFailed' && /Another program is saving/.test(m.message)) busy += 1;
      // Not in the same moment, as between two programs.
      const text = asText(m);
      setImmediate(() => { try { const how = page.hear(text); if (how) heard?.(how); } catch (e) { wrong(e); } });
    },
    ask: async () => undefined, error: (e) => wrong(new Error(e)), show: () => {}, reopen: () => {},
  }, { need: async () => `Writer ${who}`, known: `Writer ${who}` });
  const page = new Page((text) => { host.receive(JSON.parse(text) as ToHost).catch(wrong); });
  const opened = next();
  await host.start({ kind: 'folder', path: 'shared' });
  await opened;
  return async (i) => {
    page.edit((p) => describe(p, signalOf(who, i, rounds), textOf(who, i)));
    page.tell();
    const start = performance.now();
    busy = 0;
    for (let tries = 1; ; tries++) {
      const answered = next();
      page.save();
      if (await answered === 'saved') return { tries, busy, ms: performance.now() - start };
    }
  };
}

/** The edits of `writers` writers, `rounds` each, that are not in what is stored. */
export function lostEdits(project: Project, writers: number, rounds: number): string[] {
  const lost: string[] = [];
  for (let who = 0; who < writers; who++) for (let i = 0; i < rounds; i++) {
    if (project.signals[signalOf(who, i, rounds)]?.description !== textOf(who, i)) lost.push(textOf(who, i));
  }
  return lost;
}

/** Second Saves that nobody should need. One that was refused as the folder was busy for too long is not counted: that is a matter of speed. */
export const savedAgain = (all: Saved[]): number => all.reduce((n, x) => n + x.tries - 1 - x.busy, 0);

export const triesText = (all: Saved[]) => { const again = all.reduce((n, x) => n + x.tries - 1, 0); return `${all.length} saves, ${again ? `${again} more times Save had to be pressed, ${all.reduce((n, x) => n + x.busy, 0)} of them as another one was saving` : 'and nobody had to save a second time'}`; };
