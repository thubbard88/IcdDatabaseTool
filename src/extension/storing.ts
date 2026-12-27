import { fixPaths } from '../core/bindings/fixPaths';
import { holdsDecision, onlyWrittenDown, withWrittenDown } from '../core/lasting';
import { emptyProject } from '../core/model/empty';
import type { Project } from '../core/model/types';
import { alongPolicy } from '../core/releasePolicy';
import { othersWork } from '../core/othersWork';
import { named } from '../core/stored/names';
import { kept } from '../core/stored/records';
import type { StoredProject } from '../core/stored/storedProject';
import { together } from '../core/together';
import { changeIn } from '../storage/byWhole';
import { ConflictError, EMPTY, NoRightError, type Progress, type Stored } from '../storage/repository';
import type { Desk } from './desk';
import { madeOn, type Session } from './openProject';
import { Asks, type Result } from './outcome';
import { lostReferences, prepareSave } from './prepareSave';

/** Whose name goes with what is saved. See userName.ts. */
export interface Names {
  readonly known?: string;
  /** Asks when there is none. */
  need(): Promise<string | undefined>;
}

const NO_NAME = 'Every change is stored with the name of who made it, and no name was given. Save again to be asked again, or fill in the setting "ICD Workbench: User Name". Your edits are still here.';
/** How many times a save starts over because of an approval that came in between. */
const OVERTAKEN = 5;
const SAVE_ANYWAY = 'Save anyway';
const NOT_CONVERTED = 'Nothing was written, because this save would have changed how the project is stored. Your edits are still here. Save again when the others on the project are ready for it.';
const ELSEWHERE = 'Another place was chosen before anything was written.';

/** What a name's path hangs on. */
const LEADS = ['mappings', 'signalBindings', 'definitions', 'messages', 'realizations', 'subscriptions', 'devices'] as const satisfies (keyof StoredProject)[];
/** One person can give a signal a second path while the other gives it a name that does not say which one it has. It gets the one that it had, as on the page. */
function withPaths(merged: Project, was: Project, mine: Project, theirs: Project): Project {
  const [before, after] = [kept(was), kept(mine)];
  return LEADS.every((k) => before[k] === after[k]) ? merged : fixPaths(named(merged), named(was), named(mine), named(theirs));
}

export interface Way {
  /** It holds a commit or a release: nothing is stored on top of what its author did not see. */
  act?: boolean;
  /** For a copy into storage that holds nothing: see `ProjectRepository.save`. */
  unknown?: Stored['unknown'];
  overtaken?: () => boolean;
}

/** A save that storage refused as somebody approved or released in between, put on top of that. Undefined when there is more to it: then it is a conflict. */
export function onTopOfApproval(now: Stored | undefined, was: Project | undefined, given: Project): { given: Project; base: string; was: Project } | undefined {
  if (!now?.governed || !was || !onlyWrittenDown(was, now.project)) return undefined;
  return { given: withWrittenDown(now.project, was, given), base: now.revision, was: now.project };
}

/**
 * The only way from the host to storage. Every save has a name, is held against the rules of the project, and marks what it
 * changes. Edits go on top of what others stored meanwhile, where that is not the same thing: `together` decides that. All
 * questions to a person come before storage is asked, so that nobody waits for an answer.
 */
export class Storing {
  constructor(private readonly desk: Desk, private readonly names: Names) {}

