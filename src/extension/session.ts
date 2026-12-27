import { copyProject, type Copied } from '../storage/copyProject';
import type { Handover, PageAddress, ToHost } from '../storage/messages';
import { labelOf, nameOf, sameLocation, type Location } from '../storage/location';
import { withDelta, type Delta } from '../core/delta';
import { keptToShow, received, type Sent } from '../core/stored/records';
import { ConflictError, EMPTY, UnreachableError, type ProjectRepository, type Stored } from '../storage/repository';
import { diff } from '../core/diff';
import { withMarks } from '../core/people';
import { emptyProject } from '../core/model/empty';
import type { Project } from '../core/model/types';
import { Desk, type Pictured, type Ui } from './desk';
import { cleaned, dealtWith, drafted, firstPlace, goingBack, movedOn, pageClosed, pageStarted, pendingOf, putBack, takenUp, waiting, type Draft } from './heldEdits';
import { placeIn } from './lastPlace';
import { alsoKnown, isShown, NOTHING_KNOWN, samePage, wentTo, type Session } from './openProject';
import { restoreQuestion, timeText } from './keptWords';
import { Saving } from './saving';
import { Storing, type Names } from './storing';
import { UnsavedEdits, type EditKeeper } from './unsavedEdits';

/**
 * Pairs what the workbench shows with the place it came from, and keeps them
 * paired: every draft and save belongs to one session, and a session belongs
 * to one location. Knows nothing of the editor, so it can be tested on its own.
 */

/** Holds one text for longer than the workbench is open, and longer than the window. */
export interface Keeper {
  get(): string | undefined;
  set(text: string | undefined): void;
}

/** What the page showed last, for each project. See lastPlace.ts. */
export interface PlaceKeeper {
  get(at: Location | undefined): unknown;
  set(at: Location | undefined, page: PageAddress): void;
}

const NOTHING = emptyProject();
const FILES_NAMED = 3;

/** The same project, whoever is recorded as having changed it. */
const sameContent = (a: Project, b: Project) => diff(withMarks(keptToShow(a), undefined), withMarks(keptToShow(b), undefined)).length === 0;

export class SessionHost {
  private readonly edits: UnsavedEdits;
  private readonly desk: Desk;
  private readonly storing: Storing;
  private readonly saving: Saving;
  /** The project being opened for a webview that has started. Dropped when another one opens first. */
  private starting?: { at?: Location; done: Promise<void> };
  private nextId = 1;
  /** Grows with every choice of a place, also of the one that is open, so a slow load that has been overtaken is dropped. */
  private switches = 0;
  /** The webview has started and has not been given the kept signal draft yet. */
  private owed = false;

  constructor(private readonly open: (at: Location) => ProjectRepository, private readonly ui: Ui, private readonly names: Names, private readonly signalDraft?: Keeper, private readonly keeper?: EditKeeper, private readonly places?: PlaceKeeper, private readonly pictures?: Pictured) {
    this.edits = new UnsavedEdits(keeper);
    this.desk = new Desk(ui, this.edits, pictures);
    this.storing = new Storing(this.desk, names);
    this.saving = new Saving(this.desk, this.edits, this.storing);
  }

  private get active(): Session | undefined { return this.desk.active; }
  private set active(s: Session | undefined) { this.desk.active = s; }
  /** Edits that would be lost, on screen or waiting to be put back. */
  private get pending(): Draft | undefined { return pendingOf(this.edits.now); }

  get location(): Location | undefined {
    return this.active?.at;
  }
  get unsaved(): boolean {
    return !!this.pending;
  }
  /** What the open workbench shows, unsaved edits included. Undefined while it is closed, still loading, or could not read its data. The same object until it changes. */
  get shown(): { at?: Location; project: Project } | undefined {
    const s = this.active;
    if (!s || !isShown(s)) return undefined;
    const { draft } = this.edits.now;
    const project = draft?.session === s ? draft.project : s.known.versions.get(s.known.revision);
    return { at: s.at, project: project ?? NOTHING };
  }

  private session(at: Location | undefined, repository: ProjectRepository | undefined): Session {
    return { id: this.nextId++, at, label: at && labelOf(at), repository, known: NOTHING_KNOWN, rights: {} };
  }

