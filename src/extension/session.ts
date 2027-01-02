import { copyProject, type Copied } from '../storage/copyProject';
import type { Handover, PageAddress, ToHost } from '../storage/messages';
import { labelOf, nameOf, sameLocation, type Location } from '../storage/location';
import { withDelta, type Delta } from '../core/delta';
import { sumsAhead } from '../core/contentSum';
import { NOT_DONE } from '../core/lasting';
import { received, toSend, type Sent } from '../core/stored/records';
import { ConflictError, EMPTY, UnreachableError, type ProjectRepository, type Stored } from '../storage/repository';
import { emptyProject } from '../core/model/empty';
import type { Project } from '../core/model/types';
import { Desk, type Pictured, type Ui } from './desk';
import { cleaned, dealtWith, drafted, firstPlace, goingBack, heardLater, leftOf, movedOn, pageClosed, pageStarted, pendingOf, putBack, takenUp, toKeep, waiting, type Draft } from './heldEdits';
import { placeIn } from './lastPlace';
import { alsoKnown, handedOver, inQuiet, isShown, NOTHING_KNOWN, samePage, wentTo, type Session } from './openProject';
import { askAboutLeft, sameContent } from './leftEdits';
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
/** After a project was shown, until the sums of its records are worked out. */
const QUIET_MS = 1000;
/** How many openings that were left are remembered, for what their pages said before they heard of it. */
const LEFT_KEPT = 5;