  async store(s: Session, project: Project, base: string, { act, unknown, overtaken = () => false }: Way = {}): Promise<Result> {
    const { desk } = this;
    if (s.unchecked) {
      await s.unchecked;
      if (s.unchecked !== undefined) throw new Error(`Nothing was written, because ${s.label} could not be read since the workbench was opened. Your edits are still here.`);
    }
    // Asked afresh, before any question: a right can have been taken away, or given back, since the last look. A project that
    // may be edited is asked only what costs little, as storage refuses to write where it may not. One that is read only is
    // asked for all of it, so that it is not taken to be writable again when it is not.
    if (s.repository?.access) {
      const access = await desk.askAccess(s, s.rights.readOnly === undefined ? 'save' : undefined);
      if (!access.edit) throw new Error(`Nothing was written. ${access.why} Your edits are still here.`);
    }
    const before = this.names.known;
    const name = await this.names.need();
    if (name !== before) desk.ui.post({ type: 'user', user: name });
    if (!name) throw new Error(NO_NAME);
    // The question for the name can stay open for long.
    if (overtaken()) throw new Error(ELSEWHERE);
    const from = madeOn(s.known, base);
    const at = new Date().toISOString();
    const ready = prepareSave(from ?? emptyProject(), project, name, at);
    if ('refused' in ready) throw new Error(ready.refused);
    const lost = lostReferences(from, ready.project);
    if (lost.length) {
      const rest = lost.length > 5 ? `\nand ${lost.length - 5} more` : '';
      const answer = await desk.ui.ask('This save would leave references that lead nowhere.', `${lost.slice(0, 5).join('\n')}${rest}\n\nThey led somewhere in the version you started from. Cancel and use Undo to go back to before that: after the save Undo cannot. Checks shows them too.`, SAVE_ANYWAY);
      if (answer !== SAVE_ANYWAY) throw new Error(`Nothing was written, because it would leave references that lead nowhere. Your edits are still here. ${lost[0]} Undo the edit that did it, or save again and choose ${SAVE_ANYWAY}.`);
      if (overtaken()) throw new Error(ELSEWHERE);
    }
    const conversion = await s.repository!.conversion?.(ready.project);
    if (conversion && (await desk.ui.ask('This save changes how the project is stored.', `${s.label}\n\n${conversion}`, 'Convert and save')) === undefined) throw new Error(NOT_CONVERTED);
    if (overtaken()) throw new Error(ELSEWHERE);
    const notice = desk.ui.saving?.(conversion !== undefined);
    // The rule on missing approvals was brought in line with the policy: the page has to be told what is stored.
    const told = (r: Result): Result => (alongPolicy(project) === project ? r : { ...r, made: true });
    try {
      const was = s.known.versions.get(base);
      // What was never stored, and what a person decided about the project that they saw, is held against that very version.
      if (!was || base === EMPTY || act || unknown || holdsDecision(was, ready.project)) return told(await this.write(s, ready.project, base, unknown, notice?.report));
      return told(await this.change(s, ready.project, base, was, (p, stored) => prepareSave(stored, p, name, at), notice?.report));
    } catch (e) {
      // All rights are asked for now, so that the page is told that it may only read.
      if (e instanceof NoRightError) await desk.askAccess(s).catch(() => {});
      throw e;
    } finally { notice?.end(); }
  }

  /** Stores edits on top of whatever is stored by then. `marked` marks what differs from that. */
  private async change(s: Session, mine: Project, base: string, was: Project, marked: (p: Project, stored: Project) => ReturnType<typeof prepareSave>, progress?: Progress): Promise<Result> {
    const over: string[] = [];
    let under: { stored: Stored; notes: string[] } | undefined;
    let approved = false;
    const { stored, made } = await changeIn(s.repository!, (now, seen) => {
      [under, approved] = [undefined, false];
      if (seen) return mine;
      over.push(now.revision);
      const on = onTopOfApproval(now, was, mine);
      if (on) { approved = true; return on.given; }
      const how = together(was, mine, now.project);
      if ('asks' in how) throw new Asks(now, how.why);
      const next = marked(withPaths(how.project, was, mine, now.project), now.project);
      if ('refused' in next) throw new Error(next.refused);
      under = { stored: now, notes: how.notes };
      return next.project;
    }, { base, known: was, progress });
    this.desk.knowGoverned(s, stored.governed ?? (under as { stored: Stored } | undefined)?.stored.governed);
    const { stored: theirs, notes } = (under ?? {}) as { stored?: Stored; notes?: string[] };
    return { revision: stored.revision, project: stored.project, made: made || approved, over, ...(theirs ? { onTop: { notes: notes!, others: othersWork(was, theirs.project) } } : {}) };
  }

  /** An approval or a release by somebody else is nothing that these edits would have to be held against. The server still ends the approval when the design is committed, and checks everything as before. */
  private async write(s: Session, project: Project, base: string, unknown: Stored['unknown'], report?: Progress): Promise<Result> {
    let made: Stored | undefined;
    let [given, on, was] = [project, base, s.known.versions.get(base)];
    const over: string[] = [];
    for (let again = 0; ; again++) {
      try {
        const revision = await s.repository!.save(given, on, unknown, report, (now) => { made = now; });
        this.desk.knowGoverned(s, made?.governed);
        return { revision, project: made?.project ?? given, made: !!made || again > 0, over };
      } catch (e) {
        const now = e instanceof ConflictError ? e.stored as Stored | undefined : undefined;
        const next = again < OVERTAKEN ? onTopOfApproval(now, was, given) : undefined;
        if (!next) throw e;
        this.desk.knowGoverned(s, now!.governed);
        [given, on, was] = [next.given, next.base, next.was];
        over.push(on);
      }
    }
  }
}