  private kept(s: Session) {
    return s.at ? { name: nameOf(s.at), kind: s.at.kind } : {};
  }

  private announce(s: Session, stored: Stored | undefined, reason: 'load' | 'external', place?: PageAddress) {
    this.ui.show(stored?.project);
    this.ui.post({ type: 'project', reason, session: s.id, revision: stored?.revision ?? EMPTY, project: stored?.project, folder: s.label, ...this.kept(s), user: this.names.known, ...(s.unchecked ? { unchecked: true } : {}), ...(s.rights.readOnly ? { readOnly: s.rights.readOnly } : {}), ...(s.rights.governed ? { governed: s.rights.governed } : {}), ...(place ? { place } : {}) });
    // The page starts afresh with a project, and this can be older than that.
    if (s.trouble) this.ui.post({ type: 'storage', session: s.id, trouble: s.trouble });
    if (!s.unchecked) this.desk.remark(s, stored);
  }

  /** Gives a webview that has just started the signal draft of the one before it, once there is a project to check it against. */
  private giveSignalDraft(s: Session) {
    if (!this.owed) return;
    this.owed = false;
    const text = this.signalDraft?.get();
    if (text) this.ui.post({ type: 'signalDraft', session: s.id, text });
  }

  private takeIn(s: Session, stored: Stored) {
    this.desk.tell(s);
    if (stored.revision === s.known.told) return;
    s.unchecked = undefined;
    if (stored.governed) s.rights = { ...s.rights, governed: stored.governed };
    const place = this.placeAfter(s, stored.project);
    if (!isShown(s)) {
      const asking = !!s.first;
      s.first = stored;
      if (!asking) void this.putBack(s, stored, () => this.active !== s).then(() => { if (this.active === s) this.present(s, s.first); });
      return;
    }
    this.desk.rememberOurs(s, stored);
    this.announce(s, stored, 'external', place);
  }

  private watch(s: Session) {
    // Closed or left while the page was told of it. Nobody would ever end the watching.
    if (this.active !== s) return;
    s.watching = s.repository?.watch?.(
      (stored) => {
        if (this.active !== s) return;
        this.takeIn(s, stored);
      },
      (e) => {
        if (this.active !== s) return;
        const what = e instanceof UnreachableError ? 'Changes by others cannot be seen at the moment; the last version read is still shown.' : 'The stored data changed but was not loaded; the last good version is still shown.';
        this.ui.error(`${what} ${e.message}`);
        if (isShown(s)) this.desk.tell(s, e);
      },
      // An answer ends that it could not be reached. That it could not be used ends when it has been read.
      (read) => { if (read || s.trouble?.offline) this.desk.tell(s); },
      (access) => { if (this.active === s) this.desk.may(s, access); },
    );
  }

  private activate(s: Session, stored: Stored | undefined) {
    this.active?.watching?.dispose();
    this.starting = undefined;
    this.active = s;
    this.watch(s);
    this.present(s, stored);
  }

  /** Shows a project for the first time. With edits to put back: the version they were made on, then the edits, then anything that has changed since. */
  private present(s: Session, stored: Stored | undefined) {
    const back = this.edits.now.restoring;
    this.edits.become(takenUp);
    const base = back?.session.known.versions.get(back.base);
    const first = back ? base && { project: base, revision: back.base } : stored;
    this.desk.remember(s, first?.revision ?? EMPTY, first?.project);
    // Looked for in what will be on screen: a record can be in the edits alone.
    this.announce(s, first, 'load', placeIn((back ?? stored)?.project, this.places?.get(s.at)));
    if (back) {
      this.edits.become((h) => putBack(h, back, s));
      this.ui.post({ type: 'restore', session: s.id, project: back.project });
      if (stored && stored.revision !== back.base) {
        this.desk.remember(s, stored.revision, stored.project);
        this.announce(s, stored, 'external');
      }
    }
    this.giveSignalDraft(s);
  }

