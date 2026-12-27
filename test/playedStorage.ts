import type { Project } from '../src/core/model/types';
import { ConflictError, EMPTY, UnreachableError, type Access, type ProjectRepository, type Stored } from '../src/storage/repository';

/** A place that several people have open at once. A test says what it does with each save, and when it answers. */
export interface Played {
  /** What is stored, and its revision. */
  stored(): Stored | undefined;
  /** Somebody else stores this, past every repository here. The others hear of it with `tell`. */
  put(project: Project | undefined): void;
  /** Somebody goes back to an earlier state. As in a folder, it has the revision of before. */
  back(to: Stored): void;
  /** Everybody who watches hears what is stored now, or that storage cannot be reached. */
  tell(): void;
  /** One more opening of it. */
  open(): ProjectRepository;
  /** Waited for before a save is carried out. */
  before?: () => Promise<void> | void;
  /** Waited for between storing and answering. An error here is an answer that was lost. */
  after?: () => Promise<void> | void;
  /** The same before it is read. */
  reading?: () => Promise<void> | void;
  away: boolean;
  access: Access;
  saves: number;
}

export function played(project: Project | undefined): Played {
  let held = project && structuredClone(project);
  let number = 0;
  /** No revision is given twice, also after somebody has gone back. */
  let last = 0;
  const watchers = new Set<{ known: string; look: () => void }>();
  const now = (): Stored | undefined => held && { project: structuredClone(held), revision: `v${number}` };
  const reach = () => { if (p.away) throw new UnreachableError('no answer'); };
  const p: Played = {
    away: false, access: { edit: true }, saves: 0,
    stored: now,
    put: (next) => { held = next && structuredClone(next); number = last += 1; },
    back: (to) => { held = structuredClone(to.project); number = Number(to.revision.slice(1)); },
    tell: () => watchers.forEach((w) => w.look()),
    open: () => {
      const self = { known: '', look: () => {} };
      return {
        load: async () => { await p.reading?.(); reach(); const s = now(); self.known = s?.revision ?? EMPTY; return s; },
        save: async (given, base) => {
          await p.before?.();
          reach();
          p.saves += 1;
          const s = now();
          if ((s?.revision ?? EMPTY) !== base) throw new ConflictError(s);
          held = structuredClone(given);
          self.known = `v${number = last += 1}`;
          const revision = self.known;
          await p.after?.();
          return revision;
        },
        access: async () => { reach(); return p.access; },
        watch: (onChange, onError, onFine, onAccess) => {
          self.look = () => {
            if (p.away) return onError(new UnreachableError('no answer'));
            onAccess?.(p.access);
            const s = now();
            if (!s || s.revision === self.known) return onFine?.(true);
            self.known = s.revision;
            onChange(s);
          };
          watchers.add(self);
          return { dispose: () => void watchers.delete(self) };
        },
      };
    },
  };
  return p;
}

/** Holds something up until `go`. `reached` is there once somebody waits. */
export function held() {
  let go!: () => void;
  let come!: () => void;
  const open = new Promise<void>((done) => { go = done; });
  const reached = new Promise<void>((done) => { come = done; });
  return { wait: () => { come(); return open; }, go, reached };
}
