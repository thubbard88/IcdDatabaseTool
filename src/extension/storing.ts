import { onlyWrittenDown, withWrittenDown } from '../core/lasting';
import { emptyProject } from '../core/model/empty';
import type { Project } from '../core/model/types';
import { ConflictError, type Stored } from '../storage/repository';
import type { Desk } from './desk';
import { madeOn, type Session } from './openProject';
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

/** What is stored after a save. `made`: something else than was handed in. `over`: revisions by others that it went on from. */
export interface Result { revision: string; project: Project; made: boolean; over: string[] }

/** A save that storage refused as somebody approved or released in between, put on top of that. Undefined when there is more to it: then it is a conflict. */
export function onTopOfApproval(now: Stored | undefined, was: Project | undefined, given: Project): { given: Project; base: string; was: Project } | undefined {
  if (!now?.governed || !was || !onlyWrittenDown(was, now.project)) return undefined;
  return { given: withWrittenDown(now.project, was, given), base: now.revision, was: now.project };
}

/**
 * The only way from the host to storage. Every save has a name, is held against the rules of the project, and marks what it
 * changes. A save hands over the whole project; when it hands over only what changed (issue #388), that is made and sent here.
 */
export class Storing {
  constructor(private readonly desk: Desk, private readonly names: Names) {}

  async store(s: Session, project: Project, base: string, unknown?: Stored['unknown'], overtaken = () => false): Promise<Result> {
    const { desk } = this;
    if (s.unchecked) {
      await s.unchecked;
      if (s.unchecked !== undefined) throw new Error(`Nothing was written, because ${s.label} could not be read since the workbench was opened. Your edits are still here.`);
    }
    // Asked afresh, before any question: a right can have been taken away, or given back, since the last look.
    if (s.repository?.access) {
      const access = await desk.askAccess(s);
      if (!access.edit) throw new Error(`Nothing was written. ${access.why} Your edits are still here.`);
    }
    const before = this.names.known;
    const name = await this.names.need();
    if (name !== before) desk.ui.post({ type: 'user', user: name });
    if (!name) throw new Error(NO_NAME);
    // The question for the name can stay open for long.
    if (overtaken()) throw new Error(ELSEWHERE);
    const from = madeOn(s.known, base);
    const ready = prepareSave(from ?? emptyProject(), project, name, new Date().toISOString());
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
    try {
      return await this.write(s, ready.project, base, unknown, notice?.report);
    } finally { notice?.end(); }
  }

  /** An approval or a release by somebody else is nothing that these edits would have to be held against. The server still ends the approval when the design is committed, and checks everything as before. */
  private async write(s: Session, project: Project, base: string, unknown: Stored['unknown'], report?: (done: number, of: number) => void): Promise<Result> {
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
