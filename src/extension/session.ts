import { isDeepStrictEqual } from 'node:util';
import { copyProject, type Copied } from '../storage/copyProject';
import type { Act, Handover, PageAddress, ToHost, ToWebview } from '../storage/messages';
import { labelOf, nameOf, sameLocation, type Location } from '../storage/location';
import { withDelta, type Delta } from '../webview/lib/delta';
import { keptToShow, received, type Sent } from '../storage/records';
import { ConflictError, EMPTY, UnreachableError, unknownAccess, whyUnsure, type Access, type ProjectRepository, type Stored } from '../storage/repository';
import { checkedHistory, historyWaits, stepHistory } from '../webview/lib/checks';
import { diff } from '../webview/lib/diff';
import { changedText } from '../webview/lib/storedWords';
import { NOT_DONE, onlyWrittenDown, onTopOf, overServer, UNSURE, withWrittenDown } from '../webview/lib/lasting';
import { withMarks } from '../webview/lib/people';
import { emptyProject } from '../webview/model/empty';
import type { Governed } from '../model/governed';
import type { Project } from '../webview/model/types';
import type { Found, Unsaved } from './keptEdits';
import { placeIn } from './lastPlace';
import { restoreQuestion, timeText } from './keptWords';
import { lostReferences, prepareSave } from './prepareSave';
import type { SavingNotice } from './savingNotice';

/**
 * Pairs what the workbench shows with the place it came from, and keeps them
 * paired: every draft and save belongs to one session, and a session belongs
 * to one location. Knows nothing of the editor, so it can be tested on its own.
 */

export interface Ui {
  post(message: ToWebview): void;
  /** Asks a question; undefined when it is dismissed. */
  ask(message: string, detail: string, ...choices: string[]): Promise<string | undefined>;
  error(message: string): void;
  /** Asked for before each save, to show how far a long one is. */
  saving?(converting: boolean): SavingNotice;
  /** What is stored now, for the side bar. */
  show(project: Project | undefined): void;
  /** Opens the workbench again after it was closed. */
  reopen(): void;
}

/** Whose name goes with what is saved. See userName.ts. */
export interface Names {
  readonly known?: string;
  /** Asks when there is none. */
  need(): Promise<string | undefined>;
}

/** Holds one text for longer than the workbench is open, and longer than the window. */
export interface Keeper {
  get(): string | undefined;
  set(text: string | undefined): void;
}

/** Keeps unsaved edits for longer than the window, and gives back what a window that ended left. See keptEdits.ts. */
export interface EditKeeper {
  /** The unsaved edits are others now, or there are none any more. */
  hold(current: () => Unsaved | undefined): void;
  any(at: Location | undefined): Promise<boolean>;
  find(at: Location | undefined): Promise<Found[]>;
  /** False when another window took them first. */
  adopt(f: Found): Promise<boolean>;
  drop(f: Found): Promise<void>;
}

/** Has the project as it was last here, to show until it has been read. See pictures.ts. */
export interface Pictured {
  find(at: Location): Promise<Stored | undefined>;
  keep(at: Location | undefined, stored: Stored, tookMs?: number): void;
}

/** What the page showed last, for each project. See lastPlace.ts. */
export interface PlaceKeeper {
  get(at: Location | undefined): unknown;
  set(at: Location | undefined, page: PageAddress): void;
}

interface Session {
  id: number;
  at?: Location;
  /** The location as people are shown it. */
  label?: string;
  repository?: ProjectRepository;
  revision: string;
  /** Projects by revision, so unsaved edits can be put back on the version they were made on. */
  versions: Map<string, Project | undefined>;
  /** What a refused save or act gave the page already. The watch finds it once more, and that is no news. */
  told?: string;
  watching?: { dispose(): void };
  /** What is wrong with the storage, as last told to the webview. */
  trouble?: { offline: boolean; message: string };
  /** Why it cannot be edited, as last found out. */
  readOnly?: string;
  /** How it stands, when it is a governed project. */
  governed?: Governed;
  /** What was last said about its commit history, so that it is not repeated on every reload. */
  warned?: string;
  /** What was last read, and is being held against its history. */
  doubted?: Stored;
  /** The latest that was read, while a question about kept edits is open and nothing is shown yet. */
  first?: Stored;
  /** A picture is shown, and what is stored has not been read yet. Settles when that is done, or failed. */
  unchecked?: Promise<void>;
  /** Meanwhile: the place kept from last time, what the picture gave for it, and the page that is open as long as nobody has moved. */
  left?: { kept: unknown; given?: PageAddress; page?: PageAddress };
}