  /**
   * Asks about edits that a window left when it ended, before the project is shown for the first time. Those to be put back
   * go the way of edits from a workbench that was closed. Without an answer they stay, and are asked about again.
   */
  private async putBack(s: Session, stored: Stored | undefined, overtaken: () => boolean): Promise<void> {
    if (!this.keeper || this.pending) return;
    try {
      for (const f of await this.keeper.find(s.at)) {
        if (overtaken()) return;
        if (!f.edits) {
          this.ui.error(`Edits of ${s.label ?? 'a project with no folder'} from ${timeText(f.time)} were not saved, and cannot be put back. ${f.problem}`);
          continue;
        }
        const { edits } = f;
        // They were saved, and the window ended before that was noted.
        if (stored && sameContent(stored.project, edits.project)) {
          await this.keeper.drop(f);
          continue;
        }
        const { message, detail } = restoreQuestion({ ...f, edits }, s.label, (stored?.revision ?? EMPTY) !== edits.base);
        const choice = await this.ui.ask(message, detail, 'Restore', 'Discard');
        if (overtaken()) return;
        if (choice === 'Discard') await this.keeper.drop(f);
        else if (choice !== 'Restore') return;
        else if (await this.keeper.adopt(f)) {
          const session = { ...s, known: alsoKnown(NOTHING_KNOWN, edits.base, edits.stored) };
          this.edits.become((h) => waiting(h, { session, version: 0, base: edits.base, project: edits.project }));
          return;
        } else this.ui.error('Another window has taken these edits.');
      }
    } catch (e) {
      this.ui.error(`Edits that were kept could not be looked at. They stay where they are. ${(e as Error).message}`);
    }
  }

  /** The webview has started. Opens the project, or puts back edits from a workbench that was closed. They wait until then, and nothing else opens before they are dealt with. */
  start(at: Location | undefined): Promise<void> {
    this.edits.become(pageStarted);
    this.owed = true;
    const target = this.pending ? this.pending.session.at : at;
    this.active?.watching?.dispose();
    this.active = undefined;
    const starting = { at: target, done: Promise.resolve() };
    this.starting = starting;
    // Another project opened, or the workbench closed, in the meantime.
    starting.done = this.load(target, () => this.starting !== starting);
    return starting.done;
  }

  private async load(at: Location | undefined, overtaken: () => boolean): Promise<void> {
    if (this.saving.underWay) await this.saving.underWay;
    if (overtaken()) return;
    const repository = at ? this.open(at) : undefined;
    const s = this.session(at, repository);
    if (!repository) this.ui.post({ type: 'error', message: 'No data folder. Run "ICD Workbench: Choose Data Folder" to save changes; until then edits are kept in memory only.' });
    if (at && this.pictures && !this.pending && !(await this.keeper?.any(at))) {
      const picture = await this.pictures.find(at);
      if (overtaken()) return;
      if (picture) return this.showUnchecked(s, picture);
    }
    let stored: Stored | undefined;
    const began = performance.now();
    try {
      stored = await repository?.load();
      if (stored) this.pictures?.keep(at, stored, performance.now() - began);
    } catch (e) {
      if (overtaken()) return;
      // Nothing to show, and nothing may be written over it. Keep watching: the data may be mended.
      this.starting = undefined;
      this.active = s;
      this.watch(s);
      this.ui.post({ type: 'error', message: `The data in ${s.label} was not loaded, and has not been changed. ${(e as Error).message}` });
      return;
    }
    if (repository?.access && !overtaken()) await this.desk.lookAtAccess(s);
    if (!overtaken()) await this.putBack(s, stored, overtaken);
    if (!overtaken()) this.activate(s, stored);
  }

