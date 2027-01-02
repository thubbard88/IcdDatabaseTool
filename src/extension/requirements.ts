import type { Project } from '../core/model/types';
import type { RequirementRead } from '../core/requirementsList/report';
import { labelOf, type Location } from '../storage/location';
import type { ToWebview } from '../storage/messages';
import { readRequirementFiles } from '../storage/requirementFiles';

/**
 * Keeps the page told what the requirement files of the open project say (#444). It reads them again when the setting or a
 * file changes. Nothing of it is stored. Knows nothing of the editor, so it can be tested on its own.
 */

export const NO_FOLDER = 'This project is not in a folder yet, so there are no requirement files to read.';
export const IN_DATABASE = 'This project is kept in a database, so it has no folder for requirement files. They are not read. Copy the project to a folder to have them assessed.';

export interface Watching { dispose(): void }

export class RequirementFiles {
  /** Of the project and the setting that were read last. Empty: the page has no list. */
  private key = '';
  /** What the page was told last, without the time of reading. */
  private told = '';
  private folder?: { path: string; watching: Watching };
  private timer?: ReturnType<typeof setTimeout>;
  private again = false;
  /** One reading after the other, so that an older one never comes after a newer one. */
  private working: Promise<void> = Promise.resolve();

  constructor(
    private readonly shown: () => { at?: Location; project: Project } | undefined,
    private readonly post: (message: Extract<ToWebview, { type: 'requirementFiles' }>) => void,
    private readonly watch: (folder: string, onChange: () => void) => Watching,
    private readonly waitMs = 200,
  ) {}

  /** The project may have changed, or with `files` the files. Read a moment later, once for many calls. */
  look(files = false): void {
    this.again ||= files;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.now(), this.waitMs);
  }

  /** The page has started, and knows nothing. */
  fresh(): void {
    this.key = '';
    this.told = '';
    this.look();
  }

  /** Reads what is due, now. */
  now(): Promise<void> {
    clearTimeout(this.timer);
    this.working = this.working.then(() => this.read()).catch((e) => console.error(e));
    return this.working;
  }

  private async read(): Promise<void> {
    const shown = this.shown();
    if (!shown) return;
    const s = shown.project.blockSettings;
    const named = s?.requirementFiles?.length ? s : undefined;
    this.follow(named && shown.at?.kind === 'folder' ? shown.at.path : undefined);
    if (!named) {
      this.again = false;
      // Only where the page has a list of before.
      if (this.key) this.post({ type: 'requirementFiles' });
      this.key = this.told = '';
      return;
    }
    const key = JSON.stringify([shown.at && labelOf(shown.at), named.requirementFiles, named.requirementLevels, named.retiredStatuses, named.requirementBlocks]);
    if (key === this.key && !this.again) return;
    this.again = false;
    const read: RequirementRead = shown.at?.kind === 'folder'
      ? await readRequirementFiles(shown.at.path, named)
      : { files: [], problems: [], incomplete: true, missing: shown.at ? IN_DATABASE : NO_FOLDER };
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
    this.follow(undefined);
    this.key = this.told = '';
  }
}
