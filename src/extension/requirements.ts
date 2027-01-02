import type { BlockSettings, Project } from '../core/model/types';
import type { RequirementRead } from '../core/requirementsList/report';
import { labelOf, type Location } from '../storage/location';
import type { ToWebview } from '../storage/messages';
import { readRequirementFiles, requirementRoot } from '../storage/requirementFiles';

/**
 * Keeps the page told what the requirement files of the open project say (#444). It reads them again when the setting or a
 * file changes. Nothing of it is stored. Knows nothing of the editor, so it can be tested on its own.
 */

export const NO_FOLDER = 'This project is not in a folder yet, so there are no requirement files to read.';
export const IN_DATABASE = 'This project is kept in a database, so it has no folder for requirement files. They are not read. Copy the project to a folder to have them assessed.';

/** So many times the wait, and it is read although more changes come. */
const LONGEST = 10;

export interface Watching { dispose(): void }

type Open = { session?: number; at?: Location; project: Project };
/** The setting, where it names files. */
const namedIn = ({ blockSettings: s }: Project): BlockSettings | undefined => (s?.requirementFiles?.length ? s : undefined);
const keyOf = ({ session, at }: Open, s: BlockSettings) => JSON.stringify([session, at && labelOf(at), s.requirementFiles, s.requirementLevels, s.retiredStatuses, s.requirementBlocks]);

export class RequirementFiles {
  /** Of the session, the project and the setting that were read last. A page that opens a project again, in a new session, has dropped its list. Empty: the page has no list. */
  private key = '';
  /** What the page was told last, without the time of reading. */
  private told = '';
  private folder?: { path: string; watching: Watching };
  private timer?: ReturnType<typeof setTimeout>;
  private again = false;
  /** When the first call came that was not answered yet. */
  private since?: number;
  /** Goes up when the page has gone: a reading that was under way, or still to come, is for nobody. */
  private page = 0;
  /** The page has gone, and no other has started. A project can still be saved then, which calls `look`. */
  private gone = false;
  /** One reading after the other, so that an older one never comes after a newer one. */
  private working: Promise<void> = Promise.resolve();

  constructor(
    private readonly shown: () => Open | undefined,
    private readonly post: (message: Extract<ToWebview, { type: 'requirementFiles' }>) => void,
    private readonly watch: (folder: string, onChange: () => void) => Watching,
    private readonly waitMs = 200,
  ) {}

  /** The project may have changed, or with `files` the files. Read a moment later, once for many calls. */
  look(files = false): void {
    if (this.gone) return;
    this.again ||= files;
    this.since ??= Date.now();
    clearTimeout(this.timer);
    // A build or a download can change files without a pause. Then it is not put off for ever.
    const left = this.since + LONGEST * this.waitMs - Date.now();
    this.timer = setTimeout(() => void this.now(), Math.max(0, Math.min(this.waitMs, left)));
  }

  /** The page has started, and knows nothing. */
  fresh(): void {
    this.gone = false;
    this.key = '';
    this.told = '';
    this.look();
  }

  /** Reads what is due, now. */
  now(): Promise<void> {
    clearTimeout(this.timer);
    this.since = undefined;
    const { page } = this;
    this.working = this.working.then(() => (page === this.page ? this.read() : undefined)).catch((e) => console.error(e));
    return this.working;
  }

  private async read(): Promise<void> {
    const { page } = this;
    const shown = this.shown();
    if (!shown) return;
    const named = namedIn(shown.project);
    this.follow(named && shown.at?.kind === 'folder' ? requirementRoot(shown.at.path) : undefined);
    if (!named) {
      this.again = false;
      // Only where the page has a list of before.
      if (this.key) this.post({ type: 'requirementFiles' });
      this.key = this.told = '';
      return;
    }
    const key = keyOf(shown, named);
    if (key === this.key && !this.again) return;
    this.again = false;
    const read: RequirementRead = shown.at?.kind === 'folder'
      ? await readRequirementFiles(shown.at.path, named)
      : { files: [], problems: [], incomplete: true, missing: shown.at ? IN_DATABASE : NO_FOLDER };
    if (page !== this.page) return;
    // Another project or setting by now: what was read would be taken for that one. It is read on its own account.
    const then = this.shown();
    const wanted = then && namedIn(then.project);
    if (!wanted || keyOf(then, wanted) !== key) { this.look(true); return; }
    const { at: _at, ...content } = read;
    const told = JSON.stringify(content);
    // A save of the project also changes files in the folder. That is no news.
    if (key !== this.key || told !== this.told) this.post({ type: 'requirementFiles', read });
    this.key = key;
    this.told = told;
  }

  private follow(folder: string | undefined): void {
    if (folder === this.folder?.path) return;
    this.folder?.watching.dispose();
    this.folder = folder === undefined ? undefined : { path: folder, watching: this.watch(folder, () => this.look(true)) };
  }

  /** The page has gone. */
  dispose(): void {
    clearTimeout(this.timer);
    this.since = undefined;
    this.page += 1;
    this.gone = true;
    this.follow(undefined);
    this.key = this.told = '';
  }
}
