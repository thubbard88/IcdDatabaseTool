import type { Agreed, BlocksCompared } from '../core/blocks/compared';
import type { Act } from '../core/lasting';
import type { Answer, Governed, GovernedAct, Question } from '../core/model/governed';
import type { Project } from '../core/model/types';
import type { RequirementRead } from '../core/requirementsList/report';
import type { Unfit } from '../core/together';
import type { OthersWork } from '../core/othersWork';
import type { Sent } from '../core/stored/records';

/** Where a project is kept, beside its whole label: the short name, and the kind of storage. */
export interface Kept {
  name?: string;
  kind?: 'folder' | 'postgres';
}

/** A page of the workbench. */
export interface PageAddress {
  screen: string;
  param?: string;
  target?: Record<string, string>;
}

/**
 * Messages between the webview and the extension host.
 *
 * `session` names one opening of one project. Anything about a project
 * carries it, so a message that was on its way when another was opened cannot
 * be taken for one about that. `version` counts edits in the
 * webview; `base` is the stored revision they were made on.
 */
/**
 * What a page that is cut off from its extension host hands to the one that came after it. It cannot post to that one, so it
 * goes in a command link, which the editor itself follows: see extension/alive.ts.
 */
export interface Handover {
  /** The run of the extension that made the page. */
  run: string;
  /** Where the project is kept, as the page was told. */
  folder?: string;
  /** Revision that unsaved edits were made on, the project it is, and what differs from it. No `changes`: nothing unsaved. */
  base: string;
  stored?: Sent;
  /** A `Delta`, see core/delta.ts. */
  changes?: unknown;
  /** What a guided workflow was adding: as in `signalDraft`. */
  adding?: string;
}

/**
 * A project from the page: whole, or as `set`, the text of what differs from the project stored as `base`. See
 * core/changeSet.ts. A set that does not fit is not used at all, and answered by `wanted`.
 */
export type HandedOver = { project: Sent; set?: undefined } | { set: string; project?: undefined };

export type ToHost =
  /** `sets`: the page takes `project` and `conflict` as change sets. One of an older build does not, and gets the whole project. */
  | { type: 'ready'; sets?: true }
  /** With `act` it holds a commit or a release (of the project, or of revisions) on top of the edits. Until it is stored there is none, so only the edits are kept meanwhile. */
  | ({ type: 'save'; session: number; version: number; base: string; heard?: number; act?: Act } & HandedOver)
  /**
   * The working copy while it has unsaved edits, or neither project nor set once it is clean. Lets the host ask before they
   * are lost. `asks`: what does not fit in it, and nobody was asked about yet. `heard`, here and with `save`, is the `no` of the last `saved` that the page took in.
   */
  | ({ type: 'draft'; session: number; version: number; base: string; heard?: number; asks?: Unfit[] } & (HandedOver | { project?: Sent; set?: undefined }))
  /** The page that is open, with permanent IDs, to open the project there the next time. */
  | { type: 'place'; session: number; page: PageAddress }
  /** The name to record from now on, or without one: ask for it. Answered by `user`. */
  | { type: 'name'; name?: string }
  /**
   * What a guided workflow is adding while it is only a draft, or no text once there is none. Not part of any project: the host
   * keeps it, unread, until the workbench is opened again. The text says which folder it was started in.
   */
  | { type: 'signalDraft'; text?: string }
  /** Ask for the folder to keep the project in. */
  | { type: 'chooseFolder' }
  /** Put a copy of the sample aircraft in a folder the user chooses, and open it. */
  | { type: 'openSample' }
  /** Show this how-to page of the package. */
  | { type: 'help'; page: string }
  /** Write a report or CSV where the user chooses. */
  | { type: 'export'; name: string; text: string }
  /**
   * The same for a file that is not text. The bytes travel as base64, which every
   * editor carries unchanged, with their count so a damaged file is never written.
   * Answered by `exported` with the same `id`. With `folder`, the ID of an `exportFolder` that was answered, nothing is
   * asked: it goes there, `name` being a path below it, and never replaces a file with other content.
   */
  | { type: 'exportBytes'; id: number; name: string; base64: string; size: number; folder?: number }
  /** Ask for a folder that several files will go to. Answered by `exportFolder` with the same `id`. */
  | { type: 'exportFolder'; id: number }
  /** What the server of a governed project is to carry out at once. `base` is the stored revision on screen. Unsaved edits are no part of it. Answered by `governed` with the same `id`. */
  | { type: 'govern'; session: number; id: number; base: string; act: GovernedAct }
  /** Answered by `answer` with the same `id`. */
  | { type: 'question'; session: number; id: number; question: Question }
  /**
   * A set of the host could not be used, and nothing was done with its message. The host sends it again with the whole
   * project, as it is stored now. With `version`: what `saved` or `conflict` said of this version. Without: a `project`.
   */
  | { type: 'wanted'; session: number; version?: number }
  /**
   * About the files of the blocks (#436). `compare`: the generated files of the saved project with those on disk, answered by
   * `blocksCompared`. `write`: write them, over a file that was changed by hand only where `agreed` has it, and the first time
   * into a folder only with `place`, the whole path that the person was shown. `open`: the hand-written file of a block. The
   * last two are answered by `blocksSaid`.
   */
  | ({ type: 'blocks'; session: number } & ({ ask: 'compare' } | { ask: 'write'; agreed: Agreed[]; place?: string } | { ask: 'open'; block: string }));

