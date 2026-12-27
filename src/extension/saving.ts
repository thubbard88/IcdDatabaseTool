import { NOT_DONE, UNSURE, type Act } from '../core/lasting';
import type { Project } from '../core/model/types';
import { changedText } from '../core/storedWords';
import { received } from '../core/stored/records';
import type { ToHost, ToWebview } from '../storage/messages';
import { UnreachableError } from '../storage/repository';
import type { Desk } from './desk';
import { leftOf, offered, overAct, saved, savedAlone, settledOn } from './heldEdits';
import type { Session } from './openProject';
import { failureOf, refusedMessage, savedMessage, type Asked } from './outcome';
import type { Storing } from './storing';
import type { UnsavedEdits } from './unsavedEdits';

export const NO_FOLDER = 'No data folder is set, so there is nowhere to save. Run "ICD Workbench: Choose Data Folder" and pick an empty folder: it then offers to save this project there. Your edits are still here.';

type Message<T extends ToHost['type']> = Extract<ToHost, { type: T }>;

/**
 * Carries out what is to be stored, one way for each kind: the edits of the page, a commit or a release, an act of the
 * server, and edits without a page. Each brings what is known, the unsaved edits and the page in line with the outcome.
 */
export class Saving {
  /** A commit, a release or an act that is being stored. It is not among the unsaved edits, which hold only what it was made on. Never fails. */
  private settling?: Promise<void>;

  constructor(private readonly desk: Desk, private readonly edits: UnsavedEdits, private readonly storing: Storing) {}

  /** Settles when no commit, release or act is being stored. Nothing to wait for: undefined. */
  get underWay(): Promise<void> | undefined {
    return this.settling;
  }

  private settle(work: Promise<void>): Promise<void> {
    this.settling = work.finally(() => { this.settling = undefined; });
    return this.settling;
  }

  /** What the page of the open project asks to be stored. */
  async receive(s: Session, m: Message<'save'>): Promise<void> {
    const { desk } = this;
    const to: Asked = { session: m.session, version: m.version };
    const given = received(m.project);
    if (m.act) return this.settle(this.act(s, m.act, to, m.base, given));
    this.edits.become((h) => offered(h, { session: s, version: m.version, base: m.base, project: given }));
    if (!s.repository) return desk.ui.post({ type: 'saveFailed', ...to, message: NO_FOLDER });
    const work = this.edited(s, to, m.base, given).finally(() => { if (s.saving === work) s.saving = undefined; });
    s.saving = work;
    return work;
  }

  private async edited(s: Session, to: Asked, base: string, given: Project): Promise<void> {
    const { desk } = this;
    try {
      const result = await this.storing.store(s, given, base);
      desk.rememberOurs(s, { project: result.project, revision: result.revision });
      this.edits.become((h) => saved(h, s, to.version, { given, ...result }));
      if (desk.active !== s) return;
      desk.tell(s);
      desk.ui.show(result.project);
      desk.ui.post(savedMessage(to, result));
    } catch (e) {
      if (e instanceof UnreachableError) desk.tell(s, e);
      const f = failureOf(e);
      if (f.how === 'overtaken' && f.now) desk.rememberRefused(s, f.now);
      desk.ui.post(refusedMessage(to, f, false));
    }
  }

  /** Saves the edits of a project where they belong, without the page. Gives the reason when it could not. A save of the page that is under way comes first: it may store all there is. */
  async saveAlone(s: Session): Promise<string | undefined> {
    const { desk } = this;
    if (!s.repository) return NO_FOLDER;
    await s.saving;
    const d = leftOf(this.edits.now, s);
    if (!d) return undefined;
    try {
      const result = await this.storing.store(s, d.project, d.base);
      desk.rememberOurs(s, { project: result.project, revision: result.revision });
      this.edits.become((h) => savedAlone(h, d, { given: d.project, ...result }));
      if (desk.active === s) {
        desk.ui.post(savedMessage({ session: s.id, version: d.version }, result));
        desk.ui.show(result.project);
      }
      return undefined;
    } catch (e) {
      return (e as Error).message;
    }
  }

