import { createHash, randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { Project } from '../model/types';
import { checkFileFormat, checkFormat, extrasOf, FILES, FORMAT, fromFiles, ontoStored, sameFiles, toFiles, type Extras, type FileSet } from './jsonFiles';
import { patiently } from './patiently';
import { ConflictError, EMPTY, ReadOnlyError, type ProjectRepository, type Stored } from './repository';

/**
 * Keeps the project as JSON files in a folder.
 *
 * A save touches several files, so it is published through a journal: the old
 * and new text of every file that changes is written to `.icd-journal.json`
 * first, then each file is replaced, then the journal is removed. If the
 * program stops half way, whoever opens the folder next finishes the job. A
 * lock file keeps two programs from publishing at the same time.
 *
 * A folder in a newer form than this version knows is never written to: not by
 * a save, not by finishing one, and not with a lock. Every way to a write goes
 * through `checkWritable` first.
 */

const LOCK = '.icd-lock';
const JOURNAL = '.icd-journal.json';
/** Saves take milliseconds; a lock this old was left by a program that stopped. */
const STALE_MS = 30_000;

interface Journal {
  /** Stored form of the texts in `after`. Absent before it was recorded. */
  format?: number;
  direction: 'forward' | 'back';
  files: Record<string, { before: string | null; after: string }>;
}

export interface RepositoryOptions {
  /** Reports changes in the folder. The extension passes the editor's own watcher. */
  watchFolder?: (folder: string, onEvent: () => void) => { dispose(): void };
  /** Replaces one file. Tests pass one that fails. */
  replace?: (file: string, text: string) => Promise<void>;
  lockWaitMs?: number;
  settleMs?: number;
  /** Rejects with ReadOnlyError in place of the lock, which every write here needs first. See readOnly.ts. */
  readOnly?: boolean;
}

const code = (e: unknown) => (e as NodeJS.ErrnoException).code;
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Writes a file so that it holds either the old text or the new, never part of one. */
export async function replaceFile(file: string, text: string): Promise<void> {
  // Follow a link, so that it keeps pointing at the file it did.
  const target = await fs.realpath(file).catch(() => file);
  const temp = path.join(path.dirname(target), `.icd-tmp-${randomUUID()}`);
  try {
    const handle = await fs.open(temp, 'w');
    try {
      await handle.writeFile(text);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await patiently(() => fs.rename(temp, target));
  } catch (e) {
    await fs.rm(temp, { force: true }).catch(() => {});
    throw e;
  }
}

export function revisionOf(files: FileSet | undefined): string {
  if (!files) return EMPTY;
  const hash = createHash('sha256');
  for (const name of Object.keys(FILES)) hash.update(`${name}\0${files[name] === undefined ? '-' : files[name].length + ':' + files[name]}\0`);
  return hash.digest('hex').slice(0, 24);
}

export class JsonRepository implements ProjectRepository {
  /** Revision last loaded or saved here, so that our own writes are not reported as outside changes. */
  private known = '';
  /** Values not known here, as last seen, for when the files are deleted while the project is open. */
  private extras: Extras = {};
  private queue: Promise<unknown> = Promise.resolve();
  private readonly replace: (file: string, text: string) => Promise<void>;

  constructor(private readonly folder: string, private readonly options: RepositoryOptions = {}) {
    this.replace = options.replace ?? replaceFile;
  }

  private at = (name: string) => path.join(this.folder, name);

  /** Text of a file, or undefined only when it does not exist. */
  private async text(name: string): Promise<string | undefined> {
    try {
      return await patiently(() => fs.readFile(this.at(name), 'utf8'));
    } catch (e) {
      if (code(e) === 'ENOENT') return undefined;
      throw new Error(`${name} could not be read: ${(e as Error).message}`);
    }
  }

  private async read(): Promise<FileSet | undefined> {
    const files: FileSet = {};
    for (const name of Object.keys(FILES)) {
      const text = await this.text(name);
      if (text !== undefined) files[name] = text;
    }
    return Object.keys(files).length ? files : undefined;
  }

  /**
   * Throws when the folder, or a save that was interrupted in it, is in a form
   * that is not known here. Also while project.json cannot be read, as the form
   * is then unknown.
   */
  private async checkWritable(): Promise<void> {
    const text = await this.text('project.json');
    if (text !== undefined) checkFileFormat('project.json', text);
    const journal = await this.text(JOURNAL);
    if (journal === undefined) return;
    let held: Partial<Journal> | null;
    try {
      held = JSON.parse(journal) as Partial<Journal> | null;
    } catch {
      return; // Not a record of anything; `recover` sets it aside.
    }
    if (held?.format !== undefined) checkFormat(held.format, `${JOURNAL} at format`);
    const project = held?.files?.['project.json'];
    for (const version of [project?.before, project?.after]) if (typeof version === 'string') checkFileFormat('project.json', version);
  }

  private async withLock<T>(work: () => Promise<T>): Promise<T> {
    if (this.options.readOnly) throw new ReadOnlyError('This folder was opened to read only.');
    const token = randomUUID();
    const until = Date.now() + (this.options.lockWaitMs ?? 2000);
    for (;;) {
      try {
        await patiently(() => fs.writeFile(this.at(LOCK), token, { flag: 'wx' }));
        break;
      } catch (e) {
        if (code(e) !== 'EEXIST') throw e;
      }
      const holder = await this.text(LOCK);
      const age = await fs.stat(this.at(LOCK)).then((s) => Date.now() - s.mtimeMs, () => 0);
      if (holder !== undefined && age > STALE_MS) {
        // Move it away before removing it, and only remove what was judged stale: someone else may have just replaced it.
        const aside = this.at(`${LOCK}-${token}`);
        await fs.rename(this.at(LOCK), aside).catch(() => {});
        const moved = await fs.readFile(aside, 'utf8').catch(() => undefined);
        if (moved !== undefined && moved !== holder) await fs.link(aside, this.at(LOCK)).catch(() => {});
        await fs.rm(aside, { force: true });
        continue;
      }
      if (Date.now() > until) throw new Error('Another program is saving to this folder. Try again in a moment.');
      await sleep(25);
    }
    try {
      return await work();
    } finally {
      if ((await this.text(LOCK).catch(() => undefined)) === token) await patiently(() => fs.rm(this.at(LOCK), { force: true }));
    }
  }

  /** Finishes a save that was interrupted. Call with the lock held. Gives a warning when it could not. */
  private async recover(): Promise<string | undefined> {
    // Again, now that nobody else can be writing.
    await this.checkWritable();
    const text = await this.text(JOURNAL);
    if (text === undefined) return undefined;
    const setAside = async (why: string) => {
      const name = `.icd-journal-unused-${Date.now()}.txt`;
      await patiently(() => fs.rename(this.at(JOURNAL), this.at(name)));
      return `An earlier save was interrupted and ${why}. The files were left as they are; what that save held is in ${name}.`;
    };
    let journal: Journal;
    try {
      journal = JSON.parse(text) as Journal;
      if (!Object.entries(journal.files).every(([name, f]) => name in FILES && typeof f.after === 'string')) throw new Error();
    } catch {
      return setAside('its record cannot be read');
    }
    const entries = Object.entries(journal.files);
    for (const [name, f] of entries) {
      const now = (await this.text(name)) ?? null;
      // Neither the old text nor the new: a checkout or an editor has been here since, and is not to be undone.
      if (now !== f.before && now !== f.after) return setAside(`${name} has been changed since`);
    }
    for (const [name, f] of entries) await this.put(name, journal.direction === 'back' ? f.before : f.after);
    await patiently(() => fs.rm(this.at(JOURNAL), { force: true }));
    return undefined;
  }

  private async put(name: string, text: string | null): Promise<void> {
    if (text === null) await patiently(() => fs.rm(this.at(name), { force: true }));
    else if ((await this.text(name)) !== text) await this.replace(this.at(name), text);
  }

  /** The files as one consistent set, not a mixture seen during someone else's save. */
  private async settled(): Promise<{ files: FileSet | undefined; warning?: string }> {
    let warning: string | undefined;
    for (let i = 0; i < 20; i++) {
      if ((await this.text(JOURNAL)) !== undefined) {
        await this.checkWritable();
        warning = await this.withLock(() => this.recover());
      }
      const files = await this.read();
      const again = await this.read();
      if (revisionOf(files) === revisionOf(again) && (await this.text(JOURNAL)) === undefined) return { files, warning };
      await sleep(25);
    }
    throw new Error('The files keep changing. Try again when the other program has finished.');
  }

  async load(): Promise<Stored | undefined> {
    const { files, warning } = await this.settled();
    const revision = revisionOf(files);
    // First, as it says best what is wrong with files that cannot be read.
    const project = files && fromFiles(files);
    const extras = files && extrasOf(files);
    this.known = revision;
    if (!project || !extras) return undefined;
    this.extras = extras;
    const unknown = Object.assign({}, ...Object.values(extras)) as Record<string, unknown>;
    return { project, revision, ...(warning ? { warning } : {}), ...(Object.keys(unknown).length ? { unknown } : {}) };
  }

  /** Hidden files are left out: they say nothing about what the folder is for. */
  async others(): Promise<string[]> {
    try {
      return (await fs.readdir(this.folder)).filter((name) => !name.startsWith('.') && !(name in FILES)).sort();
    } catch (e) {
      if (code(e) === 'ENOENT') return [];
      throw new Error(`The folder could not be read: ${(e as Error).message}`);
    }
  }

  /** Saves run one after another, in the order they were asked for. */
  save(project: Project, base: string, unknown?: Record<string, unknown>): Promise<string> {
    const next = this.queue.then(() => this.publish(project, base, unknown));
    this.queue = next.catch(() => {});
    return next;
  }

  private async publish(project: Project, base: string, unknown?: Record<string, unknown>): Promise<string> {
    const own = toFiles(project);
    await this.checkWritable();
    await fs.mkdir(this.folder, { recursive: true });
    return this.withLock(async () => {
      await this.recover();
      const disk = await this.read();
      const current = revisionOf(disk);
      let target: FileSet;
      try {
        // Which file a value not known here belongs in is not known either. project.json holds what belongs to the whole project.
        target = ontoStored(own, disk, unknown ? { 'project.json': unknown } : this.extras);
      } catch (e) {
        throw new Error(`Nothing was written, because the stored files cannot be read. ${(e as Error).message}`);
      }
      if (disk && sameFiles(disk, target)) return (this.known = current);
      if (current !== base) {
        if (!disk) throw new ConflictError(undefined);
        let project: Project;
        try {
          project = fromFiles(disk);
        } catch (e) {
          throw new Error(`Nothing was written, because the stored files have changed and cannot be read. ${(e as Error).message}`);
        }
        throw new ConflictError({ project, revision: current });
      }
      const changed = Object.keys(target).filter((name) => disk?.[name] !== target[name]);
      const journal: Journal = { format: FORMAT, direction: 'forward', files: Object.fromEntries(changed.map((name) => [name, { before: disk?.[name] ?? null, after: target[name] }])) };
      await replaceFile(this.at(JOURNAL), JSON.stringify(journal));
      let writing = '';
      try {
        for (writing of changed) await this.put(writing, target[writing]);
      } catch (e) {
        const why = `${writing} could not be written: ${(e as Error).message}.`;
        try {
          await replaceFile(this.at(JOURNAL), JSON.stringify({ ...journal, direction: 'back' }));
          for (const name of changed) await this.put(name, journal.files[name].before);
          await patiently(() => fs.rm(this.at(JOURNAL), { force: true }));
        } catch {
          throw new Error(`${why} The files already written could not be put back yet; that is finished the next time the folder is opened.`);
        }
        throw new Error(`${why} The stored files are as they were.`);
      }
      await patiently(() => fs.rm(this.at(JOURNAL), { force: true }));
      this.extras = extrasOf(target);
      return (this.known = revisionOf(target));
    });
  }

  watch(onChange: (stored: Stored) => void, onError: (error: Error) => void, onFine?: (read: boolean) => void): { dispose(): void } {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const check = async () => {
      try {
        await this.queue;
        const { files, warning } = await this.settled();
        const revision = revisionOf(files);
        if (stopped) return;
        if (revision === this.known) return onFine?.(true);
        if (!files) throw new Error('The data files are gone from the folder. What is on screen has been kept.');
        const project = fromFiles(files);
        this.known = revision;
        this.extras = extrasOf(files);
        onChange({ project, revision, ...(warning ? { warning } : {}) });
      } catch (e) {
        if (!stopped) onError(e as Error);
      }
    };
    const watcher = this.options.watchFolder?.(this.folder, () => {
      clearTimeout(timer);
      timer = setTimeout(() => void check(), this.options.settleMs ?? 200);
    });
    return { dispose: () => { stopped = true; clearTimeout(timer); watcher?.dispose(); } };
  }
}