interface Draft {
  session: Session;
  version: number;
  base: string;
  project: Project;
}

const NO_FOLDER = 'No data folder is set, so there is nowhere to save. Run "ICD Workbench: Choose Data Folder" and pick an empty folder: it then offers to save this project there. Your edits are still here.';
const NO_NAME = 'Every change is stored with the name of who made it, and no name was given. Save again to be asked again, or fill in the setting "ICD Workbench: User Name". Your edits are still here.';
const VERSIONS_KEPT = 8;
/** How many times a save starts over because of an approval that came in between. */
const OVERTAKEN = 5;
const SAVE_ANYWAY = 'Save anyway';
const NOT_CONVERTED = 'Nothing was written, because this save would have changed how the project is stored. Your edits are still here. Save again when the others on the project are ready for it.';
const NOTHING = emptyProject();
const FILES_NAMED = 3;

/** The same project, whoever is recorded as having changed it. */
const sameContent = (a: Project, b: Project) => diff(withMarks(keptToShow(a), undefined), withMarks(keptToShow(b), undefined)).length === 0;

const samePage = (a: PageAddress | undefined, b: PageAddress | undefined) => a?.screen === b?.screen && a?.param === b?.param && diff(a?.target ?? {}, b?.target ?? {}).length === 0;

export class SessionHost {
  private active?: Session;
  private edits: { draft?: Draft; restoring?: Draft; leaving?: Draft } = {};
  private get draft() { return this.edits.draft; }
  private set draft(d: Draft | undefined) { this.change('draft', d); }
  /** Edits from a workbench that was closed, until they are back on screen. */
  private get restoring() { return this.edits.restoring; }
  private set restoring(d: Draft | undefined) { this.change('restoring', d); }
  /** The same while it is asked what to do with them. */
  private set leaving(d: Draft | undefined) { this.change('leaving', d); }
  /** The project being opened for a webview that has started. Dropped when another one opens first. */
  private starting?: { at?: Location; done: Promise<void> };
  private nextId = 1;
  /** A commit or a release being stored. It is not among `edits`, which hold only what it was made on. Never fails. */
  private settling?: Promise<void>;
  /** Grows with every choice of a place, also of the one that is open, so a slow load that has been overtaken is dropped. */
  private switches = 0;
  /** The webview has started and has not been given the kept signal draft yet. */
  private owed = false;

  constructor(private readonly open: (at: Location) => ProjectRepository, private readonly ui: Ui, private readonly names: Names, private readonly signalDraft?: Keeper, private readonly keeper?: EditKeeper, private readonly places?: PlaceKeeper, private readonly pictures?: Pictured) {}

  private change(which: 'draft' | 'restoring' | 'leaving', d: Draft | undefined) {
    if (this.edits[which] === d) return;
    this.edits[which] = d;
    this.keeper?.hold(() => {
      const { draft, restoring, leaving } = this.edits;
      const u = draft ?? restoring ?? leaving;
      return u && { at: u.session.at, base: u.base, stored: u.session.versions.get(u.base), project: u.project };
    });
  }

  get location(): Location | undefined {
    return this.active?.at;
  }
  get unsaved(): boolean {
    return !!this.pending;
  }
  /** Edits that would be lost, on screen or waiting to be put back. */
  private get pending(): Draft | undefined {
    return this.draft ?? this.restoring;
  }
  /** What the open workbench shows, unsaved edits included. Undefined while it is closed, still loading, or could not read its data. The same object until it changes. */
  get shown(): { at?: Location; project: Project } | undefined {
    const s = this.active;
    if (!s?.versions.size) return undefined;
    const project = this.draft?.session === s ? this.draft.project : s.versions.get(s.revision);
    return { at: s.at, project: project ?? NOTHING };
  }