  /** Shows how the project was when it was last here, and reads it behind that. What is stored then comes like a change by somebody else. */
  private showUnchecked(s: Session, picture: Stored) {
    this.active?.watching?.dispose();
    this.starting = undefined;
    this.active = s;
    const began = performance.now();
    // Not in the same moment, so that the page has the picture before the reading takes this process.
    const read = new Promise((done) => setTimeout(done)).then(() => s.repository!.load());
    s.unchecked = read.then(async (stored) => {
      // Before it counts as checked, so that nothing is saved on a guess.
      if (this.active === s && s.repository?.access) await this.desk.lookAtAccess(s);
      if (this.active !== s) { s.unchecked = undefined; return; }
      if (stored) this.pictures?.keep(s.at, stored, performance.now() - began);
      s.unchecked = undefined;
      const place = this.placeAfter(s, stored?.project);
      if (stored?.revision === s.known.revision) {
        this.ui.post({ type: 'checked', session: s.id });
        // Holding the history against the design takes seconds with many commits. The page is told first.
        setTimeout(() => { if (this.active === s) this.desk.remark(s, stored); });
      } else {
        this.desk.remember(s, stored?.revision ?? EMPTY, stored?.project);
        this.announce(s, stored, 'external', place);
      }
      this.watch(s);
    }).catch((e: Error) => {
      if (this.active !== s) return;
      // It stays unchecked, so nothing can be stored from it. Keep watching: the data may be mended.
      this.ui.error(`The data in ${s.label} was not loaded, and has not been changed. ${e.message} What is shown is how it was when it was last open here. Until the folder can be read, nothing can be saved, committed or exported.`);
      this.desk.tell(s, e);
      this.watch(s);
    });
    const kept = this.places?.get(s.at);
    s.left = { kept, given: placeIn(picture.project, kept) };
    this.present(s, picture);
  }

  /** Once the folder has been read: where to go when the picture did not lead to the place that was left, and nobody has moved since. */
  private placeAfter(s: Session, project: Project | undefined): PageAddress | undefined {
    const { left } = s;
    s.left = undefined;
    if (!left) return undefined;
    if (left.page) this.places?.set(s.at, left.page);
    const place = placeIn(project, left.kept);
    return place && !samePage(place, left.given) ? place : undefined;
  }

  /**
   * Moves to another location. The new one is read and checked first; until that
   * succeeds, and unsaved edits have been dealt with, the current one stays.
   * Gives false when it did, and when a later choice came in between.
   */
  async switchTo(to: Location | undefined): Promise<boolean> {
    const turn = ++this.switches;
    const overtaken = () => turn !== this.switches;
    if (this.saving.underWay) await this.saving.underWay;
    if (overtaken()) return false;
    if (this.active && sameLocation(this.active.at, to)) {
      await this.refresh();
      return !overtaken();
    }
    // The same place as the one that is about to be shown: let it.
    if (!this.active && (this.starting || this.edits.now.restoring) && sameLocation(this.starting ? this.starting.at : this.edits.now.restoring!.session.at, to)) {
      await this.starting?.done;
      return !overtaken();
    }
    let s: Session;
    let stored: Stored | undefined;
    /** Given up by the user, but kept until the other project is open. */
    let dropped: Draft | undefined;
    const read = async () => {
      const repository = to ? this.open(to) : undefined;
      s = this.session(to, repository);
      stored = await repository?.load();
      // Before the edits are looked at: nothing is waited for between that and the move.
      if (repository?.access) await this.desk.lookAtAccess(s);
    };
    try {
      await read();
      for (;;) {
        if (overtaken()) return false;
        const draft: Draft | undefined = this.pending;
        if (!draft || draft === dropped) break;
        const from = draft.session;
        if (!from.repository && s!.repository) {
          // Stored there already: the answer to an earlier save was lost on the way.
          if (stored && sameContent(stored.project, draft.project)) {
            this.settle(from, s!, stored, draft.version);
            return true;
          }
          const choice = await this.askFirstSave(s!, stored);
          if (overtaken()) return false;
          if (choice === undefined) return false;
          if (choice === 'save') return await this.saveFirst(from, s!, overtaken);
          dropped = this.pending;
          await read();
          continue;
        }
        const at = from.label ? ` to ${from.label}` : '';
        const choice = await this.ui.ask('There are unsaved changes.', `They belong to ${from.label ?? 'a project with no folder'}. Save them${at} before opening the other project, discard them, or cancel and stay.`, ...(from.repository ? ['Save', 'Discard'] : ['Discard']));
        if (overtaken()) return false;
        if (choice === 'Discard') dropped = this.pending;
        else if (choice === 'Save') {
          const failed = this.pending && (await this.saving.saveAlone(this.pending));
          if (overtaken()) return false;
          if (failed) {
            this.ui.error(`Still using ${from.label}: the changes were not saved. ${failed}`);
            return false;
          }
        } else return false;
        await read();
      }
    } catch (e) {
      if (!overtaken()) this.ui.error(`${to ? labelOf(to) : 'The sample'} was not opened, and has not been changed. ${(e as Error).message}`);
      return false;
    }
    this.edits.become(movedOn);
    await this.putBack(s!, stored, overtaken);
    if (overtaken()) return false;
    this.activate(s!, stored);
    return true;
  }

