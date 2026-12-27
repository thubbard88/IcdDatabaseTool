import { NOT_DONE, UNSURE, type Act } from '../core/lasting';
import type { Project } from '../core/model/types';
import { changedText } from '../core/storedWords';
import { received } from '../core/stored/records';
import type { ToHost, ToWebview } from '../storage/messages';
import { UnreachableError, type Stored } from '../storage/repository';
import type { Desk } from './desk';
import { doneWith, isDone, leftOf, offered, onActed, overAct, overDone, saved, savedAlone, settledOn, unheard, type Done, type Draft } from './heldEdits';
import { sameContent } from './leftEdits';
import type { Session } from './openProject';
import { failureOf, refusedMessage, savedMessage, type Asked } from './outcome';
import type { Result, Storing } from './storing';
import type { UnsavedEdits } from './unsavedEdits';

export const NO_FOLDER = 'No data folder is set, so there is nowhere to save. Run "ICD Workbench: Choose Data Folder" and pick an empty folder: it then offers to save this project there. Your edits are still here.';

/** The page can be behind by one save of its own and one without it. */
const DONE_KEPT = 3;

type Message<T extends ToHost['type']> = Extract<ToHost, { type: T }>;

/**
 * Carries out what is to be stored, one way for each kind: the edits of the page, a commit or a release, an act of the
 * server, and edits without a page. Each brings what is known, the unsaved edits and the page in line with the outcome.
 */
export class Saving {
  /** A commit, a release or an act that is being stored. It is not among the unsaved edits, which hold only what it was made on. Never fails. */
  private settling?: Promise<void>;
  /** Saves of edits that the page asked for. None fails. */
  private readonly saves = new Set<Promise<void>>();
  /** What was stored last of each opening. The page hears of it later, and until then what it says rests on the revision before. */
  private readonly stored = new WeakMap<Session, readonly Done[]>();

  constructor(private readonly desk: Desk, private readonly edits: UnsavedEdits, private readonly storing: Storing) {}

  /** Settles when no commit, release or act is being stored. Nothing to wait for: undefined. */
  get underWay(): Promise<void> | undefined {
    return this.settling;
  }

  /** The same for any save that a page asked for. */
  get any(): Promise<unknown> | undefined {
    return this.settling ?? (this.saves.size ? Promise.all(this.saves) : undefined);
  }

  private done(s: Session): readonly Done[] {
    return this.stored.get(s) ?? [];
  }
  private noteDone(s: Session, d: Done): void {
    this.stored.set(s, [...this.done(s), d].slice(-DONE_KEPT));
  }

  /** The page says which revision it rests on. */
  rests(s: Session, base: string): void {
    this.stored.set(s, unheard(this.done(s), base));
  }

  /** What the page says of its edits, as it stands by now. Undefined when all of it is stored. */
  asOfNow(d: Draft): Draft | undefined {
    const done = this.done(d.session);
    return isDone(d, done) ? undefined : overDone(d, done);
  }

  /** A save that went on from another revision than the page knows of. Those in between may have reached the page during the save, and are older than it. */
  private wentOver(s: Session, base: string, on: string, result: Result): Result {
    return on === base ? result : { ...result, over: [...this.done(s).map((d) => d.revision), ...result.over] };
  }

  private settle(work: Promise<void>): Promise<void> {
    this.settling = work.finally(() => { this.settling = undefined; });
    return this.settling;
  }

  /**
   * What is stored now, after a refusal that told of `now`. When the watch has brought another version since it was asked,
   * nobody knows which of the two is the later one, so it is read: the page keeps what it is told last.
   */
  private async newest(s: Session, before: string, now: Stored): Promise<Stored> {
    let known = before;
    for (let again = 0; again < 3 && s.known.revision !== known && s.known.revision !== now.revision; again++) {
      known = s.known.revision;
      now = await s.repository!.load().catch(() => undefined) ?? now;
    }
    return now;
  }

  /** What the page of the open project asks to be stored. */
  async receive(s: Session, m: Message<'save'>): Promise<void> {
    const { desk } = this;
    const to: Asked = { session: m.session, version: m.version };
    const given = received(m.project);
    this.rests(s, m.base);
    if (m.act) return this.settle(this.act(s, m.act, to, m.base, given));
    this.edits.become((h) => offered(h, { session: s, version: m.version, base: m.base, project: given }));
    if (!s.repository) return desk.ui.post({ type: 'saveFailed', ...to, message: NO_FOLDER });
    const work = this.edited(s, to, m.base, given).finally(() => { this.saves.delete(work); if (s.saving === work) s.saving = undefined; });
    s.saving = work;
    this.saves.add(work);
    return work;
  }