  private remember(s: Session, revision: string, project: Project | undefined) {
    s.revision = revision;
    s.told = undefined;
    s.versions.delete(revision);
    s.versions.set(revision, project);
    if (s.versions.size > VERSIONS_KEPT) s.versions.delete([...s.versions.keys()].find((k) => k !== this.draft?.base)!);
  }

  /** The same for what is stored in the place of what a page wanted to change, and is given to it with the refusal. */
  private rememberRefused(s: Session, { revision, project }: { revision: string; project: Project }) {
    this.remember(s, revision, project);
    s.told = revision;
  }

  private session(at: Location | undefined, repository: ProjectRepository | undefined): Session {
    return { id: this.nextId++, at, label: at && labelOf(at), repository, revision: EMPTY, versions: new Map() };
  }

  private kept(s: Session) {
    return s.at ? { name: nameOf(s.at), kind: s.at.kind } : {};
  }

  /** Tells the webview that the storage cannot be used at the moment, or without an error that it can again. */
  private tell(s: Session, e?: Error) {
    const trouble = e && { offline: e instanceof UnreachableError, message: e.message };
    if (trouble?.message === s.trouble?.message) return;
    s.trouble = trouble;
    if (this.active === s) this.ui.post({ type: 'storage', session: s.id, trouble });
  }

  /** Takes note of what may be done, and tells the page when that is another answer than before. */
  private may(s: Session, access: Access) {
    const why = access.edit ? undefined : access.why;
    if (why === s.readOnly && isDeepStrictEqual(access.governed, s.governed)) return;
    s.readOnly = why;
    s.governed = access.governed;
    if (this.active === s && s.versions.size) this.ui.post({ type: 'access', session: s.id, readOnly: why, ...(s.governed ? { governed: s.governed } : {}) });
  }

  /** What the server made of an act says how the project stands now, before the next look does. */
  private knowGoverned(s: Session, stored: Stored | undefined) {
    if (stored?.governed) this.may(s, { ...(s.readOnly === undefined ? { edit: true } : { edit: false, why: s.readOnly }), governed: stored.governed });
  }

  /** Asks storage what may be done. Rejects when it cannot be reached. */
  private async askAccess(s: Session): Promise<Access> {
    let access: Access = { edit: true };
    try {
      access = (await s.repository?.access?.()) ?? access;
    } catch (e) {
      if (e instanceof UnreachableError) throw e;
      access = { ...unknownAccess(e), governed: s.governed };
    }
    this.may(s, access);
    return access;
  }

  /** The same for a project that is being shown. Storage that cannot be reached leaves the rights as they were, and is told of. */
  private lookAtAccess(s: Session): Promise<unknown> {
    return this.askAccess(s).catch((e: Error) => this.tell(s, e));
  }

  private announce(s: Session, stored: Stored | undefined, reason: 'load' | 'external', place?: PageAddress) {
    this.ui.show(stored?.project);
    this.ui.post({ type: 'project', reason, session: s.id, revision: stored?.revision ?? EMPTY, project: stored?.project, folder: s.label, ...this.kept(s), user: this.names.known, ...(s.unchecked ? { unchecked: true } : {}), ...(s.readOnly ? { readOnly: s.readOnly } : {}), ...(s.governed ? { governed: s.governed } : {}), ...(place ? { place } : {}) });
    // The page starts afresh with a project, and this can be older than that.
    if (s.trouble) this.ui.post({ type: 'storage', session: s.id, trouble: s.trouble });
    if (!s.unchecked) this.remark(s, stored);
  }

  /** Says what there is to say about what was read. */
  private remark(s: Session, stored: Stored | undefined) {
    if (stored?.warning) this.ui.error(stored.warning);
    s.doubted = stored;
    this.doubt(s, stored);
  }

