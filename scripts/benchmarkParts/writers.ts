import type { Project } from '../../src/core/model/types';
import { ConflictError, type ProjectRepository } from '../../src/storage/repository';
import { describe } from './project';

/** Several people who each edit other records, and save until the edit is stored. */

/** The signal that writer `who` edits the `i`th time, and what they write there. No two edits are on one signal. */
const signalOf = (who: number, i: number, rounds: number) => 100 + who * rounds + i;
const textOf = (who: number, i: number) => `Writer ${who}, ${i}`;

export interface Saved {
  /** Every time the repository was asked to save: the one that stored, and each that was refused. */
  tries: number;
  /** Of those, refused because another one was saving just then. */
  busy: number;
  ms: number;
}

/**
 * One writer. It opens the project once, and then gives a function that makes the `i`th edit and saves until it is stored.
 * Refused as somebody stored first: it goes on from what they stored. The merge that the page does then is not in it.
 */
export async function writer(repository: ProjectRepository, who: number, rounds: number): Promise<(i: number) => Promise<Saved>> {
  let { project: p, revision } = (await repository.load())!;
  return async (i) => {
    const start = performance.now();
    let tries = 0;
    let busy = 0;
    for (;;) {
      const edited: Project = describe(p, signalOf(who, i, rounds), textOf(who, i));
      tries += 1;
      try {
        revision = await repository.save(edited, revision);
        p = edited;
        return { tries, busy, ms: performance.now() - start };
      } catch (e) {
        if (e instanceof ConflictError && e.stored) ({ project: p, revision } = e.stored);
        else if (/Another program is saving/.test((e as Error).message)) busy += 1;
        else throw e;
      }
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

export const triesText = (all: Saved[]) => `${all.length} saves took ${all.reduce((n, x) => n + x.tries, 0)} tries, at most ${Math.max(...all.map((x) => x.tries))} for one; refused as busy ${all.reduce((n, x) => n + x.busy, 0)}`;