  /** Asks what to do with a project that has no place yet, when a place is chosen. It can only go where there is none. */
  private async askFirstSave(s: Session, stored: Stored | undefined): Promise<'save' | 'discard' | undefined> {
    const [SAVE, DISCARD] = ['Save project here', 'Discard and open'];
    let detail = `${s.label} holds a project already, so this one cannot be saved there. To keep it, cancel and choose an empty folder. Discard and open gives it up.`;
    if (!stored) {
      const others = (await s.repository!.others?.()) ?? [];
      const more = others.length - FILES_NAMED;
      const beside = others.length ? ` There are other files in it, which are left alone: ${others.slice(0, FILES_NAMED).join(', ')}${more > 0 ? ` and ${more} more` : ''}.` : '';
      detail = `${s.label} holds no project yet.${beside} Save this project there, discard it and open an empty one, or cancel and stay.`;
    }
    const choice = await this.ui.ask('This project has not been saved anywhere yet.', detail, ...(stored ? [DISCARD] : [SAVE, DISCARD]));
    return choice === SAVE ? 'save' : choice === DISCARD ? 'discard' : undefined;
  }

  /** Saves a project that had no place to one that holds nothing, and goes on with it there. Until it is stored nothing changes here. */
  private async saveFirst(from: Session, s: Session, overtaken: () => boolean): Promise<boolean> {
    const draft = this.pending;
    if (!draft) return false;
    try {
      const stored = await this.storing.store(s, draft.project, EMPTY, undefined, overtaken);
      if (overtaken()) {
        this.ui.error(`The project was stored in ${s.label}, but something else was chosen before that was done, so the workbench did not move there.`);
        return false;
      }
      this.settle(from, s, stored, draft.version);
      return true;
    } catch (e) {
      const why = e instanceof ConflictError ? 'Another program put a project there in the meantime, and it was left alone. Choose another folder.' : (e as Error).message;
      if (!overtaken()) this.ui.error(`The project was not saved in ${s.label}. It is still open, and still unsaved. ${why}`);
      return false;
    }
  }

  /**
   * The project on screen now has a place. It is the same opening of the same
   * project, so the session keeps its ID: edits on their way here still count.
   */
  private settle(from: Session, s: Session, stored: Stored, version: number) {
    if (this.active !== from) {
      // It was still waiting to be put back, so the webview has not seen it.
      this.edits.become(movedOn);
      return this.activate(s, stored);
    }
    from.watching?.dispose();
    s.id = from.id;
    this.active = s;
    this.desk.remember(s, stored.revision, stored.project);
    this.edits.become((h) => firstPlace(h, s, version, stored));
    this.watch(s);
    this.ui.show(stored.project);
    this.ui.post({ type: 'savedAs', session: s.id, version, revision: stored.revision, project: stored.project, folder: s.label!, ...this.kept(s) });
  }

  /** Reads the current project again. */
  async refresh(): Promise<void> {
    const s = this.active;
    if (!s?.repository) return;
    try {
      // Before the reading, so that nothing is waited for between that and showing what was read.
      if (s.repository.access) await this.desk.askAccess(s);
      const stored = await s.repository.load();
      if (this.active !== s || !stored) return;
      this.desk.tell(s);
      if (stored.revision === s.known.revision && isShown(s) && !s.unchecked) return;
      this.takeIn(s, stored);
    } catch (e) {
      if (this.active !== s) return;
      this.ui.error((e as Error).message);
      if (isShown(s)) this.desk.tell(s, e as Error);
    }
  }