/**
 * Others had stored since `base`, and the save went on top of that. `set` is the text of what differs between what the page
 * sent and what is stored, or `project` is all of it. What was sent is stored under no revision, so it has the name `sent`
 * between page and host: edits made since rest on it until they are put together with the rest.
 */
export type OnTop = { sent: string; /** One line for each thing that the person who saved should know. */ notes: string[]; others: OthersWork } & HandedOver;

/**
 * In the place of `project` where the page has a version that the host knows: `set` is the text of what differs from the
 * project stored as the revision that it names, and `lastChanged` the marks of who changed what, which no set holds.
 */
export interface AsSet { set?: string; lastChanged?: Project['lastChanged'] }

export type ToWebview =
  /**
   * What is stored. `load`: a project was opened, replacing whatever was shown.
   * `external`: the same one changed from outside. `project` is absent when
   * nothing is stored yet; the webview then starts from an empty project. `folder` is
   * where it is kept, as text to show, whichever backend keeps it. `place`, the page that
   * was open last, comes with `load`, and once more when it is another one after a check. `unchecked`: it is how the folder was when it was last
   * open here, shown until the folder has been read. Then `checked` follows, or what is stored now as `external`.
   * `restoring`: `restore` follows, and nothing is shown before that, as an edit made in between would be lost with it.
   * `project` can come as `set` when it is `external`: see `AsSet`. `again`: it is sent once more, as the page asked for the whole.
   * `readOnly`: the project cannot be edited, and why. Without it, it can. `governed`: it is a governed project, and how it stands.
   */
  | ({ type: 'project'; reason: 'load' | 'external'; session: number; revision: string; project?: Sent; folder?: string; user?: string; unchecked?: true; place?: PageAddress; restoring?: true; readOnly?: string; governed?: Governed; again?: true } & Kept & AsSet)
  /** Whether the open project can be edited, or how it is governed, has changed. Both as in `project`. */
  | { type: 'access'; session: number; readOnly?: string; governed?: Governed }
  /** The set for this version, of a draft or a save, could not be used, and nothing was done with it. The page sends the same again with the whole project. */
  | { type: 'wanted'; session: number; version: number; of: 'draft' | 'save' }
  /** What was shown `unchecked` is what is stored. */
  | { type: 'checked'; session: number }
  /** Put back unsaved edits, made on the project just loaded. `asks`: as in `draft`. */
  | { type: 'restore'; session: number; project: Sent; asks?: Unfit[] }
  /** These questions were asked by the host, as the edits were to be saved without the page. */
  | { type: 'asked'; session: number; texts: string[] }
  /** Stored, with the marks of who changed what that the host put on it. `stored` is what is stored when the server of a governed project made something else of it. `over`: revisions by others that it went on from, which can have reached the page during the save and are older than this. `alone`: the page did not ask, and this is what was stored, and the revision it was made on: a person chose Save when another project was to be opened. `onTop`: others' edits are in it as well. `no`: a number that only grows, by which the page says what it has heard. */
  | { type: 'saved'; session: number; version: number; revision: string; lastChanged?: Project['lastChanged']; stored?: Sent; over?: string[]; onTop?: OnTop; no?: number; alone?: { base: string; project: Sent } }
  /**
   * The project that had no place was stored in `folder` as it was at `version`, and has its place there from now on. It is
   * the same opening, so what was edited since, the undo steps and what is being added stay.
   */
  | ({ type: 'savedAs'; session: number; version: number; revision: string; project: Sent; folder: string } & Kept)
  /** What is stored cannot be reached, or cannot be used, at the moment; what is on screen is the last good version. Without `trouble` that is over. */
  | { type: 'storage'; session: number; trouble?: { offline: boolean; message: string } }
  /** The name that is recorded with every change, when it becomes known or changes. */
  | { type: 'user'; user?: string }
  /** Put back what was being added when the workbench was last closed. Comes after the project and its unsaved edits. */
  | { type: 'signalDraft'; session: number; text: string }
  /** `unsure` says of a commit or a release that it may have been stored all the same. */
  | { type: 'saveFailed'; session: number; version: number; message: string; unsure?: true }
  /** Not saved: storage changed first. Holds what is stored now; no project when the files are gone. `why`: what does not fit though there is nothing to choose, one sentence each. */
  | ({ type: 'conflict'; session: number; version: number; revision: string; project?: Sent; why?: string[] } & AsSet)
  /** Show this screen, from the side bar. */
  | ({ type: 'navigate' } & PageAddress)
  /** Open the form or the question the workbench has for this: Add, Edit or Delete of a device, bus, message or signal. */
  | { type: 'action'; action: 'add' | 'quick' | 'edit' | 'delete'; kind: 'device' | 'bus' | 'message' | 'signal'; param?: string }
  /** How an `exportBytes` went. */
  | { type: 'exported'; id: number; outcome: 'saved' | 'cancelled' | 'failed'; message?: string }
  /** The folder that was chosen, as text to show. Without one it was dismissed. */
  | { type: 'exportFolder'; id: number; path?: string }
  /**
   * How a `govern` went. `stored`: what is stored now, when nobody else changed anything. Without it, that comes as
   * `external`. With `why` it was refused, and `unsure` says that it may have been done all the same. With both, what was
   * on screen had been overtaken, and this is what is stored.
   */
  | { type: 'governed'; session: number; id: number; why?: string; unsure?: true; stored?: { revision: string; project: Sent } }
  | { type: 'answer'; session: number; id: number; answer?: Answer; why?: string }
  /**
   * What the requirement files of the open project say. Sent after a project, and again when the setting or a file changes.
   * Without `read` the project names no files any more. None of it is stored. See storage/requirementFiles.ts.
   */
  | { type: 'requirementFiles'; read?: RequirementRead }
  /**
   * How the generated files and the sources of the blocks stand (#436). Sent when the project was saved or read, when the editor
   * gets the focus and after writing. Nothing of it is stored.
   */
  | { type: 'blocksCompared'; compared: BlocksCompared }
  /**
   * What came of `write` or `open`. With `ask` or `place`, nothing was written: these files were changed by hand, or the
   * person has not agreed to write into this folder yet.
   */
  | { type: 'blocksSaid'; session: number; text: string; bad?: true; ask?: Agreed[]; place?: string }
  | { type: 'error'; message: string };