  /**
   * Stores a commit or a release, with the edits it was made on. The edits are kept as edits until it is stored, so that
   * nothing that goes wrong, a crash included, leaves a commit that is in no file.
   */
  private async act(s: Session, act: Act, to: Asked, base: string, given: Project): Promise<void> {
    const { desk } = this;
    /** The page is told, or whoever has closed it. */
    const refuse = (message: string, reply: ToWebview, said = NOT_DONE[act]) => (desk.active === s ? desk.ui.post(reply) : desk.ui.error(`${said}${s.label ? ` It was for ${s.label}.` : ''} ${message}`));
    try {
      if (!s.repository) throw new Error(NO_FOLDER);
      const result = await this.storing.store(s, given, base);
      desk.rememberOurs(s, { project: result.project, revision: result.revision });
      this.edits.become((h) => settledOn(h, s, to.version, { given, ...result }));
      if (!desk.active || desk.active === s) desk.ui.show(result.project);
      if (desk.active !== s) return;
      desk.tell(s);
      desk.ui.post(savedMessage(to, result));
    } catch (e) {
      if (e instanceof UnreachableError) desk.tell(s, e);
      const f = failureOf(e);
      if (f.how === 'overtaken' && f.now) desk.rememberRefused(s, f.now);
      const reply = refusedMessage(to, f, true);
      if (f.how === 'overtaken') refuse(`${changedText(s.at?.kind)} meanwhile.`, reply);
      else if (f.how === 'unknown') refuse(f.why, reply, UNSURE[act]);
      else refuse(f.message, reply);
    }
  }

  /** Has the server carry out one act. No name is asked for, as the account counts, and the edits that are unsaved stay so. */
  govern(s: Session, m: Message<'govern'>): Promise<void> {
    return this.settle(this.carryOut(s, m));
  }

  private async carryOut(s: Session, { id, base, act }: Message<'govern'>): Promise<void> {
    const { desk } = this;
    const reply = (how: Omit<Extract<ToWebview, { type: 'governed' }>, 'type' | 'session' | 'id'>) => {
      if (desk.active === s) desk.ui.post({ type: 'governed', session: s.id, id, ...how });
      else if (how.why) desk.ui.error(`${s.label ? `It was for ${s.label}. ` : ''}${how.why}`);
    };
    try {
      if (!s.repository?.act || !s.rights.governed) throw new Error('This project is not governed.');
      if (s.unchecked) throw new Error('The project is still being read. Try again once that is done.');
      const stored = await s.repository.act(act, base);
      if (!stored) {
        // The watch brings the project. The rights and the rules are told at once.
        await desk.lookAtAccess(s);
        return reply({});
      }
      const was = s.known.versions.get(base);
      desk.rememberOurs(s, stored);
      this.edits.become((h) => overAct(h, s, base, was, stored));
      if (!desk.active || desk.active === s) desk.ui.show(stored.project);
      desk.tell(s);
      desk.knowGoverned(s, stored.governed);
      reply({ stored: { revision: stored.revision, project: stored.project } });
    } catch (e) {
      if (e instanceof UnreachableError) desk.tell(s, e);
      const f = failureOf(e);
      if (f.how === 'overtaken' && f.now) {
        const { revision, project, governed } = f.now;
        desk.rememberRefused(s, f.now);
        desk.knowGoverned(s, governed);
        return reply({ why: 'Nothing was done. The project changed meanwhile. Look at what came in, and then try again.', stored: { revision, project } });
      }
      if (f.how === 'unknown') return reply({ why: `It is not known whether this was done. ${f.why} Look at the events before you try again.`, unsure: true });
      reply({ why: (e as Error).message });
    }
  }
}