  /**
   * Copies what is stored in one place to another that holds nothing. It is
   * held against the original, not against nothing: a copy changes no record,
   * so each keeps the name of who last changed it, and nobody is credited with
   * the work of others for having copied it.
   */
  async copy(from: Location, to: Location): Promise<Copied> {
    const target = this.open(to);
    const s = this.session(to, target);
    return copyProject(this.open(from), {
      load: () => target.load(),
      save: async (project, base, unknown) => {
        s.known = alsoKnown(s.known, base, project);
        return (await this.storing.store(s, project, base, unknown)).revision;
      },
    });
  }

  async receive(m: ToHost): Promise<void> {
    const s = this.active;
    if (m.type === 'signalDraft') this.signalDraft?.set(m.text);
    else if (m.type === 'place') {
      if (s?.id !== m.session) return;
      const { left, keep } = wentTo(s.left, m.page);
      s.left = left;
      if (keep) this.places?.set(s.at, keep);
    } else if (m.type === 'draft') {
      if (!s || s.id !== m.session) return;
      const { version, base, project } = m;
      this.edits.become((h) => (project ? drafted(h, { session: s, version, base, project: received(project) }) : cleaned(h, s, version)));
    } else if (m.type === 'govern') {
      if (!s || s.id !== m.session) return this.ui.post({ type: 'governed', session: m.session, id: m.id, why: 'Another project was opened before this was done, so nothing was done.' });
      return this.saving.govern(s, m);
    } else if (m.type === 'question') {
      const reply = { type: 'answer' as const, session: m.session, id: m.id };
      if (!s || s.id !== m.session || !s.repository?.ask) return this.ui.post({ ...reply, why: 'This project is not governed.' });
      await s.repository.ask(m.question).then((answer) => this.ui.post({ ...reply, answer }), (e: Error) => { if (e instanceof UnreachableError) this.desk.tell(s, e); this.ui.post({ ...reply, why: e.message }); });
    } else if (m.type === 'save') {
      if (!s || s.id !== m.session) return this.ui.post({ type: 'saveFailed', session: m.session, version: m.version, message: 'Another project was opened before this was saved, so nothing was written.' });
      return this.saving.receive(s, m);
    }
  }

  /**
   * Takes what a page hands over that an earlier run of the extension made. Unsaved edits are put back when the workbench
   * next starts, as those of one that was closed are. There must be none here already.
   */
  takeOver(at: Location | undefined, { base, stored, changes, adding }: Handover): void {
    const project = changes === undefined ? undefined : received(withDelta(stored ?? {}, changes as Delta) as Sent);
    if (adding !== undefined) this.signalDraft?.set(adding);
    if (!project) return;
    const session = this.session(at, at && this.open(at));
    session.known = alsoKnown(NOTHING_KNOWN, base, stored && received(stored));
    this.edits.become((h) => waiting(h, { session, version: 0, base, project }));
  }

  /** The panel has gone. It cannot be stopped from closing, so ask straight afterwards; nothing is lost until there is an answer. */
  async closed(): Promise<void> {
    let draft = this.pending;
    this.switches += 1;
    this.starting = undefined;
    this.active?.watching?.dispose();
    this.active = undefined;
    this.edits.become(pageClosed);
    if (this.saving.underWay) {
      await this.saving.underWay;
      // Another workbench may have started and taken them.
      draft = this.edits.now.leaving;
    }
    if (!draft) return;
    const where = draft.session.label;
    const choice = await this.ui.ask('The ICD Workbench was closed with unsaved changes.',
      `${where ? `Save writes them to ${where}. ` : ''}Discard gives them up. Cancel goes back to the workbench, with the edits still unsaved.`, ...(where ? ['Save', 'Discard'] : ['Discard']));
    if (choice === 'Save') {
      const failed = await this.saving.saveAlone(draft);
      if (!failed) { this.edits.become(dealtWith); return this.ui.show(draft.project); }
      this.ui.error(`The changes were not saved, so the workbench is being reopened with them. ${failed}`);
    } else if (choice === 'Discard') { this.edits.become(dealtWith); return; }
    this.edits.become((h) => goingBack(h, draft));
    this.ui.reopen();
  }
}