  private async edited(s: Session, to: Asked, base: string, given: Project): Promise<void> {
    const { desk } = this;
    const was = s.known.revision;
    try {
      await s.storingAlone;
      const on = overDone({ session: s, version: to.version, base, project: given }, this.done(s));
      const result = this.wentOver(s, base, on.base, await this.storing.store(s, on.project, on.base));
      // The page has not seen what the server made of the ones before.
      if (on.base !== base && this.done(s).some((x) => x.made)) result.made = true;
      this.noteDone(s, doneWith(on, { given, ...result }, false));
      desk.rememberOurs(s, { project: result.project, revision: result.revision });
      this.edits.become((h) => saved(h, s, to.version, { given, ...result }));
      if (desk.active !== s) return;
      desk.tell(s);
      desk.ui.show(result.project);
      desk.ui.post(savedMessage(to, result));
    } catch (e) {
      if (e instanceof UnreachableError) desk.tell(s, e);
      const f = failureOf(e);
      if (f.how === 'overtaken' && f.now) desk.rememberRefused(s, f.now = await this.newest(s, was, f.now));
      desk.ui.post(refusedMessage(to, f, false));
    }
  }

  /** Saves the edits of a project where they belong, without the page. Gives the reason when it could not. What the page asked to be stored comes first: it may be all there is. */
  async saveAlone(s: Session): Promise<string | undefined> {
    const { desk } = this;
    if (!s.repository) return NO_FOLDER;
    while (s.saving || s.storingAlone || this.settling) await (s.saving ?? s.storingAlone ?? this.settling);
    const d = leftOf(this.edits.now, s);
    if (!d) return undefined;
    const base = s.known.versions.get(d.base);
    if (base && d.base === s.known.revision && sameContent(base, d.project)) {
      // What was being saved had been taken back, and was not stored: nothing is left to save, and so nothing can fail.
      this.edits.become((h) => savedAlone(h, d, { given: d.project, revision: d.base, project: base, made: false }));
      return undefined;
    }
    let done!: () => void;
    s.storingAlone = new Promise((how) => { done = how; });
    try {
      const result = await this.storing.store(s, d.project, d.base);
      desk.rememberOurs(s, { project: result.project, revision: result.revision });
      const now = { given: d.project, ...result };
      this.noteDone(s, doneWith(d, now, true));
      this.edits.become((h) => savedAlone(h, d, now));
      if (desk.active === s) {
        desk.ui.post(savedMessage({ session: s.id, version: d.version }, result, { base: d.base, project: d.project }));
        desk.ui.show(result.project);
      }
      return undefined;
    } catch (e) {
      return (e as Error).message;
    } finally {
      s.storingAlone = undefined;
      done();
    }
  }

  /**
   * Stores a commit or a release, with the edits it was made on. The edits are kept as edits until it is stored, so that
   * nothing that goes wrong, a crash included, leaves a commit that is in no file.
   */
  private async act(s: Session, act: Act, to: Asked, base: string, given: Project): Promise<void> {
    const { desk } = this;
    const was = s.known.revision;
    /** The page is told, or whoever has closed it. */
    const refuse = (message: string, reply: ToWebview, said = NOT_DONE[act]) => (desk.active === s ? desk.ui.post(reply) : desk.ui.error(`${said}${s.label ? ` It was for ${s.label}.` : ''} ${message}`));
    try {
      if (!s.repository) throw new Error(NO_FOLDER);
      await s.storingAlone;
      // What the server made something else of has to be seen before it is committed.
      const done = this.done(s);
      const on = done.some((x) => x.made && x.base === base) ? { version: to.version, project: given, base } : overDone({ session: s, version: to.version, base, project: given }, done);
      const result = this.wentOver(s, base, on.base, await this.storing.store(s, on.project, on.base));
      desk.rememberOurs(s, { project: result.project, revision: result.revision });
      const now = { given, ...result };
      this.noteDone(s, doneWith(on, now, false, (d) => onActed(d, now)));
      this.edits.become((h) => settledOn(h, s, to.version, now));
      if (!desk.active || desk.active === s) desk.ui.show(result.project);
      if (desk.active !== s) return;
      desk.tell(s);
      desk.ui.post(savedMessage(to, result));
    } catch (e) {
      if (e instanceof UnreachableError) desk.tell(s, e);
      const f = failureOf(e);
      if (f.how === 'overtaken' && f.now) desk.rememberRefused(s, f.now = await this.newest(s, was, f.now));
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
    const before = s.known.revision;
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
        const now = await this.newest(s, before, f.now);
        const { revision, project, governed } = now;
        desk.rememberRefused(s, now);
        desk.knowGoverned(s, governed);
        return reply({ why: 'Nothing was done. The project changed meanwhile. Look at what came in, and then try again.', stored: { revision, project } });
      }
      if (f.how === 'unknown') return reply({ why: `It is not known whether this was done. ${f.why} Look at the events before you try again.`, unsure: true });
      reply({ why: (e as Error).message });
    }
  }
}