  /** Whether the history explains the design. A long one is gone through in parts, so that the window can do other things in between. */
  private doubt(s: Session, stored: Stored | undefined) {
    let doubt = '';
    try {
      if (stored && historyWaits(stored.project)) {
        stepHistory(stored.project);
        // Not for one that was closed, or read again since.
        setTimeout(() => { if (this.active === s && s.doubted === stored) this.doubt(s, stored); });
        return;
      }
      if (stored) doubt = checkedHistory(stored.project).map((x) => x.text).join(' ');
    } catch (e) {
      // Between two parts there is nobody to hand it to, and silence would say that the two agree.
      this.ui.error(`The commit history could not be held against the committed design. ${(e as Error).message}`);
      return;
    }
    if (doubt && doubt !== s.warned) this.ui.error(`The commit history and the committed design do not agree. ${doubt} Nothing has been changed. Checks lists this too.`);
    s.warned = doubt;
  }

  /** Gives a webview that has just started the signal draft of the one before it, once there is a project to check it against. */
  private giveSignalDraft(s: Session) {
    if (!this.owed) return;
    this.owed = false;
    const text = this.signalDraft?.get();
    if (text) this.ui.post({ type: 'signalDraft', session: s.id, text });
  }

  private takeIn(s: Session, stored: Stored) {
    this.tell(s);
    if (stored.revision === s.told) return;
    s.unchecked = undefined;
    if (stored.governed) s.governed = stored.governed;
    const place = this.placeAfter(s, stored.project);
    if (s.versions.size === 0) {
      const asking = !!s.first;
      s.first = stored;
      if (!asking) void this.putBack(s, stored, () => this.active !== s).then(() => { if (this.active === s) this.present(s, s.first); });
      return;
    }
    this.remember(s, stored.revision, stored.project);
    this.pictures?.keep(s.at, stored);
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
        if (s.versions.size) this.tell(s, e);
      },
      // An answer ends that it could not be reached. That it could not be used ends when it has been read.
      (read) => { if (read || s.trouble?.offline) this.tell(s); },
      (access) => { if (this.active === s) this.may(s, access); },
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
    const back = this.restoring;
    this.restoring = undefined;
    const base = back?.session.versions.get(back.base);
    const first = back ? base && { project: base, revision: back.base } : stored;
    this.remember(s, first?.revision ?? EMPTY, first?.project);
    // Looked for in what will be on screen: a record can be in the edits alone.
    this.announce(s, first, 'load', placeIn((back ?? stored)?.project, this.places?.get(s.at)));
    if (back) {
      // The page tells first that nothing is unsaved in what it loaded, its version 0. That is not about these edits.
      this.draft = { ...back, session: s, version: 1 };
      this.ui.post({ type: 'restore', session: s.id, project: back.project });
      if (stored && stored.revision !== back.base) {
        this.remember(s, stored.revision, stored.project);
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
          this.restoring = { session: { ...s, versions: new Map([[edits.base, edits.stored]]) }, version: 0, base: edits.base, project: edits.project };
          return;
        } else this.ui.error('Another window has taken these edits.');
      }
    } catch (e) {
      this.ui.error(`Edits that were kept could not be looked at. They stay where they are. ${(e as Error).message}`);
    }
  }

  /** The webview has started. Opens the project, or puts back edits from a workbench that was closed. They wait until then, and nothing else opens before they are dealt with. */
  start(at: Location | undefined): Promise<void> {
    this.restoring = this.pending;
    this.draft = undefined;
    this.owed = true;
    const target = this.restoring ? this.restoring.session.at : at;
    this.active?.watching?.dispose();
    this.active = undefined;
    const starting = { at: target, done: Promise.resolve() };
    this.starting = starting;
    // Another project opened, or the workbench closed, in the meantime.
    starting.done = this.load(target, () => this.starting !== starting);
    return starting.done;
  }

  private async load(at: Location | undefined, overtaken: () => boolean): Promise<void> {
    if (this.settling) await this.settling;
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
    if (repository?.access && !overtaken()) await this.lookAtAccess(s);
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
      if (this.active === s && s.repository?.access) await this.lookAtAccess(s);
      if (this.active !== s) { s.unchecked = undefined; return; }
      if (stored) this.pictures?.keep(s.at, stored, performance.now() - began);
      s.unchecked = undefined;
      const place = this.placeAfter(s, stored?.project);
      if (stored?.revision === s.revision) {
        this.ui.post({ type: 'checked', session: s.id });
        // Holding the history against the design takes seconds with many commits. The page is told first.
        setTimeout(() => { if (this.active === s) this.remark(s, stored); });
      } else {
        this.remember(s, stored?.revision ?? EMPTY, stored?.project);
        this.announce(s, stored, 'external', place);
      }
      this.watch(s);
    }).catch((e: Error) => {
      if (this.active !== s) return;
      // It stays unchecked, so nothing can be stored from it. Keep watching: the data may be mended.
      this.ui.error(`The data in ${s.label} was not loaded, and has not been changed. ${e.message} What is shown is how it was when it was last open here. Until the folder can be read, nothing can be saved, committed or exported.`);
      this.tell(s, e);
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
    if (this.settling) await this.settling;
    if (overtaken()) return false;
    if (this.active && sameLocation(this.active.at, to)) {
      await this.refresh();
      return !overtaken();
    }
    // The same place as the one that is about to be shown: let it.
    if (!this.active && (this.starting || this.restoring) && sameLocation(this.starting ? this.starting.at : this.restoring!.session.at, to)) {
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
      if (repository?.access) await this.lookAtAccess(s);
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
          const failed = this.pending && (await this.saveDraft(this.pending));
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
    this.draft = undefined;
    this.restoring = undefined;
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
      const stored = await this.store(s, draft.project, EMPTY, undefined, overtaken);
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
      this.draft = undefined;
      this.restoring = undefined;
      return this.activate(s, stored);
    }
    from.watching?.dispose();
    s.id = from.id;
    this.active = s;
    this.remember(s, stored.revision, stored.project);
    const later = this.draft && this.draft.version > version ? this.draft : undefined;
    this.draft = later && { ...later, session: s, base: stored.revision, project: withMarks(later.project, stored.project.lastChanged) };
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
      if (s.repository.access) await this.askAccess(s);
      const stored = await s.repository.load();
      if (this.active !== s || !stored) return;
      this.tell(s);
      if (stored.revision === s.revision && s.versions.size && !s.unchecked) return;
      this.takeIn(s, stored);
    } catch (e) {
      if (this.active !== s) return;
      this.ui.error((e as Error).message);
      if (s.versions.size) this.tell(s, e as Error);
    }
  }

  /**
   * The only way from here to storage. Every save has a name, is held against
   * the rules of the project, and marks what it changes.
   */
  private async store(s: Session, project: Project, base: string, unknown?: Stored['unknown'], overtaken = () => false): Promise<{ revision: string; project: Project; made: boolean; over: string[] }> {
    if (s.unchecked) {
      await s.unchecked;
      if (s.unchecked !== undefined) throw new Error(`Nothing was written, because ${s.label} could not be read since the workbench was opened. Your edits are still here.`);
    }
    // Asked afresh, before any question: a right can have been taken away, or given back, since the last look.
    if (s.repository?.access) {
      const access = await this.askAccess(s);
      if (!access.edit) throw new Error(`Nothing was written. ${access.why} Your edits are still here.`);
    }
    const before = this.names.known;
    const name = await this.names.need();
    if (name !== before) this.ui.post({ type: 'user', user: name });
    if (!name) throw new Error(NO_NAME);
    // The question for the name can stay open for long.
    if (overtaken()) throw new Error('Another place was chosen before anything was written.');
    // What these edits were made on. When the data has gone since, what it last was.
    const from = s.versions.get(base) ?? [...s.versions.values()].filter((p) => p !== undefined).pop();
    const stored = from ?? emptyProject();
    const ready = prepareSave(stored, project, name, new Date().toISOString());
    if ('refused' in ready) throw new Error(ready.refused);
    const lost = lostReferences(from, ready.project);
    if (lost.length) {
      const rest = lost.length > 5 ? `\nand ${lost.length - 5} more` : '';
      const answer = await this.ui.ask('This save would leave references that lead nowhere.', `${lost.slice(0, 5).join('\n')}${rest}\n\nThey led somewhere in the version you started from. Cancel and use Undo to go back to before that: after the save Undo cannot. Checks shows them too.`, SAVE_ANYWAY);
      if (answer !== SAVE_ANYWAY) throw new Error(`Nothing was written, because it would leave references that lead nowhere. Your edits are still here. ${lost[0]} Undo the edit that did it, or save again and choose ${SAVE_ANYWAY}.`);
      if (overtaken()) throw new Error('Another place was chosen before anything was written.');
    }
    const conversion = await s.repository!.conversion?.(ready.project);
    if (conversion && (await this.ui.ask('This save changes how the project is stored.', `${s.label}\n\n${conversion}`, 'Convert and save')) === undefined) throw new Error(NOT_CONVERTED);
    if (overtaken()) throw new Error('Another place was chosen before anything was written.');
    const notice = this.ui.saving?.(conversion !== undefined);
    try {
      let made: Stored | undefined;
      let { project: given } = ready;
      let [on, was] = [base, s.versions.get(base)];
      const over: string[] = [];
      for (let again = 0; ; again++) {
        try {
          const revision = await s.repository!.save(given, on, unknown, notice?.report, (now) => { made = now; });
          this.knowGoverned(s, made);
          return { revision, project: made?.project ?? given, made: !!made || again > 0, over };
        } catch (e) {
          // An approval or a release by somebody else is nothing that these edits would have to be held against. The server
          // still ends the approval when the design is committed, and checks everything as before.
          const now = e instanceof ConflictError ? e.stored as Stored | undefined : undefined;
          if (!now?.governed || !was || again >= OVERTAKEN || !onlyWrittenDown(was, now.project)) throw e;
          this.knowGoverned(s, now);
          given = withWrittenDown(now.project, was, given);
          [on, was] = [now.revision, now.project];
          over.push(on);
        }
      }
    } finally { notice?.end(); }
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
        s.versions.set(base, project);
        return (await this.store(s, project, base, unknown)).revision;
      },
    });
  }

  /** Saves a draft where it belongs. Gives the reason when it could not. */
  private async saveDraft(d: Draft): Promise<string | undefined> {
    if (!d.session.repository) return NO_FOLDER;
    try {
      const { revision, project, made, over } = await this.store(d.session, d.project, d.base);
      this.remember(d.session, revision, project);
      this.pictures?.keep(d.session.at, { project, revision });
      if (this.draft?.session === d.session && this.draft.version <= d.version) this.draft = undefined;
      // The same edits, wherever they are by now: they may have been put back on screen while this was running.
      if (this.pending?.project === d.project) this.draft = this.restoring = undefined;
      if (this.active === d.session) {
        this.ui.post({ type: 'saved', session: d.session.id, version: d.version, revision, lastChanged: project.lastChanged, ...(made ? { stored: project } : {}), ...(over.length ? { over } : {}) });
        this.ui.show(project);
      }
      return undefined;
    } catch (e) {
      return (e as Error).message;
    }
  }

  async receive(m: ToHost): Promise<void> {
    if (m.type === 'signalDraft') this.signalDraft?.set(m.text);
    else if (m.type === 'place') {
      const s = this.active;
      if (s?.id !== m.session) return;
      // The page a picture led to does not take the place of the one that was left. Another one, chosen since, does.
      if (s.left && (!s.left.page || samePage(s.left.page, m.page))) s.left.page = m.page;
      else {
        s.left = undefined;
        this.places?.set(s.at, m.page);
      }
    }
    else if (m.type === 'draft') {
      const s = this.active;
      if (!s || s.id !== m.session) return;
      if (m.project) this.draft = { session: s, version: m.version, base: m.base, project: received(m.project) };
      else if (this.draft?.session === s && this.draft.version <= m.version) this.draft = undefined;
    } else if (m.type === 'govern') {
      const s = this.active;
      if (!s || s.id !== m.session) return this.ui.post({ type: 'governed', session: m.session, id: m.id, why: 'Another project was opened before this was done, so nothing was done.' });
      this.settling = this.govern(s, m).finally(() => { this.settling = undefined; });
      return this.settling;
    } else if (m.type === 'question') {
      const s = this.active;
      const reply = { type: 'answer' as const, session: m.session, id: m.id };
      if (!s || s.id !== m.session || !s.repository?.ask) return this.ui.post({ ...reply, why: 'This project is not governed.' });
      await s.repository.ask(m.question).then((answer) => this.ui.post({ ...reply, answer }), (e: Error) => { if (e instanceof UnreachableError) this.tell(s, e); this.ui.post({ ...reply, why: e.message }); });
    } else if (m.type === 'save') {
      const s = this.active;
      const answer = { session: m.session, version: m.version };
      if (!s || s.id !== m.session) return this.ui.post({ type: 'saveFailed', ...answer, message: 'Another project was opened before this was saved, so nothing was written.' });
      // Until the write succeeds these are unsaved edits, whatever becomes of the panel.
      const given = received(m.project);
      if (m.act) {
        this.settling = this.settleAct(s, m.act, answer, m.base, given).finally(() => { this.settling = undefined; });
        return this.settling;
      }
      if (!this.draft || this.draft.version <= m.version) this.draft = { session: s, version: m.version, base: m.base, project: given };
      if (!s.repository) return this.ui.post({ type: 'saveFailed', ...answer, message: NO_FOLDER });
      try {
        const { revision, project, made, over } = await this.store(s, given, m.base);
        this.remember(s, revision, project);
        this.pictures?.keep(s.at, { project, revision });
        if (this.draft?.session === s) {
          if (this.draft.version <= m.version) this.draft = undefined;
          // Edits made while the save was running now rest on what it stored.
          else this.draft = { ...this.draft, base: revision, project: made ? overServer(project, given, this.draft.project) : withMarks(this.draft.project, project.lastChanged) };
        }
        if (this.active !== s) return;
        this.tell(s);
        this.ui.show(project);
        this.ui.post({ type: 'saved', ...answer, revision, lastChanged: project.lastChanged, ...(made ? { stored: project } : {}), ...(over.length ? { over } : {}) });
      } catch (e) {
        if (e instanceof UnreachableError) this.tell(s, e);
        if (e instanceof ConflictError) {
          if (e.stored) this.rememberRefused(s, e.stored);
          this.ui.post({ type: 'conflict', ...answer, revision: e.stored?.revision ?? EMPTY, project: e.stored?.project });
        } else this.ui.post({ type: 'saveFailed', ...answer, message: (e as Error).message });
      }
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
    session.versions.set(base, stored && received(stored));
    this.restoring = { session, version: 0, base, project };
  }

  /**
   * Stores a commit or a release, with the edits it was made on. The edits are kept as edits until it is stored, so that
   * nothing that goes wrong, a crash included, leaves a commit that is in no file.
   */
  private async settleAct(s: Session, act: Act, answer: { session: number; version: number }, base: string, given: Project): Promise<void> {
    /** The page is told, or whoever has closed it. */
    const refuse = (message: string, reply: ToWebview, said = NOT_DONE[act]) => (this.active === s ? this.ui.post(reply) : this.ui.error(`${said}${s.label ? ` It was for ${s.label}.` : ''} ${message}`));
    try {
      if (!s.repository) throw new Error(NO_FOLDER);
      const { revision, project, made, over } = await this.store(s, given, base);
      this.remember(s, revision, project);
      this.pictures?.keep(s.at, { project, revision });
      for (const which of ['draft', 'restoring', 'leaving'] as const) {
        const d = this.edits[which];
        if (d?.session === s) this.change(which, d.version <= answer.version ? undefined : { ...d, base: revision, project: onTopOf(project, made ? overServer(project, given, d.project) : d.project) });
      }
      if (!this.active || this.active === s) this.ui.show(project);
      if (this.active !== s) return;
      this.tell(s);
      this.ui.post({ type: 'saved', ...answer, revision, lastChanged: project.lastChanged, ...(made ? { stored: project } : {}), ...(over.length ? { over } : {}) });
    } catch (e) {
      if (e instanceof UnreachableError) this.tell(s, e);
      if (e instanceof ConflictError) {
        if (e.stored) this.rememberRefused(s, e.stored);
        refuse(`${changedText(s.at?.kind)} meanwhile.`, { type: 'conflict', ...answer, revision: e.stored?.revision ?? EMPTY, project: e.stored?.project });
      } else {
        const unsure = whyUnsure(e);
        const message = unsure ?? (e as Error).message;
        refuse(message, { type: 'saveFailed', ...answer, message, ...(unsure ? { unsure: true } : {}) }, unsure && UNSURE[act]);
      }
    }
  }

  /** Has the server carry out one act. No name is asked for, as the account counts, and the edits that are unsaved stay so. */
  private async govern(s: Session, { id, base, act }: Extract<ToHost, { type: 'govern' }>): Promise<void> {
    const reply = (how: Omit<Extract<ToWebview, { type: 'governed' }>, 'type' | 'session' | 'id'>) => {
      if (this.active === s) this.ui.post({ type: 'governed', session: s.id, id, ...how });
      else if (how.why) this.ui.error(`${s.label ? `It was for ${s.label}. ` : ''}${how.why}`);
    };
    try {
      if (!s.repository?.act || !s.governed) throw new Error('This project is not governed.');
      if (s.unchecked) throw new Error('The project is still being read. Try again once that is done.');
      const stored = await s.repository.act(act, base);
      if (!stored) {
        // The watch brings the project. The rights and the rules are told at once.
        await this.lookAtAccess(s);
        return reply({});
      }
      const was = s.versions.get(base);
      this.remember(s, stored.revision, stored.project);
      this.pictures?.keep(s.at, stored);
      for (const which of ['draft', 'restoring', 'leaving'] as const) {
        const d = this.edits[which];
        if (was && d?.session === s && d.base === base) this.change(which, { ...d, base: stored.revision, project: overServer(stored.project, was, d.project) });
      }
      if (!this.active || this.active === s) this.ui.show(stored.project);
      this.tell(s);
      this.knowGoverned(s, stored);
      reply({ stored: { revision: stored.revision, project: stored.project } });
    } catch (e) {
      if (e instanceof UnreachableError) this.tell(s, e);
      const now = e instanceof ConflictError ? e.stored as Stored | undefined : undefined;
      if (now) {
        this.rememberRefused(s, now);
        this.knowGoverned(s, now);
        return reply({ why: 'Nothing was done. The project changed meanwhile. Look at what came in, and then try again.', stored: { revision: now.revision, project: now.project } });
      }
      const unsure = whyUnsure(e);
      reply({ why: unsure ? `It is not known whether this was done. ${unsure} Look at the events before you try again.` : (e as Error).message, ...(unsure ? { unsure: true } : {}) });
    }
  }

  /** The panel has gone. It cannot be stopped from closing, so ask straight afterwards; nothing is lost until there is an answer. */
  async closed(): Promise<void> {
    let draft = this.pending;
    this.switches += 1;
    this.starting = undefined;
    this.restoring = undefined;
    this.active?.watching?.dispose();
    this.active = undefined;
    this.leaving = draft;
    this.draft = undefined;
    if (this.settling) {
      await this.settling;
      // Another workbench may have started and taken them.
      draft = this.edits.leaving;
    }
    if (!draft) return;
    const where = draft.session.label;
    const choice = await this.ui.ask('The ICD Workbench was closed with unsaved changes.',
      `${where ? `Save writes them to ${where}. ` : ''}Discard gives them up. Cancel goes back to the workbench, with the edits still unsaved.`, ...(where ? ['Save', 'Discard'] : ['Discard']));
    if (choice === 'Save') {
      const failed = await this.saveDraft(draft);
      if (!failed) { this.leaving = undefined; return this.ui.show(draft.project); }
      this.ui.error(`The changes were not saved, so the workbench is being reopened with them. ${failed}`);
    } else if (choice === 'Discard') { this.leaving = undefined; return; }
    this.restoring = draft;
    this.leaving = undefined;
    this.ui.reopen();
  }
}
