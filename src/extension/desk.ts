import { changeSetOf, setToText } from '../core/changeSet';
import { checkedHistory, historyWaits, stepHistory } from '../core/checks';
import type { Governed } from '../core/model/governed';
import type { Project } from '../core/model/types';
import { toSend } from '../core/stored/records';
import type { ToWebview } from '../storage/messages';
import { UnreachableError, unknownAccess, type Access, type Stored } from '../storage/repository';
import { inQuiet, isShown, nowStored, refusedFor, rightsAfter, standingNow, troubleOf, type Session } from './openProject';
import type { SavingNotice } from './savingNotice';
import type { Location } from '../storage/location';
import type { UnsavedEdits } from './unsavedEdits';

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

/** Has the project as it was last here, to show until it has been read. See pictures.ts. */
export interface Pictured {
  find(at: Location): Promise<Stored | undefined>;
  keep(at: Location | undefined, stored: Stored, tookMs?: number): void;
}

/**
 * Takes note of what is found out about a project, and tells the page when that is something new, and only while the
 * project is the one that is open. Holds the open session itself; session.ts alone changes which one it is.
 */
export class Desk {
  active?: Session;
  /** The page takes change sets: it says so when it starts. */
  sets = false;

  constructor(readonly ui: Ui, private readonly edits: UnsavedEdits, private readonly pictures?: Pictured) {}

  /**
   * Posts what says which version is stored now: as what differs from the version that the page was given, where that one is
   * still known here, and else with the whole project. A project that was loaded is always whole: the page has none of it.
   * `base` names the version that the page has, where the host can tell better than by what it sent last.
   */
  version(s: Session, m: Extract<ToWebview, { type: 'project' | 'conflict' }>, base = s.onPage) {
    const from = this.sets && base !== undefined && !(m.type === 'project' && m.reason === 'load') ? s.known.versions.get(base) : undefined;
    // What the host posts is as it is in memory. The extension sends it as it is kept.
    const project = m.project as Project | undefined;
    const set = from && project && changeSetOf(toSend(from), toSend(project), base!);
    s.onPage = m.revision;
    this.ui.post(set ? { ...m, project: undefined, set: setToText(set), lastChanged: project.lastChanged } : m);
  }

  /** This is stored now. */
  remember(s: Session, revision: string, project: Project | undefined) {
    s.known = nowStored(s.known, revision, project, this.edits.now.draft?.base);
  }
  /** The same after a save or an act of ours, also for the next opening. */
  rememberOurs(s: Session, stored: Stored) {
    this.remember(s, stored.revision, stored.project);
    this.pictures?.keep(s.at, stored);
  }
  rememberRefused(s: Session, stored: Stored) {
    s.known = refusedFor(s.known, stored, this.edits.now.draft?.base);
  }

  /** Tells the webview that the storage cannot be used at the moment, or without an error that it can again. */
  tell(s: Session, e?: Error) {
    const trouble = troubleOf(e);
    if (trouble?.message === s.trouble?.message) return;
    s.trouble = trouble;
    if (this.active === s) this.ui.post({ type: 'storage', session: s.id, trouble });
  }

  /** Takes note of what may be done, and tells the page when that is another answer than before. */
  may(s: Session, access: Access) {
    const rights = rightsAfter(s.rights, access);
    if (!rights) return;
    s.rights = rights;
    const { readOnly, governed } = rights;
    if (this.active === s && isShown(s)) this.ui.post({ type: 'access', session: s.id, readOnly, ...(governed ? { governed } : {}) });
  }

  /** What the server made of an act says how the project stands now, before the next look does. */
  knowGoverned(s: Session, governed: Governed | undefined) {
    if (governed) this.may(s, standingNow(s.rights, governed));
  }

  /** Asks storage what may be done. Rejects when it cannot be reached. */
  async askAccess(s: Session, how?: 'save'): Promise<Access> {
    let access: Access = { edit: true };
    try {
      access = (await s.repository?.access?.(how)) ?? access;
    } catch (e) {
      if (e instanceof UnreachableError) throw e;
      access = { ...unknownAccess(e), governed: s.rights.governed };
    }
    this.may(s, access);
    return access;
  }

  /** The same for a project that is being shown. Storage that cannot be reached leaves the rights as they were, and is told of. */
  lookAtAccess(s: Session): Promise<unknown> {
    return this.askAccess(s).catch((e: Error) => this.tell(s, e));
  }

  /** Says what there is to say about what was read. */
  remark(s: Session, stored: Stored | undefined) {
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
        inQuiet(s, () => { if (this.active === s && s.doubted === stored) this.doubt(s, stored); });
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
}