/** The page has told of its edits up to this version. Not all of them are held then when it told of them only with a commit, which is held nowhere. */
const heard = (s: Session, version: number, commits = false) => {
  s.heard = Math.max(s.heard ?? 0, version);
  if (commits) s.wantedAct = undefined;
  else if (version >= (s.wanted ?? 0)) s.wanted = undefined;
};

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
  /** Settles when the edits of a workbench that was closed are dealt with: asked about, and stored where that was the answer. */
  private closing?: Promise<void>;
  /** The openings that were left last. */
  private past: Session[] = [];

  constructor(private readonly open: (at: Location) => ProjectRepository, private readonly ui: Ui, private readonly names: Names, private readonly signalDraft?: Keeper, private readonly keeper?: EditKeeper, private readonly places?: PlaceKeeper, private readonly pictures?: Pictured) {
    this.edits = new UnsavedEdits(keeper);
    this.desk = new Desk(ui, this.edits, pictures);
    this.storing = new Storing(this.desk, names);
    this.saving = new Saving(this.desk, this.edits, this.storing, (s, stored) => { this.desk.rememberOurs(s, stored); this.announce(s, stored, 'external'); });
  }

  private get active(): Session | undefined { return this.desk.active; }
  private set active(s: Session | undefined) {
    const was = this.desk.active;
    this.desk.active = s;
    if (was?.id === s?.id) return;
    // Counted as they are shown: the page drops what is of an opening before the one it has, and a slow one is begun long before.
    if (s) s.id = this.nextId++;
    if (was) this.past = [was, ...this.past].slice(0, LEFT_KEPT);
  }
  /** Edits that would be lost, on screen or waiting to be put back. */
  private get pending(): Draft | undefined { return pendingOf(this.edits.now); }

  get location(): Location | undefined {
    return this.active?.at;
  }
  /** Also while it is asked about the edits of a workbench that was closed. */
  get unsaved(): boolean {
    return !!toKeep(this.edits.now) || this.active?.wanted !== undefined;
  }
  /** What the open workbench shows, unsaved edits included. Undefined while it is closed, still loading, or could not read its data. The same object until it changes. */
  get shown(): { session: number; at?: Location; project: Project } | undefined {
    const s = this.active;
    if (!s || !isShown(s)) return undefined;
    const { draft } = this.edits.now;
    const project = draft?.session === s ? draft.project : s.known.versions.get(s.known.revision);
    return { session: s.id, at: s.at, project: project ?? NOTHING };
  }

  /** The project as it is stored, without the edits that are not saved. The generated files are compared with this one (#436). */
  get stored(): { session: number; at?: Location; project: Project; readOnly?: string; unsaved: boolean } | undefined {
    const s = this.active;
    if (!s || !isShown(s) || s.unchecked) return undefined;
    return { session: s.id, at: s.at, project: s.known.versions.get(s.known.revision) ?? NOTHING, readOnly: s.rights.readOnly, unsaved: this.edits.now.draft?.session === s || s.wanted !== undefined };
  }

  private session(at: Location | undefined, repository: ProjectRepository | undefined): Session {
    return { id: 0, at, label: at && labelOf(at), repository, known: NOTHING_KNOWN, rights: {} };
  }

  private kept(s: Session) {
    return s.at ? { name: nameOf(s.at), kind: s.at.kind } : {};
  }

  private announce(s: Session, stored: Stored | undefined, reason: 'load' | 'external', place?: PageAddress, restoring = false) {
    this.ui.show(stored?.project);
    this.tellProject(s, stored, reason, place, restoring);
    if (!s.unchecked) this.desk.remark(s, stored);
  }

  private tellProject(s: Session, stored: { revision: string; project?: Project } | undefined, reason: 'load' | 'external', place?: PageAddress, restoring = false, again = false) {
    // Of several that the page could not use, the first can hold the place. A page that has moved on since does not go there.
    s.placeSent = reason === 'load' ? place : place ?? s.placeSent;
    this.desk.version(s, { type: 'project', reason, session: s.id, revision: stored?.revision ?? EMPTY, project: stored?.project, folder: s.label, ...this.kept(s), user: this.names.known, ...(s.unchecked ? { unchecked: true } : {}), ...(s.rights.readOnly ? { readOnly: s.rights.readOnly } : {}), ...(s.rights.governed ? { governed: s.rights.governed } : {}), ...(place ? { place } : {}), ...(restoring ? { restoring } : {}), ...(again ? { again } : {}) });
    // The page starts afresh with a project, and this can be older than that.
    if (s.trouble) this.ui.post({ type: 'storage', session: s.id, trouble: s.trouble });
  }

  /** The page could not use a set of `project`. It gets what is stored by now, whole. */
  private projectAgain(s: Session) {
    s.onPage = undefined;
    const { revision, versions } = s.known;
    this.tellProject(s, { revision, project: versions.get(revision) }, 'external', s.placeSent, false, true);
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
      if (!asking) void this.askAboutLeft(s, stored, () => this.active !== s).then(() => { if (this.active === s) this.present(s, s.first); });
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
    // Not while the page is being filled.
    const shown = stored?.project;
    if (shown) setTimeout(() => { if (this.active === s) sumsAhead(toSend(shown), (goOn) => inQuiet(s, goOn)); }, QUIET_MS);
    const back = this.edits.now.restoring;
    this.edits.become(takenUp);
    const base = back?.session.known.versions.get(back.base);
    const first = back ? base && { project: base, revision: back.base } : stored;
    this.desk.remember(s, first?.revision ?? EMPTY, first?.project);
    // Looked for in what will be on screen: a record can be in the edits alone.
    this.announce(s, first, 'load', placeIn((back ?? stored)?.project, this.places?.get(s.at)), !!back);
    if (back) {
      this.edits.become((h) => putBack(h, back, s));
      s.heard = this.edits.now.draft?.version;
      this.ui.post({ type: 'restore', session: s.id, project: back.project, asks: back.asks });
      if (stored && stored.revision !== back.base) {
        this.desk.remember(s, stored.revision, stored.project);
        this.announce(s, stored, 'external');
      }
    }
    this.giveSignalDraft(s);
  }

  /** Asks about edits that a window left, and lets those to be put back wait for that. Not while there are others that would be lost. */
  private async askAboutLeft(s: Session, stored: Stored | undefined, overtaken: () => boolean): Promise<void> {
    if (!this.keeper || this.pending) return;
    const back = await askAboutLeft(this.keeper, this.ui, s, stored, overtaken);
    if (back) this.edits.become((h) => waiting(h, back));
  }

  /** The webview has started. Opens the project, or puts back edits from a workbench that was closed. They wait until then, and nothing else opens before they are dealt with. */
  start(at: Location | undefined, sets = false): Promise<void> {
    this.desk.sets = sets;
    this.edits.become(pageStarted);
    this.missed();
    this.owed = true;
    this.active?.watching?.dispose();
    this.active = undefined;
    // A new page counts its versions from nothing, and can have been told of one of these. What it says of it is no later version of what the page before it had.
    this.past = this.past.map((s) => ({ ...s, heard: undefined, aside: undefined }));
    const starting = { at, done: Promise.resolve() };
    this.starting = starting;
    // Another project opened, or the workbench closed, in the meantime.
    starting.done = this.load(at, () => this.starting !== starting);
    return starting.done;
  }

  /** Where the project is that is about to be shown. Edits that wait to be put back go first, wherever they are of. */
  private get coming(): Location | undefined {
    return this.pending ? this.pending.session.at : this.starting?.at;
  }

  private async load(wanted: Location | undefined, overtaken: () => boolean): Promise<void> {
    // What is still being stored is read as it is after that. And edits of a closed workbench can come back to this one.
    while (this.closing || this.saving.any) await (this.closing ?? this.saving.any);
    if (overtaken()) return;
    const at = this.pending ? this.pending.session.at : wanted;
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
    if (!overtaken()) await this.askAboutLeft(s, stored, overtaken);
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
    while (this.closing || this.saving.underWay) await (this.closing ?? this.saving.underWay);
    if (overtaken()) return false;
    if (this.active && sameLocation(this.active.at, to)) {
      await this.refresh();
      return !overtaken();
    }
    // The same place as the one that is about to be shown: let it.
    if (!this.active && (this.starting || this.edits.now.restoring) && sameLocation(this.coming, to)) {
      await this.starting?.done;
      return !overtaken();
    }
    let s: Session;
    let stored: Stored | undefined;
    /** Given up by the user, but kept until the other project is open. */
    let dropped: Draft | undefined;
    /** Edits of the other project that a window left, to be put back there. */
    let back: Draft | undefined;
    const unsaved = () => !!this.pending && this.pending !== dropped;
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
        // A commit of the edits that it would be asked about.
        if (this.saving.underWay) {
          await this.saving.underWay;
          await read();
          continue;
        }
        if (!unsaved()) {
          // The project on screen can still be edited while this is asked. Then it is asked about those edits first.
          back = this.keeper && await askAboutLeft(this.keeper, this.ui, s!, stored, () => overtaken() || unsaved());
          if (back || (!overtaken() && !unsaved())) break;
          if (!overtaken()) await read();
          continue;
        }
        const draft = this.pending!;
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
          const failed = await this.saving.saveAlone(from);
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
    this.edits.become((h) => (back ? waiting(movedOn(h), back) : movedOn(h)));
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
      const stored = await this.storing.store(s, draft.project, EMPTY, { overtaken });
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
    s.heard = from.heard;
    this.active = s;
    this.desk.remember(s, stored.revision, stored.project);
    this.edits.become((h) => firstPlace(h, s, version, stored));
    this.watch(s);
    this.ui.show(stored.project);
    s.onPage = stored.revision;
    this.ui.post({ type: 'savedAs', session: s.id, version, revision: stored.revision, project: stored.project, folder: s.label!, ...this.kept(s) });
  }

  /** Reads the current project again. */
  async refresh(): Promise<void> {
    const s = this.active;
    if (!s?.repository) return;
    try {
      // Before the reading, so that nothing is waited for between that and showing what was read.
      if (s.repository.access) await this.desk.askAccess(s);
      let [known, stored] = [s.known.revision, await s.repository.load()];
      // Something was stored or came in while it was read, so what was read can be the older one. The page keeps what it is told last.
      for (let again = 0; again < 3 && this.active === s && s.known.revision !== known; again++) [known, stored] = [s.known.revision, await s.repository.load()];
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
        return (await this.storing.store(s, project, base, { unknown })).revision;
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
      if (!s || s.id !== m.session) return this.late(m);
      const { version, base } = m;
      // Twice, or behind a later one: what came later has all of it.
      if (version < (s.heard ?? 0)) return;
      const project = m.project || m.set !== undefined ? this.whole(s, m) : undefined;
      if (project === 'wanted') return;
      heard(s, version);
      this.saving.rests(s, m);
      const draft = project && this.saving.asOfNow({ session: s, version, base, project, asks: m.asks });
      if (draft || !project) this.edits.become((h) => (draft ? drafted(h, draft) : cleaned(h, s, version)));
    } else if (m.type === 'govern') {
      if (!s || s.id !== m.session) return this.ui.post({ type: 'governed', session: m.session, id: m.id, why: 'Another project was opened before this was done, so nothing was done.' });
      return this.saving.govern(s, m);
    } else if (m.type === 'question') {
      const reply = { type: 'answer' as const, session: m.session, id: m.id };
      if (!s || s.id !== m.session || !s.repository?.ask) return this.ui.post({ ...reply, why: 'This project is not governed.' });
      await s.repository.ask(m.question).then((answer) => this.ui.post({ ...reply, answer }), (e: Error) => { if (e instanceof UnreachableError) this.desk.tell(s, e); this.ui.post({ ...reply, why: e.message }); });
    } else if (m.type === 'wanted') {
      if (s?.id !== m.session) return;
      // Never the fault of the person, so it is only written down.
      console.warn('ICD Workbench: the page could not use the changes it was sent, and gets the whole project.');
      if (m.version !== undefined) this.saving.again(s, m.version);
      else if (isShown(s)) this.projectAgain(s);
    } else if (m.type === 'save') {
      if (!s || s.id !== m.session) {
        this.ui.post({ type: 'saveFailed', session: m.session, version: m.version, message: 'Another project was opened before this was saved, so nothing was written.' });
        // A commit is held nowhere. The edits it was made on were told before it.
        return m.act ? undefined : this.late(m);
      }
      const project = this.whole(s, m);
      if (project === 'wanted') return;
      heard(s, m.version, !!m.act);
      return this.saving.receive(s, m, project);
    }
  }

  /** The project that the page handed over. Where what it sent does not fit, nothing of that is used, and the whole is asked for: then it is as if the message were still on its way. */
  private whole(s: Session, m: Extract<ToHost, { type: 'draft' | 'save' }>): Project | 'wanted' {
    const got = handedOver(s.known, m);
    if ('project' in got) return got.project;
    // Never the fault of the person, so it is only written down.
    console.warn(`ICD Workbench: the changes of version ${m.version} were not used, as ${got.misfit}. The whole project is asked for.`);
    // Of a commit it is said nowhere that it is held.
    if (m.type === 'save' && m.act) s.wantedAct = m.act;
    else s.wanted = m.version;
    this.ui.post({ type: 'wanted', session: s.id, version: m.version, of: m.type });
    return 'wanted';
  }

  /** The page has gone, or starts again, and still owed the whole of its last edits. */
  private missed() {
    // Of one that was left the page has been told.
    const { active } = this;
    if (active?.wantedAct) {
      this.ui.error(`${NOT_DONE[active.wantedAct]}${active.label ? ` It was for ${active.label}.` : ''} The workbench was closed before all of it had arrived.`);
      active.wantedAct = undefined;
    }
    for (const s of [this.active, ...this.past]) {
      if (s?.wanted === undefined) continue;
      s.wanted = undefined;
      this.ui.error(`Your last edits${s.label ? ` of ${s.label}` : ''} did not arrive whole before the workbench was closed, so they are not among those that were kept. Look at what you changed last.`);
    }
  }

  /**
   * Edits of a project that was left, which the page sent before it heard of that. What was asked before did not count them.
   * They join those that are still held. Otherwise they are kept as those of a window that ended are, and asked about when
   * the project is opened again.
   */
  private async late(m: Extract<ToHost, { type: 'draft' | 'save' }>): Promise<void> {
    const { session, version, base } = m;
    const s = this.past.find((x) => x.id === session);
    if (!s || (!m.project && m.set === undefined)) return;
    // A commit can have told of this version, while the edits themselves are still owed.
    const heardOf = s.heard ?? 0;
    if (version < heardOf || (version === heardOf && s.wanted === undefined)) return;
    // The page sends its last edits whole when it hears that their project was left.
    const got = handedOver(s.known, m);
    if ('misfit' in got) { s.wanted = version; return; }
    const { project } = got;
    const asks = m.type === 'draft' ? m.asks : undefined;
    const first = !s.aside;
    heard(s, version);
    if (leftOf(this.edits.now, s)) return this.edits.become((h) => heardLater(h, { session: s, version, base, project, asks }));
    const stored = s.known.versions.get(s.known.revision);
    if (stored && sameContent(stored, project)) return;
    const of = s.label ?? 'the project with no folder';
    try {
      if (!this.keeper?.leave) throw new Error('There is no place to keep them.');
      s.aside = this.keeper.leave({ at: s.at, base, stored: s.known.versions.get(base), project, asks }, s.aside);
      await s.aside;
      if (first) this.ui.error(`Your last edits of ${of} were made while another project was being opened. They are kept: you are asked about them when ${of} is opened again.`);
    } catch (e) {
      s.aside = undefined;
      this.ui.error(`Your last edits of ${of} were made while another project was being opened, and they could not be kept. ${(e as Error).message}`);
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

  /** The panel has gone. It cannot be stopped from closing, so ask straight afterwards; nothing is lost until there is an answer. What is opened next waits for that. */
  closed(): Promise<void> {
    const work: Promise<void> = Promise.all([this.closing, this.askAfterClosing()]).then(() => {}).finally(() => { if (this.closing === work) this.closing = undefined; });
    this.closing = work;
    return work;
  }

  private async askAfterClosing(): Promise<void> {
    const any = !!this.pending;
    this.switches += 1;
    this.starting = undefined;
    this.missed();
    this.active?.watching?.dispose();
    this.active = undefined;
    this.edits.become(pageClosed);
    if (this.saving.underWay) await this.saving.underWay;
    // Those of a closing before this one are asked about there.
    if (!any) return;
    // What is left of them on top of it. And once more when some came while the others were stored.
    for (let draft = this.edits.now.leaving; draft; draft = this.edits.now.leaving) {
      const where = draft.session.label;
      const choice = await this.ui.ask('The ICD Workbench was closed with unsaved changes.',
        `${where ? `Save writes them to ${where}. ` : ''}Discard gives them up. Cancel goes back to the workbench, with the edits still unsaved.`, ...(where ? ['Save', 'Discard'] : ['Discard']));
      if (choice === 'Discard') return this.edits.become(dealtWith);
      if (choice === 'Save') {
        const failed = await this.saving.saveAlone(draft.session);
        if (!failed) { this.ui.show(draft.project); continue; }
        this.ui.error(`The changes were not saved, so the workbench is being reopened with them. ${failed}`);
      }
      this.edits.become(goingBack);
      return this.ui.reopen();
    }
  }
}
